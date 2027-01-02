/**
 * Organization v2 — backend Wave 1–3 barrel (Phases A1–A4 + Wave 3 audit).
 *
 * Frontend workbench UI components remain on the graph track; this barrel
 * exposes backend contracts, engines, HTTP/IPC facades, and snapshot adapters.
 */

export {
  ORG_V2_ROOT_REL,
  OrganizationV2Store,
  createOrganizationV2Store,
  ensureOrgV2Layout,
  importLegacyWorkforceDefinitions,
  orgV2Root,
  type LegacyWorkforceImportResult,
  type OrgV2StoreOptions,
} from "./store.js";

export {
  buildPromotionCandidate,
  charterRuleFingerprint,
  diffCharterPatch,
  resolveCharter,
  rulesConflict,
  rulesSubjectOverlap,
  weakensParent,
  type ResolveCharterInput,
} from "./charter-resolve.js";

export {
  projectOrganizationSnapshot,
  projectSteerAckForFrontend,
  type OrganizationV2FrontendSnapshot,
  type OrgV2FrontendCharterRule,
} from "./snapshot-projection.js";

export {
  OrganizationNextGenBridge,
  createOrganizationNextGenBridge,
  specialistBlueprintFromOrg,
  toCreateInstancePrivacy,
  type BindBlueprintInstanceResult,
  type ExportExperienceGuardResult,
  type NextGenBridgeOptions,
} from "./next-gen-bridge.js";

export {
  STEER_CONFIDENCE_FLOOR,
  SteeringRouter,
  classifySteering,
  createSteeringRouter,
  type ApplySteeringInput,
  type ApplySteeringResult,
  type ClassifyResult,
  type SteeringRouterDeps,
} from "./steering-router.js";

export {
  CloneProvisioner,
  createCloneProvisioner,
  type CloneProvisionerOptions,
  type ForkCloneInput,
  type PromoteRuleInput,
  type ProvisionCloneInput,
  type ProvisionCloneResult,
} from "./clone-provisioner.js";

export {
  COORDINATOR_ACK_LATENCY_BUDGET_MS,
  CoordinatorService,
  createCoordinatorService,
  type CoordinatorServiceOptions,
  type ResolveDecisionInput,
  type SteerCloneInput,
  type SteerCloneResult,
} from "./coordinator-service.js";

export {
  ArtifactContractRunner,
  createArtifactContractRunner,
  type ArtifactContractRunnerOptions,
  type ArtifactValidateResult,
} from "./artifact-contract.js";

export {
  SharedBlackboard,
  createSharedBlackboard,
  type BlackboardFilter,
  type BlackboardPublishInput,
  type BlackboardSubscriber,
  type SharedBlackboardOptions,
} from "./blackboard.js";

export {
  VerificationGateRunner,
  createVerificationGateRunner,
  type GateObjectiveSignals,
  type RunGateResult,
  type VerificationGateRunnerOptions,
} from "./verification-gate.js";

export {
  WarRoomLifecycle,
  createWarRoomLifecycle,
  type CreateWarRoomInput,
  type SummarizeWarRoomInput,
  type WarRoomLifecycleOptions,
} from "./war-room.js";

export {
  BudgetDeadlineGovernor,
  createBudgetDeadlineGovernor,
  type BudgetDeadlineGovernorOptions,
  type BudgetObservation,
  type TokenUsageDelta,
} from "./budget-governor.js";

export {
  DecisionBridge,
  createDecisionBridge,
  type AdvisoryBridgeMapInput,
  type DecisionBridgeOptions,
  type ExecutiveBriefing,
  type ResolveAdvisoryDecisionInput,
} from "./decision-bridge.js";

export {
  OrgV2EventBus,
  createOrgV2EventBus,
  type OrgV2EventBusOptions,
  type OrgV2EventListener,
  type Unsubscribe as OrgV2Unsubscribe,
} from "./ws-events.js";

export {
  OrganizationV2ApiFacade,
  createOrganizationV2ApiFacade,
  type OrganizationV2ApiFacadeOptions,
} from "./api-facade.js";

export {
  ORGANIZATION_V2_ROUTE_PATHS,
  ORG_V2_ARTIFACTS_DELIVER_PATH,
  ORG_V2_ARTIFACTS_UPSERT_PATH,
  ORG_V2_BLACKBOARD_PATH,
  ORG_V2_BLUEPRINTS_PATH,
  ORG_V2_BRIEFING_PATH,
  ORG_V2_BUDGET_USAGE_PATH,
  ORG_V2_CHARTER_PROMOTE_PATH,
  ORG_V2_CHARTER_RESOLVE_PATH,
  ORG_V2_CLONES_COMPLETE_PATH,
  ORG_V2_CLONES_CREATE_PATH,
  ORG_V2_CLONES_FORK_PATH,
  ORG_V2_CLONES_LAUNCH_PATH,
  ORG_V2_CLONES_PATH,
  ORG_V2_CLONES_PREVIEW_PATH,
  ORG_V2_DECISIONS_PATH,
  ORG_V2_DECISIONS_RESOLVE_PATH,
  ORG_V2_EVENTS_RECENT_PATH,
  ORG_V2_GATES_RUN_PATH,
  ORG_V2_GATES_UPSERT_PATH,
  ORG_V2_ORGANIZATION_PATH,
  ORG_V2_PODS_PATH,
  ORG_V2_SNAPSHOT_PATH,
  ORG_V2_STEER_PATH,
  ORG_V2_WAR_ROOMS_ARCHIVE_PATH,
  ORG_V2_WAR_ROOMS_PATH,
  createOrganizationV2RouteState,
  registerOrganizationV2Routes,
  type OrganizationV2RouteDeps,
  type OrganizationV2RouteState,
} from "./organization-v2-routes.js";
