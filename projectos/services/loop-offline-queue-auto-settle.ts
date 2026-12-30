/**
 * Startup / reopen auto-replay & settle for Loop offline event queue +
 * pending connector ops. Local / loopback only — no live OAuth or SaaS push.
 *
 * Manual Recover/Settle LocalApi methods remain the product controls; this
 * module orchestrates a bounded, idempotent pass and returns a summary the UI
 * can keep silent on full success, or surface as "X settled, Y pending" with
 * per-item retry/skip details on failure/conflict.
 */
import {
  drainOfflineLoopEventQueue,
  listQueuedOfflineLoopEvents,
  recoverOfflineLoopEventQueue,
  type OfflineLoopEventEntry,
} from "./loop-event-offline-queue.js";

export type LoopOfflineAutoSettleItemKind = "offline_event" | "connector_op";

export type LoopOfflineAutoSettleItemStatus =
  | "settled"
  | "pending"
  | "failed"
  | "conflict";

export type LoopOfflineAutoSettleItem = {
  kind: LoopOfflineAutoSettleItemKind;
  status: LoopOfflineAutoSettleItemStatus;
  /** Stable id for single-item retry/skip (dedupeKey or loopId:instanceId). */
  id: string;
  loopId: string;
  instanceId?: string;
  nodeId?: string;
  vendorId?: string;
  capabilityId?: string;
  eventId?: string;
  eventType?: string;
  message?: string;
  retryable: boolean;
};

export type LoopOfflineAutoSettleSummary = {
  settledCount: number;
  pendingCount: number;
  failedOrConflictCount: number;
  items: LoopOfflineAutoSettleItem[];
  /**
   * True when every item settled and nothing remains pending/failed —
   * UI should stay silent.
   */
  silentSuccess: boolean;
  /** Wall-clock marker for observability (not a live webhook receipt). */
  completedAt: string;
  trigger: "startup" | "reopen" | "manual";
};

export type LoopOfflineAutoSettlePendingOp = {
  instanceId: string;
  nodeId: string;
  vendorId: string;
  capabilityId: string;
  queuedAt?: string;
};

export type LoopOfflineAutoSettleDeps = {
  workspaceRoot: string;
  /** Drain offline events into start-from-event (caller supplies production start). */
  startFromEvent: (input: {
    loopId: string;
    eventId: string;
    eventType: string;
    payload?: Record<string, unknown>;
  }) => { instanceId?: string } | void;
  /** All loop ids that may hold pending connector ops. */
  listLoopIds: () => string[];
  listPendingConnectorOps: (
    loopId: string,
  ) => LoopOfflineAutoSettlePendingOp[] | Promise<LoopOfflineAutoSettlePendingOp[]>;
  /**
   * Settle one pending connector op. Return ok=false with retryable for
   * auth/transport gaps that should stay pending (not conflict).
   * Throw / ok=false retryable=false → failed/conflict.
   */
  settleConnectorOp: (
    loopId: string,
    instanceId: string,
  ) => Promise<{
    ok: boolean;
    message: string;
    code?: string;
    retryable?: boolean;
    conflict?: boolean;
  }>;
  /**
   * When false, list pending connector ops but do not attempt settle
   * (leave as pending — typical when no DI transport / secret resolver).
   */
  attemptConnectorSettle?: boolean;
  maxEvents?: number;
  maxConnectorSettles?: number;
  /** Extra drain passes for entries that failed transiently (bounded). */
  maxEventDrainPasses?: number;
  trigger?: LoopOfflineAutoSettleSummary["trigger"];
  nowIso?: () => string;
};

const DEFAULT_MAX_EVENTS = 50;
const DEFAULT_MAX_CONNECTOR = 20;
const DEFAULT_EVENT_PASSES = 2;

