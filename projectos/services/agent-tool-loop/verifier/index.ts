/**
 * V8-2 Git-Native Independent Clean-Context Verifier (`DiffVerifier`).
 */

export type {
  VerificationTypecheckError,
  VerificationTestFailure,
  DiffSummary,
  VerificationReport,
  DiffVerifierVerdict,
  CleanContextDiffVerifierResult,
  CleanContextDiffVerifierInput,
  VerificationCommandRunner,
  RunWorkspaceVerificationOptions,
  AgentToolLoopPostEditVerifierOptions,
  ResolvedPostEditVerifier,
  PostEditVerifierState,
  PostEditVerifierEventPhase,
  PostEditVerifierEventDetail,
  CleanContextDiffVerifierDeps,
  AgentToolLoopVerifierMetrics,
} from "./types.js";

export {
  DEFAULT_VERIFICATION_TIMEOUT_MS,
  DEFAULT_MAX_DIFF_CHARS,
  DEFAULT_NODE_TEST_TIMEOUT_MS,
  collectDiffSummary,
  autoDetectTestCommand,
  ensureNodeTestTimeout,
  resolveVerificationTsc,
  isFakeTscStub,
  defaultVerificationCommandRunner,
  runWorkspaceVerification,
  formatVerificationReportSummary,
  buildDeterministicRepairPrompt,
  workspaceHasUncommittedChanges,
  snapshotWorkspaceFiles,
  workspaceFingerprintChanged,
  workspaceHasChangesSince,
  discoverWorkspaceTsconfigProjects,
  hasWorkspaceTsconfigProjects,
  looksLikeHttpSseServerSource,
} from "./workspace-verification.js";

export type { WorkspaceFileFingerprint } from "./workspace-verification.js";

export {
  emptyVerifierMetrics,
  verifierMetricsFromEvents,
} from "./metrics.js";

export {
  CLEAN_CONTEXT_SYSTEM_PROMPT,
  buildCleanContextMessages,
  parseCleanContextVerdict,
  buildCleanContextRepairPrompt,
  CleanContextDiffVerifier,
  createCleanContextDiffVerifier,
  cleanContextDiffVerifierFromRouter,
} from "./clean-context-diff-verifier.js";

export {
  DEFAULT_SPEC_DIFF_CHAR_BUDGET,
  SPEC_VERIFIER_PRE_EXHAUSTION_REMAINING_TURNS,
  SPEC_VERIFIER_SYSTEM_PROMPT,
  emptySpecVerifierMetrics,
  shouldRunSpecVerifier,
  buildSpecVerifierMessages,
  parseSpecVerifierVerdict,
  buildSpecVerifierRepairPrompt,
  runSpecVerifier,
} from "./spec-verifier.js";
export type {
  SpecVerifierVerdict,
  SpecVerifierMetrics,
  SpecVerifierResult,
  SpecVerifierInput,
  SpecReviewer,
  SpecVerifierDeps,
} from "./spec-verifier.js";

export {
  DEFAULT_MAX_REPAIR_ROUNDS,
  DEFAULT_POST_EDIT_TIMEOUT_MS,
  WORKSPACE_EDIT_TOOL_NAMES,
  resolvePostEditVerifier,
  createPostEditVerifierState,
  shouldRunPostEditVerifier,
  canInjectPostEditRepair,
  isWorkspaceEditToolName,
} from "./hook.js";

export {
  VERIFICATION_CACHE_HIT_NOTE,
  WorkspaceVerificationCache,
  sharedWorkspaceVerificationCache,
  clearSharedWorkspaceVerificationCache,
  digestWorkspaceFingerprint,
  digestVerificationCommands,
  workspaceVerificationFingerprints,
} from "./verification-cache.js";
export type {
  VerificationCacheKeyInput,
  VerificationCacheEntry,
} from "./verification-cache.js";

/** V28 Track B — Clean-Context Architectural Diagnostician on Dead-End Rollback. */
export {
  DIAGNOSIS_MAX_DIFF_CHARS,
  DIAGNOSIS_MAX_FAILING_OUTPUT_CHARS,
  DIAGNOSIS_MAX_WORKSPACE_FILES,
  DIAGNOSIS_MAX_OUTPUT_TOKENS,
  DIAGNOSIS_TIMEOUT_MS,
  CLEAN_CONTEXT_DIAGNOSIS_SYSTEM_PROMPT,
  truncateBounded,
  listWorkspaceFilesForDiagnosis,
  buildCleanContextDiagnosisMessages,
  parseDiagnosisBullets,
  formatDiagnosisForRollbackMessage,
  appendDiagnosisToFreshStartMessage,
  buildPostRollbackPivotBrief,
  runCleanContextDiagnosis,
} from "./clean-context-diagnostician.js";
export type {
  CleanContextDiagnosisInput,
  CleanContextDiagnosisResult,
  CleanContextDiagnostician,
  CleanContextDiagnosisDeps,
} from "./clean-context-diagnostician.js";
