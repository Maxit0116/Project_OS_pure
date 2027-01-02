import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";

import {
  GracefulShutdown,
  installGracefulShutdown,
} from "../graceful-shutdown.js";

function makeFakeProcess() {
  const ee = new EventEmitter();
  return {
    on: ee.on.bind(ee) as NodeJS.Process["on"],
    off: ee.off.bind(ee) as NodeJS.Process["off"],
    kill: vi.fn() as unknown as NodeJS.Process["kill"],
    pid: 12345,
    emit: ee.emit.bind(ee),
  };
}

describe("GracefulShutdown", () => {
  it("runs hooks in reverse registration order and is idempotent", async () => {
    const order: string[] = [];
    const fake = makeFakeProcess();
    const completed: unknown[] = [];
    const shutdown = new GracefulShutdown({
      processRef: fake,
      timeoutMs: 1_000,
      onComplete: (result) => completed.push(result),
    });
    shutdown.install();

    shutdown.register({
      name: "sqlite-wal-checkpoint",
      run: async () => {
        order.push("sqlite");
      },
    });
    shutdown.register({
      name: "mark-runs-interrupted",
      run: async () => {
        order.push("runs");
      },
    });
    shutdown.register({
      name: "process-cleanup",
      run: async () => {
        order.push("procs");
      },
    });

    const first = shutdown.shutdown("manual");
    const second = shutdown.shutdown("manual-again");
    const [a, b] = await Promise.all([first, second]);

    expect(order).toEqual(["procs", "runs", "sqlite"]);
    expect(a.alreadyShuttingDown).toBe(false);
    expect(b.alreadyShuttingDown).toBe(true);
    expect(a.completedHooks).toEqual([
      "process-cleanup",
      "mark-runs-interrupted",
      "sqlite-wal-checkpoint",
    ]);
    expect(a.timedOut).toBe(false);
    expect(completed).toHaveLength(1);
  });

  it("responds to SIGTERM and enforces the timeout guard", async () => {
    const fake = makeFakeProcess();
    let releaseHang: (() => void) | undefined;
    const hang = new Promise<void>((resolve) => {
      releaseHang = resolve;
    });

    const shutdown = installGracefulShutdown({
      processRef: fake,
      timeoutMs: 30,
      signals: ["SIGTERM"],
    });

    shutdown.register({
      name: "hang",
      run: async () => hang,
    });
    shutdown.register({
      name: "quick",
      run: async () => undefined,
    });

    fake.emit("SIGTERM");
    const result = await shutdown.shutdown("signal");
    expect(result.timedOut).toBe(true);
    expect(result.completedHooks).toContain("quick");
    // Unblock the hung hook so the race doesn't leak.
    releaseHang?.();
  });

  it("captures hook errors without aborting sibling hooks", async () => {
    const shutdown = new GracefulShutdown({ timeoutMs: 500 });
    const order: string[] = [];
    shutdown.register({
      name: "ok-late",
      run: () => {
        order.push("late");
      },
    });
    shutdown.register({
      name: "boom",
      run: () => {
        order.push("boom");
        throw new Error("hook failed");
      },
    });
    shutdown.register({
      name: "ok-early",
      run: () => {
        order.push("early");
      },
    });

    const result = await shutdown.shutdown("test");
    expect(order).toEqual(["early", "boom", "late"]);
    expect(result.errors).toEqual([
      { hook: "boom", message: "hook failed" },
    ]);
    expect(result.completedHooks).toEqual(["ok-early", "ok-late"]);
  });
});
