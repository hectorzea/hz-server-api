import { format } from "winston";

export const REDACTED_MASK = "[REDACTED]";
export const CIRCULAR_MASK = "[Circular]";

const SENSITIVE_KEYS = new Set([
  "password",
  "token",
  "accesstoken",
  "access_token",
  "refreshtoken",
  "refresh_token",
  "authorization",
  "cookie",
  "cookies",
  "set-cookie",
  "apikey",
  "api_key",
  "secret"
]);

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEYS.has(key.toLowerCase());
}

export function redactValue(
  value: unknown,
  seen = new WeakSet<object>()
): unknown {
  if (value === null || typeof value !== "object") {
    return value;
  }

  if (value instanceof Date || value instanceof RegExp) {
    return value;
  }

  if (seen.has(value)) {
    return CIRCULAR_MASK;
  }

  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, seen));
  }

  const record = value as Record<string, unknown>;
  const redactedCopy: Record<string, unknown> = {};

  for (const [key, propVal] of Object.entries(record)) {
    redactedCopy[key] = isSensitiveKey(key)
      ? REDACTED_MASK
      : redactValue(propVal, seen);
  }

  return redactedCopy;
}

export const redactSensitiveFormat = format((info) => {
  const seen = new WeakSet<object>();
  seen.add(info);

  for (const key of Object.keys(info)) {
    info[key] = isSensitiveKey(key)
      ? REDACTED_MASK
      : redactValue(info[key], seen);
  }

  return info;
});
