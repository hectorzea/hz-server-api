import {
  Injectable,
  LoggerService,
  OnApplicationShutdown
} from "@nestjs/common";
import { createLogger, format, transports, Logger } from "winston";
import { getRequestContext } from "./request-context";
import { LogLevel, NodeEnv } from "src/core/config/env.validation";
import * as DailyRotateFile from "winston-daily-rotate-file";
import * as path from "path";
import * as fs from "fs";
import { ConfigService } from "@nestjs/config";
import { redactSensitiveFormat } from "./redact-sensitive.format";

const requestContextFormat = format((info) => {
  const ctx = getRequestContext();
  if (ctx) {
    info.requestId ??= ctx.requestId;
    if (ctx.userId) {
      info.userId ??= ctx.userId;
    }
  }
  return info;
});

const stripLokiRestFormat = format((info) => {
  for (const key of Object.keys(info)) {
    if (key !== "message" && key !== "timestamp") {
      delete info[key];
    }
  }
  return info;
});

const BASE_CONSOLE_KEYS = new Set([
  "timestamp",
  "level",
  "message",
  "requestId",
  "context",
  "trace",
  "stack",
  "service",
  "env",
  "version"
]);

function serializeError(err: Error, depth = 0): Record<string, unknown> {
  const serialized: Record<string, unknown> = {
    name: err.name,
    message: err.message,
    stack: err.stack
  };
  if (err.cause instanceof Error && depth < 3) {
    serialized.cause = serializeError(err.cause, depth + 1);
  } else if (err.cause !== undefined) {
    serialized.cause = err.cause;
  }
  return serialized;
}

function normalizeMeta(meta: Record<string, unknown>): Record<string, unknown> {
  const normalized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(meta)) {
    normalized[key] = value instanceof Error ? serializeError(value) : value;
  }
  return normalized;
}

interface FlushableTransport {
  flush?: () => Promise<unknown>;
  close?: () => void;
  batcher?: {
    close: () => Promise<void>;
  };
}

@Injectable()
export class HzServerApiLogger implements LoggerService, OnApplicationShutdown {
  private logger: Logger;
  private lokiTransport?: FlushableTransport;
  private isClosing = false;

