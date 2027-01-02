/**
 * Organization v2 — API facade (Phase A4).
 *
 * Stable LocalApi / HTTP surface over store + coordinator + primitives.
 * Spec: docs/organization-v2/02-backend-architecture-and-steering.md §7.2.
 */
import type {
  ArtifactContract,
  BlackboardEntry,
  BlueprintId,
  CharterRule,
  CharterTier,
  CloneId,
  ContractId,
  DecisionCard,
  DecisionCardId,
  DecisionResolveAction,
  DepartmentPod,
  EphemeralWarRoom,
  GateId,
  MissionClone,
  NextGenBotBlueprint,
  Organization,
  OrgV2PushEvent,
  PodId,
  ResolvedCharter,
  RuleId,
  VerificationGate,
  WarRoomId,
  WorktreeBinding,
} from "../../contracts/organization-v2.js";
import {
  createArtifactContractRunner,
  type ArtifactContractRunner,
  type ArtifactValidateResult,
} from "./artifact-contract.js";
import {
  createSharedBlackboard,
  type BlackboardPublishInput,
  type SharedBlackboard,
} from "./blackboard.js";
import {
  createBudgetDeadlineGovernor,
  type BudgetDeadlineGovernor,
  type BudgetObservation,
  type TokenUsageDelta,
} from "./budget-governor.js";
import {
  createCoordinatorService,
  type CoordinatorService,
  type SteerCloneInput,
  type SteerCloneResult,
} from "./coordinator-service.js";
import {
  createDecisionBridge,
  type DecisionBridge,
  type ExecutiveBriefing,
} from "./decision-bridge.js";
import {
  createOrganizationNextGenBridge,
  type OrganizationNextGenBridge,
} from "./next-gen-bridge.js";
import {
  projectOrganizationSnapshot,
  projectSteerAckForFrontend,
  type OrganizationV2FrontendSnapshot,
} from "./snapshot-projection.js";
import {
  createOrganizationV2Store,
  type OrganizationV2Store,
  type OrgV2StoreOptions,
} from "./store.js";
import {
  createVerificationGateRunner,
  type GateObjectiveSignals,
  type RunGateResult,
  type VerificationGateRunner,
} from "./verification-gate.js";
import {
  createWarRoomLifecycle,
  type CreateWarRoomInput,
  type SummarizeWarRoomInput,
  type WarRoomLifecycle,
} from "./war-room.js";
import {
  createOrgV2EventBus,
  type OrgV2EventBus,
  type OrgV2EventListener,
  type Unsubscribe,
} from "./ws-events.js";

export type OrganizationV2ApiFacadeOptions = {
  store?: OrganizationV2Store;
  storeOptions?: OrgV2StoreOptions;
  workspaceRoot: string;
  bridge?: OrganizationNextGenBridge;
  /** When true (default), attach a Next-Gen bridge for instance bind / flowback. */
  enableNextGenBridge?: boolean;
  events?: OrgV2EventBus;
  now?: () => string;
};

export class OrganizationV2ApiFacade {
  readonly store: OrganizationV2Store;
  readonly events: OrgV2EventBus;
  readonly coordinator: CoordinatorService;
  readonly blackboard: SharedBlackboard;
  readonly artifacts: ArtifactContractRunner;
  readonly gates: VerificationGateRunner;
  readonly warRooms: WarRoomLifecycle;
  readonly budget: BudgetDeadlineGovernor;
  readonly decisions: DecisionBridge;
  private readonly now: () => string;

  readonly bridge: OrganizationNextGenBridge | undefined;

