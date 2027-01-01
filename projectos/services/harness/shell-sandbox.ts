import { createHash } from "node:crypto";
import * as childProcess from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, isAbsolute, join, normalize, relative, resolve, sep } from "node:path";

import type { ExecCommand, VerificationCommandResult } from "../../contracts/exec-command.js";
import {
  ShellSandboxClassificationSchema,
  ShellSandboxConfigSchema,
  type ShellSandboxClassification,
  type ShellSandboxConfig,
  type ShellSandboxConfigInput,
} from "../../contracts/shell-sandbox.js";
import {
  canonicalizeIsolationMode,
  getSandboxCapability,
  networkPolicyFromConfig,
  wrapSpawnForOsSandbox,
  type SandboxCapability,
} from "./seatbelt-profile.js";
import {
  buildSandboxToolchainEnv,
  discoverToolchainBinDirs,
  resolveProjectOsPackageRoot,
} from "./sandbox-toolchain.js";
import {
  classifyDestructiveCommand,
  destructiveVerdictToSandboxDecision,
} from "./security/destructive-command-guard.js";

const SANDBOX_FILE = ".projectos/sandbox.json";
const OUTPUT_LIMIT_BYTES = 64 * 1024;
/** V16: drain buffered stdout/stderr after shell exit before process-group reap. */
const EXIT_DRAIN_MS = 150;

/**
 * Soft-runs allowed at once for one workspace. Extra commands are rejected
 * in the result envelope. This is not a CPU or memory quota.
 */
export const SOFT_RUN_CONCURRENCY_LIMIT = 4;

/**
 * Soft shell-sandbox DestructiveCommandGuard remains **opt-in** here so
 * existing soft-policy classifications stay stable.
 *
 * X13-B: the live AgentToolLoop bash / run_shell path enforces the guard by
 * default via `enforceLiveDestructiveCommand` (opt out with env `=0`),
 * independent of this soft-sandbox flag.
 *
 * Enable soft-sandbox mapping per call via `destructiveGuard: true`, or set
 * `PROJECTOS_DESTRUCTIVE_COMMAND_GUARD=1`. When enabled, high-risk patterns map
 * to sandbox `ask` / `deny` before spawn.
 */
export function isDestructiveCommandGuardEnabled(
  flag?: boolean,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (flag === true) return true;
  if (flag === false) return false;
  const raw = env.PROJECTOS_DESTRUCTIVE_COMMAND_GUARD?.trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "on" || raw === "yes";
}

/** How a started command's processes were stopped. Absent when nothing spawned. */
export type ProcessCleanupMode = "process-group" | "direct-child-only" | "failed";

const inflightSoftRuns = new Map<string, number>();

/** Paths agents must not mutate (Cursor-aligned protected set, relative). */
export const PROTECTED_PATH_SUFFIXES = [
  ".git/config",
  ".git/hooks",
  ".cursorignore",
  ".projectos/permissions.json",
  ".projectos/sandbox.json",
] as const;

const NETWORK_BINARIES = new Set([
  "curl",
  "wget",
  "nc",
  "ncat",
  "netcat",
  "ssh",
  "scp",
  "sftp",
  "ftp",
  "telnet",
  "fetch",
]);

/**
 * Binaries we are willing to soft-run without OS isolation. With macOS Seatbelt
 * or Linux bwrap active, non-network binaries outside this set may still run
 * under the OS profile. Includes standard POSIX inspection tools so benign
 * commands like `ls -la` are never false-positive blocked in soft-policy mode.
 */
const SOFT_SAFE_BINARIES = new Set([
  // POSIX / inspection (V7-3 soft-policy: fix unknown_binary on `ls -la`, …)
  "ls",
  "dir",
  "cat",
  "head",
  "tail",
  "wc",
  "rg",
  "grep",
  "egrep",
  "fgrep",
  "find",
  "pwd",
  "which",
  "whereis",
  "type",
  "file",
  "stat",
  "realpath",
  "readlink",
  "basename",
  "dirname",
  "echo",
  "printf",
  "true",
  "false",
  "test",
  "diff",
  "cmp",
  "md5sum",
  "sha256sum",
  "jq",
  "tree",
  "less",
  "more",
  "nl",
  "od",
  "hexdump",
  "strings",
  // Language / package toolchains
  "node",
  "nodejs",
  "npm",
  "npx",
  "pnpm",
  "yarn",
  "bun",
  "deno",
  "vitest",
  "jest",
  "mocha",
  "tsc",
  "eslint",
  "prettier",
  "python",
  "python3",
  "pip",
  "pip3",
  "cargo",
  "go",
  "rustc",
  "make",
  "cmake",
  "meson",
  "ninja",
  "ctest",
  // Java / JVM
  "java",
  "javac",
  "jar",
  "mvn",
  "mvnw",
  "gradle",
  "gradlew",
  // C / C++
  "gcc",
  "g++",
  "clang",
  "clang++",
  "clang-tidy",
  "clangd",
  // .NET / C#
  "dotnet",
  // PHP
  "php",
  "phpunit",
  "composer",
  // Swift
  "swift",
  "swiftc",
  "xcodebuild",
  "sh",
  "bash",
  "zsh",
  "git",
]);

