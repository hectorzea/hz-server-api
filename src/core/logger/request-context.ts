import { AsyncLocalStorage } from "node:async_hooks";
import axios, { AxiosInstance } from "axios";

export interface RequestContextData {
  requestId: string;
  userId?: string;
}

const storage = new AsyncLocalStorage<RequestContextData>();

export function runWithRequestContext<T>(
  data: RequestContextData,
  callback: () => T
): T {
  return storage.run(data, callback);
}

export function getRequestContext(): RequestContextData | undefined {
  return storage.getStore();
}

export function setRequestUserId(userId: string): void {
  const store = storage.getStore();
  if (store) {
    store.userId = userId;
  }
}

/**
 * Envuelve callbacks de eventos externos (como res.on("finish"))
 * para que conserven la mochila de esta petición cuando se disparen después.
 */
export function bindCurrentRequestContext<T extends (...args: any[]) => any>(
  fn: T
): T {
  return AsyncLocalStorage.bind(fn);
}

export function attachRequestIdToAxios(client: AxiosInstance = axios): void {
  client.interceptors.request.use((config) => {
    const requestId = getRequestContext()?.requestId;
    if (requestId && !config.headers.has("X-Request-Id")) {
      config.headers.set("X-Request-Id", requestId);
    }
    return config;
  });
}
