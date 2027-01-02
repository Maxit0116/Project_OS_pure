/**
 * X7-C — Unified runtime self-check orchestrator.
 *
 * Optional build/start via pty-runner → browser-verifier checks → guaranteed
 * teardown in `finally` → compact structured RuntimeVerificationReport ready
 * for an AgentToolLoop self-repair cycle (≤2500 chars summary).
 *
 * Also exposes {@link verifyServerEntrypoint} for first-class Node
 * server.mjs/server.ts HTTP + SSE AbortController drain verification with
 * strict SIGTERM → SIGKILL process-group teardown (zero orphans).
 */

import { access } from "node:fs/promises";
import { basename, extname, isAbsolute, resolve } from "node:path";
import { createServer } from "node:http";

import {
  startPtyProcess,
  type PtyRunnerHandle,
  type PtyRunnerHooks,
  type PtyRunnerOptions,
  type ReadyProbe,
} from "./pty-runner.js";
import {
  drainStreamingBody,
  formatBrowserFailureDiagnostic,
  verifyBrowserEndpoint,
  type BrowserFallbackMode,
  type BrowserVerifyRequest,
  type BrowserVerifyResult,
  type DeclarativeAssertion,
  type DomAssertion,
  type HttpBodyAssertion,
} from "./browser-verifier.js";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const RUNTIME_REPORT_SUMMARY_MAX_CHARS = 2500;
/** Soft token budget for bridge / repair-loop failure pivots (≈ chars/4). */
export const RUNTIME_FAILURE_DIAGNOSTIC_MAX_TOKENS = 200;

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export interface RuntimeCheckEndpoint {
  name: string;
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  domAssertions?: DomAssertion[];
  /** Declarative browser assertions (`expectText`, `expectSelector`, …). */
  assertions?: DeclarativeAssertion[];
  httpAssertions?: HttpBodyAssertion;
  screenshotPath?: string;
  collectRuntimeErrors?: boolean;
}

export interface VerifyServerEntrypointOptions {
  /** Health probe path (default `/health`). */
  healthPath?: string;
  /** SSE stream path (default `/api/events`). Set `null` to skip SSE checks. */
  ssePath?: string | null;
  /** Required SSE event names once the stream opens (default `["ready"]`). */
  expectSseEvents?: string[];
  /** Wall budget for the whole verification (default 20s). */
  totalTimeoutMs?: number;
  /** Per-request timeout (default 5s). */
  requestTimeoutMs?: number;
  fallbackMode?: BrowserFallbackMode;
  fetchImpl?: typeof fetch;
  loadPlaywright?: BrowserVerifyRequest["loadPlaywright"];
  killGraceMs?: number;
  /** Extra env for the child process (PORT is always injected). */
  env?: Record<string, string>;
  /** Override spawn command (default inferred from entrypoint extension). */
  command?: string;
  args?: string[];
  /** Extra browser endpoints checked after health (+ optional SSE). */
  extraEndpoints?: RuntimeCheckEndpoint[];
  hooks?: RuntimeCheckOrchestratorOptions["hooks"];
  /** How long to wait after abort for the SSE body to settle (default 750ms). */
  sseAbortGraceMs?: number;
}

export interface ServerEntrypointVerification {
  passed: boolean;
  report: RuntimeVerificationReport;
  port: number | null;
  pid: number | undefined;
  healthOk: boolean;
  sseOpened: boolean;
  sseAbortDrained: boolean;
  orphanPortReleased: boolean;
  processExited: boolean;
  unhandledRejection: boolean;
  hangingOpenHandles: boolean;
  diagnostic: string;
}

export interface RuntimeCheckOrchestratorOptions {
  /** Human-readable check id for the report. */
  id?: string;
  /**
   * Optional long-running start command (dev server). When omitted, endpoints
   * are assumed to already be reachable.
   */
  start?: Omit<PtyRunnerOptions, "hooks" | "ready"> & {
    ready?: ReadyProbe;
  };
  /** Optional one-shot build command run before start (also via pty-runner). */
  build?: {
    command: string;
    args?: string[];
    cwd?: string;
    env?: Record<string, string>;
    /** Treat exit 0 as success; default ready probe is process exit. */
    timeoutMs?: number;
  };
  endpoints: RuntimeCheckEndpoint[];
  fallbackMode?: BrowserFallbackMode;
  /** Total wall-clock budget for the whole orchestration. */
  totalTimeoutMs?: number;
  hooks?: {
    pty?: PtyRunnerHooks;
    verify?: (
      request: BrowserVerifyRequest,
    ) => Promise<BrowserVerifyResult>;
    /** Override build runner (deterministic tests). */
    runBuild?: (build: NonNullable<RuntimeCheckOrchestratorOptions["build"]>) => Promise<{
      ok: boolean;
      exitCode: number | null;
      stdout: string;
      stderr: string;
      error?: string;
    }>;
  };
  loadPlaywright?: BrowserVerifyRequest["loadPlaywright"];
  fetchImpl?: typeof fetch;
}

