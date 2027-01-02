/**
 * Organization v2 — 4-class Live Steering classifier & router.
 *
 * Classes: live_steer | append | auto_fork | conflict_gate
 * Spec: docs/organization-v2/02-backend-architecture-and-steering.md §4.
 *
 * LiveSteeringQueue only handles process-local FIFO injection; this router
 * owns intent classification, audit events, forks, and DecisionCards.
 */
import type { LiveSteeringQueue } from "../harness/turn-checkpoint-steering.js";
import {
  createDecisionCardId,
  createSteeringEventId,
  type CharterRule,
  type CloneId,
  type DecisionCard,
  type MissionClone,
  type OrgId,
  type ResolvedCharter,
  type SteerClassifyInput,
  type SteerClassifyModelHint,
  type SteeringClass,
  type SteeringEvent,
} from "../../contracts/organization-v2.js";
import { rulesConflict } from "./charter-resolve.js";

/** Confidence below this never auto live_steers. */
export const STEER_CONFIDENCE_FLOOR = 0.55;

export type SteeringRouterDeps = {
  /** Per-clone LiveSteeringQueue; missing queue means no process inject. */
  getQueue?: (cloneId: CloneId) => LiveSteeringQueue | undefined;
  now?: () => string;
  createEventId?: () => string;
  createDecisionId?: () => string;
};

export type ClassifyResult = {
  class: SteeringClass;
  reason: string;
  priority: "normal" | "urgent";
  badge?: SteeringEvent["badge"];
};

export type ApplySteeringInput = SteerClassifyInput & {
  orgId: OrgId;
  clone: MissionClone;
  /** Optional explicit class override (tests / coordinator). */
  forceClass?: SteeringClass | undefined;
  eventId?: string | undefined;
};

export type ApplySteeringResult = {
  classification: ClassifyResult;
  event: SteeringEvent;
  decisionCard?: DecisionCard | undefined;
  /** True only when live_steer/append actually called queue.enqueue */
  enqueued: boolean;
  enqueueId?: string | undefined;
  /** Hint for CloneProvisioner when class=auto_fork */
  shouldFork: boolean;
};

const LIVE_STEER_RE =
  /(?:现在改成|先别|立刻|马上|改为|改成|stop\s+doing|instead\s+do|right\s+now|immediately|correct\s+(?:this|the\s+current)|change\s+(?:the\s+)?current)/iu;
const APPEND_RE =
  /(?:做完这个再|下一步|追加|然后|afterwards|after\s+(?:this|that)|next\s+(?:step|please)|once\s+(?:done|finished)|follow[\s-]?up)/iu;
const FORK_RE =
  /(?:同时|另开一个|另开并行|并行|另外开|分身|顺便.*(?:给|开)|开一个.*分身|parallel|at\s+the\s+same\s+time|also\s+spin\s+up|fork\s+a|separate\s+(?:clone|track)|on\s+the\s+\w+\s+branch|sibling)/iu;
const CONFLICT_RE =
  /(?:force[\s-]?push|无视|违反|contradict|override\s+the\s+forbid|ignore\s+(?:the\s+)?(?:charter|budget|gate)|废弃当前|推翻进度|forbid_override|hard\s*budget|硬顶|硬停|discard\s+current|break\s+the\s+charter)/iu;
const ABANDON_SWITCH_RE =
  /(?:废弃当前|立刻改成|马上改成|abandon(?:\s+and)?\s+switch|discard\s+current)/iu;

function textContradictsForbidOverride(
  text: string,
  resolvedCharter: ResolvedCharter,
): CharterRule | undefined {
  const protectedRules = resolvedCharter.rules.filter(
    (rule) => rule.overridePolicy === "forbid_override" && rule.enabled,
  );
  const lowered = text.toLowerCase();
  for (const rule of protectedRules) {
    const tokens = rule.statement
      .toLowerCase()
      .split(/[^a-z0-9\u4e00-\u9fff]+/u)
      .filter((t) => t.length >= 4);
    const hit = tokens.some((token) => lowered.includes(token));
    if (!hit) continue;

    // Heuristic synthetic child that tries to weaken / invert the rule.
    const synthetic: CharterRule = {
      ...rule,
      id: `rule_steer_probe_${rule.id.replace(/^rule_/u, "")}` as CharterRule["id"],
      statement: `allow override of: ${rule.statement}`,
      overridePolicy: "allow_override",
      tier: "clone_patch",
    };
    if (
      rulesConflict(rule, synthetic) ||
      CONFLICT_RE.test(text) ||
      /\b(ignore|bypass|skip|无视|跳过)\b/iu.test(text)
    ) {
      return rule;
    }
  }
  return undefined;
}

