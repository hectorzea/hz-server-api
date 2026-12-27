import { ConfigService } from "@nestjs/config";
import { transports } from "winston";
import { HzServerApiLogger } from "./logger.service";
import {
  CIRCULAR_MASK,
  REDACTED_MASK,
  redactValue
} from "./redact-sensitive.format";

const MESSAGE_SYMBOL = Symbol.for("message");

describe("redactSensitiveFormat", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("1. Enmascara objetos anidados y claves con distinta capitalización sin mutar el original", () => {
    const originalPayload = {
      email: "hector@test.com",
      Password: "SuperSecretPassword123",
      headers: {
        Authorization: "Bearer eyJhbGciOi...",
        "Set-Cookie": "refreshToken=xyz",
        "content-type": "application/json"
      },
      credentials: {
        apiKey: "key-999",
        refreshToken: "ref-888",
        secret: "my-secret"
      }
    };

    const redacted = redactValue(originalPayload) as typeof originalPayload;

    expect(redacted).toEqual({
      email: "hector@test.com",
      Password: REDACTED_MASK,
      headers: {
        Authorization: REDACTED_MASK,
        "Set-Cookie": REDACTED_MASK,
        "content-type": "application/json"
      },
      credentials: {
        apiKey: REDACTED_MASK,
        refreshToken: REDACTED_MASK,
        secret: REDACTED_MASK
      }
    });

    // Garantiza que NO mutamos el objeto vivo de la app en memoria
    expect(originalPayload.Password).toBe("SuperSecretPassword123");
  });

  it("2. Recorre arrays de objetos y enmascara tokens internos", () => {
    const input = [
      { user: "ana", accessToken: "tok-1" },
      { user: "pedro", token: "tok-2" }
    ];

    const redacted = redactValue(input);

    expect(redacted).toEqual([
      { user: "ana", accessToken: REDACTED_MASK },
      { user: "pedro", token: REDACTED_MASK }
    ]);
  });

  it("3. Soporta referencias circulares sin romper el proceso con Maximum call stack", () => {
    const circularObj: Record<string, unknown> = {
      name: "request",
      password: "123"
    };
    circularObj.self = circularObj;

    const redacted = redactValue(circularObj) as Record<string, unknown>;

    expect(redacted.name).toBe("request");
    expect(redacted.password).toBe(REDACTED_MASK);
    expect(redacted.self).toBe(CIRCULAR_MASK);
  });

  it("4. Integración en HzServerApiLogger: redacta tanto en development como en production", () => {
    const captured: string[] = [];
    jest
      .spyOn(transports.Console.prototype, "log")
      .mockImplementation((info: Record<symbol, unknown>, next: () => void) => {
        const raw = info[MESSAGE_SYMBOL];
        if (typeof raw === "string") captured.push(raw);
        next();
      });

    for (const env of ["development", "production"]) {
      const mockConfig = {
        get: jest.fn((key: string, def?: string) =>
          key === "NODE_ENV" ? env : def
        )
      } as unknown as ConfigService;

      const logger = new HzServerApiLogger(mockConfig);
      logger.log(
        {
          message: "Auth attempt",
          password: "mi-password-real",
          headers: { authorization: "Bearer token-real" }
        },
        "AuthTest"
      );
    }

    expect(captured).toHaveLength(2);
    for (const line of captured) {
      expect(line).not.toContain("mi-password-real");
      expect(line).not.toContain("Bearer token-real");
      expect(line).toContain(REDACTED_MASK);
    }
  });
});
