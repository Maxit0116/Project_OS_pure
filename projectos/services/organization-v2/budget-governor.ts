/**
 * Organization v2 — BudgetDeadlineGovernor (Phase A3).
 *
 * Tracks per-clone and per-pod token/cost budgets & hard deadlines.
 * Soft warning + hard budget pause (pauses worker, escalates DecisionCard).
 */
import {
  createDecisionCardId,
  type CloneId,
  type DecisionCard,
  type IsoTimestamp,
  type MissionClone,
  type PodId,
} from "../../contracts/organization-v2.js";
import type { SharedBlackboard } from "./blackboard.js";
import type { OrganizationV2Store } from "./store.js";
import type { OrgV2EventBus } from "./ws-events.js";

export type TokenUsageDelta = {
  input?: number;
  output?: number;
  total?: number;
  costUsdEstimate?: number;
};

export type BudgetObservation = {
  cloneId: CloneId;
  level: "ok" | "soft" | "hard" | "deadline_approaching" | "deadline_passed";
  paused: boolean;
  decisionCard?: DecisionCard;
  clone: MissionClone;
};

export type BudgetDeadlineGovernorOptions = {
  store: OrganizationV2Store;
  events?: OrgV2EventBus;
  blackboard?: SharedBlackboard;
  now?: () => IsoTimestamp;
  createDecisionId?: () => DecisionCard["id"];
  /** Fraction of deadline remaining that triggers approaching (default 0.1). */
  deadlineWarnFraction?: number;
};

function totalTokens(clone: MissionClone): number {
  return clone.tokenUsage?.total ?? 0;
}

function buildBudgetCard(input: {
  clone: MissionClone;
  level: "soft" | "hard" | "deadline_approaching" | "deadline_passed";
  id: DecisionCard["id"];
  now: IsoTimestamp;
}): DecisionCard {
  const hard = input.level === "hard" || input.level === "deadline_passed";
  const titles: Record<typeof input.level, { en: string; zh: string }> = {
    soft: {
      en: "Soft budget ceiling reached",
      zh: "已触及软预算上限",
    },
    hard: {
      en: "Hard budget pause — raise or cancel",
      zh: "硬预算暂停 — 提额或取消",
    },
    deadline_approaching: {
      en: "Deadline approaching",
      zh: "截止时间临近",
    },
    deadline_passed: {
      en: "Deadline passed — worker paused",
      zh: "已过截止 — 工人已暂停",
    },
  };
  return {
    schemaVersion: 1,
    id: input.id,
    orgId: input.clone.orgId,
    podId: input.clone.podId,
    cloneId: input.clone.id,
    variant: "budget",
    severity: hard ? "irreversible_high_risk" : "recommended",
    title: titles[input.level],
    body: {
      en: `Clone ${input.clone.id} tokens=${totalTokens(input.clone)} soft=${input.clone.budgetPolicy.softTokenLimit} hard=${input.clone.budgetPolicy.hardTokenLimit}`,
      zh: `分身 ${input.clone.id} tokens=${totalTokens(input.clone)} soft=${input.clone.budgetPolicy.softTokenLimit} hard=${input.clone.budgetPolicy.hardTokenLimit}`,
    },
    spotlight: {
      podId: input.clone.podId,
      cloneId: input.clone.id,
      blueprintId: input.clone.blueprintId,
    },
    actions: [
      { id: "accept", label: { en: "Raise / continue", zh: "提额 / 继续" } },
      { id: "reject", label: { en: "Cancel work", zh: "取消工作" } },
      { id: "ask_more", label: { en: "Ask more", zh: "追问" } },
    ],
    sourceRefs: [`budget:${input.level}`, `clone:${input.clone.id}`],
    status: "open",
    createdAt: input.now,
  };
}

export class BudgetDeadlineGovernor {
  private readonly store: OrganizationV2Store;
  private readonly events: OrgV2EventBus | undefined;
  private readonly blackboard: SharedBlackboard | undefined;
  private readonly now: () => IsoTimestamp;
  private readonly newDecisionId: () => DecisionCard["id"];
  private readonly deadlineWarnFraction: number;
  /** Avoid spamming soft cards for the same clone. */
  private readonly softWarned = new Set<CloneId>();

  constructor(options: BudgetDeadlineGovernorOptions) {
    this.store = options.store;
    this.events = options.events;
    this.blackboard = options.blackboard;
    this.now = options.now ?? (() => new Date().toISOString());
    this.newDecisionId =
      options.createDecisionId ?? (() => createDecisionCardId());
    this.deadlineWarnFraction = options.deadlineWarnFraction ?? 0.1;
  }

  /**
   * Record usage for a clone and evaluate soft/hard ceilings + deadlines.
   */
  recordUsage(
    cloneId: CloneId,
    delta: TokenUsageDelta,
  ): BudgetObservation {
    const clone = this.store.readClone(cloneId);
    if (!clone) {
      throw new Error(`Unknown clone: ${cloneId}`);
    }
    const prev = clone.tokenUsage ?? { input: 0, output: 0, total: 0 };
    const nextUsage = {
      input: prev.input + (delta.input ?? 0),
      output: prev.output + (delta.output ?? 0),
      total:
        delta.total !== undefined
          ? prev.total + delta.total
          : prev.total + (delta.input ?? 0) + (delta.output ?? 0),
    };
    const updated = this.store.writeClone({
      ...clone,
      tokenUsage: nextUsage,
      costUsdEstimate:
        (clone.costUsdEstimate ?? 0) + (delta.costUsdEstimate ?? 0),
      updatedAt: this.now(),
    });
    return this.evaluateClone(updated);
  }