function summarize(
  items: LoopOfflineAutoSettleItem[],
  trigger: LoopOfflineAutoSettleSummary["trigger"],
  completedAt: string,
): LoopOfflineAutoSettleSummary {
  const settledCount = items.filter((i) => i.status === "settled").length;
  const pendingCount = items.filter((i) => i.status === "pending").length;
  const failedOrConflictCount = items.filter(
    (i) => i.status === "failed" || i.status === "conflict",
  ).length;
  return {
    settledCount,
    pendingCount,
    failedOrConflictCount,
    items,
    silentSuccess:
      failedOrConflictCount === 0 &&
      pendingCount === 0 &&
      (settledCount > 0 || items.length === 0),
    completedAt,
    trigger,
  };
}

function eventItem(
  entry: Pick<
    OfflineLoopEventEntry,
    "dedupeKey" | "loopId" | "eventId" | "eventType" | "lastError"
  >,
  status: LoopOfflineAutoSettleItemStatus,
  message?: string,
  retryable = false,
): LoopOfflineAutoSettleItem {
  return {
    kind: "offline_event",
    status,
    id: entry.dedupeKey,
    loopId: entry.loopId,
    eventId: entry.eventId,
    eventType: entry.eventType,
    ...(message || entry.lastError
      ? { message: (message ?? entry.lastError)!.slice(0, 500) }
      : {}),
    retryable,
  };
}

/**
 * Recover persisted offline events (failed→queued), drain with bounded passes,
 * then optionally settle pending connector ops. Strictly idempotent via the
 * offline queue's seenKeys + connector settle's own idempotency keys.
 */
export async function recoverAndSettleLoopOfflineQueue(
  deps: LoopOfflineAutoSettleDeps,
): Promise<LoopOfflineAutoSettleSummary> {
  const nowIso = deps.nowIso ?? (() => new Date().toISOString());
  const trigger = deps.trigger ?? "manual";
  const maxEvents = deps.maxEvents ?? DEFAULT_MAX_EVENTS;
  const maxConnector = deps.maxConnectorSettles ?? DEFAULT_MAX_CONNECTOR;
  const maxPasses = Math.max(1, deps.maxEventDrainPasses ?? DEFAULT_EVENT_PASSES);
  const attemptConnectorSettle = deps.attemptConnectorSettle !== false;
  const items: LoopOfflineAutoSettleItem[] = [];

  recoverOfflineLoopEventQueue(deps.workspaceRoot);

  const drainedKeys = new Set<string>();
  const failedByKey = new Map<string, OfflineLoopEventEntry>();

  for (let pass = 0; pass < maxPasses; pass += 1) {
    const remainingBudget = maxEvents - drainedKeys.size;
    if (remainingBudget <= 0) break;
    const result = drainOfflineLoopEventQueue(
      deps.workspaceRoot,
      (ev) => deps.startFromEvent(ev),
      { max: remainingBudget },
    );
    for (const entry of result.drained) {
      drainedKeys.add(entry.dedupeKey);
      failedByKey.delete(entry.dedupeKey);
      items.push(
        eventItem(entry, "settled", entry.drainedInstanceId
          ? `drained→${entry.drainedInstanceId}`
          : "drained"),
      );
    }
    for (const entry of result.failed) {
      failedByKey.set(entry.dedupeKey, entry);
    }
    if (result.failed.length === 0) break;
  }

  for (const entry of failedByKey.values()) {
    if (drainedKeys.has(entry.dedupeKey)) continue;
    items.push(
      eventItem(
        entry,
        "failed",
        entry.lastError ?? "drain failed",
        true,
      ),
    );
  }

  // Still-queued after budget / passes → pending (retryable), not silent-drop.
  for (const entry of listQueuedOfflineLoopEvents(deps.workspaceRoot)) {
    if (drainedKeys.has(entry.dedupeKey) || failedByKey.has(entry.dedupeKey)) {
      continue;
    }
    items.push(
      eventItem(
        entry,
        "pending",
        entry.lastError ?? "queued (awaiting drain budget/retry)",
        true,
      ),
    );
  }

  let connectorSettled = 0;
  for (const loopId of deps.listLoopIds()) {
    const pending = await deps.listPendingConnectorOps(loopId);
    for (const op of pending) {
      const id = `${loopId}:${op.instanceId}`;
      if (!attemptConnectorSettle) {
        items.push({
          kind: "connector_op",
          status: "pending",
          id,
          loopId,
          instanceId: op.instanceId,
          nodeId: op.nodeId,
          vendorId: op.vendorId,
          capabilityId: op.capabilityId,
          message: "pending (auto-settle skipped — no local settle transport)",
          retryable: true,
        });
        continue;
      }
      if (connectorSettled >= maxConnector) {
        items.push({
          kind: "connector_op",
          status: "pending",
          id,
          loopId,
          instanceId: op.instanceId,
          nodeId: op.nodeId,
          vendorId: op.vendorId,
          capabilityId: op.capabilityId,
          message: "pending (auto-settle connector budget exhausted)",
          retryable: true,
        });
        continue;
      }
      connectorSettled += 1;
      try {
        const settled = await deps.settleConnectorOp(loopId, op.instanceId);
        if (settled.ok) {
          items.push({
            kind: "connector_op",
            status: "settled",
            id,
            loopId,
            instanceId: op.instanceId,
            nodeId: op.nodeId,
            vendorId: op.vendorId,
            capabilityId: op.capabilityId,
            message: settled.message.slice(0, 500),
            retryable: false,
          });
          continue;
        }
        if (settled.conflict) {
          items.push({
            kind: "connector_op",
            status: "conflict",
            id,
            loopId,
            instanceId: op.instanceId,
            nodeId: op.nodeId,
            vendorId: op.vendorId,
            capabilityId: op.capabilityId,
            message: settled.message.slice(0, 500),
            retryable: false,
          });
          continue;
        }
        const retryable = settled.retryable !== false;
        items.push({
          kind: "connector_op",
          status: retryable ? "pending" : "failed",
          id,
          loopId,
          instanceId: op.instanceId,
          nodeId: op.nodeId,
          vendorId: op.vendorId,
          capabilityId: op.capabilityId,
          message: [settled.code, settled.message].filter(Boolean).join(": ").slice(0, 500),
          retryable,
        });
      } catch (error) {
        items.push({
          kind: "connector_op",
          status: "failed",
          id,
          loopId,
          instanceId: op.instanceId,
          nodeId: op.nodeId,
          vendorId: op.vendorId,
          capabilityId: op.capabilityId,
          message:
            error instanceof Error
              ? error.message.slice(0, 500)
              : String(error).slice(0, 500),
          retryable: true,
        });
      }
    }
  }

  return summarize(items, trigger, nowIso());
}