/**
 * Node-family binaries that `--require` a soft-sandbox preload. Defense in depth
 * alongside Seatbelt: non-Node tools (python, go, cargo, sh, …) rely on OS isolation
 * when available, and soft argv/env policy otherwise.
 */
const NODE_RUNTIME_BINARIES = new Set(["node", "nodejs", "npm", "npx", "pnpm", "yarn", "bun", "deno", "vitest", "tsc", "eslint", "prettier"]);

/** Env var holding the `path.delimiter`-joined real roots the child may write under. */
const SANDBOX_WRITE_ROOTS_ENV = "PROJECTOS_SANDBOX_WRITE_ROOTS";

/**
 * A soft, in-process guard that is `require`d into allow-listed Node runtimes. On platforms without
 * Seatbelt it is the only write/network confinement (`softOnly: true`). On macOS with `sandbox-exec`
 * it remains defense in depth under `isolationMode: "macos-seatbelt"`. What it closes for Node:
 *   - when networkAccess is false, outbound network (net/tls/http/https/dns/fetch/WebSocket) throws;
 *   - writes (fs / fs/promises write family) are confined to the workspace, temp, and configured
 *     additional roots; reads are untouched.
 * It is written to a temp file and passed via NODE_OPTIONS so it also reaches child Node processes.
 */
const NODE_SOFT_SANDBOX_PRELOAD = String.raw`'use strict';
// Project OS soft sandbox Node preload. Soft only: a determined process can bypass it.
try {
  if (process.env.PROJECTOS_SANDBOX === '1') {
    const path = require('node:path');
    const fs = require('node:fs');
    const networkBlocked = process.env.PROJECTOS_SANDBOX_NETWORK === '0';
    const rootsRaw = process.env.PROJECTOS_SANDBOX_WRITE_ROOTS || '';
    const roots = rootsRaw ? rootsRaw.split(path.delimiter).filter(Boolean) : [];
    const enforceWrites = roots.length > 0;

    const denyError = (code, message) => { const e = new Error(message); e.code = code; return e; };
    const netDenial = (what) => denyError('EPERM', 'ProjectOS soft sandbox: ' + what + ' blocked (networkAccess:false)');

    if (networkBlocked) {
      const block = (what) => function () { throw netDenial(what); };
      try { const net = require('node:net');
        net.Socket.prototype.connect = function () { throw netDenial('socket connect'); };
        net.connect = block('net.connect'); net.createConnection = block('net.createConnection');
      } catch (e) {}
      try { const tls = require('node:tls'); tls.connect = block('tls.connect'); } catch (e) {}
      try { const http = require('node:http'); http.request = block('http.request'); http.get = block('http.get'); } catch (e) {}
      try { const https = require('node:https'); https.request = block('https.request'); https.get = block('https.get'); } catch (e) {}
      try { const dns = require('node:dns');
        const cbBlock = function () { const a = arguments; const cb = a[a.length - 1]; const err = netDenial('dns lookup');
          if (typeof cb === 'function') { process.nextTick(() => cb(err)); return; } throw err; };
        for (const n of ['lookup','resolve','resolve4','resolve6','resolveAny','resolveCname','resolveMx','resolveTxt','resolveSrv','resolveNs','resolvePtr','reverse'])
          if (typeof dns[n] === 'function') dns[n] = cbBlock;
        if (dns.promises) for (const n of ['lookup','resolve','resolve4','resolve6'])
          if (typeof dns.promises[n] === 'function') dns.promises[n] = () => Promise.reject(netDenial('dns lookup'));
      } catch (e) {}
      try { globalThis.fetch = () => Promise.reject(netDenial('fetch')); } catch (e) {}
      if (typeof globalThis.WebSocket === 'function') { try { globalThis.WebSocket = function () { throw netDenial('WebSocket'); }; } catch (e) {} }
    }

    if (enforceWrites) {
      const origExistsSync = fs.existsSync;
      const origRealpathSync = fs.realpathSync;
      const fileURLToPath = require('node:url').fileURLToPath;
      const effectiveReal = (target) => {
        const abs = path.resolve(target); let existing = abs; const tail = [];
        for (let i = 0; i < 4096; i++) {
          let ok = false; try { ok = origExistsSync(existing); } catch (e) { ok = false; }
          if (ok) break;
          const parent = path.dirname(existing); tail.unshift(path.basename(existing));
          if (parent === existing) { existing = parent; break; } existing = parent;
        }
        let real; try { real = origRealpathSync(existing); } catch (e) { real = existing; }
        return tail.length ? path.join(real, ...tail) : real;
      };
      const isAllowed = (p) => { const real = effectiveReal(p);
        for (const root of roots) if (real === root || real.startsWith(root + path.sep)) return true; return false; };
      const toPath = (target) => {
        if (typeof target === 'string') return target;
        if (target instanceof URL) { try { return fileURLToPath(target); } catch (e) { return undefined; } }
        if (Buffer.isBuffer(target)) return target.toString();
        return undefined;
      };
      const assertWrite = (target) => { const p = toPath(target); if (p === undefined) return;
        if (!isAllowed(p)) throw denyError('EPERM', "ProjectOS soft sandbox: write to '" + p + "' is outside the allowed workspace roots"); };
      const flagsAreWrite = (flags) => { if (flags == null) return false;
        if (typeof flags === 'number') { const O = fs.constants; return Boolean(flags & (O.O_WRONLY | O.O_RDWR | O.O_CREAT | O.O_TRUNC | O.O_APPEND)); }
        return /[wa+]/.test(String(flags)); };

      const wrapCb = (obj, name, check) => { const orig = obj[name]; if (typeof orig !== 'function') return;
        obj[name] = function () { const args = arguments;
          try { check(args); } catch (err) { const cb = args[args.length - 1];
            if (typeof cb === 'function') { process.nextTick(() => cb(err)); return; } throw err; }
          return orig.apply(this, args); }; };
      const wrapSync = (obj, name, check) => { const orig = obj[name]; if (typeof orig !== 'function') return;
        obj[name] = function () { check(arguments); return orig.apply(this, arguments); }; };
      const wrapPromise = (obj, name, check) => { const orig = obj[name]; if (typeof orig !== 'function') return;
        obj[name] = function () { try { check(arguments); } catch (err) { return Promise.reject(err); } return orig.apply(this, arguments); }; };

      const one = (a) => assertWrite(a[0]);
      const two = (a) => { assertWrite(a[0]); assertWrite(a[1]); };
      const dest = (a) => assertWrite(a[1]);
      const openCheck = (a) => { if (flagsAreWrite(a[1])) assertWrite(a[0]); };

      const singles = ['writeFile','appendFile','truncate','mkdir','rmdir','rm','unlink','chmod','lchmod','chown','lchown','utimes','lutimes','mkdtemp'];
      const twoBoth = ['rename'];
      const destOnly = ['copyFile','cp','link','symlink'];
      for (const n of singles) { wrapCb(fs, n, one); wrapSync(fs, n + 'Sync', one); }
      for (const n of twoBoth) { wrapCb(fs, n, two); wrapSync(fs, n + 'Sync', two); }
      for (const n of destOnly) { wrapCb(fs, n, dest); wrapSync(fs, n + 'Sync', dest); }
      wrapCb(fs, 'open', openCheck); wrapSync(fs, 'openSync', openCheck);
      { const orig = fs.createWriteStream; if (typeof orig === 'function')
        fs.createWriteStream = function () { assertWrite(arguments[0]); return orig.apply(this, arguments); }; }

      for (const fsp of [fs.promises, (() => { try { return require('node:fs/promises'); } catch (e) { return undefined; } })()]) {
        if (!fsp) continue;
        for (const n of singles) wrapPromise(fsp, n, one);
        for (const n of twoBoth) wrapPromise(fsp, n, two);
        for (const n of destOnly) wrapPromise(fsp, n, dest);
        wrapPromise(fsp, 'open', openCheck);
      }
    }
  }
} catch (e) { /* a preload failure must never crash the child */ }
`;

