/**
 * Offline queue auto-replay & settle — summary payload + bounded retries.
 * No live webhook / OAuth.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { enqueueOfflineLoopEvent } from "./loop-event-offline-queue.js";
import {
  formatLoopOfflineAutoSettleBanner,
  recoverAndSettleLoopOfflineQueue,
} from "./loop-offline-queue-auto-settle.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
});

describe("loop offline queue auto-settle", () => {
  it("drains queued events and returns silentSuccess summary", async () => {
    const root = mkdtempSync(join(tmpdir(), "loop-auto-settle-"));
    roots.push(root);
    enqueueOfflineLoopEvent(root, {
      loopId: "loop_1",
      eventId: "ev_1",
      eventType: "verification.failed",
    });

    const summary = await recoverAndSettleLoopOfflineQueue({
      workspaceRoot: root,
      trigger: "startup",
      attemptConnectorSettle: false,
      listLoopIds: () => [],
      listPendingConnectorOps: () => [],
      settleConnectorOp: async () => ({ ok: true, message: "ok" }),
      startFromEvent: () => ({ instanceId: "inst_1" }),
    });

    expect(summary.settledCount).toBe(1);
    expect(summary.pendingCount).toBe(0);
    expect(summary.failedOrConflictCount).toBe(0);
    expect(summary.silentSuccess).toBe(true);
    expect(summary.trigger).toBe("startup");
    expect(formatLoopOfflineAutoSettleBanner(summary)).toBeNull();
    expect(summary.items[0]?.id).toBe("event:verification.failed:ev_1");
  });

  it("surfaces failed drains as failedOrConflict with retryable item", async () => {
    const root = mkdtempSync(join(tmpdir(), "loop-auto-settle-fail-"));
    roots.push(root);
    enqueueOfflineLoopEvent(root, {
      loopId: "loop_1",
      eventId: "ev_fail",
      eventType: "github.issue_opened",
    });

    const summary = await recoverAndSettleLoopOfflineQueue({
      workspaceRoot: root,
      trigger: "reopen",
      attemptConnectorSettle: false,
      maxEventDrainPasses: 2,
      listLoopIds: () => [],
      listPendingConnectorOps: () => [],
      settleConnectorOp: async () => ({ ok: true, message: "ok" }),
      startFromEvent: () => {
        throw new Error("preflight_blocked");
      },
    });

    expect(summary.settledCount).toBe(0);
    expect(summary.failedOrConflictCount).toBe(1);
    expect(summary.silentSuccess).toBe(false);
    expect(summary.items[0]?.status).toBe("failed");
    expect(summary.items[0]?.retryable).toBe(true);
    expect(summary.items[0]?.message).toMatch(/preflight_blocked/);
    expect(formatLoopOfflineAutoSettleBanner(summary)).toBe(
      "0 settled, 0 pending, 1 failed/conflict",
    );
  });

  it("dedupes across recover — second pass does not double-settle", async () => {
    const root = mkdtempSync(join(tmpdir(), "loop-auto-settle-dedupe-"));
    roots.push(root);
    enqueueOfflineLoopEvent(root, {
      loopId: "loop_1",
      eventId: "ev_once",
      eventType: "timer.fired",
    });
    let starts = 0;
    const startFromEvent = () => {
      starts += 1;
      return { instanceId: `inst_${starts}` };
    };
    const deps = {
      workspaceRoot: root,
      attemptConnectorSettle: false as const,
      listLoopIds: () => [] as string[],
      listPendingConnectorOps: () => [],
      settleConnectorOp: async () => ({ ok: true, message: "ok" }),
      startFromEvent,
    };
    const first = await recoverAndSettleLoopOfflineQueue({
      ...deps,
      trigger: "startup",
    });
    const second = await recoverAndSettleLoopOfflineQueue({
      ...deps,
      trigger: "reopen",
    });
    expect(first.settledCount).toBe(1);
    expect(starts).toBe(1);
    expect(second.settledCount).toBe(0);
    expect(second.silentSuccess).toBe(true);
    expect(starts).toBe(1);
  });

  it("lists connector ops as pending when settle is skipped; settles when enabled", async () => {
    const root = mkdtempSync(join(tmpdir(), "loop-auto-settle-conn-"));
    roots.push(root);

    const skipped = await recoverAndSettleLoopOfflineQueue({
      workspaceRoot: root,
      trigger: "manual",
      attemptConnectorSettle: false,
      listLoopIds: () => ["loop_a"],
      listPendingConnectorOps: () => [
        {
          instanceId: "inst_a",
          nodeId: "n_1",
          vendorId: "gmail",
          capabilityId: "messages_search",
        },
      ],
      settleConnectorOp: async () => ({ ok: true, message: "ok" }),
      startFromEvent: () => ({}),
    });
    expect(skipped.pendingCount).toBe(1);
    expect(skipped.silentSuccess).toBe(false);
    expect(formatLoopOfflineAutoSettleBanner(skipped)).toBe(
      "0 settled, 1 pending",
    );

    const settled = await recoverAndSettleLoopOfflineQueue({
      workspaceRoot: root,
      trigger: "manual",
      attemptConnectorSettle: true,
      listLoopIds: () => ["loop_a"],
      listPendingConnectorOps: () => [
        {
          instanceId: "inst_a",
          nodeId: "n_1",
          vendorId: "gmail",
          capabilityId: "messages_search",
        },
      ],
      settleConnectorOp: async () => ({ ok: true, message: "ok" }),
      startFromEvent: () => ({}),
    });
    expect(settled.settledCount).toBe(1);
    expect(settled.pendingCount).toBe(0);
    expect(settled.silentSuccess).toBe(true);
  });

  it("marks connector conflicts separately from retryable pending", async () => {
    const root = mkdtempSync(join(tmpdir(), "loop-auto-settle-conflict-"));
    roots.push(root);
    const summary = await recoverAndSettleLoopOfflineQueue({
      workspaceRoot: root,
      attemptConnectorSettle: true,
      listLoopIds: () => ["loop_a"],
      listPendingConnectorOps: () => [
        {
          instanceId: "inst_c",
          nodeId: "n_c",
          vendorId: "slack",
          capabilityId: "chat_postMessage",
        },
      ],
      settleConnectorOp: async () => ({
        ok: false,
        message: "approval drifted",
        code: "approval_drift",
        conflict: true,
        retryable: false,
      }),
      startFromEvent: () => ({}),
    });
    expect(summary.failedOrConflictCount).toBe(1);
    expect(summary.items[0]?.status).toBe("conflict");
    expect(summary.items[0]?.retryable).toBe(false);
  });
});