  constructor(private readonly configService: ConfigService) {
    const nodeEnv = this.configService.get<NodeEnv>("NODE_ENV", "development");
    const isProduction = nodeEnv === "production";
    const logLevel = this.configService.get<LogLevel>("LOG_LEVEL", "http");
    const lokiHost = this.configService.get<string>("LOKI_HOST");
    const lokiUser = this.configService.get<string>("LOKI_USER", "");
    const lokiApiKey = this.configService.get<string>("LOKI_API_KEY", "");

    const activeTransports: any[] = [];
    const activeExceptionHandlers: any[] = [];
    const activeRejectionHandlers: any[] = [];

    const consoleFormat = isProduction
      ? format.combine(format.timestamp(), format.json())
      : format.combine(
          format.colorize(),
          format.timestamp({ format: "YYYY-MM-DD HH:mm:ss" }),
          format.printf((info) => {
            const {
              timestamp,
              level,
              message,
              requestId,
              context,
              trace,
              stack
            } = info;
            const stackOutput = trace ?? stack;
            const reqTag =
              typeof requestId === "string" ? `[${requestId}] ` : "";

            const extraEntries = Object.entries(info).filter(
              ([key, val]) => !BASE_CONSOLE_KEYS.has(key) && val !== undefined
            );
            const metaSuffix =
              extraEntries.length > 0
                ? ` ${JSON.stringify(Object.fromEntries(extraEntries))}`
                : "";

            // eslint-disable-next-line @typescript-eslint/restrict-template-expressions, @typescript-eslint/no-base-to-string
            const baseLog = `${timestamp} [${level}] ${reqTag}${context ? `[${context}] ` : ""}${message}${metaSuffix}`;
            // eslint-disable-next-line @typescript-eslint/restrict-template-expressions, @typescript-eslint/no-base-to-string
            return stackOutput ? `${baseLog}\n${stackOutput}` : baseLog;
          })
        );

    const consoleTransport = new transports.Console({
      format: consoleFormat
    });

    activeTransports.push(consoleTransport);
    activeExceptionHandlers.push(consoleTransport);
    activeRejectionHandlers.push(consoleTransport);

    // ─── Daily Rotate File: Just Local ───
    //    No writing on files on production
    //    Render delete filesystem every deploy
    if (!isProduction) {
      const logDir = path.join(process.cwd(), "logs");
      if (!fs.existsSync(logDir)) {
        fs.mkdirSync(logDir, { recursive: true });
      }

      const fileTransport = new DailyRotateFile({
        filename: path.join(logDir, "application-%DATE%.log"),
        datePattern: "YYYY-MM-DD",
        zippedArchive: true,
        maxSize: "20m",
        maxFiles: "30d",
        auditFile: path.join(logDir, "audit.json"),
        format: format.combine(format.timestamp(), format.json())
      });

      activeTransports.push(fileTransport);
      activeExceptionHandlers.push(fileTransport);
      activeRejectionHandlers.push(fileTransport);
    }

    // ─── Loki Transport (Production, or local when LOKI_ENABLED=true) ───
    const lokiEnabled =
      isProduction || this.configService.get<string>("LOKI_ENABLED") === "true";

    if (lokiEnabled && lokiHost) {
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-require-imports
      const LokiTransport = require("winston-loki");
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call
      const loki = new LokiTransport({
        host: lokiHost,
        ...(lokiUser && lokiApiKey
          ? { basicAuth: `${lokiUser}:${lokiApiKey}` }
          : {}),
        // Low-cardinality labels ONLY (winston-loki adds `level` automatically)
        // Query in Grafana with: {app="hz-server-api", environment="production"} | json
        labels: {
          app: "hz-server-api",
          environment: nodeEnv
        },
        format: format.combine(format.json(), stripLokiRestFormat()),
        json: true,
        batching: true,
        interval: 5,
        timeout: 5000,
        clearOnError: true,
        replaceTimestamp: true,
        // Managed explicitly by NestJS OnApplicationShutdown (Step 7.2)
        gracefulShutdown: false,
        onConnectionError: (err: unknown) => {
          // eslint-disable-next-line no-console
          console.error("[Loki] Connection error:", err);
        }
      });

      this.lokiTransport = loki as FlushableTransport;
      activeTransports.push(loki);
      activeExceptionHandlers.push(loki);
      activeRejectionHandlers.push(loki);
    }

    this.logger = createLogger({
      level: logLevel,
      defaultMeta: {
        service: "hz-server-api",
        env: nodeEnv,
        version: this.configService.get<string>("npm_package_version", "0.0.1")
      },
      levels: {
        error: 0,
        warn: 1,
        info: 2,
        http: 3,
        verbose: 4,
        debug: 5,
        silly: 6
      },
      format: format.combine(
        redactSensitiveFormat(),
        requestContextFormat(),
        format.timestamp(),
        format.errors({ stack: true }),
        format.json()
      ),
      // Usage of dynamic arrays
      transports: activeTransports,
      exceptionHandlers: activeExceptionHandlers,
      rejectionHandlers: activeRejectionHandlers,
      exitOnError: () => {
        setImmediate(() => {
          void this.flushAndClose(3000).finally(() => {
            process.exit(1);
          });
        });
        return false;
      }
    });
  }

  async onApplicationShutdown(): Promise<void> {
    await this.flushAndClose(3000);
  }

  async flushAndClose(timeoutMs = 3000): Promise<void> {
    if (this.isClosing) return;
    this.isClosing = true;

    if (this.lokiTransport) {
      const closeLoki = async () => {
        if (this.lokiTransport?.batcher?.close) {
          await this.lokiTransport.batcher.close();
        } else {
          await this.lokiTransport?.flush?.();
          this.lokiTransport?.close?.();
        }
      };

      let timer: NodeJS.Timeout | undefined;
      const timeoutGuard = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      });