  constructor(options: OrganizationV2ApiFacadeOptions) {
    this.now = options.now ?? (() => new Date().toISOString());
    this.store =
      options.store ??
      createOrganizationV2Store({
        workspaceRoot: options.workspaceRoot,
        ...(options.storeOptions ?? {}),
        now: this.now,
      });
    this.events =
      options.events ??
      createOrgV2EventBus({
        now: this.now,
      });
    const enableBridge = options.enableNextGenBridge !== false;
    this.bridge =
      options.bridge ??
      (enableBridge
        ? createOrganizationNextGenBridge({
            store: this.store,
            now: this.now,
          })
        : undefined);
    this.coordinator = createCoordinatorService({
      store: this.store,
      ...(this.bridge ? { bridge: this.bridge } : {}),
      now: this.now,
    });
    this.blackboard = createSharedBlackboard({
      store: this.store,
      events: this.events,
      now: this.now,
    });
    this.artifacts = createArtifactContractRunner({
      store: this.store,
      blackboard: this.blackboard,
      events: this.events,
      now: this.now,
      workspaceRoot: options.workspaceRoot,
    });
    this.gates = createVerificationGateRunner({
      store: this.store,
      events: this.events,
      now: this.now,
      workspaceRoot: options.workspaceRoot,
    });
    this.warRooms = createWarRoomLifecycle({
      store: this.store,
      blackboard: this.blackboard,
      events: this.events,
      now: this.now,
    });
    this.budget = createBudgetDeadlineGovernor({
      store: this.store,
      events: this.events,
      blackboard: this.blackboard,
      now: this.now,
    });
    this.decisions = createDecisionBridge({
      store: this.store,
      budgetGovernor: this.budget,
      provisioner: this.coordinator.provisioner,
      events: this.events,
      now: this.now,
    });
  }

  // ---- Organization ------------------------------------------------------------

  async getOrganization(): Promise<Organization> {
    return this.store.requireOrganization();
  }

  /**
   * Frontend-facing OrganizationSnapshot projection (graph organizationV2Client).
   */
  async getSnapshot(): Promise<OrganizationV2FrontendSnapshot> {
    const briefing = this.decisions.buildExecutiveBriefing();
    return projectOrganizationSnapshot({
      store: this.store,
      briefing,
      now: this.now,
    });
  }

  async previewCloneFromPrompt(input: {
    blueprintId: BlueprintId;
    podId: PodId;
    missionPrompt: string;
    ruleDiff?: CharterRule[];
  }) {
    return this.coordinator.provisioner.previewRuleDiff(input);
  }

  async launchCloneFromPreview(input: {
    blueprintId: BlueprintId;
    podId: PodId;
    missionPrompt: string;
    ruleDiff?: CharterRule[];
    /** When false, refuse launch if unresolved forbid_override conflicts remain. */
    allowConflicts?: boolean;
    worktree?: Partial<WorktreeBinding> &
      Pick<WorktreeBinding, "branchName" | "baseRef" | "repoRoot">;
  }): Promise<{ clone: MissionClone; ruleDiffCardId?: DecisionCardId }> {
    const preview = this.coordinator.provisioner.previewRuleDiff({
      blueprintId: input.blueprintId,
      podId: input.podId,
      missionPrompt: input.missionPrompt,
      ...(input.ruleDiff ? { ruleDiff: input.ruleDiff } : {}),
    });
    if (!preview.readyToLaunch && input.allowConflicts !== true) {
      throw new Error(
        "Rule Diff has unresolved forbid_override conflicts — refuse launch",
      );
    }
    const keptPatches = (input.ruleDiff ?? preview.applied).filter((rule) => {
      const row = preview.rows.find(
        (r) => r.patchStatement === rule.statement,
      );
      return !row?.conflict || row.keepParent === false;
    });
    return this.createCloneFromPrompt({
      blueprintId: input.blueprintId,
      podId: input.podId,
      missionPrompt: input.missionPrompt,
      ...(input.worktree ? { worktree: input.worktree } : {}),
      ruleDiff: keptPatches,
    });
  }

  async updateOrganization(
    patch: Partial<Organization>,
  ): Promise<Organization> {
    const org = this.store.requireOrganization();
    return this.store.writeOrganization({ ...org, ...patch, id: org.id });
  }

  // ---- Pods / Blueprints / Clones ---------------------------------------------

