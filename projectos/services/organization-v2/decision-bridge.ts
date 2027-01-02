/**
 * Organization v2 — Advisory & Executive Briefing Bridge (Phase A3).
 *
 * Maps ProactiveAdvisoryEngine Unknown Unknowns insights into Organization
 * v2 DecisionCards, supports 3-action resolution (accept / reject /
 * ask_more|follow_up), and aggregates Lead Bot executive briefings.
 */
import {
  createDecisionCardId,
  normalizeDecisionResolveAction,
  type CloneId,
  type DecisionCard,
  type DecisionResolveAction,
  type IsoTimestamp,
  type MissionClone,
  type PodId,
} from "../../contracts/organization-v2.js";
import {
  createProactiveAdvisoryEngine,
  type AdvisoryEvaluationResult,
  type EvaluateInflectionInput,
  type ProactiveAdvisoryEngine,
  type SurfacedAdvisory,
} from "../next-gen-bot/proactive-advisory-engine.js";
import type { CloneProvisioner } from "./clone-provisioner.js";
import type { OrganizationV2Store } from "./store.js";
import type { OrgV2EventBus } from "./ws-events.js";
import type { BudgetDeadlineGovernor } from "./budget-governor.js";

export type AdvisoryBridgeMapInput = {
  evaluation: AdvisoryEvaluationResult;
  orgId: DecisionCard["orgId"];
  podId?: PodId;
  cloneId?: CloneId;
  /** Cap interrupt/drawer cards mapped into open triage (default 3). */
  maxOpenCards?: number;
};

export type ResolveAdvisoryDecisionInput = {
  id: DecisionCard["id"];
  action: DecisionResolveAction;
  note?: string;
};

export type ExecutiveBriefing = {
  orgId: DecisionCard["orgId"];
  podId?: PodId;
  generatedAt: IsoTimestamp;
  activeCloneCount: number;
  openDecisionCount: number;
  openGateCount: number;
  pausedBudgetCloneIds: CloneId[];
  advisoryCardIds: DecisionCard["id"][];
  cards: DecisionCard[];
  summary: { en: string; zh: string };
};

export type DecisionBridgeOptions = {
  store: OrganizationV2Store;
  advisoryEngine?: ProactiveAdvisoryEngine;
  budgetGovernor?: BudgetDeadlineGovernor;
  /** When set, accepting org_expansion cards persists upward charter writes. */
  provisioner?: CloneProvisioner;
  events?: OrgV2EventBus;
  now?: () => IsoTimestamp;
  createDecisionId?: () => DecisionCard["id"];
  /** Default triage emphasis budget (advisor maxCardsPerInflection). */
  maxCardsPerInflection?: number;
};

export type ResolveDecisionResult = {
  card: DecisionCard;
  forkedClone?: MissionClone;
  resumedClone?: MissionClone;
  cancelledClone?: MissionClone;
};

function mapSeverity(
  severity: SurfacedAdvisory["severity"],
): DecisionCard["severity"] {
  return severity;
}

function advisoryToCard(input: {
  advisory: SurfacedAdvisory;
  orgId: DecisionCard["orgId"];
  podId?: PodId;
  cloneId?: CloneId;
  id: DecisionCard["id"];
  now: IsoTimestamp;
}): DecisionCard {
  const { advisory } = input;
  return {
    schemaVersion: 1,
    id: input.id,
    orgId: input.orgId,
    ...(input.podId ? { podId: input.podId } : {}),
    ...(input.cloneId ? { cloneId: input.cloneId } : {}),
    variant: "advisory",
    severity: mapSeverity(advisory.severity),
    title: {
      en: advisory.title,
      zh: advisory.title,
    },
    body: {
      en: [
        advisory.evidence.observedInProject,
        `Cost of inaction: ${advisory.evidence.costOfInaction}`,
        `Grounded in: ${advisory.evidence.groundedIn.source}/${advisory.evidence.groundedIn.refId}`,
      ].join("\n\n"),
      zh: [
        advisory.evidence.observedInProject,
        `不作为成本：${advisory.evidence.costOfInaction}`,
        `依据：${advisory.evidence.groundedIn.source}/${advisory.evidence.groundedIn.refId}`,
      ].join("\n\n"),
    },
    spotlight: {
      ...(input.podId ? { podId: input.podId } : {}),
      ...(input.cloneId ? { cloneId: input.cloneId } : {}),
    },
    actions: [
      { id: "accept", label: { en: "Accept", zh: "采纳" } },
      { id: "reject", label: { en: "Reject", zh: "驳回" } },
      { id: "ask_more", label: { en: "Follow up", zh: "追问" } },
    ],
    sourceRefs: [
      `advisory:${advisory.ruleId}`,
      `route:${advisory.route}`,
      `category:${advisory.category}`,
    ],
    status: "open",
    createdAt: input.now,
  };
}

