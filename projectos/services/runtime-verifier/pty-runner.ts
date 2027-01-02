/**
 * X2-B — PTY / long-running process lifecycle manager.
 *
 * Launches detached process groups for dev servers, keeps bounded ANSI-stripped
 * log ring buffers, probes readiness (stdout regex / HTTP / TCP), and tears
 * down the entire process group orphan-free (SIGTERM → grace → SIGKILL on -pid).
 */

import {
  spawn,
  type ChildProcess,
  type ChildProcessByStdio,
  type SpawnOptions,
} from "node:child_process";
import { createConnection, createServer } from "node:net";
import type { Readable } from "node:stream";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const DEFAULT_RING_BYTES = 64_000;
const DEFAULT_READY_TIMEOUT_MS = 15_000;
const DEFAULT_POLL_INTERVAL_MS = 50;
const DEFAULT_KILL_GRACE_MS = 500;
const DEFAULT_HTTP_PROBE_TIMEOUT_MS = 1_000;

/** ANSI CSI / OSC sequences (same family as harness output compressor). */
const ANSI_RE =
  // eslint-disable-next-line no-control-regex
  /[\u001B\u009B][[\]()#;?]*(?:(?:(?:[a-zA-Z\d]*(?:;[a-zA-Z\d]*)*)?\u0007)|(?:(?:\d{1,4}(?:;\d{0,4})*)?[\dA-PR-TZcf-ntqry=><~]))/gu;

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export type ReadyProbe =
  | {
      kind: "stdout";
      /** Matched against the ANSI-stripped stdout ring buffer. */
      pattern: RegExp | string;
    }
  | {
      kind: "http";
      /** May include `${port}` which is substituted with the allocated/known port. */
      url: string;
      /** Accept any status < this threshold (default 500). */
      acceptStatusBelow?: number;
    }
  | {
      kind: "tcp";
      host?: string;
      port: number;
    }
  | {
      kind: "custom";
      probe: () => Promise<boolean> | boolean;
    };

export interface PtySpawnRequest {
  command: string;
  args?: string[];
  cwd?: string;
  env?: Record<string, string>;
  /** When true (default on non-Windows), spawn with `detached: true`. */
  detached?: boolean;
}

export interface PtySpawnResult {
  child: ChildProcess;
  pid: number | undefined;
}

export type PtySpawnFn = (
  request: PtySpawnRequest,
) => PtySpawnResult | Promise<PtySpawnResult>;

export type PtyHttpProbeFn = (url: string) => Promise<{
  ok: boolean;
  status?: number;
}>;

export type PtyTcpProbeFn = (
  host: string,
  port: number,
) => Promise<boolean>;

export interface PtyRunnerHooks {
  spawn?: PtySpawnFn;
  httpProbe?: PtyHttpProbeFn;
  tcpProbe?: PtyTcpProbeFn;
  /** Override wall clock for deterministic tests. */
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export interface PtyRunnerOptions {
  command: string;
  args?: string[];
  cwd?: string;
  env?: Record<string, string>;
  /**
   * Listen / advertise port. Omit or `0` to allocate an ephemeral free
   * localhost port and inject it via `PORT`.
   */
  port?: number;
  ready?: ReadyProbe;
  readyTimeoutMs?: number;
  pollIntervalMs?: number;
  ringBufferBytes?: number;
  killGraceMs?: number;
  hooks?: PtyRunnerHooks;
  /**
   * When false, skip process-group detach (useful for injected fake children).
   * Default: true on non-Windows when using the real spawn path.
   */
  detached?: boolean;
}

export interface PtyLogSnapshot {
  stdout: string;
  stderr: string;
  combined: string;
}

export interface PtyReadyResult {
  ready: boolean;
  readyMs: number | null;
  port: number | null;
  error?: string;
}

export interface PtyRunnerHandle {
  readonly pid: number | undefined;
  readonly port: number | null;
  readonly startedAt: number;
  readonly exited: boolean;
  readonly exitCode: number | null;
  readonly exitSignal: NodeJS.Signals | null;
  readonly spawnError: string | undefined;
  logs(): PtyLogSnapshot;
  waitUntilReady(): Promise<PtyReadyResult>;
  /** SIGTERM → grace → SIGKILL on process group (`-pid`). Idempotent. */
  stop(): Promise<void>;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, "");
}

export function appendRing(
  current: string,
  chunk: string,
  maxBytes: number,
): string {
  if (maxBytes <= 0) return "";
  const next = current + chunk;
  if (next.length <= maxBytes) return next;
  return next.slice(next.length - maxBytes);
}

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

function sleepDefault(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function substitutePort(template: string, port: number): string {
  return template.replaceAll("${port}", String(port));
}

function parseCommandLine(command: string): { exe: string; args: string[] } {
  const trimmed = command.trim();
  if (!trimmed) throw new Error("command must be non-empty");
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
  if (!rawExe) throw new Error("command must be non-empty");
  const exe =
    rawExe === "node" || rawExe === "nodejs" ? process.execPath : rawExe;
  return { exe, args };
}

type PipedChild = ChildProcessByStdio<null, Readable, Readable>;

function defaultSpawn(request: PtySpawnRequest): PtySpawnResult {
  const useDetach =
    request.detached ?? (process.platform !== "win32");
  const opts: SpawnOptions = {
    cwd: request.cwd,
    env: { ...process.env, ...request.env },
    shell: false,
    stdio: ["ignore", "pipe", "pipe"],
    detached: useDetach,
    windowsHide: true,
  };
  const child = spawn(request.command, request.args ?? [], opts) as PipedChild;
  return { child, pid: child.pid };
}

async function defaultHttpProbe(
  url: string,
): Promise<{ ok: boolean; status?: number }> {
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(DEFAULT_HTTP_PROBE_TIMEOUT_MS),
    });
    await res.arrayBuffer().catch(() => undefined);
    return { ok: true, status: res.status };
  } catch {
    return { ok: false };
  }
}

