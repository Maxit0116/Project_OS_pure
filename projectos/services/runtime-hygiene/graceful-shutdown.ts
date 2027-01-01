/**
 * GracefulShutdown — idempotent SIGINT / SIGTERM coordinator with a timeout
 * guard. Runs registered cleanup hooks in reverse registration order
 * (e.g. SQLite wal_checkpoint(TRUNCATE), mark runs interrupted, process cleanup).
 */

export type ShutdownHook = {
  name: string;
  run: () => void | Promise<void>;
};

export type GracefulShutdownOptions = {
  /** Max time to wait for hooks before forcing completion. Default 5_000ms. */
  timeoutMs?: number;
  /** Signals to listen for. Default SIGINT + SIGTERM. */
  signals?: readonly NodeJS.Signals[];
  /** Injected process (tests). */
  processRef?: Pick<NodeJS.Process, "on" | "off" | "kill" | "pid">;
  /** Called when shutdown finishes or times out (tests inject instead of exit). */
  onComplete?: (result: ShutdownResult) => void;
  /** Injected sleeper / timer helpers. */
  setTimeoutFn?: typeof setTimeout;
  clearTimeoutFn?: typeof clearTimeout;
};

export type ShutdownResult = {
  reason: string;
  completedHooks: string[];
  timedOut: boolean;
  alreadyShuttingDown: boolean;
  errors: Array<{ hook: string; message: string }>;
};

type InternalHook = ShutdownHook & { id: number };

const DEFAULT_SIGNALS: readonly NodeJS.Signals[] = ["SIGINT", "SIGTERM"];

export class GracefulShutdown {
  private readonly hooks: InternalHook[] = [];
  private readonly timeoutMs: number;
  private readonly signals: readonly NodeJS.Signals[];
  private readonly processRef: Pick<NodeJS.Process, "on" | "off" | "kill" | "pid">;
  private readonly onComplete: ((result: ShutdownResult) => void) | undefined;
  private readonly setTimeoutFn: typeof setTimeout;
  private readonly clearTimeoutFn: typeof clearTimeout;

  private nextId = 1;
  private installed = false;
  private shuttingDown = false;
  private inFlight: Promise<ShutdownResult> | null = null;
  private readonly signalHandler: () => void;

  constructor(options: GracefulShutdownOptions = {}) {
    this.timeoutMs = Math.max(1, options.timeoutMs ?? 5_000);
    this.signals = options.signals ?? DEFAULT_SIGNALS;
    this.processRef = options.processRef ?? process;
    this.onComplete = options.onComplete;
    this.setTimeoutFn = options.setTimeoutFn ?? setTimeout;
    this.clearTimeoutFn = options.clearTimeoutFn ?? clearTimeout;
    this.signalHandler = () => {
      void this.shutdown("signal");
    };
  }

  /** Register a cleanup hook. Returns an unregister function. */
  register(hook: ShutdownHook): () => void {
    const entry: InternalHook = { ...hook, id: this.nextId++ };
    this.hooks.push(entry);
    return () => {
      const idx = this.hooks.findIndex((h) => h.id === entry.id);
      if (idx >= 0) this.hooks.splice(idx, 1);
    };
  }

  /** Install signal listeners once. Idempotent. */
  install(): void {
    if (this.installed) return;
    this.installed = true;
    for (const signal of this.signals) {
      this.processRef.on(signal, this.signalHandler);
    }
  }

  /** Remove signal listeners. Safe to call multiple times. */
  uninstall(): void {
    if (!this.installed) return;
    this.installed = false;
    for (const signal of this.signals) {
      this.processRef.off(signal, this.signalHandler);
    }
  }

  isShuttingDown(): boolean {
    return this.shuttingDown;
  }

  /**
   * Run cleanup hooks in reverse order. Concurrent / repeated calls share the
   * same in-flight promise (idempotent).
   */
  shutdown(reason = "manual"): Promise<ShutdownResult> {
    if (this.inFlight) {
      return this.inFlight.then((result) => ({
        ...result,
        alreadyShuttingDown: true,
      }));
    }

    this.shuttingDown = true;
    this.inFlight = this.runShutdown(reason);
    return this.inFlight;
  }

  private async runShutdown(reason: string): Promise<ShutdownResult> {
    const completedHooks: string[] = [];
    const errors: Array<{ hook: string; message: string }> = [];
    let timedOut = false;

    const queue = this.hooks.slice().reverse();

    const runHooks = async (): Promise<void> => {
      for (const hook of queue) {
        try {
          await hook.run();
          completedHooks.push(hook.name);
        } catch (error) {
          errors.push({
            hook: hook.name,
            message: error instanceof Error ? error.message : String(error),
          });
        }
      }
    };

    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<"timeout">((resolve) => {
      timer = this.setTimeoutFn(() => resolve("timeout"), this.timeoutMs);
    });

    const winner = await Promise.race([
      runHooks().then(() => "done" as const),
      timeoutPromise,
    ]);

    if (timer) this.clearTimeoutFn(timer);

    if (winner === "timeout") {
      timedOut = true;
    }

    const result: ShutdownResult = {
      reason,
      completedHooks,
      timedOut,
      alreadyShuttingDown: false,
      errors,
    };

    this.uninstall();
    this.onComplete?.(result);
    return result;
  }
}

/** Create, install, and return a process-wide coordinator. */
export function installGracefulShutdown(
  options: GracefulShutdownOptions = {},
): GracefulShutdown {
  const coordinator = new GracefulShutdown(options);
  coordinator.install();
  return coordinator;
}
