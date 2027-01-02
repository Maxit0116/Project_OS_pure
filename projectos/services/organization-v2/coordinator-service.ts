/**
 * Organization v2 — Always-Available Coordinator (control plane).
 *
 * Fast, non-blocking ACK path wired to LiveSteeringQueue + OrgV2Store.
 * Spec latency budget: p95 < 1s for steer ACK (enforced in tests with fake clock/queue).
 */
import {
  createLiveSteeringQueue,
  type LiveSteeringQueue,
} from "../harness/turn-checkpoint-steering.js";
import type {
  CloneId,
  DecisionCard,
  MissionClone,
  SteeringAck,
  SteeringEvent,
} from "../../contracts/organization-v2.js";
import { resolveCharter } from "./charter-resolve.js";
import {
  CloneProvisioner,
  createCloneProvisioner,
  type ForkCloneInput,
  type ProvisionCloneInput,
  type ProvisionCloneResult,
} from "./clone-provisioner.js";
import type { OrganizationNextGenBridge } from "./next-gen-bridge.js";
import {
  createSteeringRouter,
  SteeringRouter,
  type ApplySteeringResult,
} from "./steering-router.js";
import type { OrganizationV2Store } from "./store.js";

/** Soft contract used by latency tests — ACK path must stay under this. */
export const COORDINATOR_ACK_LATENCY_BUDGET_MS = 1_000;

export type CoordinatorServiceOptions = {
  store: OrganizationV2Store;
  bridge?: OrganizationNextGenBridge | undefined;
  router?: SteeringRouter;
  provisioner?: CloneProvisioner;
  /** Optional injected queues (tests). */
  queues?: Map<CloneId, LiveSteeringQueue>;
  now?: () => string;
  /** Optional clock for latency measurement (tests). */
  hrtime?: () => bigint;
};

export type SteerCloneInput = {
  cloneId: CloneId;
  text: string;
  eventId?: string | undefined;
  modelHint?: Parameters<SteeringRouter["classify"]>[0]["modelHint"];
  forceClass?: Parameters<SteeringRouter["apply"]>[0]["forceClass"];
};

export type SteerCloneResult = SteeringAck & {
  classification: ApplySteeringResult["classification"];
  enqueued: boolean;
};

export type ResolveDecisionInput = {
  id: DecisionCard["id"];
  action: "accept" | "reject" | "ask_more";
  note?: string;
};

export class CoordinatorService {
  readonly store: OrganizationV2Store;
  readonly router: SteeringRouter;
  readonly provisioner: CloneProvisioner;
  private readonly bridge: OrganizationNextGenBridge | undefined;
  private readonly queues: Map<CloneId, LiveSteeringQueue>;
  private readonly now: () => string;
  private readonly hrtime: () => bigint;

  constructor(options: CoordinatorServiceOptions) {
    this.store = options.store;
    this.bridge = options.bridge;
    this.queues = options.queues ?? new Map();
    this.now = options.now ?? (() => new Date().toISOString());
    this.hrtime = options.hrtime ?? (() => process.hrtime.bigint());

    this.router =
      options.router ??
      createSteeringRouter({
        getQueue: (cloneId) => this.getOrCreateQueue(cloneId),
        now: this.now,
      });

    this.provisioner =
      options.provisioner ??
      createCloneProvisioner({
        store: this.store,
        ...(this.bridge ? { bridge: this.bridge } : {}),
        now: this.now,
      });
  }

  getOrCreateQueue(cloneId: CloneId): LiveSteeringQueue {
    let queue = this.queues.get(cloneId);
    if (!queue) {
      queue = createLiveSteeringQueue();
      this.queues.set(cloneId, queue);
    }
    return queue;
  }

  /** Test / worker helper — exposes the bound queue without creating if absent. */
  peekQueue(cloneId: CloneId): LiveSteeringQueue | undefined {
    return this.queues.get(cloneId);
  }

  resolveCharterForClone(cloneId: CloneId) {
    const clone = this.store.readClone(cloneId);
    if (!clone) {
      throw new Error(`Unknown clone: ${cloneId}`);
    }
    return resolveCharter({
      orgRules: this.store.readOrgRules(),
      podRules: this.store.readPodRules(clone.podId),
      blueprintRules: this.store.readBlueprintRules(clone.blueprintId),
      clonePatchRules: this.store.readClonePatchRules(clone.clonePatchRuleIds),
    });
  }

