/**
 * LocalApi startup/reopen auto-settle product path — summary payload only.
 * Loopback; no live webhook / OAuth / SaaS push.
 */
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ProjectOSLocalApi } from "./project-os-local-api.js";

const sampleWorkspaceRoot = resolve("..", "sample-graph-saas");

describe("LocalApi recoverAndSettleLoopOfflineQueue", () => {
  const roots: string[] = [];
  const prevAllow = process.env.PROJECTOS_ALLOW_LOOP_EXECUTION_LOOPBACK;

  const prevAutoSettle = process.env.PROJECTOS_LOOP_OFFLINE_AUTO_SETTLE;

  beforeEach(() => {
    process.env.PROJECTOS_ALLOW_LOOP_EXECUTION_LOOPBACK = "1";
    // Opt into deferred openWorkspace auto-settle under Vitest.
    process.env.PROJECTOS_LOOP_OFFLINE_AUTO_SETTLE = "1";
  });

  afterEach(() => {
    for (const root of roots.splice(0)) {
      rmSync(root, { recursive: true, force: true });
    }
    if (prevAllow === undefined) {
      delete process.env.PROJECTOS_ALLOW_LOOP_EXECUTION_LOOPBACK;
    } else {
      process.env.PROJECTOS_ALLOW_LOOP_EXECUTION_LOOPBACK = prevAllow;
    }
    if (prevAutoSettle === undefined) {
      delete process.env.PROJECTOS_LOOP_OFFLINE_AUTO_SETTLE;
    } else {
      process.env.PROJECTOS_LOOP_OFFLINE_AUTO_SETTLE = prevAutoSettle;
    }
  });

  function openApi() {
    const sample = mkdtempSync(join(tmpdir(), "loop-auto-settle-api-"));
    roots.push(sample);
    cpSync(sampleWorkspaceRoot, sample, { recursive: true });
    mkdirSync(join(sample, "src"), { recursive: true });
    writeFileSync(join(sample, "src/a.ts"), "export const a = 1\n");
    return new ProjectOSLocalApi({ sampleWorkspaceRoot: sample });
  }

  async function awaitStartupAutoSettle(api: ProjectOSLocalApi, projectId: string) {
    for (let i = 0; i < 80; i += 1) {
      const last = await api.getLastLoopOfflineAutoSettleSummary(projectId);
      if (last?.trigger === "startup" || last?.trigger === "reopen") return last;
      await new Promise<void>((resolve) => setTimeout(resolve, 15));
    }
    throw new Error("timed out waiting for startup/reopen auto-settle summary");
  }

  it("openWorkspace schedules auto-settle; manual recover returns summary", async () => {
    const api = openApi();
    const project = await api.openSampleWorkspace();
    // Deferred startup settle is async (dynamic import) — wait until it stores
    // a summary so it cannot race-drain events we enqueue next.
    const startup = await awaitStartupAutoSettle(api, project.projectId);
    expect(startup.silentSuccess).toBe(true);

    let doc = await api.createLoopGraph(project.projectId);
    doc = await api.upsertLoopGraph(project.projectId, {
      ...doc,
      title: "Auto settle",
      draft: {
        revision: 1,
        graphPrompt: "eq",
        nodes: [
          {
            id: "n_impl",
            title: "Implement",
            prompt: "do",
            type: "agent",
            agentRole: "coder",
            position: { x: 0, y: 0 },
            timeoutMs: 60_000,
          },
        ],
        edges: [],
      },
    });
    const compiled = await api.compileLoopGraph(project.projectId, doc.id);
    doc = await api.approveLoopSpec(project.projectId, doc.id, {
      ...compiled.specDraft,
      version: "spec_auto_1",
      createdAt: new Date().toISOString(),
    });

    await api.enqueueOfflineLoopEvent(project.projectId, doc.id, {
      eventId: "ev_auto_1",
      eventType: "verification.failed",
      payload: { reason: "flake" },
    });

    const summary = await api.recoverAndSettleLoopOfflineQueue(
      project.projectId,
      { trigger: "manual", maxEvents: 10 },
    );
    expect(summary.settledCount + summary.failedOrConflictCount).toBeGreaterThanOrEqual(
      1,
    );
    expect(summary).toMatchObject({
      settledCount: expect.any(Number),
      pendingCount: expect.any(Number),
      failedOrConflictCount: expect.any(Number),
      items: expect.any(Array),
      silentSuccess: expect.any(Boolean),
      trigger: "manual",
    });

    const last = await api.getLastLoopOfflineAutoSettleSummary(project.projectId);
    expect(last?.completedAt).toBe(summary.completedAt);
    expect(last?.items.length).toBe(summary.items.length);
  });

  it("reopen path keeps manual drain/settle available after auto-settle", async () => {
    const api = openApi();
    const project = await api.openSampleWorkspace();
    // Empty queue → silent success summary shape.
    const empty = await api.recoverAndSettleLoopOfflineQueue(project.projectId, {
      trigger: "reopen",
    });
    expect(empty.settledCount).toBe(0);
    expect(empty.pendingCount).toBe(0);
    expect(empty.failedOrConflictCount).toBe(0);
    expect(empty.silentSuccess).toBe(true);
    // Manual list/drain still work (backward compatible).
    const listed = await api.listOfflineLoopEventQueue(project.projectId);
    expect(Array.isArray(listed)).toBe(true);
    const drained = await api.drainOfflineLoopEventQueue(project.projectId, {
      max: 5,
    });
    expect(drained).toMatchObject({
      drained: expect.any(Number),
      failed: expect.any(Number),
      queuedRemaining: expect.any(Number),
    });
  });
});
