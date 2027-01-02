/**
 * Milestone X7-C public entry: runtime self-check engine
 * (PTY lifecycle + headless browser/HTTP verifier + orchestrator +
 * server-entrypoint SSE abort/drain verification).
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
  BROWSER_FAILURE_DIAGNOSTIC_MAX_TOKENS,
  createHttpTransport,
  createPlaywrightTransport,
  drainStreamingBody,
  estimateBrowserDiagnosticTokens,
  expectNoConsoleErrors,
  expectNoFailedRequests,
  expectSelector,
  expectText,
  formatBrowserFailureDiagnostic,
  verifyBrowserEndpoint,
  writeScreenshotPlaceholder,
  type BrowserFallbackMode,
  type BrowserVerifierTransport,
  type BrowserVerifyRequest,
  type BrowserVerifyResult,
  type ConsoleMessage,
  type DeclarativeAssertion,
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
  inferNodeEntrypointCommand,
  runRuntimeSelfCheck,
  verifyServerEntrypoint,
  verifySseAbortDrain,
  type RuntimeCheckEndpoint,
  type RuntimeCheckOrchestratorOptions,
  type RuntimeEndpointResult,
  type RuntimeVerificationReport,
  type ServerEntrypointVerification,
  type VerifyServerEntrypointOptions,
} from "./runtime-check-orchestrator.js";

export {
  DEFAULT_RUNTIME_ENTRYPOINT_PATTERNS,
  isRuntimeEntrypointPath,
  matchGlobish,
  selectRuntimeEntrypointPaths,
  shouldVerifyRuntimeForChanges,
} from "./runtime-applicability.js";