let cachedPreloadPath: string | undefined;

/** Writes the Node soft-sandbox preload to a cached temp file and returns its absolute path. */
export function ensureNodeSandboxPreload(): string {
  if (cachedPreloadPath && existsSync(cachedPreloadPath)) return cachedPreloadPath;
  const digest = createHash("sha256").update(NODE_SOFT_SANDBOX_PRELOAD).digest("hex").slice(0, 16);
  const dir = join(tmpdir(), "projectos-soft-sandbox");
  const file = join(dir, `node-preload-${digest}.cjs`);
  try {
    mkdirSync(dir, { recursive: true });
    if (!existsSync(file)) writeFileSync(file, NODE_SOFT_SANDBOX_PRELOAD, "utf8");
    cachedPreloadPath = file;
  } catch {
    // If the preload cannot be materialized, fall back to env-only tightening (still soft).
  }
  return cachedPreloadPath ?? file;
}

/** Real absolute roots a sandboxed command may write under: workspace, temp (opt), and config roots. */
/**
 * Canonical path of `candidate` even when it does not exist yet: the nearest existing ancestor is
 * resolved through symlinks and the missing tail is re-appended. A root that is created later (e.g.
 * `vendor/`) must compare equal to the real path the kernel reports (macOS: /var -> /private/var).
 */
function realpathThroughMissingTail(candidate: string): string {
  const absolute = resolve(candidate);
  let existing = absolute;
  const tail: string[] = [];
  for (;;) {
    try {
      return join(realpathSync(existing), ...tail);
    } catch {
      const parent = dirname(existing);
      if (parent === existing) return absolute;
      tail.unshift(basename(existing));
      existing = parent;
    }
  }
}

