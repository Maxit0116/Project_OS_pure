/**
 * Background Loops schedule runner — multi-loop fire, startup catch-up,
 * idempotent re-fire, and LocalApi timer cleanup.
 */
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import type { LoopSpec } from "../contracts/loop-graph.js";
import {
  approveLoopSpec,
  createLoopGraph,
  getLoopGraph,
  upsertLoopGraph,
} from "./loop-graph-service.js";
import {
  fireDueLoopSchedules,
  fireDueLoopSchedulesForWorkspace,
} from "./loop-schedule-service.js";
import { ProjectOSLocalApi } from "./project-os-local-api.js";

const sampleWorkspaceRoot = resolve("..", "sample-graph-saas");

function scheduleSpec(version: string): LoopSpec {
  return {
    version,
    graphRevision: 1,
    goal: "Scheduled",
    acceptance: [],
    retryPolicy: { onFailure: "retry", maxAutoRetries: 1 },
    stopPolicy: { maxRounds: 2 },
    permissions: [],
    openQuestions: [],
    createdAt: "2026-11-10T00:00:00.000Z",
    nodes: [
      {
        id: "n_sched",
        role: "implement",
        type: "logic",
        logicKind: "schedule",
        scheduleMode: "delay",
        waitMs: 1_000,
        goal: "Wait then run",
        constraints: [],
        inputs: [],
        outputs: [],
        acceptance: [],
      },
      {
        id: "n_agent",
        role: "implement",
        type: "agent",
        agentRole: "coder",
        goal: "Do work",
        constraints: [],
        inputs: [],
        outputs: [],
        acceptance: [],
      },
    ],
    edges: [{ id: "e1", from: "n_sched", to: "n_agent", kind: "depends" }],
  };
}

function seedArmedSchedule(
  workspaceRoot: string,
  projectId: string,
  title: string,
  fireAt: string,
  scheduleId: string,
) {
  mkdirSync(join(workspaceRoot, "src"), { recursive: true });
  writeFileSync(join(workspaceRoot, "src/a.ts"), "export const a = 1\n");
  let doc = createLoopGraph(workspaceRoot, projectId, title);
  // Preflight validates draft Intent nodes (not only approved Spec) — keep waitMs
  // on the draft schedule node so LocalApi requirePreflight starts succeed.
  doc = upsertLoopGraph(workspaceRoot, {
    ...doc,
    draft: {
      revision: Math.max(1, doc.draft.revision),
      graphPrompt: "Scheduled",
      nodes: [
        {
          id: "n_sched",
          title: "Wait then run",
          prompt: "schedule",
          type: "logic",
          logicKind: "schedule",
          scheduleMode: "delay",
          waitMs: 1_000,
          position: { x: 0, y: 0 },
        },
        {
          id: "n_agent",
          title: "Do work",
          prompt: "do",
          type: "agent",
          agentRole: "coder",
          position: { x: 200, y: 0 },
        },
      ],
      edges: [{ id: "e1", source: "n_sched", target: "n_agent" }],
    },
  });
  doc = approveLoopSpec(workspaceRoot, doc.id, scheduleSpec(`spec_${scheduleId}`));
  doc = upsertLoopGraph(workspaceRoot, {
    ...doc,
    armedSchedules: [
      {
        id: scheduleId,
        nodeId: "n_sched",
        fireAt,
        mode: "delay",
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    ],
  });
  return doc;
}

describe("fireDueLoopSchedulesForWorkspace", () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("fires due schedules across multiple loops without UI", () => {
    const root = mkdtempSync(join(tmpdir(), "loop-sched-multi-"));
    roots.push(root);
    const past = "2020-01-01T00:00:00.000Z";
    // Omit projectId so unit helpers skip production RunBinding/preflight gate.
    const a = seedArmedSchedule(root, "proj", "Loop A", past, "sch_a");
    const b = seedArmedSchedule(root, "proj", "Loop B", past, "sch_b");

    const result = fireDueLoopSchedulesForWorkspace(root);

    expect(result.firedCount).toBe(2);
    expect(result.firedByLoopId[a.id]).toEqual(["sch_a"]);
    expect(result.firedByLoopId[b.id]).toEqual(["sch_b"]);
    expect(getLoopGraph(root, a.id)?.armedSchedules ?? []).toHaveLength(0);
    expect(getLoopGraph(root, b.id)?.armedSchedules ?? []).toHaveLength(0);
    expect(getLoopGraph(root, a.id)?.instances.length).toBeGreaterThan(0);
    expect(getLoopGraph(root, b.id)?.instances.length).toBeGreaterThan(0);
  });

  it("catch-up fires missed due schedules; second tick is idempotent", () => {
    const root = mkdtempSync(join(tmpdir(), "loop-sched-catchup-"));
    roots.push(root);
    const past = "2020-06-01T00:00:00.000Z";
    const doc = seedArmedSchedule(root, "proj", "Catchup", past, "sch_missed");

    const first = fireDueLoopSchedulesForWorkspace(root);
    expect(first.firedCount).toBe(1);
    expect(first.firedByLoopId[doc.id]).toEqual(["sch_missed"]);

    const instancesAfterFirst = getLoopGraph(root, doc.id)?.instances.length ?? 0;
    const second = fireDueLoopSchedulesForWorkspace(root);
    expect(second.firedCount).toBe(0);
    expect(getLoopGraph(root, doc.id)?.instances.length).toBe(instancesAfterFirst);

    // Re-arm same schedule id — event idempotency prevents a second instance.
    upsertLoopGraph(root, {
      ...getLoopGraph(root, doc.id)!,
      armedSchedules: [
        {
          id: "sch_missed",
          nodeId: "n_sched",
          fireAt: past,
          mode: "delay",
          createdAt: "2020-06-01T00:00:00.000Z",
        },
      ],
    });
    const third = fireDueLoopSchedules(root, doc.id);
    expect(third.fired).toEqual(["sch_missed"]);
    expect(getLoopGraph(root, doc.id)?.instances.length).toBe(instancesAfterFirst);
  });
});