export class DecisionBridge {
  readonly advisoryEngine: ProactiveAdvisoryEngine;
  private readonly store: OrganizationV2Store;
  private readonly budgetGovernor: BudgetDeadlineGovernor | undefined;
  private readonly provisioner: CloneProvisioner | undefined;
  private readonly events: OrgV2EventBus | undefined;
  private readonly now: () => IsoTimestamp;
  private readonly newDecisionId: () => DecisionCard["id"];
  private readonly maxCardsPerInflection: number;

  constructor(options: DecisionBridgeOptions) {
    this.store = options.store;
    this.budgetGovernor = options.budgetGovernor;
    this.provisioner = options.provisioner;
    this.events = options.events;
    this.now = options.now ?? (() => new Date().toISOString());
    this.newDecisionId =
      options.createDecisionId ?? (() => createDecisionCardId());
    this.maxCardsPerInflection = options.maxCardsPerInflection ?? 3;
    this.advisoryEngine =
      options.advisoryEngine ??
      createProactiveAdvisoryEngine({
        maxCardsPerInflection: this.maxCardsPerInflection,
        now: this.now,
      });
  }

  evaluateAndMap(
    input: EvaluateInflectionInput & {
      orgId: DecisionCard["orgId"];
      podId?: PodId;
      cloneId?: CloneId;
    },
  ): { evaluation: AdvisoryEvaluationResult; cards: DecisionCard[] } {
    const evaluation = this.advisoryEngine.evaluateInflection(input);
    const cards = this.mapAdvisoriesToDecisionCards({
      evaluation,
      orgId: input.orgId,
      ...(input.podId ? { podId: input.podId } : {}),
      ...(input.cloneId ? { cloneId: input.cloneId } : {}),
    });
    return { evaluation, cards };
  }

  mapAdvisoriesToDecisionCards(
    input: AdvisoryBridgeMapInput,
  ): DecisionCard[] {
    const max = input.maxOpenCards ?? this.maxCardsPerInflection;
    // Prefer interrupt_card then drawer_badge; silent coverage stays silent.
    const visible = input.evaluation.cards
      .filter((card) => card.route !== "silent_coverage_log")
      .slice(0, max);

    const written: DecisionCard[] = [];
    for (const advisory of visible) {
      const card = this.store.writeDecision(
        advisoryToCard({
          advisory,
          orgId: input.orgId,
          ...(input.podId ? { podId: input.podId } : {}),
          ...(input.cloneId ? { cloneId: input.cloneId } : {}),
          id: this.newDecisionId(),
          now: this.now(),
        }),
      );
      written.push(card);
      this.events?.publish({
        type: "decision.upsert",
        card,
        ts: this.now(),
      });
    }
    return written;
  }

  /**
   * Resolve a DecisionCard with accept / reject / ask_more (follow_up alias)
   * plus conflict_gate controls (abandon_and_switch / keep_and_fork).
   * For advisory cards, also records the decision on ProactiveAdvisoryEngine.
   * Side effects (promotion persist, budget resume/cancel, conflict resume/fork)
   * run on the production facade path.
   */
  resolveDecision(input: ResolveAdvisoryDecisionInput): DecisionCard {
    return this.resolveDecisionWithEffects(input).card;
  }