  createClone(input: ProvisionCloneInput): ProvisionCloneResult {
    return this.provisioner.provision({
      ...input,
      bindNextGenInstance:
        input.bindNextGenInstance ?? Boolean(this.bridge),
    });
  }

  forkClone(input: ForkCloneInput): ProvisionCloneResult {
    return this.provisioner.fork(input);
  }

  /**
   * Human steer turn — non-blocking ACK control plane.
   * Always returns accepted:true (never a 429-style input disable).
   */
  async steerClone(input: SteerCloneInput): Promise<SteerCloneResult> {
    const started = this.hrtime();
    const clone = this.store.readClone(input.cloneId);
    if (!clone) {
      throw new Error(`Unknown clone: ${input.cloneId}`);
    }
    const org = this.store.requireOrganization();
    const resolvedCharter = this.resolveCharterForClone(clone.id);
    const openCards = this.store
      .listDecisions({ status: "open" })
      .filter((card) => card.cloneId === clone.id)
      .map((card) => card.id);

    // Ensure queue exists for live_steer/append path before classify/apply.
    this.getOrCreateQueue(clone.id);

    const applied = await this.router.apply({
      orgId: org.id,
      cloneId: clone.id,
      clone,
      text: input.text,
      cloneStatus: clone.status,
      resolvedCharter,
      openDecisionCardIds: openCards,
      ...(input.modelHint ? { modelHint: input.modelHint } : {}),
      ...(input.forceClass ? { forceClass: input.forceClass } : {}),
      ...(input.eventId ? { eventId: input.eventId } : {}),
    });

    let event: SteeringEvent = applied.event;
    let forkedClone: MissionClone | undefined;
    let decisionCard = applied.decisionCard;

    if (applied.shouldFork) {
      const forked = this.provisioner.fork({
        parentCloneId: clone.id,
        missionPrompt: input.text,
      });
      forkedClone = forked.clone;
      event = {
        ...event,
        forkedCloneId: forked.clone.id,
        badge: "forked_parallel",
      };
    }

    if (decisionCard) {
      decisionCard = this.store.writeDecision(decisionCard);
      if (applied.classification.class === "conflict_gate") {
        this.store.writeClone({
          ...clone,
          status: "awaiting_human",
          updatedAt: this.now(),
        });
      }
    }

    this.store.appendSteeringEvent(event);

    const ended = this.hrtime();
    const latencyMs = Number(ended - started) / 1_000_000;

    return {
      accepted: true,
      event,
      decisionCard,
      forkedClone,
      latencyMs,
      classification: applied.classification,
      enqueued: applied.enqueued,
    };
  }

  async resolveDecisionCard(
    input: ResolveDecisionInput,
  ): Promise<DecisionCard> {
    const existing = this.store.readDecision(input.id);
    if (!existing) {
      throw new Error(`Unknown decision card: ${input.id}`);
    }
    if (existing.status !== "open") {
      return existing;
    }

    const timestamp = this.now();
    let nextStatus: DecisionCard["status"] = "deferred";
    if (input.action === "accept") nextStatus = "accepted";
    if (input.action === "reject") nextStatus = "rejected";
    if (input.action === "ask_more") nextStatus = "open";

    const updated = this.store.writeDecision({
      ...existing,
      status: nextStatus,
      resolvedAt: input.action === "ask_more" ? undefined : timestamp,
      resolvedBy: input.action === "ask_more" ? undefined : "human",
      body:
        input.note && input.action !== "ask_more"
          ? {
              en: `${existing.body.en}\n\nNote: ${input.note}`,
              zh: `${existing.body.zh}\n\n备注：${input.note}`,
            }
          : existing.body,
    });

    if (input.action === "accept" && updated.variant === "org_expansion") {
      this.provisioner.applyAcceptedPromotion(updated);
    }

    if (
      input.action === "accept" &&
      updated.cloneId &&
      updated.variant === "conflict"
    ) {
      const clone = this.store.readClone(updated.cloneId);
      if (clone && clone.status === "awaiting_human") {
        this.store.writeClone({
          ...clone,
          status: "running",
          updatedAt: timestamp,
        });
      }
    }

    return updated;
  }
}

export function createCoordinatorService(
  options: CoordinatorServiceOptions,
): CoordinatorService {
  return new CoordinatorService(options);
}
