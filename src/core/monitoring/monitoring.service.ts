import { Injectable } from "@nestjs/common";
import {
  collectDefaultMetrics,
  Counter,
  Histogram,
  Registry
} from "prom-client";

type HttpMetricLabels = "method" | "route" | "status_code";

@Injectable()
export class MonitoringService {
  public readonly register = new Registry();
  private readonly httpRequestCounter: Counter<HttpMetricLabels>;
  private readonly httpRequestDuration: Histogram<HttpMetricLabels>;

  constructor() {
    this.register.setDefaultLabels({ app: "hz-server-api" });

    collectDefaultMetrics({
      register: this.register
    });

    this.httpRequestCounter = new Counter({
      name: "http_requests_total",
      help: "Total number of HTTP requests",
      labelNames: ["method", "route", "status_code"],
      registers: [this.register]
    });

    this.httpRequestDuration = new Histogram({
      name: "http_request_duration_seconds",
      help: "HTTP request latency in seconds",
      labelNames: ["method", "route", "status_code"],
      buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
      registers: [this.register]
    });
  }

  async getMetrics(): Promise<string> {
    return this.register.metrics();
  }

  recordHttpRequest(
    method: string,
    route: string,
    statusCode: number,
    durationSeconds: number
  ): void {
    const labels = {
      method,
      route,
      status_code: String(statusCode)
    };
    this.httpRequestCounter.inc(labels);
    this.httpRequestDuration.observe(labels, durationSeconds);
  }
}
