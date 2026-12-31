import { ExecutionContext } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { MetricsForbiddenError, MetricsGuard } from "./metrics.guard";
import { MonitoringService } from "./monitoring.service";

describe("Monitoring (Prometheus Metrics & Guard)", () => {
  let service: MonitoringService;

  beforeEach(() => {
    service = new MonitoringService();
  });

  afterEach(() => {
    service.register.clear();
  });

  it("1. Expone métricas por defecto (CPU/RAM), agrupa por patrón de ruta y cuenta errores 500", async () => {
    // Simulamos /api/tasks/123 y /api/tasks/456 bajo el mismo patrón /api/tasks/:id
    service.recordHttpRequest("GET", "/api/tasks/:id", 404, 0.015);
    service.recordHttpRequest("GET", "/api/tasks/:id", 404, 0.022);
    service.recordHttpRequest("GET", "/api/tasks/export/file", 500, 0.008);

    const metricsText = await service.getMetrics();

    expect(metricsText).toContain("process_resident_memory_bytes");
    expect(metricsText).toContain(
      'http_requests_total{method="GET",route="/api/tasks/:id",status_code="404",app="hz-server-api"} 2'
    );
    expect(metricsText).toContain(
      'http_requests_total{method="GET",route="/api/tasks/export/file",status_code="500",app="hz-server-api"} 1'
    );
    expect(metricsText).toContain("http_request_duration_seconds_bucket");
  });

  it("2. MetricsGuard permite IP interna sin proxy y bloquea tráfico con X-Forwarded-For", () => {
    const mockConfig = {
      get: jest.fn(() => undefined)
    } as unknown as ConfigService;
    const guard = new MetricsGuard(mockConfig);

    const localCtx = {
      switchToHttp: () => ({
        getRequest: () => ({
          headers: {},
          socket: { remoteAddress: "127.0.0.1" }
        })
      })
    } as unknown as ExecutionContext;

    const publicProxyCtx = {
      switchToHttp: () => ({
        getRequest: () => ({
          headers: { "x-forwarded-for": "203.0.113.50" },
          socket: { remoteAddress: "10.0.0.1" }
        })
      })
    } as unknown as ExecutionContext;

    expect(guard.canActivate(localCtx)).toBe(true);
    expect(() => guard.canActivate(publicProxyCtx)).toThrow(
      MetricsForbiddenError
    );
  });

  it("3. MetricsGuard exige Bearer token exacto cuando METRICS_TOKEN está configurado", () => {
    const mockConfig = {
      get: jest.fn(() => "super-secret-prom-token")
    } as unknown as ConfigService;
    const guard = new MetricsGuard(mockConfig);

    const validCtx = {
      switchToHttp: () => ({
        getRequest: () => ({
          headers: { authorization: "Bearer super-secret-prom-token" }
        })
      })
    } as unknown as ExecutionContext;

    const invalidCtx = {
      switchToHttp: () => ({
        getRequest: () => ({
          headers: { authorization: "Bearer wrong" },
          socket: { remoteAddress: "127.0.0.1" }
        })
      })
    } as unknown as ExecutionContext;

    expect(guard.canActivate(validCtx)).toBe(true);
    expect(() => guard.canActivate(invalidCtx)).toThrow(MetricsForbiddenError);
  });
});
