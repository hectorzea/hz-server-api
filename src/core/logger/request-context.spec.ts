import { EventEmitter2 } from "@nestjs/event-emitter";
import { NextFunction, Request, Response } from "express";
import {
  getRequestContext,
  runWithRequestContext,
  setRequestUserId
} from "./request-context";
import { RequestContextMiddleware } from "./request-context.middleware";

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("RequestContext (AsyncLocalStorage)", () => {
  it("1. Dos peticiones concurrentes con distintos tiempos NO mezclan sus requestId ni userId", async () => {
    const results: Array<{
      label: string;
      requestId?: string;
      userId?: string;
    }> = [];

    const requestAna = runWithRequestContext(
      { requestId: "req-ana" },
      async () => {
        setRequestUserId("user-ana");
        await delay(30); // Ana tarda más (Pedro terminará mientras Ana espera aquí)
        const ctx = getRequestContext();
        results.push({
          label: "ana",
          requestId: ctx?.requestId,
          userId: ctx?.userId
        });
      }
    );

    const requestPedro = runWithRequestContext(
      { requestId: "req-pedro" },
      async () => {
        setRequestUserId("user-pedro");
        await delay(5); // Pedro termina rápido
        const ctx = getRequestContext();
        results.push({
          label: "pedro",
          requestId: ctx?.requestId,
          userId: ctx?.userId
        });
      }
    );

    await Promise.all([requestAna, requestPedro]);

    const ana = results.find((r) => r.label === "ana");
    const pedro = results.find((r) => r.label === "pedro");

    expect(ana).toEqual({
      label: "ana",
      requestId: "req-ana",
      userId: "user-ana"
    });
    expect(pedro).toEqual({
      label: "pedro",
      requestId: "req-pedro",
      userId: "user-pedro"
    });
  });

  it("2. El contexto se conserva al emitir eventos con EventEmitter2 (ej. task.created)", async () => {
    const emitter = new EventEmitter2({ wildcard: true });
    let capturedRequestId: string | undefined;

    const listenerFinished = new Promise<void>((resolve) => {
      emitter.on("task.created", () => {
        setTimeout(() => {
          capturedRequestId = getRequestContext()?.requestId;
          resolve();
        }, 5);
      });
    });

    runWithRequestContext({ requestId: "req-evento-777" }, () => {
      emitter.emit("task.created", { id: "1" });
    });

    await listenerFinished;
    expect(capturedRequestId).toBe("req-evento-777");
  });

  it("3. RequestContextMiddleware acepta X-Request-Id válido y rechaza valores inseguros", () => {
    const middleware = new RequestContextMiddleware();

    // Caso A: Cabecera limpia -> la conserva
    const resClean = { setHeader: jest.fn() };
    let contextInsideClean: string | undefined;
    middleware.use(
      { headers: { "x-request-id": "trace-abc_123" } } as unknown as Request,
      resClean as unknown as Response,
      (() => {
        contextInsideClean = getRequestContext()?.requestId;
      }) as NextFunction
    );

    expect(contextInsideClean).toBe("trace-abc_123");
    expect(resClean.setHeader).toHaveBeenCalledWith(
      "X-Request-Id",
      "trace-abc_123"
    );

    // Caso B: Cabecera maliciosa -> genera UUID nuevo
    const resMalicious = { setHeader: jest.fn() };
    let contextInsideMalicious: string | undefined;
    middleware.use(
      {
        headers: { "x-request-id": "bad\ninjection spaces!" }
      } as unknown as Request,
      resMalicious as unknown as Response,
      (() => {
        contextInsideMalicious = getRequestContext()?.requestId;
      }) as NextFunction
    );

    expect(contextInsideMalicious).not.toBe("bad\ninjection spaces!");
    expect(contextInsideMalicious).toMatch(/^[0-9a-f-]{36}$/i);
  });
});