async function defaultTcpProbe(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection({ host, port });
    const done = (ok: boolean) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(DEFAULT_HTTP_PROBE_TIMEOUT_MS);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}

function killProcessGroup(
  child: ChildProcess,
  graceMs: number,
): void {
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
  setTimeout(() => signalKill("SIGKILL"), graceMs).unref();
}

async function waitForExit(
  child: ChildProcess,
  isDead: () => boolean,
  graceMs: number,
  sleep: (ms: number) => Promise<void>,
): Promise<void> {
  const deadline = Date.now() + graceMs + 250;
  while (!isDead() && Date.now() < deadline) {
    await sleep(25);
  }
  if (!isDead() && child.pid !== undefined) {
    try {
      if (process.platform !== "win32") {
        process.kill(-child.pid, "SIGKILL");
      } else {
        child.kill("SIGKILL");
      }
    } catch {
      // already gone
    }
  }
}

// ---------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------

class PtyRunnerImpl implements PtyRunnerHandle {
  readonly startedAt: number;
  private readonly child: ChildProcess;
  private readonly listenPort: number | null;
  private readonly readyProbe: ReadyProbe | undefined;
  private readonly readyTimeoutMs: number;
  private readonly pollIntervalMs: number;
  private readonly ringBytes: number;
  private readonly killGraceMs: number;
  private readonly hooks: PtyRunnerHooks;
  private stdoutRing = "";
  private stderrRing = "";
  private dead = false;
  private stopped = false;
  private _exitCode: number | null = null;
  private _exitSignal: NodeJS.Signals | null = null;
  private _spawnError: string | undefined;

  constructor(input: {
    child: ChildProcess;
    port: number | null;
    ready: ReadyProbe | undefined;
    readyTimeoutMs: number;
    pollIntervalMs: number;
    ringBytes: number;
    killGraceMs: number;
    hooks: PtyRunnerHooks;
    startedAt: number;
  }) {
    this.child = input.child;
    this.listenPort = input.port;
    this.readyProbe = input.ready;
    this.readyTimeoutMs = input.readyTimeoutMs;
    this.pollIntervalMs = input.pollIntervalMs;
    this.ringBytes = input.ringBytes;
    this.killGraceMs = input.killGraceMs;
    this.hooks = input.hooks;
    this.startedAt = input.startedAt;

    const stdout = this.child.stdout;
    const stderr = this.child.stderr;
    if (stdout && typeof stdout.on === "function") {
      stdout.on("data", (chunk: Buffer | string) => {
        const text = stripAnsi(
          typeof chunk === "string" ? chunk : chunk.toString("utf8"),
        );
        this.stdoutRing = appendRing(this.stdoutRing, text, this.ringBytes);
      });
    }
    if (stderr && typeof stderr.on === "function") {
      stderr.on("data", (chunk: Buffer | string) => {
        const text = stripAnsi(
          typeof chunk === "string" ? chunk : chunk.toString("utf8"),
        );
        this.stderrRing = appendRing(this.stderrRing, text, this.ringBytes);
      });
    }
    this.child.once("error", (error) => {
      this._spawnError =
        error instanceof Error ? error.message : String(error);
      this.dead = true;
    });
    this.child.once("close", (code, signal) => {
      this._exitCode = code;
      this._exitSignal = signal;
      this.dead = true;
    });
  }

  get pid(): number | undefined {
    return this.child.pid;
  }

