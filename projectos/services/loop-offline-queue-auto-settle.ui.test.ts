import { describe, expect, it } from "vitest";
import {
  formatLoopOfflineAutoSettleBanner,
  listLoopOfflineAutoSettleAttentionItems,
  skipLoopOfflineAutoSettleItem,
  type LoopOfflineAutoSettleSummary,
} from "./loop-offline-queue-auto-settle.js";

function summary(
  partial: Partial<LoopOfflineAutoSettleSummary> &
    Pick<
      LoopOfflineAutoSettleSummary,
      "settledCount" | "pendingCount" | "failedOrConflictCount" | "items"
    >,
): LoopOfflineAutoSettleSummary {
  const failedOrConflictCount = partial.failedOrConflictCount;
  const pendingCount = partial.pendingCount;
  const settledCount = partial.settledCount;
  return {
    settledCount,
    pendingCount,
    failedOrConflictCount,
    items: partial.items,
    silentSuccess:
      failedOrConflictCount === 0 &&
      pendingCount === 0 &&
      (settledCount > 0 || partial.items.length === 0),
    completedAt: "2026-11-10T00:00:00.000Z",
    trigger: "startup",
  };
}

describe("offline auto-settle UI helpers", () => {
  it("stays silent on full success", () => {
    const ok = summary({
      settledCount: 2,
      pendingCount: 0,
      failedOrConflictCount: 0,
      items: [
        {
          kind: "offline_event",
          status: "settled",
          id: "a",
          loopId: "l",
          retryable: false,
        },
        {
          kind: "connector_op",
          status: "settled",
          id: "l:inst",
          loopId: "l",
          instanceId: "inst",
          retryable: false,
        },
      ],
    });
    expect(ok.silentSuccess).toBe(true);
    expect(formatLoopOfflineAutoSettleBanner(ok)).toBeNull();
    expect(listLoopOfflineAutoSettleAttentionItems(ok)).toHaveLength(0);
  });

  it("surfaces attention items and skip updates summary", () => {
    const bad = summary({
      settledCount: 1,
      pendingCount: 1,
      failedOrConflictCount: 1,
      items: [
        {
          kind: "offline_event",
          status: "settled",
          id: "ok",
          loopId: "l",
          retryable: false,
        },
        {
          kind: "offline_event",
          status: "failed",
          id: "fail_1",
          loopId: "l",
          message: "drain failed",
          retryable: true,
        },
        {
          kind: "connector_op",
          status: "pending",
          id: "l:inst_p",
          loopId: "l",
          instanceId: "inst_p",
          retryable: true,
        },
      ],
    });
    expect(bad.silentSuccess).toBe(false);
    expect(formatLoopOfflineAutoSettleBanner(bad)).toContain("1 settled");
    expect(listLoopOfflineAutoSettleAttentionItems(bad).map((i) => i.id)).toEqual(
      ["fail_1", "l:inst_p"],
    );

    const skipped = skipLoopOfflineAutoSettleItem(bad, "fail_1");
    expect(skipped.items.find((i) => i.id === "fail_1")?.status).toBe("settled");
    expect(skipped.failedOrConflictCount).toBe(0);
    expect(skipped.pendingCount).toBe(1);
    expect(skipped.silentSuccess).toBe(false);
  });
});