  async listPods(): Promise<DepartmentPod[]> {
    return this.store.listPods();
  }

  async upsertPod(pod: DepartmentPod): Promise<DepartmentPod> {
    return this.store.writePod(pod);
  }

  async listBlueprints(): Promise<NextGenBotBlueprint[]> {
    return this.store.listBlueprints();
  }

  async upsertBlueprint(
    bp: NextGenBotBlueprint,
  ): Promise<NextGenBotBlueprint> {
    return this.store.writeBlueprint(bp);
  }

  async listClones(filter?: {
    podId?: PodId;
    status?: MissionClone["status"] | MissionClone["status"][];
  }): Promise<MissionClone[]> {
    return this.store.listClones(filter);
  }

  async createCloneFromPrompt(input: {
    blueprintId: BlueprintId;
    missionPrompt: string;
    podId: PodId;
    worktree?: Partial<WorktreeBinding> &
      Pick<WorktreeBinding, "branchName" | "baseRef" | "repoRoot">;
    ruleDiff?: CharterRule[];
  }): Promise<{ clone: MissionClone; ruleDiffCardId?: DecisionCardId }> {
    const result = this.coordinator.createClone({
      blueprintId: input.blueprintId,
      podId: input.podId,
      missionPrompt: input.missionPrompt,
      ...(input.worktree ? { worktree: input.worktree } : {}),
      ...(input.ruleDiff ? { ruleDiff: input.ruleDiff } : {}),
      status: "running",
    });
    this.events.publish({
      type: "clone.spawned",
      clone: result.clone,
      ts: this.now(),
    });
    this.events.publish({
      type: "clone.status",
      cloneId: result.clone.id,
      status: result.clone.status,
      ts: this.now(),
    });
    return {
      clone: result.clone,
      ...(result.conflictDecisionCard
        ? { ruleDiffCardId: result.conflictDecisionCard.id }
        : {}),
    };
  }

  async forkClone(input: {
    parentCloneId: CloneId;
    missionPrompt: string;
    ruleDiff?: CharterRule[];
  }): Promise<MissionClone> {
    const result = this.coordinator.forkClone({
      parentCloneId: input.parentCloneId,
      missionPrompt: input.missionPrompt,
      ...(input.ruleDiff ? { ruleDiff: input.ruleDiff } : {}),
    });
    this.events.publish({
      type: "clone.spawned",
      clone: result.clone,
      ts: this.now(),
    });
    return result.clone;
  }

  // ---- Charter ----------------------------------------------------------------

  async resolveCharter(cloneId: CloneId): Promise<ResolvedCharter> {
    return this.coordinator.resolveCharterForClone(cloneId);
  }

  async proposeRulePromotion(
    ruleId: RuleId,
    targetTier: Exclude<CharterTier, "clone_patch">,
    cloneId: CloneId,
  ): Promise<DecisionCard> {
    return this.coordinator.provisioner.proposeRulePromotion({
      ruleId,
      cloneId,
      targetTier,
    });
  }

  // ---- Steering ---------------------------------------------------------------

  async steerClone(input: SteerCloneInput): Promise<SteerCloneResult> {
    this.store.appendDecisionThreadMessage(input.cloneId, {
      role: "human",
      text: input.text,
    });
    const result = await this.coordinator.steerClone(input);
    this.store.appendDecisionThreadMessage(input.cloneId, {
      role: "coordinator",
      text: `ACK ${result.classification.class}`,
      steeringClass: result.classification.class,
      ...(result.decisionCard
        ? { decisionCardId: result.decisionCard.id }
        : {}),
    });
    this.events.publish({
      type: "steering.ack",
      event: result.event,
      ts: this.now(),
    });
    if (result.decisionCard) {
      this.events.publish({
        type: "decision.upsert",
        card: result.decisionCard,
        ts: this.now(),
      });
    }
    if (result.forkedClone) {
      this.events.publish({
        type: "clone.spawned",
        clone: result.forkedClone,
        ts: this.now(),
      });
    }
    return result;
  }

