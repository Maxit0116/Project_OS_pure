/**
 * V14-3 Path C — Runtime Full-Stack Verifier
 *
 * Boots a live localhost server, waits for readiness, then runs sequential
 * HTTP assertions. Guarantees process-group cleanup so eval/CI never leaks
 * orphan Node servers. Offline / no API keys.
 */

import {
  spawn,
  type ChildProcessByStdio,
} from "node:child_process";
import type { Readable } from "node:stream";
import { createServer } from "node:net";

const DEFAULT_READY_TIMEOUT_MS = 10_000;
const DEFAULT_TOTAL_TIMEOUT_MS = 20_000;
const DEFAULT_POLL_INTERVAL_MS = 50;
const DEFAULT_HTTP_TIMEOUT_MS = 5_000;
const LOG_TAIL_MAX = 4_000;
const KILL_GRACE_MS = 500;

export interface RuntimeHttpAssertion {
  name: string;
  method: string;
  path: string;
  headers?: Record<string, string>;
  body?: string;
  expectStatus: number;
  expectJsonSubset?: Record<string, unknown>;
  expectBodyIncludes?: string;
  /** Case-insensitive header name → exact expected value. */
  expectHeaders?: Record<string, string>;
  timeoutMs?: number;
}

/**
 * V16: fire requests concurrently, then optional follow-up assertions
 * (e.g. lost-update / race detection on a counter store).
 *
 * Provide either `requests` (explicit) or `count` + `request` (cloned).
 */
export interface RuntimeParallelBurst {
  name: string;
  count?: number;
  request?: Omit<
    RuntimeHttpAssertion,
    "name" | "expectJsonSubset" | "expectBodyIncludes" | "expectHeaders"
  >;
  requests?: RuntimeHttpAssertion[];
  followUp?: RuntimeHttpAssertion[];
}

export type RuntimeReadyCheck =
  | {
      kind: "http";
      /** May include `${port}` which is substituted with the allocated port. */
      url: string;
      pollIntervalMs?: number;
      readyTimeoutMs?: number;
    }
  | {
      kind: "stdout";
      pattern: RegExp | string;
      pollIntervalMs?: number;
      readyTimeoutMs?: number;
    };

export interface RuntimeVerifierSpec {
  startCommand: string;
  cwd: string;
  env?: Record<string, string>;
  /**
   * Listen port. Omit or pass `0` to allocate an ephemeral free localhost
   * port and inject it via the `PORT` env var (parallel-eval safe).
   */
  port?: number;
  readyCheck: RuntimeReadyCheck;
  httpAssertions: RuntimeHttpAssertion[];
  /** Optional concurrent burst after sequential httpAssertions. */
  parallelBurst?: RuntimeParallelBurst;
  totalTimeoutMs?: number;
}

export interface RuntimeAssertionResult {
  name: string;
  passed: boolean;
  status?: number;
  bodyPreview?: string;
  error?: string;
  durationMs: number;
}

export interface RuntimeVerificationResult {
  passed: boolean;
  readyMs: number | null;
  totalMs: number;
  port: number | null;
  assertions: RuntimeAssertionResult[];
  serverStdoutTail: string;
  serverStderrTail: string;
  error?: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function appendBounded(current: string, chunk: string, max = LOG_TAIL_MAX): string {
  const next = current + chunk;
  if (next.length <= max) return next;
  return next.slice(next.length - max);
}

/** Allocate an ephemeral free TCP port on 127.0.0.1. */
export async function allocateFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (addr === null || typeof addr === "string") {
        server.close();
        reject(new Error("Failed to allocate ephemeral port"));
        return;
      }
      const { port } = addr;
      server.close((err) => {
        if (err) reject(err);
        else resolve(port);
      });
    });
  });
}

