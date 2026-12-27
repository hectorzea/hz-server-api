import { validateEnv } from "./env.validation";

describe("validateEnv", () => {
  it("1. Aplica valores por defecto limpios cuando no vienen NODE_ENV ni LOG_LEVEL", () => {
    const result = validateEnv({});

    expect(result.NODE_ENV).toBe("development");
    expect(result.LOG_LEVEL).toBe("http");
    expect(result.LOKI_HOST).toBeUndefined();
  });

  it("2. Falla con un error claro si LOG_LEVEL es inválido (ej. banana)", () => {
    expect(() => validateEnv({ LOG_LEVEL: "banana" })).toThrow(
      /Invalid LOG_LEVEL "banana"/
    );
  });

  it("3. Falla si NODE_ENV es inválido o si LOKI_HOST no es una URL válida", () => {
    expect(() => validateEnv({ NODE_ENV: "staging-raro" })).toThrow(
      /Invalid NODE_ENV/
    );
    expect(() => validateEnv({ LOKI_HOST: "no-es-url" })).toThrow(
      /Invalid LOKI_HOST/
    );
  });

  it("4. En producción exige LOKI_USER y LOKI_API_KEY si LOKI_HOST está definido", () => {
    expect(() =>
      validateEnv({
        NODE_ENV: "production",
        LOKI_HOST: "https://logs-prod.grafana.net"
      })
    ).toThrow(/LOKI_USER and LOKI_API_KEY are required/);
  });
});
