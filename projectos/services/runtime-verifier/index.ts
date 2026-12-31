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
  RUNTIME_REPORT_SUMMARY_MAX_CHARS,
  runRuntimeSelfCheck,
  type RuntimeCheckEndpoint,
  type RuntimeCheckOrchestratorOptions,
  type RuntimeEndpointResult,
  type RuntimeVerificationReport,
} from "./runtime-check-orchestrator.js";