      try {
        await Promise.race([closeLoki(), timeoutGuard]);
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error("[Loki] Error flushing logs on shutdown:", err);
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    this.logger.close();
  }

  log(message: unknown, ...optionalParams: unknown[]) {
    const { formattedMessage, meta, context } = this.parseLogArgs(
      message,
      optionalParams
    );
    this.logger.info(formattedMessage, { ...meta, context });
  }

  error(message: unknown, ...optionalParams: unknown[]) {
    const { formattedMessage, meta, trace, context } = this.parseErrorArgs(
      message,
      optionalParams
    );
    this.logger.error(formattedMessage, { ...meta, trace, context });
  }

  warn(message: unknown, ...optionalParams: unknown[]) {
    const { formattedMessage, meta, context } = this.parseLogArgs(
      message,
      optionalParams
    );
    this.logger.warn(formattedMessage, { ...meta, context });
  }

  debug(message: unknown, ...optionalParams: unknown[]) {
    const { formattedMessage, meta, context } = this.parseLogArgs(
      message,
      optionalParams
    );
    this.logger.debug(formattedMessage, { ...meta, context });
  }

  verbose(message: unknown, ...optionalParams: unknown[]) {
    const { formattedMessage, meta, context } = this.parseLogArgs(
      message,
      optionalParams
    );
    this.logger.verbose(formattedMessage, { ...meta, context });
  }

  http(message: string, meta?: Record<string, unknown>) {
    this.logger.log("http", message, meta ? normalizeMeta(meta) : {});
  }

  warnWithMeta(message: string, meta?: Record<string, unknown>) {
    this.logger.warn(message, meta ? normalizeMeta(meta) : {});
  }

  errorWithMeta(message: string, meta?: Record<string, unknown>) {
    this.logger.error(message, meta ? normalizeMeta(meta) : {});
  }

  private extractMessageAndMeta(message: unknown): {
    formattedMessage: string;
    meta: Record<string, unknown>;
  } {
    if (message instanceof Error) {
      return { formattedMessage: message.message, meta: {} };
    }
    if (
      typeof message === "object" &&
      message !== null &&
      !Array.isArray(message)
    ) {
      const record = message as Record<string, unknown>;
      const { message: innerMessage, ...rest } = record;
      const formattedMessage =
        typeof innerMessage === "string"
          ? innerMessage
          : JSON.stringify(record);
      return {
        formattedMessage,
        meta: normalizeMeta(rest)
      };
    }
    return { formattedMessage: String(message), meta: {} };
  }

  private parseLogArgs(message: unknown, optionalParams: unknown[]) {
    const lastParam = optionalParams[optionalParams.length - 1];
    const context = typeof lastParam === "string" ? lastParam : undefined;
    const { formattedMessage, meta } = this.extractMessageAndMeta(message);
    return {
      formattedMessage,
      meta,
      context
    };
  }

  private parseErrorArgs(message: unknown, optionalParams: unknown[]) {
    let trace: string | undefined;
    let context: string | undefined;
    const { formattedMessage, meta } = this.extractMessageAndMeta(message);

    if (optionalParams.length >= 2) {
      const first = optionalParams[0];
      if (typeof first === "string") {
        trace = first;
      } else if (first instanceof Error) {
        trace = first.stack;
        meta.error = serializeError(first);
      }
      context =
        typeof optionalParams[1] === "string" ? optionalParams[1] : undefined;
    } else if (optionalParams.length === 1) {
      const only = optionalParams[0];
      if (only instanceof Error) {
        trace = only.stack;
        meta.error = serializeError(only);
      } else if (typeof only === "string") {
        context = only;
      }
    }

    if (!trace && message instanceof Error) {
      trace = message.stack;
    }

    return {
      formattedMessage,
      meta,
      trace,
      context
    };
  }
}