export function resolveWritableRoots(
  workspaceRoot: string,
  config: ShellSandboxConfig | ShellSandboxConfigInput,
): string[] {
  const resolved = ShellSandboxConfigSchema.parse(config);
  const roots = new Set<string>();
  const addReal = (candidate: string): void => {
    roots.add(realpathThroughMissingTail(candidate));
  };
  addReal(workspaceRoot);
  if (resolved.allowTempWrites) addReal(tmpdir());
  for (const extra of resolved.additionalWritableRoots) {
    const abs = isAbsolute(extra) ? extra : resolve(workspaceRoot, extra);
    addReal(abs);
  }
  return [...roots];
}

function isNodeRuntimeCommand(command: string): boolean {
  const base = commandBaseName(command);
  if (NODE_RUNTIME_BINARIES.has(base)) return true;
  try {
    if (resolve(command) === resolve(process.execPath)) return true;
  } catch {
    /* ignore */
  }
  return base === commandBaseName(process.execPath);
}

export function loadShellSandboxConfig(workspaceRoot: string): ShellSandboxConfig {
  const absolute = join(workspaceRoot, SANDBOX_FILE);
  if (!existsSync(absolute)) {
    return ShellSandboxConfigSchema.parse({ version: "0.1.0" });
  }
  try {
    const raw = JSON.parse(readFileSync(absolute, "utf8")) as unknown;
    return ShellSandboxConfigSchema.parse(raw);
  } catch {
    return ShellSandboxConfigSchema.parse({ version: "0.1.0" });
  }
}

function detectPlatform(): ShellSandboxClassification["platform"] {
  if (process.platform === "darwin") return "darwin";
  if (process.platform === "linux") return "linux";
  if (process.platform === "win32") return "win32";
  return "other";
}

function commandBaseName(command: string): string {
  const base = basename(command).toLowerCase();
  return base.replace(/\.exe$/u, "");
}

/** Exported for X8-D allowlist assertions / soft-policy diagnostics. */
export function isSoftSafeBinary(command: string): boolean {
  const base = commandBaseName(command);
  if (SOFT_SAFE_BINARIES.has(base)) return true;
  // Allow the current Node runtime path (verification tests use process.execPath).
  try {
    if (resolve(command) === resolve(process.execPath)) return true;
  } catch {
    /* ignore */
  }
  return base === commandBaseName(process.execPath);
}

function looksLikeNetworkBinary(command: string): boolean {
  return NETWORK_BINARIES.has(commandBaseName(command));
}

function touchesProtectedPath(
  workspaceRoot: string,
  args: readonly string[],
  commandDirectory: string = workspaceRoot,
): string | undefined {
  const root = resolve(workspaceRoot);
  // A relative argument is relative to the folder the command runs in.
  const base = resolve(commandDirectory);
  for (const arg of args) {
    if (!arg || arg.startsWith("-")) continue;
    const candidate = isAbsolute(arg) ? normalize(arg) : resolve(base, arg);
    let rel: string;
    try {
      rel = relative(root, candidate).replace(/\\/gu, "/");
    } catch {
      continue;
    }
    if (rel.startsWith("..")) continue;
    for (const suffix of PROTECTED_PATH_SUFFIXES) {
      if (rel === suffix || rel.endsWith(`/${suffix}`)) {
        return suffix;
      }
    }
    // Block mutating .git/* and .projectos internals broadly for soft policy.
    if (rel === ".git" || rel.startsWith(".git/")) {
      return ".git/";
    }
    if (
      rel.startsWith(".projectos/") &&
      !rel.startsWith(".projectos/plans/") &&
      !rel.startsWith(".projectos/harness/")
    ) {
      // Allow reading plans/harness artifacts in args; block other .projectos writes heuristically.
      if (/\b(rm|mv|cp|chmod|chown|unlink|rmdir)\b/iu.test(args.join(" "))) {
        return ".projectos/";
      }
    }
  }
  return undefined;
}

function argsEscapeWorkspace(
  workspaceRoot: string,
  args: readonly string[],
): boolean {
  const root = resolve(workspaceRoot);
  for (const arg of args) {
    if (!arg || arg.startsWith("-")) continue;
    if (!isAbsolute(arg) && !arg.includes(sep) && !arg.includes("/")) continue;
    if (!isAbsolute(arg) && !arg.startsWith(".") && !arg.includes("/")) continue;
    // Absolute paths must stay under workspace.
    if (isAbsolute(arg)) {
      const normalized = resolve(arg);
      const rel = relative(root, normalized);
      if (rel.startsWith("..") || isAbsolute(rel)) {
        return true;
      }
    }
  }
  return false;
}

function classificationMeta(capability: SandboxCapability): {
  softOnly: boolean;
  isolationMode: ShellSandboxClassification["isolationMode"];
  platform: ShellSandboxClassification["platform"];
  fallbackReason?: string;
} {
  return {
    softOnly: capability.softOnly,
    isolationMode: canonicalizeIsolationMode(capability.isolationMode),
    platform: detectPlatform(),
    ...(capability.fallbackReason ? { fallbackReason: capability.fallbackReason } : {}),
  };
}

