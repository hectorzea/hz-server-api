import { EventEmitter } from "events";
import { NextFunction, Request, Response } from "express";
import { HttpLoggerMiddleware } from "./http-logger.middleware";
import { HzServerApiLogger } from "./logger.service";

describe("HttpLoggerMiddleware", () => {
  let middleware: HttpLoggerMiddleware;
  let mockLogger: {
    http: jest.Mock;
    warnWithMeta: jest.Mock;
    errorWithMeta: jest.Mock;
  };
  let next: jest.Mock;

  const createMockRes = (statusCode: number, contentLength?: string) => {
    const emitter = new EventEmitter();
    return Object.assign(emitter, {
      statusCode,
      getHeader: jest.fn().mockReturnValue(contentLength)
    }) as unknown as Response & EventEmitter;
  };

  beforeEach(() => {
    mockLogger = {
      http: jest.fn(),
      warnWithMeta: jest.fn(),
      errorWithMeta: jest.fn()
    };
    next = jest.fn();
    middleware = new HttpLoggerMiddleware(
      mockLogger as unknown as HzServerApiLogger
    );
  });

  it("1. Petición 200: limpia el query string, mide durationMs y usa nivel http al terminar", () => {
    const req = {
      method: "GET",
      originalUrl: "/api/tasks/123?secretToken=abc",
      route: { path: "/api/tasks/:id" },
      headers: { "user-agent": "jest-test" },
      ip: "127.0.0.1",
      user: { id: "user-42" }
    } as unknown as Request;
    const res = createMockRes(200, "128");

    middleware.use(req, res, next as unknown as NextFunction);

    // Antes de "finish", ya dejó pasar la petición pero aún no logueó
    expect(next).toHaveBeenCalledTimes(1);
    expect(mockLogger.http).not.toHaveBeenCalled();

    // Simulamos que la respuesta terminó de enviarse
    res.emit("finish");

    expect(mockLogger.http).toHaveBeenCalledTimes(1);
    expect(mockLogger.http).toHaveBeenCalledWith(
      expect.stringMatching(/^GET \/api\/tasks\/123 200 - \d+(\.\d+)?ms$/),
      expect.objectContaining({
        context: "HTTP",
        method: "GET",
        path: "/api/tasks/123", // sin ?secretToken=abc
        route: "/api/tasks/:id",
        statusCode: 200,
        contentLength: 128,
        userAgent: "jest-test",
        ip: "127.0.0.1",
        userId: "user-42",
        durationMs: expect.any(Number) as unknown as number
      })
    );
  });

  it("2. Petición 401 (ej. rechazada por Guard): registra con warnWithMeta", () => {
    const req = {
      method: "GET",
      originalUrl: "/api/auth/profile",
      headers: {},
      ip: "127.0.0.1"
    } as unknown as Request;
    const res = createMockRes(401);

    middleware.use(req, res, next as unknown as NextFunction);
    res.emit("finish");

    expect(mockLogger.warnWithMeta).toHaveBeenCalledTimes(1);
    expect(mockLogger.http).not.toHaveBeenCalled();
    expect(mockLogger.errorWithMeta).not.toHaveBeenCalled();
  });

  it("3. Petición 500: registra la línea de acceso con errorWithMeta", () => {
    const req = {
      method: "POST",
      originalUrl: "/api/tasks",
      headers: {},
      ip: "127.0.0.1"
    } as unknown as Request;
    const res = createMockRes(500);

    middleware.use(req, res, next as unknown as NextFunction);
    res.emit("finish");

    expect(mockLogger.errorWithMeta).toHaveBeenCalledTimes(1);
    expect(mockLogger.http).not.toHaveBeenCalled();
  });

  it("4. Rutas excluidas (/metrics, /api/docs, /health): llama a next() y no registra nada", () => {
    for (const url of [
      "/metrics",
      "/api/docs",
      "/api/docs/swagger-ui.js",
      "/health"
    ]) {
      const req = {
        method: "GET",
        originalUrl: url,
        headers: {}
      } as unknown as Request;
      const res = createMockRes(200);

      middleware.use(req, res, next as unknown as NextFunction);
      res.emit("finish");
    }

    expect(next).toHaveBeenCalledTimes(4);
    expect(mockLogger.http).not.toHaveBeenCalled();
    expect(mockLogger.warnWithMeta).not.toHaveBeenCalled();
    expect(mockLogger.errorWithMeta).not.toHaveBeenCalled();
  });
});
