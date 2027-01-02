/**
 * Organization v2 — backend Wave 1 barrel (Phases A1 + A2).
 *
 * Frontend workbench UI is intentionally out of scope (graph track).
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
  weakensParent,
  type ResolveCharterInput,
} from "./charter-resolve.js";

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