  resolveDecisionWithEffects(
    input: ResolveAdvisoryDecisionInput,
  ): ResolveDecisionResult {
    const existing = this.store.readDecision(input.id);
    if (!existing) {
      throw new Error(`Unknown decision card: ${input.id}`);
    }
    if (existing.status !== "open") {
      return { card: existing };
    }

    const action = normalizeDecisionResolveAction(input.action);
    const timestamp = this.now();
    let nextStatus: DecisionCard["status"] = "deferred";
    if (
      action === "accept" ||
      action === "abandon_and_switch" ||
      action === "keep_and_fork"
    ) {
      nextStatus = "accepted";
    }
    if (action === "reject") nextStatus = "rejected";
    if (action === "ask_more") nextStatus = "open";

    const noteBody =
      input.note
        ? {
            en: `${existing.body.en}\n\nNote: ${input.note}`,
            zh: `${existing.body.zh}\n\n备注：${input.note}`,
          }
        : existing.body;

    const updated = this.store.writeDecision({
      ...existing,
      status: nextStatus,
      resolvedAt: action === "ask_more" ? undefined : timestamp,
      resolvedBy: action === "ask_more" ? undefined : "human",
      body: noteBody,
      sourceRefs: [
        ...(existing.sourceRefs ?? []),
        ...(action === "abandon_and_switch" || action === "keep_and_fork"
          ? [`conflict_action:${action}`]
          : []),
      ],
    });

    if (existing.variant === "advisory") {
      const ruleRef = existing.sourceRefs?.find((ref) =>
        ref.startsWith("advisory:"),
      );
      const ruleId = ruleRef?.slice("advisory:".length);
      const categoryRef = existing.sourceRefs?.find((ref) =>
        ref.startsWith("category:"),
      );
      if (ruleId) {
        const decision =
          action === "accept"
            ? "accepted"
            : action === "reject"
              ? "dismissed"
              : "deferred";
        this.advisoryEngine.recordDeveloperDecision({
          ruleId,
          decision,
          projectStage: "mvp",
          ...(categoryRef
            ? { category: categoryRef.slice("category:".length) }
            : {}),
          ...(input.note ? { reason: input.note } : {}),
        });
      }
    }

    let resumedClone: MissionClone | undefined;
    let cancelledClone: MissionClone | undefined;
    let forkedClone: MissionClone | undefined;

    if (
      action === "accept" &&
      existing.variant === "org_expansion"
    ) {
      this.provisioner?.applyAcceptedPromotion(updated);
    }

    if (existing.variant === "budget" && existing.cloneId) {
      const clone = this.store.readClone(existing.cloneId);
      if (clone) {
        if (action === "accept" && clone.status === "paused") {
          resumedClone = this.store.writeClone({
            ...clone,
            status: "running",
            budgetPolicy: {
              ...clone.budgetPolicy,
              softTokenLimit: Math.max(
                clone.budgetPolicy.softTokenLimit,
                (clone.tokenUsage?.total ?? 0) + 1,
              ),
              hardTokenLimit: Math.max(
                clone.budgetPolicy.hardTokenLimit,
                Math.ceil(clone.budgetPolicy.hardTokenLimit * 1.25),
              ),
            },
            updatedAt: timestamp,
          });
          this.events?.publish({
            type: "clone.status",
            cloneId: resumedClone.id,
            status: "running",
            ts: timestamp,
          });
        }
        if (action === "reject") {
          cancelledClone = this.store.writeClone({
            ...clone,
            status: "cancelled",
            closedAt: timestamp,
            updatedAt: timestamp,
          });
          this.events?.publish({
            type: "clone.status",
            cloneId: cancelledClone.id,
            status: "cancelled",
            ts: timestamp,
          });
        }
      }
    }

    if (existing.variant === "conflict" && existing.cloneId) {
      const clone = this.store.readClone(existing.cloneId);
      if (clone) {
        if (action === "accept" || action === "reject") {
          if (clone.status === "awaiting_human") {
            resumedClone = this.store.writeClone({
              ...clone,
              status: "running",
              updatedAt: timestamp,
            });
            this.events?.publish({
              type: "clone.status",
              cloneId: resumedClone.id,
              status: "running",
              ts: timestamp,
            });
          }
        }
        if (action === "abandon_and_switch") {
          cancelledClone = this.store.writeClone({
            ...clone,
            status: "cancelled",
            closedAt: timestamp,
            updatedAt: timestamp,
          });
          this.events?.publish({
            type: "clone.status",
            cloneId: cancelledClone.id,
            status: "cancelled",
            ts: timestamp,
          });
        }
        if (action === "keep_and_fork" && this.provisioner) {
          if (clone.status === "awaiting_human") {
            resumedClone = this.store.writeClone({
              ...clone,
              status: "running",
              updatedAt: timestamp,
            });
          }
          const forked = this.provisioner.fork({
            parentCloneId: clone.id,
            missionPrompt:
              input.note?.trim() ||
              `Parallel fork from conflict on ${clone.id}`,
          });
          forkedClone = forked.clone;
          this.events?.publish({
            type: "clone.spawned",
            clone: forkedClone,
            ts: timestamp,
          });
        }
      }
    }

    this.events?.publish({
      type: "decision.upsert",
      card: updated,
      ts: timestamp,
    });
    return {
      card: updated,
      ...(resumedClone ? { resumedClone } : {}),
      ...(cancelledClone ? { cancelledClone } : {}),
      ...(forkedClone ? { forkedClone } : {}),
    };
  }