export interface RuntimeEndpointResult {
  name: string;
  passed: boolean;
  result: BrowserVerifyResult;
}

export interface RuntimeVerificationReport {
  id: string;
  passed: boolean;
  verdict: "pass" | "fail";
  totalMs: number;
  readyMs: number | null;
  port: number | null;
  buildOk: boolean | null;
  endpoints: RuntimeEndpointResult[];
  failingUrls: string[];
  errors: string[];
  logTail: {
    stdout: string;
    stderr: string;
  };
  /** Compact markdown/JSON summary ≤2500 chars for tool-loop repair. */
  summary: string;
  /** Machine-readable JSON twin of `summary` (also truncated). */
  summaryJson: string;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return text.slice(0, Math.max(0, max - 1)) + "…";
}

/** Rough tokens ≈ ceil(chars / 4), matching experience-compounding convention. */
export function estimateRuntimeDiagnosticTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

function truncateToTokens(text: string, maxTokens: number): string {
  const cap =
    typeof maxTokens === "number" && Number.isFinite(maxTokens) && maxTokens > 0
      ? Math.floor(maxTokens)
      : RUNTIME_FAILURE_DIAGNOSTIC_MAX_TOKENS;
  if (estimateRuntimeDiagnosticTokens(text) <= cap) return text;
  const maxChars = Math.max(1, cap * 4);
  return truncate(text, maxChars);
}

/**
 * Concise structured failure diagnostic for mid-run repair pivots.
 * Always ≤ `maxTokens` (default 200). Pass reports return a tiny OK line.
 */
export function formatRuntimeFailureDiagnostic(
  report: RuntimeVerificationReport,
  maxTokens: number = RUNTIME_FAILURE_DIAGNOSTIC_MAX_TOKENS,
): string {
  if (report.passed) {
    return truncateToTokens(
      `PASS ${report.id} port=${report.port ?? "n/a"} ${report.totalMs}ms`,
      maxTokens,
    );
  }

  const lines: string[] = [];
  lines.push(`FAIL ${report.id} ${report.totalMs}ms`);
  if (report.port !== null) lines.push(`port=${report.port}`);
  for (const err of report.errors.slice(0, 4)) {
    lines.push(`err: ${err}`);
  }
  for (const url of report.failingUrls.slice(0, 3)) {
    lines.push(`url: ${url}`);
  }
  for (const ep of report.endpoints.filter((e) => !e.passed).slice(0, 3)) {
    const detail =
      ep.result.assertionErrors[0] ??
      ep.result.error ??
      ep.result.pageErrors[0] ??
      "failed";
    lines.push(`ep:${ep.name}: ${detail}`);
  }
  const stderr = report.logTail.stderr.trim();
  if (stderr) {
    lines.push(`stderr: ${truncate(stderr.replace(/\s+/gu, " "), 160)}`);
  }
  return truncateToTokens(lines.join("\n"), maxTokens);
}

/**
 * Class facade over {@link runRuntimeSelfCheck} so callers can hold a bounded
 * orchestrator instance (X5-C bridge wiring).
 */
export class RuntimeCheckOrchestrator {
  constructor(private readonly options: RuntimeCheckOrchestratorOptions) {}

