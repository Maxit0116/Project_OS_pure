/**
 * Milestone X10-C (#10) — Orphan Process / Port / Tempdir Scavenger.
 *
 * Tracks spawned child process groups (PGID), bound localhost ports, and
 * ephemeral scratch directories per run/session. On completion, timeout, or
 * abort: SIGTERM → grace → SIGKILL the entire process group, verify port
 * release, remove registered temp dirs, and return a structured
 * {@link ScavengerReport}.
 */

import {
  spawn,
  type ChildProcess,
  type SpawnOptions,
} from "node:child_process";
import {
  existsSync,
  rmSync,
  statSync,
} from "node:fs";
import { createConnection, createServer } from "node:net";
import { resolve } from "node:path";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface TrackedProcessGroup {
  pgid: number;
  /** Leader PID when known (often equals pgid for detached groups). */
  leaderPid?: number;
  label?: string;
  registeredAt: string;
}

export interface TrackedPort {
  port: number;
  host: string;
  label?: string;
  registeredAt: string;
}

export interface TrackedTempDir {
  path: string;
  label?: string;
  registeredAt: string;
}

export type ScavengerStragglerKind = "process" | "port" | "tempdir";

export interface ScavengerStraggler {
  kind: ScavengerStragglerKind;
  id: string;
  reason: string;
}

export interface ScavengerSignalRecord {
  pgid: number;
  signal: "SIGTERM" | "SIGKILL";
  ok: boolean;
  error?: string;
}

export interface ScavengerReport {
  ok: boolean;
  reapedPids: number[];
  freedDirs: string[];
  freedPorts: number[];
  signalsSent: ScavengerSignalRecord[];
  stragglers: ScavengerStraggler[];
  durationMs: number;
  notes: string[];
}

export interface ScavengeOptions {
  /** Grace period between SIGTERM and SIGKILL (default 250ms). */
  graceMs?: number;
  /** How long to wait for ports to free after kill (default 1000ms). */
  portWaitMs?: number;
  /** Optional abort — still scavenges, notes the abort. */
  signal?: AbortSignal;
  /** When true, skip filesystem deletes (tests). Default false. */
  dryRun?: boolean;
}

export interface RuntimeResourceScavengerOptions {
  /** Default grace between SIGTERM and SIGKILL. */
  defaultGraceMs?: number;
  /** Override process.kill for tests. */
  killImpl?: (pid: number, signal?: NodeJS.Signals | number) => true;
  /** Override port-in-use probe for tests. */
  isPortInUseImpl?: (port: number, host: string) => Promise<boolean>;
}

const DEFAULT_GRACE_MS = 250;
const DEFAULT_PORT_WAIT_MS = 1_000;
const PORT_POLL_MS = 25;

function sleep(ms: number): Promise<void> {
  return new Promise((resolvePromise) => {
    setTimeout(resolvePromise, ms).unref?.();
  });
}

function nowIso(): string {
  return new Date().toISOString();
}