/**
 * Classify a structured argv invocation for sandboxed execution.
 * Unknown / unsafe under soft-only → `ask`. Protected / hard-block → `deny`.
 * With macOS Seatbelt available, non-network binaries outside the soft allow-list
 * may still be `sandboxed` under the OS profile. Never returns a "full access" path.
 */
export function classifyShellInvocation(input: {
  workspaceRoot: string;
  command: string;
  args: readonly string[];
  config?: ShellSandboxConfigInput;
  /** The folder the command runs in, when not the workspace root. */
  commandDirectory?: string;
  /** Override capability probe (tests). Defaults to process-wide detection. */
  capability?: SandboxCapability;
  /**
   * X12-B: opt-in DestructiveCommandGuard. When true (or when the
   * PROJECTOS_DESTRUCTIVE_COMMAND_GUARD env flag is set), high-risk
   * patterns become sandbox `ask` / `deny`. Default off so existing
   * soft-policy tests stay unchanged.
   */
  destructiveGuard?: boolean;
}): ShellSandboxClassification {
  const config = ShellSandboxConfigSchema.parse(input.config ?? { version: "0.1.0" });
  const capability = input.capability ?? getSandboxCapability();
  const meta = classificationMeta(capability);
  const reasons: string[] = [];
  const isolationMode = canonicalizeIsolationMode(capability.isolationMode);
  const osSandboxActive =
    isolationMode === "macos-seatbelt" || isolationMode === "linux-bwrap";

  const protectedHit = touchesProtectedPath(input.workspaceRoot, [
    input.command,
    ...input.args,
  ], input.commandDirectory);
  if (protectedHit) {
    return ShellSandboxClassificationSchema.parse({
      decision: "deny",
      reasons: [`protected_path:${protectedHit}`],
      ...meta,
    });
  }

  if (isDestructiveCommandGuardEnabled(input.destructiveGuard)) {
    const destructive = classifyDestructiveCommand({
      command: input.command,
      args: input.args,
      workspaceRoot: input.workspaceRoot,
      ...(input.commandDirectory !== undefined
        ? { cwd: input.commandDirectory }
        : {}),
    });
    const mapped = destructiveVerdictToSandboxDecision(destructive);
    if (mapped === "deny") {
      return ShellSandboxClassificationSchema.parse({
        decision: "deny",
        reasons: [
          `destructive_guard:${destructive.category}`,
          destructive.reason,
        ],
        ...meta,
      });
    }
    if (mapped === "ask") {
      return ShellSandboxClassificationSchema.parse({
        decision: "ask",
        reasons: [
          `destructive_guard:${destructive.category}`,
          destructive.reason,
        ],
        ...meta,
      });
    }
  }

  if (looksLikeNetworkBinary(input.command) && !config.networkAccess) {
    return ShellSandboxClassificationSchema.parse({
      decision: "ask",
      reasons: ["network_binary_requires_approval_or_networkAccess"],
      ...meta,
    });
  }

  if (argsEscapeWorkspace(input.workspaceRoot, input.args)) {
    reasons.push("absolute_path_outside_workspace");
    return ShellSandboxClassificationSchema.parse({
      decision: "ask",
      reasons,
      ...meta,
    });
  }

  if (!isSoftSafeBinary(input.command)) {
    if (!osSandboxActive) {
      reasons.push("unknown_binary_requires_approval");
      reasons.push("os_sandbox_unavailable_soft_only");
      return ShellSandboxClassificationSchema.parse({
        decision: "ask",
        reasons,
        ...meta,
      });
    }
    // OS sandbox confines FS writes / network for arbitrary binaries.
    reasons.push(
      isolationMode === "macos-seatbelt"
        ? "macos_seatbelt:unknown_binary_confined"
        : "linux_bwrap:unknown_binary_confined",
    );
  }

  if (isolationMode === "macos-seatbelt") {
    reasons.push("macos_seatbelt");
  } else if (isolationMode === "linux-bwrap") {
    reasons.push("linux_bwrap");
  } else {
    reasons.push("soft_policy_v7");
    if (capability.fallbackReason) {
      reasons.push(`fallback:${capability.fallbackReason}`);
    }
  }
  // Node-family runtimes additionally get the in-process network/write guard (defense in depth).
  if (isNodeRuntimeCommand(input.command)) {
    reasons.push(config.networkAccess
      ? "node_soft_guard:write-confined"
      : "node_soft_guard:no-network,write-confined");
  }

  return ShellSandboxClassificationSchema.parse({
    decision: "sandboxed",
    reasons,
    ...meta,
  });
}