  evaluateClone(clone: MissionClone): BudgetObservation {
    const timestamp = this.now();
    const tokens = totalTokens(clone);
    const soft = clone.budgetPolicy.softTokenLimit;
    const hard = clone.budgetPolicy.hardTokenLimit;
    const cost = clone.costUsdEstimate ?? 0;
    const softCost = clone.budgetPolicy.softCostUsd;
    const hardCost = clone.budgetPolicy.hardCostUsd;

    let level: BudgetObservation["level"] = "ok";
    const hardHit =
      tokens >= hard ||
      (hardCost !== undefined && cost >= hardCost);
    const softHit =
      tokens >= soft ||
      (softCost !== undefined && cost >= softCost);

    if (hardHit) level = "hard";
    else if (softHit) level = "soft";

    if (clone.deadlineAt && level !== "hard") {
      const deadlineMs = Date.parse(clone.deadlineAt);
      const nowMs = Date.parse(timestamp);
      if (!Number.isNaN(deadlineMs)) {
        if (nowMs >= deadlineMs) {
          level = "deadline_passed";
        } else {
          const startMs = Date.parse(clone.createdAt);
          const total = Math.max(1, deadlineMs - (Number.isNaN(startMs) ? nowMs : startMs));
          const remaining = (deadlineMs - nowMs) / total;
          if (remaining <= this.deadlineWarnFraction && level === "ok") {
            level = "deadline_approaching";
          }
        }
      }
    }

    let decisionCard: DecisionCard | undefined;
    let paused = false;
    let nextClone = clone;

    if (level === "hard" || level === "deadline_passed") {
      paused = true;
      decisionCard = this.store.writeDecision(
        buildBudgetCard({
          clone,
          level,
          id: this.newDecisionId(),
          now: timestamp,
        }),
      );
      nextClone = this.store.writeClone({
        ...clone,
        status: "paused",
        updatedAt: timestamp,
      });
      this.events?.publish({
        type: "clone.status",
        cloneId: clone.id,
        status: "paused",
        ts: timestamp,
      });
      this.events?.publishWithAlias(
        {
          type: "budget.warning",
          cloneId: clone.id,
          level: "hard",
          tokenUsage: tokens,
          hardTokenLimit: hard,
          softTokenLimit: soft,
          ts: timestamp,
        },
        "budget.alert",
      );
      this.events?.publish({
        type: "decision.upsert",
        card: decisionCard,
        ts: timestamp,
      });
    } else if (level === "soft" || level === "deadline_approaching") {
      if (!this.softWarned.has(clone.id) || level === "deadline_approaching") {
        this.softWarned.add(clone.id);
        decisionCard = this.store.writeDecision(
          buildBudgetCard({
            clone,
            level,
            id: this.newDecisionId(),
            now: timestamp,
          }),
        );
        this.events?.publishWithAlias(
          {
            type: "budget.warning",
            cloneId: clone.id,
            level: "soft",
            tokenUsage: tokens,
            hardTokenLimit: hard,
            softTokenLimit: soft,
            ts: timestamp,
          },
          "budget.alert",
        );
        this.events?.publish({
          type: "decision.upsert",
          card: decisionCard,
          ts: timestamp,
        });
      }
    }

    return {
      cloneId: clone.id,
      level,
      paused,
      ...(decisionCard ? { decisionCard } : {}),
      clone: nextClone,
    };
  }

  /**
   * Aggregate pod-level spend vs pod budgetPolicy.
   */
  evaluatePod(podId: PodId): {
    podId: PodId;
    totalTokens: number;
    softTokenLimit: number;
    hardTokenLimit: number;
    level: "ok" | "soft" | "hard";
  } {
    const pod = this.store.readPod(podId);
    if (!pod) {
      throw new Error(`Unknown pod: ${podId}`);
    }
    const clones = this.store.listClones({ podId });
    const total = clones.reduce((sum, c) => sum + totalTokens(c), 0);
    let level: "ok" | "soft" | "hard" = "ok";
    if (total >= pod.budgetPolicy.hardTokenLimit) level = "hard";
    else if (total >= pod.budgetPolicy.softTokenLimit) level = "soft";
    return {
      podId,
      totalTokens: total,
      softTokenLimit: pod.budgetPolicy.softTokenLimit,
      hardTokenLimit: pod.budgetPolicy.hardTokenLimit,
      level,
    };
  }

  /** Sweep blackboard TTLs (governor owns periodic maintenance). */
  sweepBlackboard(): string[] {
    if (!this.blackboard) return [];
    return this.blackboard.sweepExpired();
  }
}

export function createBudgetDeadlineGovernor(
  options: BudgetDeadlineGovernorOptions,
): BudgetDeadlineGovernor {
  return new BudgetDeadlineGovernor(options);
}
