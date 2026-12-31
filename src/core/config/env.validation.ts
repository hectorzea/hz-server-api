export const VALID_NODE_ENVS = ["development", "production", "test"] as const;
export type NodeEnv = (typeof VALID_NODE_ENVS)[number];

export const VALID_LOG_LEVELS = [
  "error",
  "warn",
  "info",
  "http",
  "verbose",
  "debug",
  "silly"
] as const;
export type LogLevel = (typeof VALID_LOG_LEVELS)[number];

export function validateEnv(
  config: Record<string, unknown>
): Record<string, unknown> {
  const rawNodeEnv =
    typeof config.NODE_ENV === "string" && config.NODE_ENV.trim() !== ""
      ? config.NODE_ENV.trim()
      : "development";

  if (!VALID_NODE_ENVS.includes(rawNodeEnv as NodeEnv)) {
    throw new Error(
      `Invalid NODE_ENV "${rawNodeEnv}". Allowed values: ${VALID_NODE_ENVS.join(", ")}`
    );
  }

  const rawLogLevel =
    typeof config.LOG_LEVEL === "string" && config.LOG_LEVEL.trim() !== ""
      ? config.LOG_LEVEL.trim()
      : "http";

  if (!VALID_LOG_LEVELS.includes(rawLogLevel as LogLevel)) {
    throw new Error(
      `Invalid LOG_LEVEL "${rawLogLevel}". Allowed values: ${VALID_LOG_LEVELS.join(", ")}`
    );
  }

  const lokiHost =
    typeof config.LOKI_HOST === "string" && config.LOKI_HOST.trim() !== ""
      ? config.LOKI_HOST.trim()
      : undefined;

  if (lokiHost) {
    try {
      new URL(lokiHost);
    } catch {
      throw new Error(
        `Invalid LOKI_HOST "${lokiHost}". Must be a valid URL (e.g. https://logs-prod.grafana.net)`
      );
    }

    if (rawNodeEnv === "production") {
      if (!config.LOKI_USER || !config.LOKI_API_KEY) {
        throw new Error(
          "LOKI_USER and LOKI_API_KEY are required in production when LOKI_HOST is set"
        );
      }
    }
  }

  return {
    ...config,
    NODE_ENV: rawNodeEnv,
    LOG_LEVEL: rawLogLevel,
    LOKI_HOST: lokiHost
  };
}