  run(): Promise<RuntimeVerificationReport> {
    return runRuntimeSelfCheck(this.options);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runBuildViaPty(
  build: NonNullable<RuntimeCheckOrchestratorOptions["build"]>,
  hooks: PtyRunnerHooks | undefined,
): Promise<{
  ok: boolean;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  error?: string;
}> {
  const timeoutMs = build.timeoutMs ?? 60_000;
  // Mutable slot so the readiness probe can observe exit after start returns.
  const slot: { handle: PtyRunnerHandle | null } = { handle: null };
  const handle = await startPtyProcess({
    command: build.command,
    ...(build.args !== undefined ? { args: build.args } : {}),
    ...(build.cwd !== undefined ? { cwd: build.cwd } : {}),
    ...(build.env !== undefined ? { env: build.env } : {}),
    // Build is a short-lived process — wait until it exits via custom probe.
    ready: {
      kind: "custom",
      probe: () => slot.handle?.exited === true,
    },
    readyTimeoutMs: timeoutMs,
    ...(hooks ? { hooks } : {}),
  });
  slot.handle = handle;

  const ready = await handle.waitUntilReady();
  const logs = handle.logs();
  await handle.stop();

  if (!handle.exited) {
    return {
      ok: false,
      exitCode: handle.exitCode,
      stdout: logs.stdout,
      stderr: logs.stderr,
      error: ready.error ?? "Build process did not exit before timeout",
    };
  }
  const ok = handle.exitCode === 0;
  const result: {
    ok: boolean;
    exitCode: number | null;
    stdout: string;
    stderr: string;
    error?: string;
  } = {
    ok,
    exitCode: handle.exitCode,
    stdout: logs.stdout,
    stderr: logs.stderr,
  };
  if (!ok) {
    result.error = `Build exited with code ${handle.exitCode ?? "null"}`;
  }
  return result;
}

function formatSummary(report: Omit<RuntimeVerificationReport, "summary" | "summaryJson">): {
  summary: string;
  summaryJson: string;
} {
  const lines: string[] = [];
  lines.push(
    `# RuntimeVerificationReport ${report.verdict.toUpperCase()} (${report.id})`,
  );
  lines.push(
    `totalMs=${report.totalMs} readyMs=${report.readyMs ?? "n/a"} port=${report.port ?? "n/a"} buildOk=${report.buildOk ?? "n/a"}`,
  );
  if (report.errors.length > 0) {
    lines.push("## Errors");
    for (const err of report.errors.slice(0, 12)) {
      lines.push(`- ${err}`);
    }
  }
  if (report.failingUrls.length > 0) {
    lines.push("## Failing URLs");
    for (const url of report.failingUrls.slice(0, 12)) {
      lines.push(`- ${url}`);
    }
  }
  const failedEndpoints = report.endpoints.filter((e) => !e.passed);
  if (failedEndpoints.length > 0) {
    lines.push("## Endpoint failures");
    for (const ep of failedEndpoints.slice(0, 8)) {
      const r = ep.result;
      const bits = [
        `status=${r.status ?? "?"}`,
        `mode=${r.mode}`,
        r.error ? `error=${r.error}` : null,
        r.assertionErrors.length
          ? `assertions=${r.assertionErrors.join("; ")}`
          : null,
        r.pageErrors.length ? `pageerror=${r.pageErrors.join("; ")}` : null,
        r.consoleErrors.length
          ? `console=${r.consoleErrors.map((c) => c.text).join("; ")}`
          : null,
        r.networkFailures.length
          ? `network=${r.networkFailures
              .map((n) => `${n.status ?? "fail"} ${n.url}`)
              .join("; ")}`
          : null,
      ].filter(Boolean);
      lines.push(`- ${ep.name}: ${bits.join(" | ")}`);
    }
  }
  if (!report.passed) {
    if (report.logTail.stderr.trim()) {
      lines.push("## stderr tail");
      lines.push("```");
      lines.push(truncate(report.logTail.stderr.trim(), 600));
      lines.push("```");
    }
    if (report.logTail.stdout.trim()) {
      lines.push("## stdout tail");
      lines.push("```");
      lines.push(truncate(report.logTail.stdout.trim(), 400));
      lines.push("```");
    }
  }
  lines.push(`verdict: ${report.verdict}`);

  const summary = truncate(lines.join("\n"), RUNTIME_REPORT_SUMMARY_MAX_CHARS);

  const jsonPayload = {
    id: report.id,
    verdict: report.verdict,
    passed: report.passed,
    totalMs: report.totalMs,
    readyMs: report.readyMs,
    port: report.port,
    buildOk: report.buildOk,
    failingUrls: report.failingUrls,
    errors: report.errors.slice(0, 20),
    endpoints: report.endpoints.map((e) => ({
      name: e.name,
      passed: e.passed,
      url: e.result.url,
      status: e.result.status ?? null,
      mode: e.result.mode,
      assertionErrors: e.result.assertionErrors.slice(0, 8),
      pageErrors: e.result.pageErrors.slice(0, 4),
      networkFailures: e.result.networkFailures.slice(0, 6),
      error: e.result.error ?? null,
    })),
    logTail: {
      stdout: truncate(report.logTail.stdout, 400),
      stderr: truncate(report.logTail.stderr, 600),
    },
  };
  const summaryJson = truncate(
    JSON.stringify(jsonPayload),
    RUNTIME_REPORT_SUMMARY_MAX_CHARS,
  );

  return { summary, summaryJson };
}

function substitutePortInUrl(url: string, port: number | null): string {
  if (port === null) return url;
  return url.replaceAll("${port}", String(port));
}

// ---------------------------------------------------------------------------
// Orchestrator
// ---------------------------------------------------------------------------

/**
 * Run optional build → start → verify endpoints → always tear down → report.
 */
export async function runRuntimeSelfCheck(
  options: RuntimeCheckOrchestratorOptions,
): Promise<RuntimeVerificationReport> {
  const wallStarted = Date.now();
  const id = options.id ?? "runtime-self-check";
  const totalTimeoutMs = options.totalTimeoutMs ?? 30_000;
  const errors: string[] = [];
  const endpoints: RuntimeEndpointResult[] = [];
  let readyMs: number | null = null;
  let port: number | null = null;
  let buildOk: boolean | null = null;
  let server: PtyRunnerHandle | null = null;
  let logTail = { stdout: "", stderr: "" };
  let abortChecks = false;

  const verify =
    options.hooks?.verify ??
    ((request: BrowserVerifyRequest) => verifyBrowserEndpoint(request));

  try {
    if (options.build) {
      const buildResult = options.hooks?.runBuild
        ? await options.hooks.runBuild(options.build)
        : await runBuildViaPty(options.build, options.hooks?.pty);
      buildOk = buildResult.ok;
      logTail = {
        stdout: appendTail(logTail.stdout, buildResult.stdout),
        stderr: appendTail(logTail.stderr, buildResult.stderr),
      };
      if (!buildResult.ok) {
        errors.push(buildResult.error ?? "Build failed");
        abortChecks = true;
      }
    }

    if (!abortChecks && options.start) {
      const startOpts = options.start;
      server = await startPtyProcess({
        command: startOpts.command,
        ...(startOpts.args !== undefined ? { args: startOpts.args } : {}),
        ...(startOpts.cwd !== undefined ? { cwd: startOpts.cwd } : {}),
        ...(startOpts.env !== undefined ? { env: startOpts.env } : {}),
        ...(startOpts.port !== undefined ? { port: startOpts.port } : {}),
        ...(startOpts.ready !== undefined ? { ready: startOpts.ready } : {}),
        ...(startOpts.readyTimeoutMs !== undefined
          ? { readyTimeoutMs: startOpts.readyTimeoutMs }
          : {}),
        ...(startOpts.pollIntervalMs !== undefined
          ? { pollIntervalMs: startOpts.pollIntervalMs }
          : {}),
        ...(startOpts.ringBufferBytes !== undefined
          ? { ringBufferBytes: startOpts.ringBufferBytes }
          : {}),
        ...(startOpts.killGraceMs !== undefined
          ? { killGraceMs: startOpts.killGraceMs }
          : {}),
        ...(startOpts.detached !== undefined
          ? { detached: startOpts.detached }
          : {}),
        ...(options.hooks?.pty ? { hooks: options.hooks.pty } : {}),
      });

      const remaining = Math.max(
        500,
        totalTimeoutMs - (Date.now() - wallStarted),
      );
      const ready = await withReadyTimeoutCap(server, remaining);
      readyMs = ready.readyMs;
      port = ready.port ?? server.port;
      const logs = server.logs();
      logTail = {
        stdout: appendTail(logTail.stdout, logs.stdout),
        stderr: appendTail(logTail.stderr, logs.stderr),
      };

      if (!ready.ready) {
        errors.push(ready.error ?? "Server failed readiness probe");
        abortChecks = true;
      }
    }

    if (!abortChecks) {
      for (const endpoint of options.endpoints) {
        if (Date.now() - wallStarted > totalTimeoutMs) {
          errors.push(`Total timeout exceeded (${totalTimeoutMs}ms)`);
          break;
        }
        if (server?.exited) {
          errors.push(
            `Server exited during checks: code=${server.exitCode ?? "null"}`,
          );
          break;
        }

        const url = substitutePortInUrl(endpoint.url, port);
        const request: BrowserVerifyRequest = {
          url,
          ...(endpoint.method !== undefined ? { method: endpoint.method } : {}),
          ...(endpoint.headers !== undefined
            ? { headers: endpoint.headers }
            : {}),
          ...(endpoint.body !== undefined ? { body: endpoint.body } : {}),
          ...(endpoint.timeoutMs !== undefined
            ? { timeoutMs: endpoint.timeoutMs }
            : {}),
          ...(options.fallbackMode !== undefined
            ? { fallbackMode: options.fallbackMode }
            : {}),
          ...(endpoint.domAssertions !== undefined
            ? { domAssertions: endpoint.domAssertions }
            : {}),
          ...(endpoint.assertions !== undefined
            ? { assertions: endpoint.assertions }
            : {}),
          ...(endpoint.httpAssertions !== undefined
            ? { httpAssertions: endpoint.httpAssertions }
            : {}),
          ...(endpoint.screenshotPath !== undefined
            ? { screenshotPath: endpoint.screenshotPath }
            : {}),
          ...(endpoint.collectRuntimeErrors !== undefined
            ? { collectRuntimeErrors: endpoint.collectRuntimeErrors }
            : {}),
          ...(options.loadPlaywright
            ? { loadPlaywright: options.loadPlaywright }
            : {}),
          ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
        };

        const result = await verify(request);
        endpoints.push({
          name: endpoint.name,
          passed: result.passed,
          result,
        });
        if (!result.passed) {
          const detail =
            result.error ??
            result.assertionErrors[0] ??
            result.pageErrors[0] ??
            "endpoint check failed";
          errors.push(`${endpoint.name}: ${detail}`);
        }
      }
    }
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error));
  } finally {
    if (server) {
      const logs = server.logs();
      logTail = {
        stdout: appendTail(logTail.stdout, logs.stdout),
        stderr: appendTail(logTail.stderr, logs.stderr),
      };
      if (port === null) port = server.port;
      await server.stop();
      await sleep(50);
    }
  }

