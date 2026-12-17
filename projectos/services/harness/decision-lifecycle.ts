import type { RunDecision } from "../../contracts/run-state.js";
import { cloneJson } from "../../utils/json.js";

/**
 * Four-state requestDecision lifecycle by decisionId:
 *   pending → submitting → resolved | expired
 *
 * `submitting` is the idempotent guard against double-submit. `expired` replaces
 * in-flight waits when the parent run ends or is invalidated. `declined` is kept
 * as an answered Stop terminal for existing LocalApi callers.
 */

export type DecisionLifecycleStore = {
  saveDecision(decision: RunDecision): RunDecision;
  loadDecision(decisionId: string): RunDecision | null;
  listDecisions(rootRunId: string): RunDecision[];
};

export type DecisionAnswer = { optionId: string; text?: string };
export type DecisionAnswerStatus = "resolved" | "declined";

export interface RestoredPendingDecisions {
  rootRunId: string;
  count: number;
  decisions: RunDecision[];
}

/** True when the decision still needs a UI answer after restart. */
export function isRestorablePending(decision: RunDecision): boolean {
  return decision.status === "pending" || decision.status === "submitting";
}

/** True when the decision already authorized (or refused) continuation. */
export function isAnsweredTerminal(decision: RunDecision): boolean {
  return decision.status === "resolved" || decision.status === "declined";
}

/** True when the wait was cleared without an authorizing answer. */
export function isExpiredTerminal(decision: RunDecision): boolean {
  return decision.status === "expired" || decision.status === "superseded";
}

/**
 * pending → submitting at the same revision (status-only claim).
 * Idempotent when already submitting at expectedRevision.
 * Rejects answered/expired decisions and stale revisions.
 */
export function beginDecisionSubmit(
  store: DecisionLifecycleStore,
  decisionId: string,
  expectedRevision: number,
): RunDecision {
  const current = store.loadDecision(decisionId);
  if (!current) throw new Error(`Decision '${decisionId}' was not found`);
  if (current.revision !== expectedRevision) throw new Error("Decision is stale");
  if (current.status === "submitting") return cloneJson(current);
  if (current.status !== "pending") {
    throw new Error(`Decision is no longer pending (status '${current.status}')`);
  }
  return store.saveDecision({
    ...current,
    status: "submitting",
  });
}

/**
 * submitting (or legacy pending) → resolved | declined with one revision bump.
 * Idempotent when the same answer is already recorded.
 */
export function completeDecisionAnswer(
  store: DecisionLifecycleStore,
  decisionId: string,
  expectedRevision: number,
  answer: DecisionAnswer,
  status: DecisionAnswerStatus = "resolved",
): RunDecision {
  const current = store.loadDecision(decisionId);
  if (!current) throw new Error(`Decision '${decisionId}' was not found`);
  if (!current.options.some((option) => option.id === answer.optionId)) {
    throw new Error("Decision answer is not one of the available options");
  }

  if (isAnsweredTerminal(current)) {
    if (
      current.answer?.optionId === answer.optionId &&
      (current.answer.text ?? undefined) === (answer.text ?? undefined) &&
      current.status === status
    ) {
      return cloneJson(current);
    }
    throw new Error("Decision is no longer pending");
  }
  if (isExpiredTerminal(current)) {
    throw new Error("Decision is no longer pending");
  }
  if (current.revision !== expectedRevision) {
    throw new Error("Decision is stale");
  }
  if (current.status !== "pending" && current.status !== "submitting") {
    throw new Error(`Decision is no longer pending (status '${current.status}')`);
  }

  return store.saveDecision({
    ...current,
    status,
    revision: current.revision + 1,
    answer,
    resolvedAt: new Date().toISOString(),
  });
}

/**
 * pending | submitting → expired. No-op when already expired/superseded.
 * Refuses to expire an answered decision.
 */
export function expireDecision(
  store: DecisionLifecycleStore,
  decisionId: string,
): RunDecision | null {
  const current = store.loadDecision(decisionId);
  if (!current) return null;
  if (isExpiredTerminal(current)) return cloneJson(current);
  if (isAnsweredTerminal(current)) return cloneJson(current);
  if (current.status !== "pending" && current.status !== "submitting") {
    return cloneJson(current);
  }
  return store.saveDecision({
    ...current,
    status: "expired",
    revision: current.revision + 1,
    resolvedAt: new Date().toISOString(),
  });
}

/** Expire every open wait for a root after cancel / invalidation. */
export function expirePendingDecisions(
  store: DecisionLifecycleStore,
  rootRunId: string,
): number {
  let count = 0;
  for (const decision of store.listDecisions(rootRunId)) {
    if (!isRestorablePending(decision)) continue;
    if (expireDecision(store, decision.id)?.status === "expired") count += 1;
  }
  return count;
}

/**
 * Restart-recovery query: pending/submitting decisions for a root, newest last.
 * UI can show restored cards from `decisions` and a badge from `count`.
 */
export function listRestoredPendingDecisions(
  store: DecisionLifecycleStore,
  rootRunId: string,
): RestoredPendingDecisions {
  const decisions = store
    .listDecisions(rootRunId)
    .filter(isRestorablePending)
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt));
  return {
    rootRunId,
    count: decisions.length,
    decisions: decisions.map((decision) => cloneJson(decision)),
  };
}

/**
 * Full resolve path used by LocalApi: claim submit, then complete.
 * A repeated identical resolve after success returns the durable answer.
 */
export function resolveDecisionIdempotent(
  store: DecisionLifecycleStore,
  decisionId: string,
  expectedRevision: number,
  answer: DecisionAnswer,
  status: DecisionAnswerStatus = "resolved",
): RunDecision {
  const current = store.loadDecision(decisionId);
  if (!current) throw new Error(`Decision '${decisionId}' was not found`);

  if (isAnsweredTerminal(current)) {
    return completeDecisionAnswer(store, decisionId, expectedRevision, answer, status);
  }
  if (isExpiredTerminal(current)) {
    throw new Error("Decision is no longer pending");
  }

  if (current.status !== "submitting") {
    beginDecisionSubmit(store, decisionId, expectedRevision);
  }
  return completeDecisionAnswer(store, decisionId, expectedRevision, answer, status);
}
