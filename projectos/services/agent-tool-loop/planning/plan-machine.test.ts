import { describe, expect, it } from "vitest";

import {
  PlanExecuteReplanMachine,
  computePlanProgress,
  getNextRunnableSubtasks,
} from "./plan-machine.js";
import { createPlanningTools } from "./plan-tools.js";
import type { PlanEvent, ReplanPatch } from "./types.js";

function seedMachine(events?: PlanEvent[]): PlanExecuteReplanMachine {
  const machine = new PlanExecuteReplanMachine({
    idFactory: () => "plan_test",
    ...(events ? { onEvent: (e: PlanEvent) => events.push(e) } : {}),
  });
  machine.createPlan({
    goal: "Ship multi-file feature with tests",
    constraints: ["do not touch desktop/", "keep public API stable"],
    now: "2026-12-30T00:00:00.000Z",
    subtasks: [
      {
        id: "explore",
        title: "Explore codebase",
        acceptanceCriteria: ["Identify touch points"],
      },
      {
        id: "implement_core",
        title: "Implement core logic",
        dependsOn: ["explore"],
        acceptanceCriteria: ["Core module compiles"],
      },
      {
        id: "implement_ui",
        title: "Wire UI hooks",
        dependsOn: ["explore"],
        acceptanceCriteria: ["UI calls new API"],
      },
      {
        id: "tests",
        title: "Add and pass tests",
        dependsOn: ["implement_core", "implement_ui"],
        acceptanceCriteria: ["vitest green"],
      },
      {
        id: "docs",
        title: "Update docs",
        dependsOn: ["tests"],
        acceptanceCriteria: ["README mentions feature"],
      },
    ],
  });
  return machine;
}

describe("PlanExecuteReplanMachine DAG", () => {
  it("resolves runnable subtasks from dependsOn edges", () => {
    const machine = seedMachine();
    const plan = machine.getPlan()!;
    expect(getNextRunnableSubtasks(plan).map((s) => s.id)).toEqual([
      "explore",
    ]);

    machine.updatePlanStep({
      subtaskId: "explore",
      status: "completed",
      note: "mapped modules",
      now: "2026-12-30T00:01:00.000Z",
    });

    expect(machine.getNextRunnable().map((s) => s.id).sort()).toEqual([
      "implement_core",
      "implement_ui",
    ]);

    machine.updatePlanStep({
      subtaskId: "implement_core",
      status: "completed",
    });
    // UI still pending — tests not runnable yet
    expect(machine.getNextRunnable().map((s) => s.id)).toEqual([
      "implement_ui",
    ]);

    machine.updatePlanStep({
      subtaskId: "implement_ui",
      status: "completed",
    });
    expect(machine.getNextRunnable().map((s) => s.id)).toEqual(["tests"]);
  });

  it("tracks progress percentages across the DAG", () => {
    const machine = seedMachine();
    machine.updatePlanStep({ subtaskId: "explore", status: "completed" });
    machine.updatePlanStep({
      subtaskId: "implement_core",
      status: "completed",
    });
    const progress = computePlanProgress(machine.getPlan()!);
    expect(progress.completed).toBe(2);
    expect(progress.pending).toBe(3);
    expect(progress.percentComplete).toBe(40);
    expect(progress.isComplete).toBe(false);
  });

  it("triggers replan after 2 consecutive failures and preserves completed work", () => {
    const events: PlanEvent[] = [];
    const machine = seedMachine(events);

    machine.updatePlanStep({ subtaskId: "explore", status: "completed" });
    machine.updatePlanStep({
      subtaskId: "implement_core",
      status: "in_progress",
    });
    machine.updatePlanStep({
      subtaskId: "implement_core",
      status: "failed",
      note: "type error",
    });
    expect(machine.shouldReplan().should).toBe(false);

    machine.updatePlanStep({
      subtaskId: "implement_core",
      status: "in_progress",
    });
    machine.updatePlanStep({
      subtaskId: "implement_core",
      status: "failed",
      note: "still broken",
    });

    const check = machine.shouldReplan();
    expect(check.should).toBe(true);
    expect(check.reason).toBe("consecutive_failures");

    const prompt = machine.buildReplanPrompt("consecutive_failures");
    expect(prompt.completedSubtasks.map((s) => s.id)).toEqual(["explore"]);
    expect(prompt.suggestedOps.length).toBeGreaterThan(0);
    expect(prompt.failedSubtask?.id).toBe("implement_core");

    const patch: ReplanPatch = {
      reason: "Split core implementation after repeated type errors",
      ops: [
        {
          op: "split",
          subtaskId: "implement_core",
          parts: [
            {
              id: "implement_types",
              title: "Fix types first",
              acceptanceCriteria: ["types compile"],
              dependsOn: ["explore"],
            },
            {
              id: "implement_logic",
              title: "Implement logic on fixed types",
              acceptanceCriteria: ["core module compiles"],
              dependsOn: ["implement_types"],
            },
          ],
        },
        {
          op: "update",
          subtaskId: "tests",
          dependsOn: ["implement_logic", "implement_ui"],
        },
      ],
    };

    const plan = machine.applyReplan(patch, "2026-12-30T00:10:00.000Z");
    expect(plan.version).toBe(2);
    expect(plan.subtasks.find((s) => s.id === "explore")?.status).toBe(
      "completed",
    );
    expect(plan.subtasks.some((s) => s.id === "implement_core")).toBe(false);
    expect(plan.subtasks.map((s) => s.id)).toContain("implement_types");
    expect(plan.subtasks.map((s) => s.id)).toContain("implement_logic");
    expect(
      plan.subtasks.find((s) => s.id === "tests")?.dependsOn.sort(),
    ).toEqual(["implement_logic", "implement_ui"]);

    // Completed explore still gates the new parts
    expect(machine.getNextRunnable().map((s) => s.id)).toEqual([
      "implement_types",
      "implement_ui",
    ]);

    expect(events.some((e) => e.kind === "replan_triggered")).toBe(true);
    expect(events.some((e) => e.kind === "replan_applied")).toBe(true);
    expect(events.some((e) => e.kind === "plan_progress")).toBe(true);
  });

  it("supports fallback op without losing completed ancestors", () => {
    const machine = seedMachine();
    machine.updatePlanStep({ subtaskId: "explore", status: "completed" });
    machine.updatePlanStep({
      subtaskId: "implement_ui",
      status: "failed",
      note: "1",
    });
    machine.updatePlanStep({
      subtaskId: "implement_ui",
      status: "failed",
      note: "2",
    });

    machine.applyReplan({
      reason: "UI path blocked — use CLI fallback surface",
      ops: [
        {
          op: "fallback",
          subtaskId: "implement_ui",
          fallback: {
            id: "implement_cli",
            title: "Expose CLI instead of UI",
            acceptanceCriteria: ["CLI invokes core"],
            dependsOn: ["explore"],
          },
        },
        {
          op: "update",
          subtaskId: "tests",
          dependsOn: ["implement_core", "implement_cli"],
        },
      ],
    });

    const plan = machine.getPlan()!;
    expect(plan.subtasks.find((s) => s.id === "implement_ui")?.status).toBe(
      "skipped",
    );
    expect(plan.subtasks.find((s) => s.id === "explore")?.status).toBe(
      "completed",
    );
    expect(plan.subtasks.some((s) => s.id === "implement_cli")).toBe(true);
  });

  it("refuses to demote or delete completed work during replan", () => {
    const machine = seedMachine();
    machine.updatePlanStep({ subtaskId: "explore", status: "completed" });
    expect(() =>
      machine.applyReplan({
        reason: "bad",
        ops: [{ op: "remove", subtaskId: "explore", soft: false }],
      }),
    ).toThrow(/completed/);
  });

  it("detects cycles on create", () => {
    const machine = new PlanExecuteReplanMachine();
    expect(() =>
      machine.createPlan({
        goal: "bad",
        subtasks: [
          { id: "a", title: "A", dependsOn: ["b"] },
          { id: "b", title: "B", dependsOn: ["a"] },
        ],
      }),
    ).toThrow(/Cyclic/);
  });
});