  const failingUrls = endpoints
    .filter((e) => !e.passed)
    .map((e) => e.result.url);
  const passed =
    errors.length === 0 &&
    endpoints.every((e) => e.passed) &&
    (buildOk === null || buildOk === true) &&
    endpoints.length === options.endpoints.length;

  const base: Omit<RuntimeVerificationReport, "summary" | "summaryJson"> = {
    id,
    passed,
    verdict: passed ? "pass" : "fail",
    totalMs: Date.now() - wallStarted,
    readyMs,
    port,
    buildOk,
    endpoints,
    failingUrls,
    errors,
    logTail: {
      stdout: truncate(logTail.stdout, 4_000),
      stderr: truncate(logTail.stderr, 4_000),
    },
  };
  const { summary, summaryJson } = formatSummary(base);
  return { ...base, summary, summaryJson };
}

function appendTail(current: string, next: string, max = 8_000): string {
  if (!next) return current;
  const merged = current ? `${current}\n${next}` : next;
  if (merged.length <= max) return merged;
  return merged.slice(merged.length - max);
}

async function withReadyTimeoutCap(
  server: PtyRunnerHandle,
  remainingMs: number,
): Promise<{
  ready: boolean;
  readyMs: number | null;
  port: number | null;
  error?: string;
}> {
  // waitUntilReady already has its own timeout from start options; we add a
  // Promise.race wall budget so orchestration totalTimeoutMs is honored.
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeoutPromise = new Promise<{
      ready: false;
      readyMs: null;
      port: number | null;
      error: string;
    }>((resolve) => {
      timer = setTimeout(() => {
        resolve({
          ready: false,
          readyMs: null,
          port: server.port,
          error: `Readiness exceeded remaining budget (${remainingMs}ms)`,
        });
      }, remainingMs);
      timer.unref?.();
    });
    return await Promise.race([server.waitUntilReady(), timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// verifyServerEntrypoint — X7-C first-class HTTP/SSE drain helper
// ---------------------------------------------------------------------------

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

function resolveEntrypoint(
  workspaceDir: string,
  entrypointPath: string,
): string {
  if (isAbsolute(entrypointPath)) return entrypointPath;
  return resolve(workspaceDir, entrypointPath);
}

/**
 * Infer a Node spawn command for server.mjs / server.ts style entrypoints.
 * TypeScript uses Node 22 `--experimental-strip-types` so CI needs no tsx.
 */
export function inferNodeEntrypointCommand(
  absoluteEntrypoint: string,
): { command: string; args: string[] } {
  const ext = extname(absoluteEntrypoint).toLowerCase();
  const file = absoluteEntrypoint;
  if (ext === ".ts" || ext === ".mts" || ext === ".cts") {
    return {
      command: process.execPath,
      args: ["--experimental-strip-types", file],
    };
  }
  return { command: process.execPath, args: [file] };
}

async function portInUse(port: number): Promise<boolean> {
  return new Promise((resolvePort) => {
    const probe = createServer();
    probe.once("error", () => resolvePort(true));
    probe.listen(port, "127.0.0.1", () => {
      probe.close(() => resolvePort(false));
    });
  });
}

/**
 * Open an SSE endpoint, read until the first expected event (or any bytes),
 * then AbortController-disconnect and confirm the drain settles without
 * throwing (no unhandled rejection from the client read path).
 *
 * Abort is scheduled *after* response headers arrive so slow servers are not
 * falsely failed for connect latency.
 */
export async function verifySseAbortDrain(
  url: string,
  options?: {
    timeoutMs?: number;
    expectSseEvents?: string[];
    /** Delay after headers before client abort (default 40ms). */
    abortAfterMs?: number;
    fetchImpl?: typeof fetch;
  },
): Promise<{
  opened: boolean;
  drained: boolean;
  bytesRead: number;
  abortedCleanly: boolean;
  error?: string;
  bodyPreview?: string;
}> {
  const fetchImpl = options?.fetchImpl ?? fetch;
  const timeoutMs = options?.timeoutMs ?? 5_000;
  const abortAfterMs = options?.abortAfterMs ?? 40;
  const expectEvents = options?.expectSseEvents ?? ["ready"];
  const ac = new AbortController();
  const started = Date.now();
  let abortTimer: ReturnType<typeof setTimeout> | undefined;
  let bytesRead = 0;
  let bodyPreview = "";

  try {
    const res = await fetchImpl(url, {
      method: "GET",
      headers: { accept: "text/event-stream" },
      signal: AbortSignal.any
        ? AbortSignal.any([ac.signal, AbortSignal.timeout(timeoutMs)])
        : AbortSignal.timeout(timeoutMs),
    });

    // Schedule graceful client disconnect after headers (not before).
    abortTimer = setTimeout(() => {
      try {
        ac.abort();
      } catch {
        // ignore
      }
    }, abortAfterMs);
    abortTimer.unref?.();

    const contentType = res.headers.get("content-type") ?? "";
    const isEventStream = contentType.toLowerCase().includes("text/event-stream");

    try {
      bodyPreview = await drainStreamingBody(res, {
        timeoutMs,
        startedAt: started,
        signal: ac.signal,
        untilIncludes: isEventStream
          ? expectEvents.map((e) => `event: ${e}`)
          : [],
        maxBytes: 32_768,
      });
      bytesRead = bodyPreview.length;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const isAbort =
        (error instanceof Error && error.name === "AbortError") ||
        /abort/i.test(message);
      if (!isAbort) {
        return {
          opened: isEventStream,
          drained: false,
          bytesRead,
          abortedCleanly: false,
          error: message,
          bodyPreview,
        };
      }
    }

    if (!isEventStream) {
      return {
        opened: false,
        drained: true,
        bytesRead,
        abortedCleanly: true,
        error: `sse content-type not event-stream: ${contentType || "(missing)"}`,
        bodyPreview,
      };
    }

    const sawEvent =
      expectEvents.length === 0 ||
      expectEvents.some((e) => bodyPreview.includes(`event: ${e}`)) ||
      bytesRead > 0;

    return {
      opened: sawEvent,
      drained: true,
      bytesRead,
      abortedCleanly: true,
      ...(sawEvent
        ? {}
        : {
            error:
              "sse stream opened but expected events were not observed before abort",
          }),
      bodyPreview,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const isAbort =
      (error instanceof Error && error.name === "AbortError") ||
      /abort/i.test(message);
    if (isAbort) {
      return {
        opened: false,
        drained: true,
        bytesRead,
        abortedCleanly: true,
        error:
          "sse request aborted before headers (server too slow or path missing)",
      };
    }
    return {
      opened: false,
      drained: false,
      bytesRead,
      abortedCleanly: false,
      error: message,
    };
  } finally {
    if (abortTimer) clearTimeout(abortTimer);
    if (!ac.signal.aborted) {
      try {
        ac.abort();
      } catch {
        // ignore
      }
    }
  }
}

function emptyReport(
  id: string,
  errors: string[],
): RuntimeVerificationReport {
  const base: Omit<RuntimeVerificationReport, "summary" | "summaryJson"> = {
    id,
    passed: false,
    verdict: "fail",
    totalMs: 0,
    readyMs: null,
    port: null,
    buildOk: null,
    endpoints: [],
    failingUrls: [],
    errors,
    logTail: { stdout: "", stderr: "" },
  };
  const { summary, summaryJson } = formatSummary(base);
  return { ...base, summary, summaryJson };
}

/**
 * Auto-start a Node `server.mjs` / `server.ts` on an ephemeral PORT, probe
 * health + SSE open, AbortController-disconnect the SSE client (no hanging
 * handles / unhandled rejections), then SIGTERM → SIGKILL tear down with
 * zero orphan processes / ports.
 */
export async function verifyServerEntrypoint(
  workspaceDir: string,
  entrypointPath: string,
  options: VerifyServerEntrypointOptions = {},
): Promise<ServerEntrypointVerification> {
  const wallStarted = Date.now();
  const absolute = resolveEntrypoint(workspaceDir, entrypointPath);
  const id = `entrypoint:${basename(absolute)}`;
  const totalTimeoutMs = options.totalTimeoutMs ?? 20_000;
  const requestTimeoutMs = options.requestTimeoutMs ?? 5_000;
  const healthPath = options.healthPath ?? "/health";
  const normalizedHealth = healthPath.startsWith("/")
    ? healthPath
    : `/${healthPath}`;
  const ssePath =
    options.ssePath === null ? null : (options.ssePath ?? "/api/events");
  const normalizedSse =
    ssePath === null
      ? null
      : ssePath.startsWith("/")
        ? ssePath
        : `/${ssePath}`;
  const expectSseEvents = options.expectSseEvents ?? ["ready"];
  const fallbackMode = options.fallbackMode ?? "http";
  const fetchImpl = options.fetchImpl ?? fetch;
  const verify =
    options.hooks?.verify ??
    ((request: BrowserVerifyRequest) => verifyBrowserEndpoint(request));

  const unhandled: string[] = [];
  const onUnhandled = (reason: unknown) => {
    unhandled.push(reason instanceof Error ? reason.message : String(reason));
  };
  process.on("unhandledRejection", onUnhandled);

  let healthOk = false;
  let sseOpened = false;
  let sseAbortDrained = ssePath === null;
  let orphanPortReleased = false;
  let processExited = false;
  let hangingOpenHandles = false;
  let pid: number | undefined;
  let port: number | null = null;
  let readyMs: number | null = null;
  const endpoints: RuntimeEndpointResult[] = [];
  const errors: string[] = [];
  let logTail = { stdout: "", stderr: "" };
  let server: PtyRunnerHandle | null = null;

  try {
    if (!(await pathExists(absolute))) {
      errors.push(`entrypoint not found: ${absolute}`);
    } else {
      const inferred = inferNodeEntrypointCommand(absolute);
      const command = options.command ?? inferred.command;
      const args = options.args ?? inferred.args;

      server = await startPtyProcess({
        command,
        args,
        cwd: workspaceDir,
        port: 0,
        ...(options.env ? { env: options.env } : {}),
        ...(options.killGraceMs !== undefined
          ? { killGraceMs: options.killGraceMs }
          : {}),
        ...(options.hooks?.pty ? { hooks: options.hooks.pty } : {}),
        ready: {
          kind: "http",
          url: `http://127.0.0.1:\${port}${normalizedHealth}`,
        },
        readyTimeoutMs: Math.min(12_000, totalTimeoutMs),
      });
      pid = server.pid;
      port = server.port;

      const remaining = Math.max(
        500,
        totalTimeoutMs - (Date.now() - wallStarted),
      );
      const ready = await withReadyTimeoutCap(server, remaining);
      readyMs = ready.readyMs;
      port = ready.port ?? server.port;
      const logs = server.logs();
      logTail = {
        stdout: appendTail(logTail.stdout, logs.stdout),
        stderr: appendTail(logTail.stderr, logs.stderr),
      };

      if (!ready.ready || port === null) {
        errors.push(ready.error ?? "Server failed readiness probe");
      } else {
        const healthUrl = `http://127.0.0.1:${port}${normalizedHealth}`;
        const healthResult = await verify({
          url: healthUrl,
          timeoutMs: requestTimeoutMs,
          fallbackMode,
          fetchImpl,
          ...(options.loadPlaywright
            ? { loadPlaywright: options.loadPlaywright }
            : {}),
          httpAssertions: { expectStatus: 200 },
        });
        endpoints.push({
          name: "health",
          passed: healthResult.passed,
          result: healthResult,
        });
        healthOk = healthResult.passed;
        if (!healthResult.passed) {
          errors.push(
            `health: ${
              healthResult.error ??
              healthResult.assertionErrors[0] ??
              "failed"
            }`,
          );
        }

        if (normalizedSse) {
          const sseUrl = `http://127.0.0.1:${port}${normalizedSse}`;
          const sseResult = await verify({
            url: sseUrl,
            timeoutMs: requestTimeoutMs,
            fallbackMode,
            fetchImpl,
            ...(options.loadPlaywright
              ? { loadPlaywright: options.loadPlaywright }
              : {}),
            httpAssertions: {
              expectStatus: 200,
              expectEventStream: true,
              expectSseEvents,
            },
          });
          endpoints.push({
            name: "sse-open",
            passed: sseResult.passed,
            result: sseResult,
          });
          sseOpened = sseResult.passed;
          if (!sseResult.passed) {
            errors.push(
              `sse-open: ${
                sseResult.error ??
                sseResult.assertionErrors[0] ??
                "failed"
              }`,
            );
          }

          const abortResult = await verifySseAbortDrain(sseUrl, {
            timeoutMs: requestTimeoutMs,
            expectSseEvents,
            abortAfterMs: options.sseAbortGraceMs ?? 40,
            fetchImpl,
          });
          sseOpened = sseOpened || abortResult.opened;
          sseAbortDrained =
            abortResult.drained && abortResult.abortedCleanly;
          if (!sseAbortDrained) {
            errors.push(
              `sse-abort: ${abortResult.error ?? "abort/drain failed"}`,
            );
          } else if (abortResult.error && !abortResult.opened) {
            errors.push(`sse-abort: ${abortResult.error}`);
            sseOpened = false;
          }
        } else {
          sseOpened = true;
          sseAbortDrained = true;
        }

        for (const extra of options.extraEndpoints ?? []) {
          const url = substitutePortInUrl(extra.url, port);
          const result = await verify({
            url,
            ...(extra.method !== undefined ? { method: extra.method } : {}),
            ...(extra.headers !== undefined ? { headers: extra.headers } : {}),
            ...(extra.body !== undefined ? { body: extra.body } : {}),
            timeoutMs: extra.timeoutMs ?? requestTimeoutMs,
            fallbackMode,
            fetchImpl,
            ...(extra.domAssertions !== undefined
              ? { domAssertions: extra.domAssertions }
              : {}),
            ...(extra.assertions !== undefined
              ? { assertions: extra.assertions }
              : {}),
            ...(extra.httpAssertions !== undefined
              ? { httpAssertions: extra.httpAssertions }
              : {}),
            ...(options.loadPlaywright
              ? { loadPlaywright: options.loadPlaywright }
              : {}),
          });
          endpoints.push({
            name: extra.name,
            passed: result.passed,
            result,
          });
          if (!result.passed) {
            errors.push(
              `${extra.name}: ${
                result.error ?? result.assertionErrors[0] ?? "failed"
              }`,
            );
          }
        }
      }
    }
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error));
  } finally {
    if (server) {
      const logs = server.logs();
      logTail = {
        stdout: appendTail(logTail.stdout, logs.stdout),
        stderr: appendTail(logTail.stderr, logs.stderr),
      };
      if (port === null) port = server.port;
      pid = server.pid ?? pid;
      await server.stop();
      await sleep(Math.max(50, options.killGraceMs ?? 500));
      processExited = server.exited;
      if (port !== null) {
        orphanPortReleased = !(await portInUse(port));
      } else {
        orphanPortReleased = true;
      }
      hangingOpenHandles = !processExited || !orphanPortReleased;
    } else {
      processExited = true;
      orphanPortReleased = true;
      hangingOpenHandles = false;
    }
    process.off("unhandledRejection", onUnhandled);
  }

  const unhandledRejection = unhandled.length > 0;
  if (unhandledRejection) {
    errors.push(`unhandledRejection: ${unhandled[0]}`);
  }
  if (!orphanPortReleased) {
    errors.push("orphan port still bound after teardown");
  }
  if (!processExited) {
    errors.push("child process did not exit after SIGTERM/SIGKILL");
  }
  if (hangingOpenHandles) {
    errors.push("hanging open handles suspected");
  }
  if (ssePath !== null && !sseOpened) {
    if (!errors.some((e) => /sse/i.test(e))) {
      errors.push("sse stream did not open");
    }
  }
  if (ssePath !== null && !sseAbortDrained) {
    if (!errors.some((e) => /sse-abort/i.test(e))) {
      errors.push("sse abort/drain failed");
    }
  }

  const failingUrls = endpoints
    .filter((e) => !e.passed)
    .map((e) => e.result.url);
  const passed =
    errors.length === 0 &&
    healthOk &&
    sseOpened &&
    sseAbortDrained &&
    orphanPortReleased &&
    processExited &&
    !unhandledRejection &&
    !hangingOpenHandles &&
    endpoints.every((e) => e.passed);

  const base: Omit<RuntimeVerificationReport, "summary" | "summaryJson"> = {
    id,
    passed,
    verdict: passed ? "pass" : "fail",
    totalMs: Date.now() - wallStarted,
    readyMs,
    port,
    buildOk: null,
    endpoints,
    failingUrls,
    errors,
    logTail: {
      stdout: truncate(logTail.stdout, 4_000),
      stderr: truncate(logTail.stderr, 4_000),
    },
  };
  const { summary, summaryJson } = formatSummary(base);
  const report: RuntimeVerificationReport = {
    ...base,
    summary,
    summaryJson,
  };

  const diagnostic = truncateToTokens(
    [
      formatRuntimeFailureDiagnostic(report),
      ...report.endpoints
        .filter((e) => !e.passed)
        .slice(0, 2)
        .map((e) => formatBrowserFailureDiagnostic(e.result)),
    ]
      .filter(Boolean)
      .join("\n"),
    RUNTIME_FAILURE_DIAGNOSTIC_MAX_TOKENS,
  );

  // Ensure we always return a well-formed report even on early missing file.
  if (endpoints.length === 0 && errors.length > 0 && !server) {
    const fallback = emptyReport(id, errors);
    return {
      passed: false,
      report: fallback,
      port: null,
      pid: undefined,
      healthOk: false,
      sseOpened: false,
      sseAbortDrained: ssePath === null,
      orphanPortReleased: true,
      processExited: true,
      unhandledRejection,
      hangingOpenHandles: false,
      diagnostic: truncateToTokens(
        formatRuntimeFailureDiagnostic(fallback),
        RUNTIME_FAILURE_DIAGNOSTIC_MAX_TOKENS,
      ),
    };
  }

  return {
    passed,
    report,
    port,
    pid,
    healthOk,
    sseOpened,
    sseAbortDrained,
    orphanPortReleased,
    processExited,
    unhandledRejection,
    hangingOpenHandles,
    diagnostic,
  };
}
