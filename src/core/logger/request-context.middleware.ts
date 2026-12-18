import { Injectable, NestMiddleware } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { NextFunction, Request, Response } from "express";
import { runWithRequestContext } from "./request-context";

const SAFE_REQUEST_ID_REGEX = /^[a-zA-Z0-9._-]{1,128}$/;

@Injectable()
export class RequestContextMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction): void {
    const incomingId = req.headers["x-request-id"];
    const candidate = Array.isArray(incomingId) ? incomingId[0] : incomingId;

    const requestId =
      candidate && SAFE_REQUEST_ID_REGEX.test(candidate)
        ? candidate
        : randomUUID();

    res.setHeader("X-Request-Id", requestId);

    runWithRequestContext({ requestId }, () => {
      next();
    });
  }
}