function buildSandboxedEnv(
  config: ShellSandboxConfig,
  context: {
    workspaceRoot: string;
    command: string;
    extraReadOnlyBinDirs?: readonly string[];
  },
): NodeJS.ProcessEnv {
  const binDirs = discoverToolchainBinDirs({
    workspaceRoot: context.workspaceRoot,
    ...(context.extraReadOnlyBinDirs
      ? { extraReadOnlyBinDirs: context.extraReadOnlyBinDirs }
      : {}),
  });
  const env = buildSandboxToolchainEnv({
    allowNetwork: config.networkAccess === true,
    binDirs,
    baseEnv: process.env,
  });
  env.PROJECTOS_SANDBOX = "1";
  env.PROJECTOS_SANDBOX_NETWORK = config.networkAccess ? "1" : "0";
  if (!config.networkAccess) {
    for (const key of [
      "HTTP_PROXY",
      "HTTPS_PROXY",
      "ALL_PROXY",
      "http_proxy",
      "https_proxy",
      "all_proxy",
      "FTP_PROXY",
      "ftp_proxy",
    ]) {
      delete env[key];
    }
  }
  // Confine writes to the workspace (+ temp + configured roots) for every sandboxed run, and, for
  // Node-family runtimes, `--require` the in-process guard as defense in depth (Seatbelt when active).
  const roots = resolveWritableRoots(context.workspaceRoot, config);
  env[SANDBOX_WRITE_ROOTS_ENV] = roots.join(delimiter);
  if (isNodeRuntimeCommand(context.command)) {
    const preload = ensureNodeSandboxPreload();
    const requireFlag = `--require "${preload}"`;
    env.NODE_OPTIONS = [env.NODE_OPTIONS, requireFlag].filter(Boolean).join(" ");
  }
  return env;
}

export interface RunSandboxedCommandInput {
  command: ExecCommand;
  cwd: string;
  config?: ShellSandboxConfigInput;
  /**
   * When true, `ask` classifications may soft-run (caller already obtained
   * human approval, e.g. verification command-set approval). `deny` still blocks.
   */
  approvalResolved?: boolean;
  /** Cancelling uses the same process cleanup as a timeout. */
  signal?: AbortSignal;
  /** Override capability probe (tests). Defaults to process-wide detection. */
  capability?: SandboxCapability;
  /**
   * V8-1: extra read-only toolchain bin dirs (host `projectos/node_modules/.bin`)
   * prepended onto PATH inside the sandbox.
   */
  extraReadOnlyBinDirs?: readonly string[];
  /** X12-B: opt-in DestructiveCommandGuard (see {@link isDestructiveCommandGuardEnabled}). */
  destructiveGuard?: boolean;
}

export interface RunSandboxedCommandResult extends VerificationCommandResult {
  sandbox: ShellSandboxClassification;
  blocked?: boolean;
  cancelled?: boolean;
  /** Set only after a process was started, or when cleanup itself failed. */
  processCleanup?: ProcessCleanupMode;
  /** True when a protected sandbox or permission file changed during the run. */
  protectedPathsChanged?: boolean;
  concurrencyRejected?: boolean;
}

/**
 * The folder a command runs in: the workspace root, or the command's `cwd` inside it. The folder must
 * exist and, with symbolic links resolved, stay inside the workspace.
 */
export function resolveCommandDirectory(
  workspaceRoot: string,
  cwd: string | undefined,
): { path: string } | { problem: string } {
  if (cwd === undefined) return { path: workspaceRoot };
  if (isAbsolute(cwd) || cwd.split(/[\\/]/u).some((part) => part === "..")) {
    return { problem: `'${cwd}' is not a folder inside the project` };
  }
  let real: string;
  let root: string;
  try {
    root = realpathSync(workspaceRoot);
    real = realpathSync(resolve(workspaceRoot, cwd));
  } catch {
    return { problem: `folder '${cwd}' does not exist in the project` };
  }
  const rel = relative(root, real);
  if (rel.startsWith("..") || isAbsolute(rel)) {
    return { problem: `folder '${cwd}' leads outside the project` };
  }
  if (!statSync(real).isDirectory()) {
    return { problem: `'${cwd}' is not a folder` };
  }
  return { path: real };
}

/**
 * Run a command under sandbox policy (Seatbelt on macOS when available, else soft).
 * Does not escalate to full access.
 */
