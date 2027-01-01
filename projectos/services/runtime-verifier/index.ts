/**
 * Milestone X2-B public entry: runtime self-check engine
 * (PTY lifecycle + headless browser/HTTP verifier + orchestrator).
 */

export {
  allocateFreePort,
  appendRing,
  startPtyProcess,
  stripAnsi,
  type PtyHttpProbeFn,
  type PtyLogSnapshot,
  type PtyReadyResult,
  type PtyRunnerHandle,
  type PtyRunnerHooks,
  type PtyRunnerOptions,
  type PtySpawnFn,
  type PtySpawnRequest,
  type PtySpawnResult,
  type PtyTcpProbeFn,
  type ReadyProbe,
} from "./pty-runner.js";

export {
  drainStreamingBody,
  verifyBrowserEndpoint,
  writeScreenshotPlaceholder,
  type BrowserFallbackMode,
  type BrowserVerifyRequest,
  type BrowserVerifyResult,
  type ConsoleMessage,
  type DomAssertion,
  type HttpBodyAssertion,
  type NetworkFailure,
  type PlaywrightBrowser,
  type PlaywrightModule,
  type PlaywrightPage,
} from "./browser-verifier.js";

export {
  RUNTIME_FAILURE_DIAGNOSTIC_MAX_TOKENS,
  RUNTIME_REPORT_SUMMARY_MAX_CHARS,
  RuntimeCheckOrchestrator,
  estimateRuntimeDiagnosticTokens,
  formatRuntimeFailureDiagnostic,
  runRuntimeSelfCheck,
  type RuntimeCheckEndpoint,
  type RuntimeCheckOrchestratorOptions,
  type RuntimeEndpointResult,
  type RuntimeVerificationReport,
} from "./runtime-check-orchestrator.js";

export {
  DEFAULT_RUNTIME_ENTRYPOINT_PATTERNS,
  isRuntimeEntrypointPath,
  matchGlobish,
  selectRuntimeEntrypointPaths,
  shouldVerifyRuntimeForChanges,
} from "./runtime-applicability.js";
