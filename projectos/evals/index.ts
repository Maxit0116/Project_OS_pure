/**
 * Deterministic Agent Eval benchmark suite.
 *
 * Plug any engine in via `EvalAgentRunner`, grade with file/command/trajectory
 * assertions, and compare Pass@1 across V1→V2→V3→V4 iterations.
 */

export type {
  EvalAgentRunner,
  EvalCategory,
  EvalCommandSpec,
  EvalFileAssertion,
  EvalGradeResult,
  EvalGradingSpec,
  EvalReport,
  EvalRunTrace,
  EvalTaskContext,
  EvalTaskDefinition,
  EvalTaskReport,
  EvalToolCallTrace,
  FailureTaxonomy,
  RegressionGateResult,
  RegressionGateThresholds,
  ReportComparison,
  TrajectoryClassification,
  TrajectoryFailureDistribution,
} from "./types.js";

export {
  EVAL_TASKS,
  getEvalTask,
  listEvalTaskIds,
} from "./tasks/index.js";

export {
  applyExpectedOverlay,
  diffChangedPaths,
  evalsRootDir,
  expectedDirFor,
  fixtureDirFor,
  listFilesRecursive,
  materializeFixture,
  readWorkspaceFile,
  writeWorkspaceFile,
} from "./fixtures.js";

export { emptyTaxonomyCounts, gradeTask } from "./grader.js";

export {
  TRAJECTORY_FAILURE_PRIORITY,
  classifySuiteTrajectories,
  classifyTrajectory,
  emptyTrajectoryTaxonomyCounts,
  fixHintFor,
  normalizeFailureTaxonomy,
  pickPrimaryBucket,
} from "./classifier.js";

export {
  DEFAULT_REGRESSION_GATE_THRESHOLDS,
  evaluateRegressionGate,
  renderFailureDistributionMarkdown,
  renderRegressionGateMarkdown,
} from "./gate.js";

export {
  buildReport,
  compareReports,
  renderComparisonMarkdown,
  renderGateReportMarkdown,
  renderMarkdownReport,
  writeJsonReport,
  writeMarkdownReport,
  writeReports,
} from "./report.js";

export {
  createMockReferenceRunner,
  gateCandidateAgainstBaseline,
  runEvalSuite,
} from "./runner.js";
export type { RunSuiteResult } from "./runner.js";

export {
  createAgentToolLoopEvalRunner,
  createPathAToolLoopEvalRunner,
  createCliRuntimeEvalRunner,
  createClaudeCodeEvalRunner,
  createCodexEvalRunner,
  createOracleToolLoopModel,
  EVAL_RUNNER_ALIASES,
  canonicalRunnerId,
  createEvalRunnerByAlias,
  normalizeRunnerAlias,
} from "./runners/index.js";
export type {
  AgentToolLoopEvalRunnerOptions,
  CliRuntimeEvalRunnerOptions,
  CliRuntimeProfile,
  EvalRunnerAlias,
  ToolLoopEvalModelMode,
} from "./runners/index.js";

export type { EvalRunTelemetry, EvalReportTelemetryTotals } from "./types.js";