/** Compact UI/log line — omit when silentSuccess. */
export function formatLoopOfflineAutoSettleBanner(
  summary: LoopOfflineAutoSettleSummary,
): string | null {
  if (summary.silentSuccess) return null;
  if (
    summary.settledCount === 0 &&
    summary.pendingCount === 0 &&
    summary.failedOrConflictCount === 0
  ) {
    return null;
  }
  return `${summary.settledCount} settled, ${summary.pendingCount} pending${
    summary.failedOrConflictCount > 0
      ? `, ${summary.failedOrConflictCount} failed/conflict`
      : ""
  }`;
}

/**
 * Mark one failed/conflict/pending item as skipped in a summary snapshot.
 * Does not mutate the durable offline queue — UI/LocalApi can drop or leave
 * the underlying entry for later manual recover.
 */
export function skipLoopOfflineAutoSettleItem(
  summary: LoopOfflineAutoSettleSummary,
  itemId: string,
): LoopOfflineAutoSettleSummary {
  const items = summary.items.map((item) =>
    item.id === itemId
      ? {
          ...item,
          status: "settled" as const,
          message: item.message
            ? `${item.message} (skipped)`
            : "skipped by user",
          retryable: false,
        }
      : item,
  );
  return summarize(items, summary.trigger, summary.completedAt);
}

/** Items the Recover panel should focus after a non-silent auto-settle. */
export function listLoopOfflineAutoSettleAttentionItems(
  summary: LoopOfflineAutoSettleSummary,
): LoopOfflineAutoSettleItem[] {
  return summary.items.filter(
    (item) =>
      item.status === "failed" ||
      item.status === "conflict" ||
      item.status === "pending",
  );
}