export async function runSandboxedCommand(
  input: RunSandboxedCommandInput,
): Promise<RunSandboxedCommandResult> {
  const config = ShellSandboxConfigSchema.parse(
    input.config ?? loadShellSandboxConfig(input.cwd),
  );
  const capability = input.capability ?? getSandboxCapability();
  const directory = resolveCommandDirectory(input.cwd, input.command.cwd);
  const classification = classifyShellInvocation({
    workspaceRoot: input.cwd,
    command: input.command.command,
    args: input.command.args,
    config,
    capability,
    ...(input.destructiveGuard !== undefined
      ? { destructiveGuard: input.destructiveGuard }
      : {}),
    ...("path" in directory ? { commandDirectory: directory.path } : {}),
  });

  if ("problem" in directory) {
    return {
      command: input.command,
      status: "failed",
      exitCode: null,
      durationMs: 0,
      timedOut: false,
      outputTruncated: false,
      output: `shell_cwd_invalid: ${directory.problem}`,
      sandbox: classification,
      blocked: true,
    };
  }

  if (classification.decision === "deny") {
    return {
      command: input.command,
      status: "failed",
      exitCode: null,
      durationMs: 0,
      timedOut: false,
      outputTruncated: false,
      output: `shell_sandbox_deny: ${classification.reasons.join("; ")}`,
      sandbox: classification,
      blocked: true,
    };
  }

  if (classification.decision === "ask" && !input.approvalResolved) {
    return {
      command: input.command,
      status: "failed",
      exitCode: null,
      durationMs: 0,
      timedOut: false,
      outputTruncated: false,
      output: `shell_sandbox_ask: ${classification.reasons.join("; ")}`,
      sandbox: classification,
      blocked: true,
    };
  }

  if (input.signal?.aborted) {
    return {
      command: input.command,
      status: "failed",
      exitCode: null,
      durationMs: 0,
      timedOut: false,
      outputTruncated: false,
      output: "shell_cancelled: command was not run",
      sandbox: classification,
      blocked: true,
      cancelled: true,
    };
  }

  const workspaceKey = resolve(input.cwd);
  if (!acquireSoftRun(workspaceKey)) {
    return {
      command: input.command,
      status: "failed",
      exitCode: null,
      durationMs: 0,
      timedOut: false,
      outputTruncated: false,
      output: `shell_concurrency_limit: ${SOFT_RUN_CONCURRENCY_LIMIT}`,
      sandbox: classification,
      blocked: true,
      concurrencyRejected: true,
    };
  }

  try {
    const before = fingerprintProtectedPaths(input.cwd);
    const hostPackage = resolveProjectOsPackageRoot({
      startDirs: [input.cwd],
    });
    const hostBin = hostPackage
      ? join(hostPackage, "node_modules", ".bin")
      : undefined;
    const extraBinDirs = [
      ...(input.extraReadOnlyBinDirs ?? []),
      ...(hostBin && existsSync(hostBin) ? [hostBin] : []),
    ];
    const result = await spawnCaptured(
      input.command,
      directory.path,
      config,
      input.cwd,
      capability,
      input.signal,
      extraBinDirs,
    );
    const protectedPathsChanged = fingerprintProtectedPaths(input.cwd) !== before;
    const notice = "protected_paths_changed: review sandbox and permission files";
    return {
      ...result,
      status: protectedPathsChanged ? "failed" : result.status,
      sandbox: classification,
      ...(protectedPathsChanged
        ? {
            protectedPathsChanged: true,
            output: result.output ? `${result.output}\n${notice}` : notice,
          }
        : {}),
    };
  } finally {
    releaseSoftRun(workspaceKey);
  }
}

function acquireSoftRun(workspaceKey: string): boolean {
  const current = inflightSoftRuns.get(workspaceKey) ?? 0;
  if (current >= SOFT_RUN_CONCURRENCY_LIMIT) return false;
  inflightSoftRuns.set(workspaceKey, current + 1);
  return true;
}

function releaseSoftRun(workspaceKey: string): void {
  const current = inflightSoftRuns.get(workspaceKey) ?? 0;
  if (current <= 1) inflightSoftRuns.delete(workspaceKey);
  else inflightSoftRuns.set(workspaceKey, current - 1);
}

function fingerprintProtectedPaths(workspaceRoot: string): string {
  const hash = createHash("sha256");
  for (const suffix of PROTECTED_PATH_SUFFIXES) {
    hash.update(suffix);
    hash.update("\0");
    hash.update(fingerprintPath(join(workspaceRoot, suffix)));
    hash.update("\0");
  }
  return hash.digest("hex");
}

function fingerprintPath(absolute: string): string {
  if (!existsSync(absolute)) return "absent";
  let stat: ReturnType<typeof lstatSync>;
  try {
    stat = lstatSync(absolute);
  } catch {
    return "unreadable";
  }
  if (stat.isSymbolicLink()) {
    try {
      return `link:${readlinkSync(absolute)}`;
    } catch {
      return "link:unreadable";
    }
  }
  if (stat.isDirectory()) {
    const hash = createHash("sha256");
    let names: string[] = [];
    try {
      names = readdirSync(absolute).sort();
    } catch {
      return "dir:unreadable";
    }
    for (const name of names) {
      hash.update(name);
      hash.update("\0");
      hash.update(fingerprintPath(join(absolute, name)));
      hash.update("\0");
    }
    return hash.digest("hex");
  }
  if (!stat.isFile()) return "other";
  try {
    return createHash("sha256").update(readFileSync(absolute)).digest("hex");
  } catch {
    return "file:unreadable";
  }
}

function spawnCaptured(
  command: ExecCommand,
  cwd: string,
  config: ShellSandboxConfig,
  workspaceRoot: string,
  capability: SandboxCapability,
  signal?: AbortSignal,
  extraReadOnlyBinDirs?: readonly string[],
): Promise<
  VerificationCommandResult & {
    cancelled: boolean;
    processCleanup: ProcessCleanupMode;
  }