  get port(): number | null {
    return this.listenPort;
  }

  get exited(): boolean {
    return this.dead;
  }

  get exitCode(): number | null {
    return this._exitCode;
  }

  get exitSignal(): NodeJS.Signals | null {
    return this._exitSignal;
  }

  get spawnError(): string | undefined {
    return this._spawnError;
  }

  logs(): PtyLogSnapshot {
    return {
      stdout: this.stdoutRing,
      stderr: this.stderrRing,
      combined: this.stdoutRing + this.stderrRing,
    };
  }

  private now(): number {
    return this.hooks.now?.() ?? Date.now();
  }

  private sleep(ms: number): Promise<void> {
    return (this.hooks.sleep ?? sleepDefault)(ms);
  }

  private async probeOnce(probe: ReadyProbe): Promise<boolean> {
    if (probe.kind === "stdout") {
      const pattern =
        typeof probe.pattern === "string"
          ? new RegExp(probe.pattern)
          : probe.pattern;
      return pattern.test(this.stdoutRing);
    }
    if (probe.kind === "http") {
      if (this.listenPort === null) return false;
      const url = substitutePort(probe.url, this.listenPort);
      const httpProbe = this.hooks.httpProbe ?? defaultHttpProbe;
      const result = await httpProbe(url);
      if (!result.ok) return false;
      const threshold = probe.acceptStatusBelow ?? 500;
      if (result.status === undefined) return true;
      return result.status < threshold;
    }
    if (probe.kind === "tcp") {
      const host = probe.host ?? "127.0.0.1";
      const tcpProbe = this.hooks.tcpProbe ?? defaultTcpProbe;
      return tcpProbe(host, probe.port);
    }
    return Boolean(await probe.probe());
  }

  async waitUntilReady(): Promise<PtyReadyResult> {
    const started = this.now();
    if (!this.readyProbe) {
      return {
        ready: true,
        readyMs: 0,
        port: this.listenPort,
      };
    }

    while (this.now() - started < this.readyTimeoutMs) {
      if (this.dead) {
        const result: PtyReadyResult = {
          ready: false,
          readyMs: null,
          port: this.listenPort,
          error:
            this._spawnError ??
            `Process exited before ready: code=${this._exitCode ?? "null"} signal=${this._exitSignal ?? "null"}`,
        };
        return result;
      }
      try {
        if (await this.probeOnce(this.readyProbe)) {
          return {
            ready: true,
            readyMs: this.now() - started,
            port: this.listenPort,
          };
        }
      } catch {
        // probe errors mean not ready yet
      }
      await this.sleep(this.pollIntervalMs);
    }

    return {
      ready: false,
      readyMs: null,
      port: this.listenPort,
      error: `Readiness timed out after ${this.readyTimeoutMs}ms`,
    };
  }

  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    if (this.dead) return;
    killProcessGroup(this.child, this.killGraceMs);
    await waitForExit(
      this.child,
      () => this.dead,
      this.killGraceMs,
      (ms) => this.sleep(ms),
    );
  }
}

/**
 * Launch a long-running process (dev server / backend) with bounded logs,
 * readiness probing, and guaranteed process-group teardown.
 */
export async function startPtyProcess(
  options: PtyRunnerOptions,
): Promise<PtyRunnerHandle> {
  const hooks = options.hooks ?? {};
  const now = hooks.now ?? Date.now;
  const startedAt = now();

  const wantEphemeral = options.port === undefined || options.port === 0;
  const listenPort: number | null = wantEphemeral
    ? await allocateFreePort()
    : options.port === undefined
      ? null
      : options.port;

  const env: Record<string, string> = {
    ...(options.env ?? {}),
  };
  if (listenPort !== null) {
    env.PORT = String(listenPort);
  }

  let command = options.command;
  let args = options.args ?? [];
  if (args.length === 0 && command.includes(" ")) {
    const parsed = parseCommandLine(command);
    command = parsed.exe;
    args = parsed.args;
  } else if (command === "node" || command === "nodejs") {
    command = process.execPath;
  }

  const spawnFn = hooks.spawn ?? defaultSpawn;
  const spawnResult = await spawnFn({
    command,
    args,
    ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
    env,
    ...(options.detached !== undefined ? { detached: options.detached } : {}),
  });

  return new PtyRunnerImpl({
    child: spawnResult.child,
    port: listenPort,
    ready: options.ready,
    readyTimeoutMs: options.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS,
    pollIntervalMs: options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS,
    ringBytes: options.ringBufferBytes ?? DEFAULT_RING_BYTES,
    killGraceMs: options.killGraceMs ?? DEFAULT_KILL_GRACE_MS,
    hooks,
    startedAt,
  });
}