function parseStartCommand(command: string): { exe: string; args: string[] } {
  const trimmed = command.trim();
  if (!trimmed) throw new Error("startCommand must be non-empty");
  // Prefer the same Node binary as the parent worker when the command starts
  // with `node` so PATH quirks never hide spawn failures in CI.
  const parts = trimmed.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) ?? [trimmed];
  const tokens = parts.map((p) => {
    if (
      (p.startsWith('"') && p.endsWith('"')) ||
      (p.startsWith("'") && p.endsWith("'"))
    ) {
      return p.slice(1, -1);
    }
    return p;
  });
  const [rawExe, ...args] = tokens;
  if (!rawExe) throw new Error("startCommand must be non-empty");
  const exe =
    rawExe === "node" || rawExe === "nodejs" ? process.execPath : rawExe;
  return { exe, args };
}

function substitutePort(template: string, port: number): string {
  return template.replaceAll("${port}", String(port));
}

function isJsonSubset(
  actual: unknown,
  expected: Record<string, unknown>,
): { ok: boolean; detail?: string } {
  if (actual === null || typeof actual !== "object" || Array.isArray(actual)) {
    return { ok: false, detail: "response body is not a JSON object" };
  }
  const obj = actual as Record<string, unknown>;
  for (const [key, want] of Object.entries(expected)) {
    if (!(key in obj)) {
      return { ok: false, detail: `missing key "${key}"` };
    }
    const got = obj[key];
    if (
      want !== null &&
      typeof want === "object" &&
      !Array.isArray(want) &&
      got !== null &&
      typeof got === "object" &&
      !Array.isArray(got)
    ) {
      const nested = isJsonSubset(got, want as Record<string, unknown>);
      if (!nested.ok) {
        return {
          ok: false,
          detail: `key "${key}": ${nested.detail ?? "subset mismatch"}`,
        };
      }
      continue;
    }
    if (JSON.stringify(got) !== JSON.stringify(want)) {
      return {
        ok: false,
        detail: `key "${key}": expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`,
      };
    }
  }
  return { ok: true };
}

/** stdin is ignored; stdout/stderr are piped for readiness tails. */
type RuntimeServerProcess = ChildProcessByStdio<null, Readable, Readable>;

function killProcessGroup(child: RuntimeServerProcess): void {
  const pid = child.pid;
  if (pid === undefined) {
    try {
      child.kill("SIGKILL");
    } catch {
      // ignore
    }
    return;
  }
  const useProcessGroup = process.platform !== "win32";
  const signalKill = (signal: NodeJS.Signals): void => {
    if (useProcessGroup) {
      try {
        process.kill(-pid, signal);
        return;
      } catch {
        // Fall through to direct child kill.
      }
    }
    try {
      child.kill(signal);
    } catch {
      // ignore
    }
  };
  signalKill("SIGTERM");
  setTimeout(() => signalKill("SIGKILL"), KILL_GRACE_MS).unref();
}

async function waitForReady(input: {
  readyCheck: RuntimeReadyCheck;
  port: number;
  getStdout: () => string;
  isDead: () => boolean;
  getExitDetail: () => string;
}): Promise<{ readyMs: number } | { error: string }> {
  const started = Date.now();
  const timeoutMs =
    input.readyCheck.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS;
  const pollMs = input.readyCheck.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;

  while (Date.now() - started < timeoutMs) {
    if (input.isDead()) {
      return {
        error: `Server exited before ready: ${input.getExitDetail()}`,
      };
    }
    if (input.readyCheck.kind === "stdout") {
      const pattern =
        typeof input.readyCheck.pattern === "string"
          ? new RegExp(input.readyCheck.pattern)
          : input.readyCheck.pattern;
      if (pattern.test(input.getStdout())) {
        return { readyMs: Date.now() - started };
      }
    } else {
      const url = substitutePort(input.readyCheck.url, input.port);
      try {
        const res = await fetch(url, {
          signal: AbortSignal.timeout(Math.min(1_000, timeoutMs)),
        });
        if (res.ok || res.status < 500) {
          // Drain body so sockets close promptly.
          await res.arrayBuffer().catch(() => undefined);
          return { readyMs: Date.now() - started };
        }
      } catch {
        // Not ready yet.
      }
    }
    await sleep(pollMs);
  }
  return {
    error: `Server readiness timed out after ${timeoutMs}ms`,
  };
}