describe("LocalApi loop schedule runner lifecycle", () => {
  const roots: string[] = [];

  afterEach(() => {
    for (const root of roots.splice(0)) {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("fires due schedules via LocalApi workspace tick and disposes timers cleanly", async () => {
    const sample = mkdtempSync(join(tmpdir(), "loop-sched-api-"));
    roots.push(sample);
    cpSync(sampleWorkspaceRoot, sample, { recursive: true });
    mkdirSync(join(sample, "src"), { recursive: true });
    writeFileSync(join(sample, "src/a.ts"), "export const a = 1\n");

    const api = new ProjectOSLocalApi({ sampleWorkspaceRoot: sample });
    const project = await api.openSampleWorkspace();
    const workspaceRoot = (
      api as unknown as {
        requireLoadedWorkspace: (id: string) => { workspaceRoot: string };
      }
    ).requireLoadedWorkspace(project.projectId).workspaceRoot;

    const past = "2020-01-01T00:00:00.000Z";
    const doc = seedArmedSchedule(
      workspaceRoot,
      project.projectId,
      "API sched",
      past,
      "sch_api",
    );

    const result = await api.fireDueLoopSchedulesForWorkspace(project.projectId);
    expect(result.firedCount).toBeGreaterThanOrEqual(1);
    expect(result.firedByLoopId[doc.id]).toContain("sch_api");
    expect(getLoopGraph(workspaceRoot, doc.id)?.armedSchedules ?? []).toHaveLength(
      0,
    );

    const dispose = api.startLoopScheduleRunnerForTests(project.projectId, {
      intervalMs: 60_000,
    });
    const timers = (
      api as unknown as {
        loopScheduleTimersByProjectId: Map<string, ReturnType<typeof setInterval>>;
      }
    ).loopScheduleTimersByProjectId;
    expect(timers.has(project.projectId)).toBe(true);
    dispose();
    expect(timers.has(project.projectId)).toBe(false);

    // Reopen clears prior runner via clearProjectExecutionState.
    const dispose2 = api.startLoopScheduleRunnerForTests(project.projectId, {
      intervalMs: 60_000,
    });
    expect(timers.has(project.projectId)).toBe(true);
    await api.openSampleWorkspace();
    expect(timers.has(project.projectId)).toBe(false);
    dispose2();
  });
});
