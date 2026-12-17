import { describe, expect, it } from "vitest";

import { DelegateLiveWaitRegistry } from "./delegate-live-wait.js";

describe("delegate live wait registry", () => {
  it("tracks child name, status, decision, and elapsed time for in-run waiting", () => {
    const registry = new DelegateLiveWaitRegistry();
    const started = registry.begin("run_parent", "run_root", [
      { taskId: "task_a", runId: "run_a", name: "Login page" },
      { taskId: "task_b", runId: "run_b", name: "Auth helper" },
    ]);
    expect(started.waitingCount).toBe(2);
    expect(started.children.map((child) => child.status)).toEqual(["queued", "queued"]);

    registry.update("run_parent", "task_a", { status: "running" });
    registry.update("run_parent", "task_a", {
      status: "waiting",
      decisionId: "decision_live",
      name: "Login page (waiting)",
    });
    registry.update("run_parent", "task_b", { status: "completed" });

    const snap = registry.snapshot("run_parent", Date.parse(started.updatedAt) + 5_000)!;
    expect(snap.waitingCount).toBe(1);
    const waiting = snap.children.find((child) => child.taskId === "task_a");
    expect(waiting).toMatchObject({
      status: "waiting",
      decisionId: "decision_live",
      name: "Login page (waiting)",
    });
    expect(waiting?.elapsedMs).toBeGreaterThanOrEqual(5_000);
    expect(snap.children.find((child) => child.taskId === "task_b")?.status).toBe("completed");

    registry.clear("run_parent");
    expect(registry.snapshot("run_parent")).toBeNull();
  });
});