async function runOneAssertion(
  port: number,
  assertion: RuntimeHttpAssertion,
): Promise<RuntimeAssertionResult> {
  const started = Date.now();
  const url = `http://127.0.0.1:${port}${assertion.path.startsWith("/") ? "" : "/"}${assertion.path}`;
  const timeoutMs = assertion.timeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS;
  try {
    const init: RequestInit = {
      method: assertion.method,
      signal: AbortSignal.timeout(timeoutMs),
      ...(assertion.headers ? { headers: assertion.headers } : {}),
      ...(assertion.body !== undefined ? { body: assertion.body } : {}),
    };
    const res = await fetch(url, init);
    const bodyText = await res.text();
    const bodyPreview = bodyText.slice(0, 500);
    const durationMs = Date.now() - started;

    if (res.status !== assertion.expectStatus) {
      return {
        name: assertion.name,
        passed: false,
        status: res.status,
        bodyPreview,
        error: `expected status ${assertion.expectStatus}, got ${res.status}`,
        durationMs,
      };
    }

    if (assertion.expectBodyIncludes !== undefined) {
      if (!bodyText.includes(assertion.expectBodyIncludes)) {
        return {
          name: assertion.name,
          passed: false,
          status: res.status,
          bodyPreview,
          error: `body missing substring ${JSON.stringify(assertion.expectBodyIncludes)}`,
          durationMs,
        };
      }
    }

    if (assertion.expectHeaders) {
      for (const [name, want] of Object.entries(assertion.expectHeaders)) {
        const got = res.headers.get(name);
        if (got === null) {
          return {
            name: assertion.name,
            passed: false,
            status: res.status,
            bodyPreview,
            error: `missing response header ${JSON.stringify(name)}`,
            durationMs,
          };
        }
        if (got.toLowerCase() !== want.toLowerCase()) {
          return {
            name: assertion.name,
            passed: false,
            status: res.status,
            bodyPreview,
            error: `header ${JSON.stringify(name)}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`,
            durationMs,
          };
        }
      }
    }

    if (assertion.expectJsonSubset !== undefined) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(bodyText) as unknown;
      } catch {
        return {
          name: assertion.name,
          passed: false,
          status: res.status,
          bodyPreview,
          error: "response body is not valid JSON",
          durationMs,
        };
      }
      const subset = isJsonSubset(parsed, assertion.expectJsonSubset);
      if (!subset.ok) {
        return {
          name: assertion.name,
          passed: false,
          status: res.status,
          bodyPreview,
          error: subset.detail ?? "JSON subset mismatch",
          durationMs,
        };
      }
    }

    return {
      name: assertion.name,
      passed: true,
      status: res.status,
      bodyPreview,
      durationMs,
    };
  } catch (error) {
    return {
      name: assertion.name,
      passed: false,
      error: error instanceof Error ? error.message : String(error),
      durationMs: Date.now() - started,
    };
  }
}

/**
 * Concise LLM-readable failure diagnostic for repair loops / eval reports.
 */
export function formatRuntimeVerificationDiagnostic(
  result: RuntimeVerificationResult,
): string {
  const lines: string[] = [];
  lines.push(
    result.passed
      ? `Runtime verification PASSED in ${result.totalMs}ms (ready ${result.readyMs ?? "?"}ms, port ${result.port ?? "?"})`
      : `Runtime verification FAILED in ${result.totalMs}ms (ready ${result.readyMs ?? "n/a"}ms, port ${result.port ?? "?"})`,
  );
  if (result.error) {
    lines.push(`Error: ${result.error}`);
  }
  const failed = result.assertions.filter((a) => !a.passed);
  if (failed.length > 0) {
    lines.push(`Failed assertions (${failed.length}/${result.assertions.length}):`);
    for (const a of failed) {
      lines.push(
        `  - ${a.name}: ${a.error ?? "unknown"}` +
          (a.status !== undefined ? ` [status=${a.status}]` : "") +
          (a.bodyPreview ? ` body=${JSON.stringify(a.bodyPreview.slice(0, 160))}` : ""),
      );
    }
  }
  if (!result.passed) {
    if (result.serverStderrTail.trim()) {
      lines.push(`stderr tail:\n${result.serverStderrTail.trim().slice(-800)}`);
    }
    if (result.serverStdoutTail.trim()) {
      lines.push(`stdout tail:\n${result.serverStdoutTail.trim().slice(-800)}`);
    }
  }
  return lines.join("\n");
}