> {
  const useProcessGroup = process.platform !== "win32";
  return new Promise((resolvePromise) => {
    const started = Date.now();
    let outputBytes = 0;
    let outputTruncated = false;
    let timedOut = false;
    let cancelled = false;
    let settled = false;
    let forceKillTimer: ReturnType<typeof setTimeout> | undefined;
    let processCleanup: ProcessCleanupMode = useProcessGroup
      ? "process-group"
      : "direct-child-only";

    const writableRoots = resolveWritableRoots(workspaceRoot, config);
    let spawnCommand = command.command;
    let spawnArgs = [...command.args];
    const baseEnv = buildSandboxedEnv(config, {
      workspaceRoot,
      command: command.command,
      ...(extraReadOnlyBinDirs && extraReadOnlyBinDirs.length > 0
        ? { extraReadOnlyBinDirs }
        : {}),
    });
    const wrapped = wrapSpawnForOsSandbox({
      command: command.command,
      args: command.args,
      capability,
      workspaceRoot: realpathThroughMissingTail(workspaceRoot),
      writableRoots,
      network: networkPolicyFromConfig(config),
      chdir: cwd,
      ...(extraReadOnlyBinDirs && extraReadOnlyBinDirs.length > 0
        ? { extraReadOnlyBinDirs }
        : {}),
      env: baseEnv,
    });
    if (wrapped.wrapped) {
      spawnCommand = wrapped.command;
      spawnArgs = wrapped.args;
    }

    const child = childProcess.spawn(spawnCommand, spawnArgs, {
      cwd,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      env: wrapped.env,
      // Detached process group on POSIX so background children share -pid.
      detached: useProcessGroup,
    });

    let output = "";
    let stdout = "";
    let stderr = "";
    const appendStream = (bucket: "stdout" | "stderr", chunk: Uint8Array): void => {
      const current = bucket === "stdout" ? stdout : stderr;
      if (current.length >= OUTPUT_LIMIT_BYTES) return;
      const piece = Buffer.from(chunk).toString("utf8");
      const next = (current + piece).slice(0, OUTPUT_LIMIT_BYTES);
      if (bucket === "stdout") stdout = next;
      else stderr = next;
    };
    const appendOutput = (bucket: "stdout" | "stderr", chunk: Uint8Array): void => {
      appendStream(bucket, chunk);
      outputBytes += chunk.byteLength;
      if (outputBytes > OUTPUT_LIMIT_BYTES) {
        outputTruncated = true;
        if (output.length < OUTPUT_LIMIT_BYTES) {
          const remaining = OUTPUT_LIMIT_BYTES - output.length;
          output += Buffer.from(chunk).toString("utf8", 0, remaining);
        }
        return;
      }
      output += Buffer.from(chunk).toString("utf8");
    };
    child.stdout?.on("data", (chunk: Uint8Array) => appendOutput("stdout", chunk));
    child.stderr?.on("data", (chunk: Uint8Array) => appendOutput("stderr", chunk));

    const stopChild = (signalName: NodeJS.Signals): void => {
      const pid = child.pid;
      if (pid === undefined) {
        processCleanup = "failed";
        return;
      }
      if (useProcessGroup) {
        try {
          process.kill(-pid, signalName);
          return;
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code;
          if (code === "ESRCH") return;
        }
      }
      try {
        child.kill(signalName);
        if (useProcessGroup) processCleanup = "direct-child-only";
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code !== "ESRCH") processCleanup = "failed";
      }
    };

    const timeout = setTimeout(() => {
      timedOut = true;
      stopChild("SIGTERM");
      forceKillTimer = setTimeout(() => stopChild("SIGKILL"), 1_000);
    }, command.timeoutMs);

    const onAbort = (): void => {
      if (settled || cancelled || timedOut) return;
      cancelled = true;
      clearTimeout(timeout);
      stopChild("SIGTERM");
      forceKillTimer = setTimeout(() => stopChild("SIGKILL"), 1_000);
    };

    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener("abort", onAbort, { once: true });
    }

    const finish = (exitCode: number | null): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (forceKillTimer) clearTimeout(forceKillTimer);
      signal?.removeEventListener("abort", onAbort);
      try {
        child.stdout?.destroy();
        child.stderr?.destroy();
      } catch {
        // ignore
      }
      resolvePromise({
        command,
        status: !timedOut && !cancelled && exitCode === 0 ? "passed" : "failed",
        exitCode,
        durationMs: Date.now() - started,
        timedOut,
        outputTruncated,
        cancelled,
        processCleanup,
        ...(output ? { output } : {}),
        ...(stdout ? { stdout } : {}),
        ...(stderr ? { stderr } : {}),
      });
    };

    /**
     * V16: settle on `'exit'` (not pipe `'close'`). Drain briefly, then
     * SIGKILL the process group so background servers that inherited
     * stdout/stderr cannot hold bash open past shell exit.
     */
    const settleAfterExit = (exitCode: number | null, drainMs: number): void => {
      if (settled) return;
      const drain = Math.max(0, drainMs);
      const complete = (): void => {
        if (settled) return;
        // Force-reap orphans holding inherited pipes (ESRCH is fine).
        stopChild("SIGKILL");
        finish(exitCode);
      };
      if (drain === 0) {
        complete();
        return;
      }
      setTimeout(complete, drain);
    };

    child.once("error", () => settleAfterExit(null, 0));
    child.once("exit", (code) => settleAfterExit(code, EXIT_DRAIN_MS));
  });
}
