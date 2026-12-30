import type { JsonRpcMessage } from "./types.ts";
import { isJsonRpcResponse } from "./types.ts";

export type RpcSessionOptions = {
  timeoutMs: number;
  send: (bytes: Uint8Array) => void;
};

type Pending = {
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
  timer: ReturnType<typeof setTimeout>;
};

export function createRpcSession(
  framer: { encode: (message: JsonRpcMessage) => Uint8Array },
  opts: RpcSessionOptions,
) {
  const pending = new Map<string | number, Pending>();
  let nextId = 1;

  function pendingCount(): number {
    return pending.size;
  }

  function handleIncoming(msg: JsonRpcMessage): void {
    if (!isJsonRpcResponse(msg)) return;
    const id = msg.id;
    if (id === null) return;
    const entry = pending.get(id);
    if (!entry) return;
    clearTimeout(entry.timer);
    pending.delete(id);
    if (msg.error) {
      entry.reject(new Error(msg.error.message));
      return;
    }
    entry.resolve(msg.result);
  }

  function request(method: string, params?: unknown): Promise<unknown> {
    const id = nextId++;
    const payload: JsonRpcMessage = {
      jsonrpc: "2.0",
      method,
      id,
      ...(params !== undefined ? { params } : {}),
    };
    opts.send(framer.encode(payload));

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`rpc timeout: ${method}`));
      }, opts.timeoutMs);
      pending.set(id, { resolve, reject, timer });
    });
  }

  return { request, handleIncoming, pendingCount };
}