/**
 * Boot a server under an ephemeral port (when needed), wait for readiness,
 * run HTTP assertions sequentially, and always tear down the process group.
 */
export async function runRuntimeVerification(
  spec: RuntimeVerifierSpec,
): Promise<RuntimeVerificationResult> {
  const totalTimeoutMs = spec.totalTimeoutMs ?? DEFAULT_TOTAL_TIMEOUT_MS;
  const wallStarted = Date.now();
  let stdoutTail = "";
  let stderrTail = "";
  let child: RuntimeServerProcess | null = null;
  let exitCode: number | null = null;
  let exitSignal: NodeJS.Signals | null = null;
  let spawnError: string | undefined;
  let dead = false;
  let port: number | null = null;
  let readyMs: number | null = null;
  const assertions: RuntimeAssertionResult[] = [];

  const finish = (
    partial: Omit<
      RuntimeVerificationResult,
      "totalMs" | "serverStdoutTail" | "serverStderrTail" | "port" | "readyMs"
    > & {
      readyMs?: number | null;
      port?: number | null;
    },
  ): RuntimeVerificationResult => {
    const result: RuntimeVerificationResult = {
      passed: partial.passed,
      readyMs: partial.readyMs ?? readyMs,
      totalMs: Date.now() - wallStarted,
      port: partial.port ?? port,
      assertions: partial.assertions,
      serverStdoutTail: stdoutTail,
      serverStderrTail: stderrTail,
    };
    if (partial.error !== undefined) {
      result.error = partial.error;
    }
    return result;
  };

  try {
    const wantEphemeral = spec.port === undefined || spec.port === 0;
    const listenPort: number = wantEphemeral
      ? await allocateFreePort()
      : spec.port!;
    port = listenPort;

    const { exe, args } = parseStartCommand(spec.startCommand);
    const useProcessGroup = process.platform !== "win32";
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      ...spec.env,
      PORT: String(listenPort),
    };

    child = spawn(exe, args, {
      cwd: spec.cwd,
      env,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
      detached: useProcessGroup,
      windowsHide: true,
    });

    child.stdout?.on("data", (chunk: Buffer) => {
      stdoutTail = appendBounded(stdoutTail, chunk.toString("utf8"));
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderrTail = appendBounded(stderrTail, chunk.toString("utf8"));
    });
    child.once("error", (error) => {
      spawnError = error instanceof Error ? error.message : String(error);
      dead = true;
    });
    child.once("close", (code, signal) => {
      exitCode = code;
      exitSignal = signal;
      dead = true;
    });

    const remainingForReady = Math.max(
      500,
      totalTimeoutMs - (Date.now() - wallStarted),
    );
    const readyCheck: RuntimeReadyCheck =
      spec.readyCheck.kind === "http"
        ? {
            ...spec.readyCheck,
            readyTimeoutMs: Math.min(
              spec.readyCheck.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS,
              remainingForReady,
            ),
          }
        : {
            ...spec.readyCheck,
            readyTimeoutMs: Math.min(
              spec.readyCheck.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS,
              remainingForReady,
            ),
          };

    const ready = await waitForReady({
      readyCheck,
      port: listenPort,
      getStdout: () => stdoutTail,
      isDead: () => dead,
      getExitDetail: () =>
        spawnError ??
        `code=${exitCode ?? "null"} signal=${exitSignal ?? "null"}` +
          (stderrTail ? ` stderr=${JSON.stringify(stderrTail.slice(-400))}` : ""),
    });

    if ("error" in ready) {
      return finish({
        passed: false,
        assertions: [],
        error: ready.error,
        readyMs: null,
        port: listenPort,
      });
    }
    readyMs = ready.readyMs;

    for (const assertion of spec.httpAssertions) {
      if (Date.now() - wallStarted > totalTimeoutMs) {
        return finish({
          passed: false,
          assertions,
          error: `Total timeout exceeded (${totalTimeoutMs}ms) before completing assertions`,
          readyMs,
          port: listenPort,
        });
      }
      if (dead) {
        return finish({
          passed: false,
          assertions,
          error: `Server exited during assertions: code=${exitCode ?? "null"} signal=${exitSignal ?? "null"}`,
          readyMs,
          port: listenPort,
        });
      }
      const result = await runOneAssertion(listenPort, assertion);
      assertions.push(result);
      if (!result.passed) {
        return finish({
          passed: false,
          assertions,
          error: `Assertion failed: ${result.name} — ${result.error ?? "unknown"}`,
          readyMs,
          port: listenPort,
        });
      }
    }

    if (spec.parallelBurst) {
      const burst = spec.parallelBurst;
      if (Date.now() - wallStarted > totalTimeoutMs) {
        return finish({
          passed: false,
          assertions,
          error: `Total timeout exceeded (${totalTimeoutMs}ms) before parallel burst`,
          readyMs,
          port: listenPort,
        });
      }
      const parallelAssertions: RuntimeHttpAssertion[] =
        burst.requests && burst.requests.length > 0
          ? [...burst.requests]
          : Array.from(
              { length: Math.max(1, Math.floor(burst.count ?? 1)) },
              (_, i) => ({
                ...(burst.request as RuntimeHttpAssertion),
                name: `${burst.name}#${i + 1}`,
              }),
            );
      const burstStarted = Date.now();
      const burstResults = await Promise.all(
        parallelAssertions.map((assertion) =>
          runOneAssertion(listenPort, assertion),
        ),
      );
      assertions.push(...burstResults);
      const burstFailed = burstResults.filter((r) => !r.passed);
      if (burstFailed.length > 0) {
        return finish({
          passed: false,
          assertions,
          error: `Parallel burst failed: ${burst.name} (${burstFailed.length}/${burstResults.length}; ${burstFailed[0]?.error ?? "unknown"})`,
          readyMs,
          port: listenPort,
        });
      }
      // Record aggregate duration for diagnostics.
      assertions.push({
        name: `${burst.name}:settled`,
        passed: true,
        durationMs: Date.now() - burstStarted,
      });
      for (const follow of burst.followUp ?? []) {
        if (dead) {
          return finish({
            passed: false,
            assertions,
            error: `Server exited during burst follow-up: code=${exitCode ?? "null"}`,
            readyMs,
            port: listenPort,
          });
        }
        const followResult = await runOneAssertion(listenPort, follow);
        assertions.push(followResult);
        if (!followResult.passed) {
          return finish({
            passed: false,
            assertions,
            error: `Assertion failed: ${followResult.name} — ${followResult.error ?? "unknown"}`,
            readyMs,
            port: listenPort,
          });
        }
      }
    }

    return finish({
      passed: true,
      assertions,
      readyMs,
      port: listenPort,
    });
  } catch (error) {
    return finish({
      passed: false,
      assertions,
      error: error instanceof Error ? error.message : String(error),
      readyMs,
      port,
    });
  } finally {
    if (child) {
      killProcessGroup(child);
      // Brief wait so subsequent tests do not race lingering listeners.
      const deadline = Date.now() + KILL_GRACE_MS + 250;
      while (!dead && Date.now() < deadline) {
        await sleep(25);
      }
      if (!dead && child.pid !== undefined) {
        try {
          if (process.platform !== "win32") {
            process.kill(-child.pid, "SIGKILL");
          } else {
            child.kill("SIGKILL");
          }
        } catch {
          // ignore — process already gone
        }
      }
    }
  }
}