describe("createPlanningTools", () => {
  it("exposes create_plan / update_plan_step / replan tool surface", async () => {
    const machine = new PlanExecuteReplanMachine({
      idFactory: () => "plan_tools",
    });
    const tools = createPlanningTools(machine);
    expect(tools.map((t) => t.name)).toEqual([
      "create_plan",
      "update_plan_step",
      "replan",
    ]);

    const create = tools.find((t) => t.name === "create_plan")!;
    const created = await create.execute(
      {
        goal: "Build feature X",
        subtasks: [
          { id: "a", title: "A" },
          { id: "b", title: "B", dependsOn: ["a"] },
        ],
      },
      {} as never,
    );
    expect(created.ok).toBe(true);

    const update = tools.find((t) => t.name === "update_plan_step")!;
    await update.execute(
      { subtaskId: "a", status: "failed", note: "1" },
      {} as never,
    );
    const secondFail = await update.execute(
      { subtaskId: "a", status: "failed", note: "2" },
      {} as never,
    );
    expect(secondFail.ok).toBe(true);
    expect(JSON.parse(secondFail.content).shouldReplan).toBe(true);

    const replan = tools.find((t) => t.name === "replan")!;
    const applied = await replan.execute(
      {
        reason: "split a",
        ops: [
          {
            op: "fallback",
            subtaskId: "a",
            fallback: {
              id: "a2",
              title: "A retry",
              acceptanceCriteria: ["done"],
            },
          },
          { op: "update", subtaskId: "b", dependsOn: ["a2"] },
        ],
      },
      {} as never,
    );
    expect(applied.ok).toBe(true);
    const body = JSON.parse(applied.content);
    expect(body.plan.version).toBe(2);
    expect(body.runnableIds).toContain("a2");
  });
});
