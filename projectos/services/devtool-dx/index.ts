/**
 * Milestone X12-D — DevTool DX helpers (Doctor Preflight, Spend Ledger, Git Etiquette).
 * Backend-only; no UI surface area.
 */

export {
  runDoctorPreflight,
  type DoctorBinaryProbe,
  type DoctorCheck,
  type DoctorDiskProbe,
  type DoctorGitState,
  type DoctorPreflightOptions,
  type DoctorPreflightProbes,
  type DoctorReport,
  type DoctorSandboxProbeResult,
  type DoctorStatus,
  type ProviderReachabilityResult,
} from "./doctor-preflight.js";

export {
  DEFAULT_MODEL_PRICING,
  SpendLedger,
  computeUsageCost,
  type BudgetGateResult,
  type BudgetGateStatus,
  type ModelPricing,
  type SpendEntry,
  type SpendLedgerOptions,
  type SpendProvider,
  type SpendTotals,
  type SpendUsageInput,
} from "./spend-ledger.js";

export {
  CONVENTIONAL_COMMIT_TYPES,
  GitEtiquette,
  parseConventionalSubject,
  type CommitStyleReport,
  type ConventionalCommitType,
  type FormatCommitMessageInput,
  type GitEtiquetteOptions,
  type GitRunner,
  type GitRunnerResult,
  type StagedGuardMode,
  type StagedGuardResult,
  type StagedSnapshot,
} from "./git-etiquette.js";