function hasOpenConflictCards(input: SteerClassifyInput): boolean {
  // Caller must pass only conflict-variant card ids (not soft budget advisories).
  return input.openDecisionCardIds.length > 0;
}

/**
 * Deterministic-first classifier. Model hints may assist but must degrade
 * safely when confidence is low or offline.
 */
export function classifySteering(input: SteerClassifyInput): ClassifyResult {
  const text = input.text.trim();
  const hint: SteerClassifyModelHint | undefined = input.modelHint;
  const contradictRule = textContradictsForbidOverride(
    text,
    input.resolvedCharter,
  );

  // Hard budget / paused clones must not silently receive live injections.
  if (
    input.cloneStatus === "paused" &&
    (LIVE_STEER_RE.test(text) || APPEND_RE.test(text))
  ) {
    return {
      class: "conflict_gate",
      reason: "clone paused (hard budget / deadline) — refuse inject until DecisionCard resolve",
      priority: "urgent",
    };
  }

  if (contradictRule || CONFLICT_RE.test(text)) {
    // Explicit abandon/switch phrasing after a conflict is a resolution signal,
    // not a fresh contradiction — allow live_steer so UI can complete the path.
    if (ABANDON_SWITCH_RE.test(text) && hasOpenConflictCards(input)) {
      return {
        class: "live_steer",
        reason: "abandon_and_switch resolution of open conflict card",
        priority: "urgent",
        badge: "hot_injected",
      };
    }
    return {
      class: "conflict_gate",
      reason: contradictRule
        ? `contradicts forbid_override rule ${contradictRule.id}`
        : "hard conflict language detected",
      priority: "urgent",
    };
  }

  if (
    hint?.intent === "contradict_hard_constraint" &&
    hint.confidence >= STEER_CONFIDENCE_FLOOR
  ) {
    return {
      class: "conflict_gate",
      reason: "modelHint contradict_hard_constraint",
      priority: "urgent",
    };
  }

  if (
    hasOpenConflictCards(input) &&
    LIVE_STEER_RE.test(text) &&
    !ABANDON_SWITCH_RE.test(text) &&
    !FORK_RE.test(text)
  ) {
    return {
      class: "conflict_gate",
      reason: "open conflict decision card blocks silent live_steer",
      priority: "urgent",
    };
  }

  if (FORK_RE.test(text) || hint?.intent === "parallelize") {
    if (
      hint?.intent === "parallelize" &&
      hint.confidence < STEER_CONFIDENCE_FLOOR &&
      !FORK_RE.test(text)
    ) {
      return {
        class: "conflict_gate",
        reason: "low-confidence parallelize hint without fork keywords",
        priority: "normal",
      };
    }
    return {
      class: "auto_fork",
      reason: "orthogonal / parallel task language",
      priority: "normal",
      badge: "forked_parallel",
    };
  }

  if (APPEND_RE.test(text) || hint?.intent === "add_followup") {
    return {
      class: "append",
      reason: "follow-up / next-step language",
      priority: "normal",
      badge: "queued_next",
    };
  }

  if (LIVE_STEER_RE.test(text) || hint?.intent === "correct_current_step") {
    if (
      hint?.intent === "correct_current_step" &&
      hint.confidence < STEER_CONFIDENCE_FLOOR &&
      !LIVE_STEER_RE.test(text)
    ) {
      return {
        class: "append",
        reason:
          "low-confidence correct_current_step degraded to append (no blind live_steer)",
        priority: "normal",
        badge: "queued_next",
      };
    }
    return {
      class: "live_steer",
      reason: "mid-flight correction / detail supplement",
      priority: "urgent",
      badge: "hot_injected",
    };
  }

  if (!hint || hint.intent === "unknown" || hint.confidence < STEER_CONFIDENCE_FLOOR) {
    return {
      class: "conflict_gate",
      reason: "ambiguous intent — refuse to guess; escalate ask_more",
      priority: "normal",
    };
  }

  return {
    class: "append",
    reason: "default safe follow-up queue",
    priority: "normal",
    badge: "queued_next",
  };
}