  /**
   * Frontend-shaped steer response used by preload organizationV2 adapter.
   */
  async steerCloneForFrontend(input: SteerCloneInput) {
    const result = await this.steerClone(input);
    return {
      ...projectSteerAckForFrontend({
        class: result.classification.class,
        eventId: result.event.id,
        ...(result.event.badge ? { badge: result.event.badge } : {}),
        ...(result.decisionCard ? { decisionCard: result.decisionCard } : {}),
        ...(result.forkedClone ? { forkedClone: result.forkedClone } : {}),
      }),
      forkedClone: result.forkedClone,
      decisionCard: result.decisionCard,
      event: result.event,
      latencyMs: result.latencyMs,
      accepted: true as const,
    };
  }

  async appendCloneDecisionMessage(input: {
    cloneId: CloneId;
    role: "human" | "coordinator";
    text: string;
  }): Promise<void> {
    this.store.appendDecisionThreadMessage(input.cloneId, {
      role: input.role,
      text: input.text,
    });
  }

  // ---- Decisions --------------------------------------------------------------

  async listDecisionCards(filter?: {
    status?: DecisionCard["status"];
  }): Promise<DecisionCard[]> {
    return this.store.listDecisions(filter);
  }

  async resolveDecisionCard(input: {
    id: DecisionCardId;
    action: DecisionResolveAction;
    note?: string;
  }): Promise<DecisionCard> {
    const result = this.decisions.resolveDecisionWithEffects(input);
    const normalized =
      input.action === "follow_up" ? "ask_more" : input.action;
    if (input.note && normalized === "ask_more" && result.card.cloneId) {
      this.store.appendDecisionThreadMessage(result.card.cloneId, {
        role: "human",
        text: input.note,
        decisionCardId: result.card.id,
      });
    }
    return result.card;
  }

  async getExecutiveBriefing(podId?: PodId): Promise<ExecutiveBriefing> {
    return this.decisions.buildExecutiveBriefing(
      podId ? { podId } : undefined,
    );
  }

  // ---- Primitives -------------------------------------------------------------

  async publishBlackboard(
    entry: BlackboardPublishInput,
  ): Promise<BlackboardEntry> {
    return this.blackboard.publish(entry);
  }

  async deliverArtifact(
    contractId: ContractId,
    artifactUri: string,
  ): Promise<ArtifactValidateResult> {
    return this.artifacts.validateAndDeliver(contractId, artifactUri);
  }

  async upsertArtifactContract(
    contract: ArtifactContract,
  ): Promise<ArtifactContract> {
    return this.store.writeArtifactContract(contract);
  }

  async runVerificationGate(
    gateId: GateId,
    signals?: GateObjectiveSignals,
  ): Promise<RunGateResult> {
    return this.gates.runGate(gateId, signals);
  }

  async upsertVerificationGate(
    gate: VerificationGate,
  ): Promise<VerificationGate> {
    return this.store.writeGate(gate);
  }

  async createWarRoom(input: CreateWarRoomInput): Promise<EphemeralWarRoom> {
    return this.warRooms.createWarRoom(input);
  }

  async archiveWarRoom(
    warRoomId: WarRoomId,
    summary = "Archived via API",
  ): Promise<EphemeralWarRoom> {
    const result = await this.warRooms.summarizeAndArchive({
      warRoomId,
      summary,
    } satisfies SummarizeWarRoomInput);
    return result.room;
  }

  async recordCloneUsage(
    cloneId: CloneId,
    delta: TokenUsageDelta,
  ): Promise<BudgetObservation> {
    return this.budget.recordUsage(cloneId, delta);
  }

  // ---- Push -------------------------------------------------------------------

  subscribe(listener: OrgV2EventListener): Unsubscribe {
    return this.events.subscribe(listener);
  }

  publishPushEvent(event: OrgV2PushEvent): void {
    this.events.publish(event);
  }

