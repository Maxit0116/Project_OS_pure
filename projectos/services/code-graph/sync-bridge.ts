import {
  MessageChannel,
  Worker,
  receiveMessageOnPort,
  type MessagePort,
} from "node:worker_threads";

export interface SyncBridgeOptions {
  workerPath: string;
  command: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
}

interface BridgeResponse {
  ok: boolean;
  result?: unknown;
  error?: string;
  code?: string;
}

/**
 * Synchronous JSON-RPC over a worker that owns the sidecar process.
 * lookupSymbols and retrieval stay sync; the Electron main thread never loads node:sqlite.
 */
export class CodeGraphSyncBridge {
  private readonly lock: Int32Array;
  private readonly worker: Worker;
  private readonly port: MessagePort;
  private seq = 0;
  private closed = false;
  ready = false;
  lastError: string | null = null;

  constructor(options: SyncBridgeOptions) {
    const sab = new SharedArrayBuffer(4);
    this.lock = new Int32Array(sab);
    this.worker = new Worker(options.workerPath, {
      workerData: {
        sab,
        command: options.command,
        args: options.args,
        cwd: options.cwd,
        env: options.env,
      },
    });
    const channel = new MessageChannel();
    this.port = channel.port1;
    this.worker.postMessage({ type: "port", port: channel.port2 }, [channel.port2]);
    this.worker.on("error", (error) => {
      this.lastError = error instanceof Error ? error.message : String(error);
      this.ready = false;
    });
    this.worker.on("exit", () => {
      this.ready = false;
      this.closed = true;
    });
  }

  start(timeoutMs = 8_000): boolean {
    Atomics.store(this.lock, 0, 0);
    this.port.postMessage({ type: "start" });
    const message = this.waitForMessage(timeoutMs);
    return this.applyReadyMessage(message, timeoutMs);
  }

  /** Ready handshake without blocking the main thread on Atomics.wait (open path). */
  startAsync(timeoutMs = 8_000): Promise<boolean> {
    Atomics.store(this.lock, 0, 0);
    this.port.postMessage({ type: "start" });
    return new Promise((resolve) => {
      const deadline = Date.now() + timeoutMs;
      const onMessage = (message: Record<string, unknown>) => {
        cleanup();
        resolve(this.applyReadyMessage(message, timeoutMs));
      };
      const onTimeout = () => {
        cleanup();
        this.lastError = "sidecar failed to start";
        this.ready = false;
        resolve(false);
      };
      let timer: ReturnType<typeof setTimeout> | undefined = setTimeout(
        onTimeout,
        Math.max(1, deadline - Date.now()),
      );
      const cleanup = () => {
        this.port.off("message", onMessage);
        if (timer !== undefined) {
          clearTimeout(timer);
          timer = undefined;
        }
        Atomics.store(this.lock, 0, 0);
      };
      // Event-based receive requires start(); remove listener before sync call() path.
      this.port.on("message", onMessage);
      this.port.start();
    });
  }

  private applyReadyMessage(
    message: Record<string, unknown> | null,
    _timeoutMs: number,
  ): boolean {
    if (!message || message.type !== "ready" || message.ok === false) {
      this.lastError =
        (message && "error" in message && typeof message.error === "string"
          ? message.error
          : null) ?? "sidecar failed to start";
      this.ready = false;
      return false;
    }
    this.ready = true;
    this.lastError = null;
    return true;
  }

  call(method: string, params: Record<string, unknown> = {}, timeoutMs = 2_000): BridgeResponse {
    if (this.closed || !this.ready) {
      return { ok: false, error: this.lastError ?? "sidecar is not ready" };
    }
    const seq = ++this.seq;
    Atomics.store(this.lock, 0, 0);
    this.port.postMessage({ type: "call", seq, method, params });
    const message = this.waitForMessage(timeoutMs);
    if (!message || message.type !== "result" || message.seq !== seq) {
      return { ok: false, error: "sidecar query timed out" };
    }
    const response = message.response as BridgeResponse | undefined;
    if (!response) return { ok: false, error: "sidecar returned an empty response" };
    return response;
  }

  stop(timeoutMs = 2_000): void {
    if (this.closed) return;
    Atomics.store(this.lock, 0, 0);
    try {
      this.port.postMessage({ type: "stop" });
      this.waitForMessage(timeoutMs);
    } catch {
      /* shutting down */
    }
    this.closed = true;
    this.ready = false;
    void this.worker.terminate();
  }

  private waitForMessage(timeoutMs: number): Record<string, unknown> | null {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const remaining = Math.max(1, deadline - Date.now());
      const status = Atomics.wait(this.lock, 0, 0, remaining);
      const received = receiveMessageOnPort(this.port);
      if (received) return received.message as Record<string, unknown>;
      if (status === "timed-out") return null;
      Atomics.store(this.lock, 0, 0);
    }
    return null;
  }
}
