/**
 * Milestone X12-D / X13-D — DevTool DX helpers (Doctor Preflight, Spend Ledger, Git Etiquette).
 * Backend-only; no UI surface area. X13-D exposes JSON routes and a CLI.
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
  GIT_ETIQUETTE_LIVE_COMMIT_BOUNDARY,
  guardStagedPaths,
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

export {
  SPEND_ABORT_ON_HARD_PAUSE_ENV,
  SPEND_LEDGER_ACCOUNTING_NOTE,
  budgetGateAbortsRun,
  getProcessSpendLedger,
  isEvalRun,
  readSpendLedger,
  recordLiveModelUsage,
  replaceProcessSpendLedger,
  resetProcessSpendLedger,
  type SpendReadResult,
} from "./spend-accounting.js";

export {
  DEVTOOL_DOCTOR_PATH,
  DEVTOOL_GIT_ETIQUETTE_PATH,
  DEVTOOL_GIT_GUARD_PATH,
  DEVTOOL_SPEND_PATH,
  registerDevtoolDxRoutes,
  type DevtoolDxRouteDeps,
  type DevtoolDxRouteRegistrar,
} from "./local-api-routes.js";