  /**
   * Lead Bot executive briefing: active clones, budgets, open gates, advisories.
   */
  buildExecutiveBriefing(input?: {
    podId?: PodId;
  }): ExecutiveBriefing {
    const org = this.store.requireOrganization();
    const timestamp = this.now();
    const clones = this.store.listClones(
      input?.podId ? { podId: input.podId } : undefined,
    );
    const active = clones.filter(
      (c) =>
        !["succeeded", "failed", "cancelled", "archived"].includes(c.status),
    );
    const openCards = this.store
      .listDecisions({ status: "open" })
      .filter((card) => (input?.podId ? card.podId === input.podId : true));
    const openGates = this.store
      .listGates({
        ...(input?.podId
          ? {}
          : {}),
        status: "circuit_open",
      })
      .concat(
        this.store.listGates({ status: "failed" }),
        this.store.listGates({ status: "running" }),
      );
    const pausedBudgetCloneIds = active
      .filter((c) => c.status === "paused")
      .map((c) => c.id);

    if (this.budgetGovernor && input?.podId) {
      this.budgetGovernor.evaluatePod(input.podId);
    }

    const advisoryCardIds = openCards
      .filter((c) => c.variant === "advisory")
      .slice(0, this.maxCardsPerInflection)
      .map((c) => c.id);

    const summary = {
      en: `${active.length} active clones · ${openCards.length} open decisions · ${pausedBudgetCloneIds.length} paused on budget · ${openGates.length} gates in flight/failed`,
      zh: `${active.length} 个活跃分身 · ${openCards.length} 张开放决策 · ${pausedBudgetCloneIds.length} 个预算暂停 · ${openGates.length} 个闸门进行中/失败`,
    };

    return {
      orgId: org.id,
      ...(input?.podId ? { podId: input.podId } : {}),
      generatedAt: timestamp,
      activeCloneCount: active.length,
      openDecisionCount: openCards.length,
      openGateCount: openGates.length,
      pausedBudgetCloneIds,
      advisoryCardIds,
      cards: openCards.slice(0, this.maxCardsPerInflection),
      summary,
    };
  }
}

export function createDecisionBridge(
  options: DecisionBridgeOptions,
): DecisionBridge {
  return new DecisionBridge(options);
}
