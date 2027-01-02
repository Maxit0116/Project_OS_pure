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
import type { OrganizationNextGenBridge } from "./next-gen-bridge.js";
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
    this.coordinator = createCoordinatorService({
      store: this.store,
      ...(options.bridge ? { bridge: options.bridge } : {}),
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
      events: this.events,
      now: this.now,
    });
  }

  // ---- Organization ------------------------------------------------------------

  async getOrganization(): Promise<Organization> {
    return this.store.requireOrganization();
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
    const result = await this.coordinator.steerClone(input);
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

  async appendCloneDecisionMessage(_input: {
    cloneId: CloneId;
    role: "human" | "coordinator";
    text: string;
  }): Promise<void> {
    // Decision-thread messages are projected via DecisionCards in Wave 2;
    // persistence of free-form chat lands with graph-track workspace UI.
    return;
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
    return this.decisions.resolveDecision(input);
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
}

export function createOrganizationV2ApiFacade(
  options: OrganizationV2ApiFacadeOptions,
): OrganizationV2ApiFacade {
  return new OrganizationV2ApiFacade(options);
}
