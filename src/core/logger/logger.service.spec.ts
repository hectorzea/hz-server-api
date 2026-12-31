import { ConfigService } from "@nestjs/config";
import { transports } from "winston";
import { HzServerApiLogger } from "./logger.service";
import { runWithRequestContext } from "./request-context";

const MESSAGE_SYMBOL = Symbol.for("message");

describe("HzServerApiLogger (Structured Logging)", () => {
  let capturedLines: string[];

  beforeEach(() => {
    capturedLines = [];
    jest
      .spyOn(transports.Console.prototype, "log")
      .mockImplementation((info: Record<symbol, unknown>, next: () => void) => {
        const raw = info[MESSAGE_SYMBOL];
        if (typeof raw === "string") {
          capturedLines.push(raw);
        }
        next();
      });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const createProdLogger = () => {
    const configMap: Record<string, string> = {
      NODE_ENV: "production",
      LOG_LEVEL: "http",
      npm_package_version: "1.2.3"
    };
    const mockConfig = {
      get: jest.fn(
        (key: string, defaultVal?: string) => configMap[key] ?? defaultVal
      )
    } as unknown as ConfigService;

    return new HzServerApiLogger(mockConfig);
  };

  it("1. En producción emite JSON válido de 1 línea con defaultMeta, requestId y campos estructurados", () => {
    const logger = createProdLogger();

    runWithRequestContext({ requestId: "req-prod-01", userId: "u-7" }, () => {
      logger.log(
        { message: "Task created", taskId: "task-99" },
        "TaskCreatedListener"
      );
    });

    expect(capturedLines).toHaveLength(1);
    expect(capturedLines[0]).not.toContain("\n"); // 1 sola línea JSON pura

    const parsed = JSON.parse(capturedLines[0]) as Record<string, unknown>;
    expect(parsed).toMatchObject({
      level: "info",
      message: "Task created",
      taskId: "task-99",
      context: "TaskCreatedListener",
      requestId: "req-prod-01",
      userId: "u-7",
      service: "hz-server-api",
      env: "production",
      version: "1.2.3"
    });
    expect(typeof parsed.timestamp).toBe("string");
  });

  it("2. Serializa un Error pasado como metadato conservando name, message, stack y cause", () => {
    const logger = createProdLogger();
    const rootCause = new Error("Socket timeout");
    const wrappedError = new Error("External sync failed", {
      cause: rootCause
    });

    logger.error(
      { message: "Background job failed", err: wrappedError },
      undefined,
      "JobWorker"
    );

    const parsed = JSON.parse(capturedLines[0]) as {
      err: {
        name: string;
        message: string;
        stack?: string;
        cause?: { message: string };
      };
    };

    expect(parsed.err.name).toBe("Error");
    expect(parsed.err.message).toBe("External sync failed");
    expect(parsed.err.stack).toContain("External sync failed");
    expect(parsed.err.cause?.message).toBe("Socket timeout");
  });
});