  emitCloneToolLog(cloneId: CloneId, chunk: string): void {
    this.events.publish({
      type: "clone.tool_log",
      cloneId,
      chunk,
      ts: this.now(),
    });
  }

  /**
   * Mark a verified MissionClone succeeded and flow credentials/experience back
   * to the parent Blueprint without copying raw clone chat transcripts.
   */
  async completeCloneVerified(input: {
    cloneId: CloneId;
    approachSummary: string;
    passAt1?: boolean;
    objectiveSignals?: Record<string, boolean>;
  }): Promise<{
    clone: MissionClone;
    blueprint?: NextGenBotBlueprint;
    receiptId?: string;
  }> {
    const clone = this.store.readClone(input.cloneId);
    if (!clone) {
      throw new Error(`Unknown clone: ${input.cloneId}`);
    }
    const timestamp = this.now();
    const succeeded = this.store.writeClone({
      ...clone,
      status: "succeeded",
      closedAt: timestamp,
      updatedAt: timestamp,
    });
    this.events.publish({
      type: "clone.status",
      cloneId: succeeded.id,
      status: "succeeded",
      ts: timestamp,
    });

    let blueprint = this.store.readBlueprint(clone.blueprintId) ?? undefined;
    let receiptId: string | undefined;
    if (this.bridge && blueprint) {
      const bound = this.bridge.createOrReuseInstance({
        orgBlueprint: blueprint,
        organization: this.store.requireOrganization(),
      });
      blueprint = bound.blueprint;
      try {
        // Objective receipt only — never attach raw clone decision-thread chat.
        const outcome = this.bridge.runtime.recordEngagementOutcome(
          bound.instance.id,
          {
            units: [],
            promote: false,
            receipt: {
              receiptId: `rcpt_${clone.id.replace(/^clone_/u, "")}`,
              userId: "local_user",
              projectId: this.store.requireOrganization().projectId,
              domainTags: [blueprint.zones.identity.domainKind],
              problemCategory: "organization_v2_clone",
              approachSummary: input.approachSummary.slice(0, 500),
              tokensUsed: clone.tokenUsage?.total ?? 0,
              objectiveSignals: {
                ciPassed: input.objectiveSignals?.compile ?? true,
                testsPassed: input.objectiveSignals?.unit_test ?? true,
                verifierPassed:
                  input.objectiveSignals?.diff_verifier ??
                  input.passAt1 ??
                  true,
                userAccepted: true,
                zeroRollback: true,
              },
              passAt1: input.passAt1 ?? true,
              sandboxSelfTest: false,
              deliveredAt: timestamp,
            },
          },
        );
        receiptId = outcome.receipt.receiptId;
        blueprint = this.store.writeBlueprint({
          ...blueprint,
          zones: {
            ...blueprint.zones,
            credentials: {
              ...blueprint.zones.credentials,
              instanceId: bound.instance.id,
              trackRecordAgentId:
                bound.instance.trackRecordAgentId ?? bound.instance.id,
              trustTier:
                blueprint.zones.credentials.trustTier ?? "emerging",
              lastReceiptAt: timestamp,
            },
          },
          updatedAt: timestamp,
        });
      } catch {
        // Flowback is best-effort; clone success still stands.
      }
    }

    return {
      clone: succeeded,
      ...(blueprint ? { blueprint } : {}),
      ...(receiptId ? { receiptId } : {}),
    };
  }

  /** Sweep war-room TTL + blackboard TTL in one governor tick. */
  async runMaintenanceSweep(): Promise<{
    archivedWarRooms: number;
    sweptBlackboard: number;
  }> {
    const archived = await this.warRooms.autoArchiveDue();
    const swept = this.budget.sweepBlackboard();
    return {
      archivedWarRooms: archived.length,
      sweptBlackboard: Array.isArray(swept) ? swept.length : 0,
    };
  }
}

export function createOrganizationV2ApiFacade(
  options: OrganizationV2ApiFacadeOptions,
): OrganizationV2ApiFacade {
  return new OrganizationV2ApiFacade(options);
}