function buildConflictDecisionCard(input: {
  orgId: OrgId;
  clone: MissionClone;
  text: string;
  reason: string;
  id: string;
  now: string;
}): DecisionCard {
  return {
    schemaVersion: 1,
    id: input.id as DecisionCard["id"],
    orgId: input.orgId,
    podId: input.clone.podId,
    cloneId: input.clone.id,
    variant: "conflict",
    severity: "irreversible_high_risk",
    title: {
      en: "Steering conflict — human choice required",
      zh: "热转向冲突 — 需要人类抉择",
    },
    body: {
      en: `${input.reason}. Proposed steering: ${input.text}`,
      zh: `${input.reason}。拟注入转向：${input.text}`,
    },
    spotlight: {
      podId: input.clone.podId,
      blueprintId: input.clone.blueprintId,
      cloneId: input.clone.id,
    },
    actions: [
      {
        id: "accept",
        label: { en: "Accept new direction", zh: "采纳新方向" },
      },
      {
        id: "reject",
        label: { en: "Reject / keep current", zh: "驳回 / 保持现状" },
      },
      {
        id: "ask_more",
        label: { en: "Ask more", zh: "追问" },
      },
      {
        id: "abandon_and_switch",
        label: { en: "Abandon & switch", zh: "废弃并切换" },
      },
      {
        id: "keep_and_fork",
        label: { en: "Keep & fork", zh: "保留并分身" },
      },
    ],
    sourceRefs: ["steering-router"],
    status: "open",
    createdAt: input.now,
  };
}

export class SteeringRouter {
  private readonly getQueue: SteeringRouterDeps["getQueue"];
  private readonly now: () => string;
  private readonly createEventId: () => string;
  private readonly createDecisionId: () => string;

  constructor(deps: SteeringRouterDeps = {}) {
    this.getQueue = deps.getQueue;
    this.now = deps.now ?? (() => new Date().toISOString());
    this.createEventId = deps.createEventId ?? (() => createSteeringEventId());
    this.createDecisionId =
      deps.createDecisionId ?? (() => createDecisionCardId());
  }

  classify(input: SteerClassifyInput): ClassifyResult {
    return classifySteering(input);
  }

  /**
   * Apply classification: persist-ready SteeringEvent (+ optional DecisionCard),
   * enqueue into LiveSteeringQueue only for live_steer/append.
   * Never silently injects on conflict_gate.
   */
  async apply(input: ApplySteeringInput): Promise<ApplySteeringResult> {
    const classification = input.forceClass
      ? {
          class: input.forceClass,
          reason: `forced:${input.forceClass}`,
          priority:
            input.forceClass === "live_steer" ||
            input.forceClass === "conflict_gate"
              ? ("urgent" as const)
              : ("normal" as const),
          badge:
            input.forceClass === "live_steer"
              ? ("hot_injected" as const)
              : input.forceClass === "append"
                ? ("queued_next" as const)
                : input.forceClass === "auto_fork"
                  ? ("forked_parallel" as const)
                  : undefined,
        }
      : this.classify(input);

    const timestamp = this.now();
    const eventId = (input.eventId ?? this.createEventId()) as SteeringEvent["id"];

    if (classification.class === "conflict_gate") {
      const decisionCard = buildConflictDecisionCard({
        orgId: input.orgId,
        clone: input.clone,
        text: input.text,
        reason: classification.reason,
        id: this.createDecisionId(),
        now: timestamp,
      });
      const event: SteeringEvent = {
        schemaVersion: 1,
        id: eventId,
        orgId: input.orgId,
        cloneId: input.cloneId,
        class: "conflict_gate",
        text: input.text,
        priority: classification.priority,
        decisionCardId: decisionCard.id,
        createdAt: timestamp,
      };
      return {
        classification,
        event,
        decisionCard,
        enqueued: false,
        shouldFork: false,
      };
    }

    if (classification.class === "auto_fork") {
      const event: SteeringEvent = {
        schemaVersion: 1,
        id: eventId,
        orgId: input.orgId,
        cloneId: input.cloneId,
        class: "auto_fork",
        text: input.text,
        priority: classification.priority,
        badge: "forked_parallel",
        createdAt: timestamp,
      };
      return {
        classification,
        event,
        enqueued: false,
        shouldFork: true,
      };
    }

    // live_steer | append → enqueue
    const priority =
      classification.class === "live_steer" ? "urgent" : "normal";
    const queue = this.getQueue?.(input.cloneId);
    let enqueued = false;
    if (queue) {
      await queue.enqueue({
        id: eventId,
        text: input.text,
        priority,
        timestamp,
      });
      enqueued = true;
    }

    const event: SteeringEvent = {
      schemaVersion: 1,
      id: eventId,
      orgId: input.orgId,
      cloneId: input.cloneId,
      class: classification.class,
      text: input.text,
      priority,
      badge: classification.badge,
      createdAt: timestamp,
    };

    return {
      classification,
      event,
      enqueued,
      ...(enqueued ? { enqueueId: eventId } : {}),
      shouldFork: false,
    };
  }
}

export function createSteeringRouter(
  deps: SteeringRouterDeps = {},
): SteeringRouter {
  return new SteeringRouter(deps);
}
