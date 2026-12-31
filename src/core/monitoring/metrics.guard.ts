import { CanActivate, ExecutionContext, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Request } from "express";
import { AppError } from "src/shared/errors/app.error";

export class MetricsForbiddenError extends AppError {
  constructor() {
    super("Access to metrics endpoint is restricted", 403, "METRICS_FORBIDDEN");
  }
}

function isInternalIp(rawAddress: string): boolean {
  const ip = rawAddress.replace(/^::ffff:/, "");
  if (ip === "127.0.0.1" || ip === "::1") return true;
  if (ip.startsWith("10.") || ip.startsWith("192.168.")) return true;

  const match172 = /^172\.(\d{1,2})\./.exec(ip);
  if (match172) {
    const secondOctet = Number(match172[1]);
    return secondOctet >= 16 && secondOctet <= 31;
  }
  return false;
}

@Injectable()
export class MetricsGuard implements CanActivate {
  constructor(private readonly configService: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    const expectedToken = this.configService.get<string>("METRICS_TOKEN");

    if (expectedToken) {
      const authHeader = req.headers.authorization;
      if (authHeader === `Bearer ${expectedToken}`) {
        return true;
      }
      throw new MetricsForbiddenError();
    }

    // Without METRICS_TOKEN: reject requests forwarded from public internet proxies
    if (req.headers["x-forwarded-for"]) {
      throw new MetricsForbiddenError();
    }

    const remoteAddress = req.socket?.remoteAddress ?? req.ip ?? "";
    if (isInternalIp(remoteAddress)) {
      return true;
    }

    throw new MetricsForbiddenError();
  }
}