function isAlive(pid: number, killImpl: RuntimeResourceScavengerOptions["killImpl"]): boolean {
  try {
    (killImpl ?? process.kill)(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Probe whether a TCP port is still accepting connections on host.
 */
export async function isLocalPortInUse(
  port: number,
  host = "127.0.0.1",
): Promise<boolean> {
  return new Promise((resolvePromise) => {
    const socket = createConnection({ port, host });
    const finish = (inUse: boolean): void => {
      socket.removeAllListeners();
      socket.destroy();
      resolvePromise(inUse);
    };
    socket.setTimeout(200);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
  });
}

/** Allocate an ephemeral free TCP port (test helper / registration). */
export async function allocateEphemeralPort(
  host = "127.0.0.1",
): Promise<number> {
  return new Promise((resolvePromise, reject) => {
    const server = createServer();
    server.unref();
    server.once("error", reject);
    server.listen(0, host, () => {
      const addr = server.address();
      if (addr === null || typeof addr === "string") {
        server.close();
        reject(new Error("Failed to allocate ephemeral port"));
        return;
      }
      const { port } = addr;
      server.close((err) => {
        if (err) reject(err);
        else resolvePromise(port);
      });
    });
  });
}

/**
 * Session-scoped registry that reaps process groups, ports, and temp dirs.
 */
export class RuntimeResourceScavenger {
  private readonly groups = new Map<number, TrackedProcessGroup>();
  private readonly ports = new Map<string, TrackedPort>();
  private readonly tempDirs = new Map<string, TrackedTempDir>();
  private readonly children = new Set<ChildProcess>();
  private readonly killImpl: NonNullable<
    RuntimeResourceScavengerOptions["killImpl"]
  >;
  private readonly isPortInUseImpl: NonNullable<
    RuntimeResourceScavengerOptions["isPortInUseImpl"]
  >;
  private readonly defaultGraceMs: number;
  private scavenged = false;

  constructor(options: RuntimeResourceScavengerOptions = {}) {
    this.defaultGraceMs = options.defaultGraceMs ?? DEFAULT_GRACE_MS;
    this.killImpl = options.killImpl ?? ((pid, signal) => process.kill(pid, signal));
    this.isPortInUseImpl = options.isPortInUseImpl ?? isLocalPortInUse;
  }

  /** Register an already-known process group id (POSIX PGID). */
  registerProcessGroup(
    pgid: number,
    meta: { leaderPid?: number; label?: string } = {},
  ): void {
    if (!Number.isFinite(pgid) || pgid <= 0) {
      throw new Error(`Invalid pgid: ${pgid}`);
    }
    this.groups.set(pgid, {
      pgid,
      registeredAt: nowIso(),
      ...(meta.leaderPid !== undefined ? { leaderPid: meta.leaderPid } : {}),
      ...(meta.label ? { label: meta.label } : {}),
    });
  }

  /**
   * Track a ChildProcess. On POSIX with `detached: true`, the child's pid is
   * also the process-group id.
   */
  registerChild(
    child: ChildProcess,
    meta: { label?: string; pgid?: number } = {},
  ): void {
    this.children.add(child);
    const pid = child.pid;
    if (pid === undefined) return;
    const pgid = meta.pgid ?? pid;
    this.registerProcessGroup(pgid, {
      leaderPid: pid,
      ...(meta.label ? { label: meta.label } : {}),
    });
  }

  registerPort(
    port: number,
    meta: { host?: string; label?: string } = {},
  ): void {
    if (!Number.isInteger(port) || port <= 0 || port > 65535) {
      throw new Error(`Invalid port: ${port}`);
    }
    const host = meta.host ?? "127.0.0.1";
    const key = `${host}:${port}`;
    this.ports.set(key, {
      port,
      host,
      registeredAt: nowIso(),
      ...(meta.label ? { label: meta.label } : {}),
    });
  }

  registerTempDir(path: string, meta: { label?: string } = {}): void {
    const absolute = resolve(path);
    this.tempDirs.set(absolute, {
      path: absolute,
      registeredAt: nowIso(),
      ...(meta.label ? { label: meta.label } : {}),
    });
  }

  /**
   * Spawn a child in its own process group (POSIX `detached`) and register
   * it for scavenging. `stdio` defaults to `ignore` for stdin and pipes for
   * stdout/stderr unless overridden.
   */
  spawnTracked(
    command: string,
    args: readonly string[],
    options: SpawnOptions & { label?: string } = {},
  ): ChildProcess {
    const useProcessGroup = process.platform !== "win32";
    const { label, ...spawnOptions } = options;
    const child = spawn(command, [...args], {
      shell: false,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      ...spawnOptions,
      detached: useProcessGroup
        ? spawnOptions.detached !== false
        : Boolean(spawnOptions.detached),
    });
    this.registerChild(child, label ? { label } : {});
    // Detach stdio from the parent event loop so scavenger can exit cleanly
    // after killing; callers that need output should attach before kill.
    child.unref?.();
    return child;
  }

  listTracked(): {
    processGroups: TrackedProcessGroup[];
    ports: TrackedPort[];
    tempDirs: TrackedTempDir[];
  } {
    return {
      processGroups: [...this.groups.values()],
      ports: [...this.ports.values()],
      tempDirs: [...this.tempDirs.values()],
    };
  }

  /**
   * Deterministic teardown: SIGTERM process groups → grace → SIGKILL,
   * verify ports free, remove temp dirs. Idempotent.
   */
  async scavenge(options: ScavengeOptions = {}): Promise<ScavengerReport> {
    const started = Date.now();
    const notes: string[] = [];
    const signalsSent: ScavengerSignalRecord[] = [];
    const reapedPids: number[] = [];
    const freedDirs: string[] = [];
    const freedPorts: number[] = [];
    const stragglers: ScavengerStraggler[] = [];
    const graceMs = options.graceMs ?? this.defaultGraceMs;
    const portWaitMs = options.portWaitMs ?? DEFAULT_PORT_WAIT_MS;
    const dryRun = options.dryRun === true;

    if (options.signal?.aborted) {
      notes.push("scavenge_invoked_after_abort");
    }
    if (this.scavenged) {
      notes.push("idempotent_resweep");
    }
    this.scavenged = true;

    const useProcessGroup = process.platform !== "win32";

    const signalGroup = (
      pgid: number,
      signal: "SIGTERM" | "SIGKILL",
    ): ScavengerSignalRecord => {
      try {
        if (useProcessGroup) {
          this.killImpl(-pgid, signal);
        } else {
          this.killImpl(pgid, signal);
        }
        return { pgid, signal, ok: true };
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === "ESRCH") {
          return { pgid, signal, ok: true, error: "ESRCH" };
        }
        // Fall back to direct PID kill.
        try {
          this.killImpl(pgid, signal);
          return { pgid, signal, ok: true, error: "fell_back_to_direct_pid" };
        } catch (inner) {
          const innerCode = (inner as NodeJS.ErrnoException).code;
          if (innerCode === "ESRCH") {
            return { pgid, signal, ok: true, error: "ESRCH" };
          }
          return {
            pgid,
            signal,
            ok: false,
            error: inner instanceof Error ? inner.message : String(inner),
          };
        }
      }
    };

    // 1) Soft terminate all process groups.
    for (const group of this.groups.values()) {
      const record = signalGroup(group.pgid, "SIGTERM");
      signalsSent.push(record);
    }

    if (graceMs > 0) {
      await sleep(graceMs);
    }

    // 2) Force-kill survivors.
    for (const group of this.groups.values()) {
      const alive =
        isAlive(group.pgid, this.killImpl) ||
        (group.leaderPid !== undefined &&
          group.leaderPid !== group.pgid &&
          isAlive(group.leaderPid, this.killImpl));
      if (!alive) {
        reapedPids.push(group.pgid);
        continue;
      }
      const record = signalGroup(group.pgid, "SIGKILL");
      signalsSent.push(record);
      // Brief settle after KILL.
      await sleep(Math.min(50, graceMs || 50));
      const stillAlive =
        isAlive(group.pgid, this.killImpl) ||
        (group.leaderPid !== undefined &&
          isAlive(group.leaderPid, this.killImpl));
      if (stillAlive) {
        stragglers.push({
          kind: "process",
          id: String(group.pgid),
          reason: group.label
            ? `process group still alive after SIGKILL (${group.label})`
            : "process group still alive after SIGKILL",
        });
      } else {
        reapedPids.push(group.pgid);
      }
    }

    // 3) Verify ports released.
    const portDeadline = Date.now() + portWaitMs;
    for (const tracked of this.ports.values()) {
      let inUse = await this.isPortInUseImpl(tracked.port, tracked.host);
      while (inUse && Date.now() < portDeadline) {
        await sleep(PORT_POLL_MS);
        inUse = await this.isPortInUseImpl(tracked.port, tracked.host);
      }
      if (inUse) {
        stragglers.push({
          kind: "port",
          id: `${tracked.host}:${tracked.port}`,
          reason: tracked.label
            ? `port still in use (${tracked.label})`
            : "port still in use after process reap",
        });
      } else {
        freedPorts.push(tracked.port);
      }
    }

    // 4) Remove registered temp dirs.
    for (const tracked of this.tempDirs.values()) {
      if (dryRun) {
        freedDirs.push(tracked.path);
        continue;
      }
      if (!existsSync(tracked.path)) {
        freedDirs.push(tracked.path);
        notes.push(`tempdir_already_absent:${tracked.path}`);
        continue;
      }
      try {
        const st = statSync(tracked.path);
        if (!st.isDirectory()) {
          stragglers.push({
            kind: "tempdir",
            id: tracked.path,
            reason: "registered path is not a directory",
          });
          continue;
        }
        rmSync(tracked.path, { recursive: true, force: true });
        if (existsSync(tracked.path)) {
          stragglers.push({
            kind: "tempdir",
            id: tracked.path,
            reason: "directory still present after rmSync",
          });
        } else {
          freedDirs.push(tracked.path);
        }
      } catch (error) {
        stragglers.push({
          kind: "tempdir",
          id: tracked.path,
          reason: error instanceof Error ? error.message : String(error),
        });
      }
    }

    // Drop child handles.
    for (const child of this.children) {
      try {
        child.stdout?.destroy();
        child.stderr?.destroy();
      } catch {
        // ignore
      }
    }
    this.children.clear();
    this.groups.clear();
    this.ports.clear();
    this.tempDirs.clear();

    const uniqueReaped = [...new Set(reapedPids)].sort((a, b) => a - b);
    const uniquePorts = [...new Set(freedPorts)].sort((a, b) => a - b);
    const report: ScavengerReport = {
      ok: stragglers.length === 0,
      reapedPids: uniqueReaped,
      freedDirs,
      freedPorts: uniquePorts,
      signalsSent,
      stragglers,
      durationMs: Math.max(1, Date.now() - started),
      notes,
    };
    return report;
  }
}

export function createRuntimeResourceScavenger(
  options: RuntimeResourceScavengerOptions = {},
): RuntimeResourceScavenger {
  return new RuntimeResourceScavenger(options);
}
