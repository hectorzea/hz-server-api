import { Injectable, NestMiddleware, Optional } from "@nestjs/common";
import { MonitoringService } from "src/core/monitoring/monitoring.service";
import { NextFunction, Request, Response } from "express";
import { HzServerApiLogger } from "./logger.service";
import { bindCurrentRequestContext } from "./request-context";

const EXCLUDED_PREFIXES = ["/metrics", "/api/docs", "/health"];

@Injectable()
export class HttpLoggerMiddleware implements NestMiddleware {
  constructor(
    private readonly logger: HzServerApiLogger,
    @Optional() private readonly monitoringService?: MonitoringService
  ) {}

  use(req: Request, res: Response, next: NextFunction): void {
    const path = req.originalUrl.split("?")[0];

    if (EXCLUDED_PREFIXES.some((prefix) => path.startsWith(prefix))) {
      next();
      return;
    }

    const startTime = process.hrtime.bigint();

    res.on(
      "finish",
      bindCurrentRequestContext(() => {
        const durationNs = process.hrtime.bigint() - startTime;
        const durationMs = Number(durationNs) / 1_000_000;
        const roundedDurationMs = Math.round(durationMs * 100) / 100;
        const statusCode = res.statusCode;
        const route = (req.route as { path?: string } | undefined)?.path;

        const durationSeconds = Number(durationNs) / 1_000_000_000;
        this.monitoringService?.recordHttpRequest(
          req.method,
          route ?? "unmatched",
          statusCode,
          durationSeconds
        );

        const contentLength = res.getHeader("content-length");
        const userAgent = req.headers["user-agent"];
        const user = (
          req as Request & { user?: { id?: string; email?: string } }
        ).user;

        const meta: Record<string, unknown> = {
          context: "HTTP",
          method: req.method,
          path,
          route,
          statusCode,
          durationMs: roundedDurationMs,
          contentLength: contentLength ? Number(contentLength) : undefined,
          userAgent,
          ip: req.ip,
          userId: user?.id ?? user?.email
        };

        const summary = `${req.method} ${path} ${statusCode} - ${roundedDurationMs}ms`;

        if (statusCode >= 500) {
          this.logger.errorWithMeta(summary, meta);
        } else if (statusCode >= 400) {
          this.logger.warnWithMeta(summary, meta);
        } else {
          this.logger.http(summary, meta);
        }
      })
    );

    next();
  }
}
