import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  writeFileSync,
  type Stats,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";

import type {
  ShellSandboxConfig,
  ShellSandboxIsolationMode,
} from "../../contracts/shell-sandbox.js";
import { discoverToolchainCacheRoots } from "./sandbox-toolchain-caches.js";
import {
  buildSandboxToolchainEnv,
  discoverToolchainBinDirs,
  expandToolchainReadOnlyRoots,
  offlineNpmEnvVars,
  toolchainDirsNeedingRoBind,
} from "./sandbox-toolchain.js";

/** Default location of Apple's Seatbelt launcher on macOS. */
export const SANDBOX_EXEC_PATH = "/usr/bin/sandbox-exec";

/** Common absolute locations for Linux bubblewrap. */
export const BWRAP_CANDIDATE_PATHS = [
  "/usr/bin/bwrap",
  "/bin/bwrap",
  "/usr/local/bin/bwrap",
] as const;

/**
 * Read-only system prefixes interpreters and toolchains need (dyld, Homebrew,
 * Xcode CLT, language runtimes). Writes under these stay denied by default.
 */
export const SYSTEM_READ_PREFIXES = [
  "/usr",
  "/bin",
  "/sbin",
  "/opt",
  "/opt/homebrew",
  "/Library",
  "/System",
  "/private/var/db",
  "/private/etc",
  "/etc",
  "/dev",
  "/Applications",
  // X8-D: language SDKs frequently install under these roots.
  "/usr/lib/jvm",
  "/usr/local",
  "/usr/share",
  "/Library/Developer",
] as const;

/**
 * Home-relative credential / secret paths that must never be readable inside
 * the Seatbelt profile, even if a broader read allow would otherwise cover them.
 */
export const SENSITIVE_HOME_SUFFIXES = [
  ".ssh",
  ".aws",
  ".gnupg",
  ".config/gh",
  ".netrc",
  ".npmrc",
  ".docker",
  ".kube",
  ".azure",
  ".config/gcloud",
] as const;

/**
 * V25: Host paths under `/workspace` that must not leak into linux-bwrap
 * sandboxes (sibling eval runs + local secrets). Overlay with `--tmpfs`
 * after the RO root bind; re-bind the active workspace + toolchain afterward.
 */
export const WORKSPACE_SIBLING_HIDE_PATHS = [
  "/workspace/eval-sandbox",
  "/workspace/local-secrets",
] as const;

export type SandboxNetworkPolicy = "deny-all" | "allow-localhost" | "allow-all";

export interface SeatbeltProfileInput {
  /** Absolute workspace root (already realpath'd when possible). */
  workspaceRoot: string;
  /** Absolute roots that may receive writes (workspace, temp, extras). */
  writableRoots: readonly string[];
  network: SandboxNetworkPolicy;
  /** Optional profile label embedded as a comment for debugging. */
  label?: string;
  /**
   * Absolute home directory used to materialize explicit credential deny
   * subpaths. Defaults to `os.homedir()`.
   */
  homeDir?: string;
  /**
   * Extra absolute roots readable (but not writable) inside Seatbelt —
   * typically host `node_modules/.bin` toolchain dirs outside the workspace.
   */
  extraReadOnlyRoots?: readonly string[];
}

export interface SandboxCapability {
  softOnly: boolean;
  isolationMode: ShellSandboxIsolationMode;
  fallbackReason?: string;
  /** Absolute path to `sandbox-exec` when Seatbelt is usable. */
  sandboxExecPath?: string;
  /** Absolute path to `bwrap` when Linux bubblewrap is usable. */
  bwrapPath?: string;
}

export interface ResolveSandboxCapabilityOptions {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  /** Override filesystem probe for sandbox-exec (tests). */
  sandboxExecExists?: boolean;
  /** Override sandbox-exec binary path (tests). */
  sandboxExecPath?: string;
  /** Override filesystem probe for bwrap (tests). */
  bwrapExists?: boolean;
  /** Override bwrap binary path (tests). */
  bwrapPath?: string;
  /** PATH used when resolving `bwrap` (tests). */
  pathEnv?: string;
}

let cachedCapability: SandboxCapability | undefined;

/** Clear the cached capability probe (tests). */
export function resetSandboxCapabilityCache(): void {
  cachedCapability = undefined;
}

/** Normalize legacy `"soft"` onto the V7 canonical `"soft-policy"` label. */
export function canonicalizeIsolationMode(
  mode: ShellSandboxIsolationMode,
): Exclude<ShellSandboxIsolationMode, "soft"> {
  return mode === "soft" ? "soft-policy" : mode;
}

/**
 * Resolve `bwrap` from an explicit path, candidate absolute paths, or PATH.
 */
export function resolveBwrapPath(options: {
  bwrapPath?: string;
  bwrapExists?: boolean;
  pathEnv?: string;
} = {}): string | undefined {
  if (typeof options.bwrapExists === "boolean" && !options.bwrapExists) {
    return undefined;
  }
  if (options.bwrapPath) {
    if (typeof options.bwrapExists === "boolean") {
      return options.bwrapExists ? options.bwrapPath : undefined;
    }
    return existsSync(options.bwrapPath) ? options.bwrapPath : undefined;
  }
  for (const candidate of BWRAP_CANDIDATE_PATHS) {
    if (existsSync(candidate)) return candidate;
  }
  const pathEnv = options.pathEnv ?? process.env.PATH ?? "";
  for (const dir of pathEnv.split(delimiter)) {
    if (!dir) continue;
    const candidate = join(dir, "bwrap");
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

/**
 * Detect whether an OS-native sandbox can wrap spawns:
 * - macOS + `sandbox-exec` → `macos-seatbelt`
 * - Linux + `bwrap` → `linux-bwrap`
 * - otherwise → `soft-policy` with an explicit fallback reason
 */
export function resolveSandboxCapability(
  options: ResolveSandboxCapabilityOptions = {},
): SandboxCapability {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const execPath = options.sandboxExecPath ?? SANDBOX_EXEC_PATH;

  if (env.PROJECTOS_SANDBOX_FORCE_SOFT === "1") {
    return {
      softOnly: true,
      isolationMode: "soft-policy",
      fallbackReason: "forced_soft:PROJECTOS_SANDBOX_FORCE_SOFT",
    };
  }

  if (platform === "darwin") {
    const exists =
      typeof options.sandboxExecExists === "boolean"
        ? options.sandboxExecExists
        : existsSync(execPath);

    if (!exists) {
      return {
        softOnly: true,
        isolationMode: "soft-policy",
        fallbackReason: "sandbox_exec_unavailable:binary_missing",
      };
    }

    return {
      softOnly: false,
      isolationMode: "macos-seatbelt",
      sandboxExecPath: execPath,
    };
  }

  if (platform === "linux") {
    const bwrapPath = resolveBwrapPath({
      ...(options.bwrapPath ? { bwrapPath: options.bwrapPath } : {}),
      ...(typeof options.bwrapExists === "boolean"
        ? { bwrapExists: options.bwrapExists }
        : {}),
      ...(options.pathEnv ? { pathEnv: options.pathEnv } : {}),
    });
    if (bwrapPath) {
      return {
        softOnly: false,
        isolationMode: "linux-bwrap",
        bwrapPath,
      };
    }
    return {
      softOnly: true,
      isolationMode: "soft-policy",
      fallbackReason: "bwrap_unavailable:binary_missing",
    };
  }

  return {
    softOnly: true,
    isolationMode: "soft-policy",
    fallbackReason: `os_sandbox_unavailable:platform_${platform}`,
  };
}

/** Cached process-wide capability (invalidated via `resetSandboxCapabilityCache`). */
export function getSandboxCapability(): SandboxCapability {
  if (!cachedCapability) {
    cachedCapability = resolveSandboxCapability();
  }
  return cachedCapability;
}

/**
 * Escape a filesystem path for embedding inside a Seatbelt string literal.
 * Rejects control characters and unpaired escaping that could break out of
 * the quoted `(subpath "…")` form.
 */
export function escapeSeatbeltPath(path: string): string {
  if (typeof path !== "string" || path.length === 0) {
    throw new Error("seatbelt_path_empty");
  }
  if (path.includes("\0")) {
    throw new Error("seatbelt_path_nul");
  }
  if (/[\u0001-\u001f\u007f]/.test(path)) {
    throw new Error("seatbelt_path_control_chars");
  }
  // Require absolute POSIX paths so relative / injection fragments cannot slip in.
  if (!path.startsWith("/")) {
    throw new Error("seatbelt_path_not_absolute");
  }
  // Seatbelt string literals: escape backslash then double-quote.
  return path.replace(/\\/gu, "\\\\").replace(/"/gu, '\\"');
}

/** Map sandbox.json network knobs onto Seatbelt network policy. */
export function networkPolicyFromConfig(
  config: Pick<ShellSandboxConfig, "networkAccess" | "allowLocalhost">,
): SandboxNetworkPolicy {
  if (config.networkAccess) return "allow-all";
  if (config.allowLocalhost) return "allow-localhost";
  return "deny-all";
}

function subpathAllow(paths: readonly string[]): string {
  return paths
    .map((path) => `(subpath "${escapeSeatbeltPath(path)}")`)
    .join("\n    ");
}

function sensitiveDenyBlock(homeDir: string): string {
  const home = resolve(homeDir);
  const subpaths = SENSITIVE_HOME_SUFFIXES.map((suffix) =>
    join(home, suffix),
  );
  const subpathLines = subpaths
    .map((path) => `(subpath "${escapeSeatbeltPath(path)}")`)
    .join("\n    ");
  // SBPL regex literals use #"... "# delimiters; escape backslashes for regex.
  const regexLines = [
    String.raw`(regex #"(^|/)\.ssh(/|$)")`,
    String.raw`(regex #"(^|/)\.aws(/|$)")`,
    String.raw`(regex #"(^|/)\.gnupg(/|$)")`,
    String.raw`(regex #"(^|/)\.config/gh(/|$)")`,
    String.raw`(regex #"(^|/)\.netrc$")`,
    String.raw`(regex #"(^|/)\.npmrc$")`,
    String.raw`(regex #"(^|/)\.docker(/|$)")`,
    String.raw`(regex #"(^|/)\.kube(/|$)")`,
  ].join("\n    ");
  return [
    ";; Explicit credential / secret path denies (deny wins over allow)",
    "(deny file-read*",
    `    ${subpathLines}`,
    ")",
    "(deny file-read*",
    `    ${regexLines}`,
    ")",
  ].join("\n");
}

/**
 * Build a deterministic Seatbelt (SBPL) profile that:
 * - allows process exec/fork so interpreters and toolchains can run
 * - allows broad read of system tool paths + the workspace
 * - explicitly denies reads of sensitive credential paths
 * - denies filesystem writes outside the explicit writable roots
 * - applies the configured network policy
 */
export function generateSeatbeltProfile(input: SeatbeltProfileInput): string {
  const workspace = resolve(input.workspaceRoot);
  const writable = dedupeAbsolutePaths([
    workspace,
    ...input.writableRoots.map((root) => resolve(root)),
  ]);
  // Include common macOS temp aliases when any temp root is present.
  const withTempAliases = expandMacTempAliases(writable);

  const homeDir = input.homeDir ?? homedir();
  const label = input.label ?? "projectos-shell";
  const readPrefixes = dedupeAbsolutePaths([
    ...SYSTEM_READ_PREFIXES,
    workspace,
    ...withTempAliases,
    ...discoverToolchainCacheRoots({ homeDir }),
    ...(input.extraReadOnlyRoots ?? []).map((root) => resolve(root)),
  ]);

  const networkBlock = seatbeltNetworkRules(input.network);
  const credentialDeny = sensitiveDenyBlock(homeDir);

  // Keep rule order stable for digesting / caching.
  return [
    "(version 1)",
    `;; Project OS shell sandbox (${label})`,
    "(deny default)",
    "",
    ";; Process / IPC needed by interpreters (node, python, go, cargo, sh, …)",
    "(allow process-fork)",
    "(allow process-exec)",
    "(allow process-info*)",
    "(allow signal)",
    "(allow sysctl-read)",
    "(allow mach-lookup)",
    "(allow mach-register)",
    "(allow ipc-posix-shm*)",
    "(allow ipc-posix-sem*)",
    "",
    ";; Pseudoterminals and device nodes used by runtimes",
    '(allow file-ioctl (literal "/dev/null") (literal "/dev/tty") (literal "/dev/ptmx"))',
    '(allow file-read* (literal "/dev/null") (literal "/dev/random") (literal "/dev/urandom") (literal "/dev/tty"))',
    '(allow file-write* (literal "/dev/null") (literal "/dev/tty") (literal "/dev/stdout") (literal "/dev/stderr"))',
    "",
    ";; Broad read so dyld, SDKs, and package managers resolve; writes stay scoped",
    "(allow file-read-metadata)",
    "(allow file-read*",
    `    ${subpathAllow(readPrefixes)}`,
    ")",
    "(allow file-map-executable",
    `    ${subpathAllow(readPrefixes)}`,
    ")",
    "",
    credentialDeny,
    "",
    ";; Writes only under workspace + explicit temp / cache roots",
    "(allow file-write*",
    `    ${subpathAllow(withTempAliases)}`,
    ")",
    "(allow file-write-data",
    `    ${subpathAllow(withTempAliases)}`,
    ")",
    "(allow file-write-create",
    `    ${subpathAllow(withTempAliases)}`,
    ")",
    "(allow file-write-unlink",
    `    ${subpathAllow(withTempAliases)}`,
    ")",
    "(allow file-write-mode",
    `    ${subpathAllow(withTempAliases)}`,
    ")",
    "",
    ";; Network policy",
    networkBlock,
    "",
  ].join("\n");
}

function seatbeltNetworkRules(policy: SandboxNetworkPolicy): string {
  switch (policy) {
    case "allow-all":
      return ["(allow network-outbound)", "(allow network-inbound)", "(allow network-bind)"].join(
        "\n",
      );
    case "allow-localhost":
      return [
        '(allow network-outbound (remote ip "localhost:*"))',
        '(allow network-outbound (remote ip "127.0.0.1:*"))',
        '(allow network-outbound (remote ip "::1:*"))',
        '(allow network-inbound (local ip "localhost:*"))',
        '(allow network-inbound (local ip "127.0.0.1:*"))',
        '(allow network-inbound (local ip "::1:*"))',
        '(allow network-bind (local ip "localhost:*"))',
        '(allow network-bind (local ip "127.0.0.1:*"))',
        '(allow network-bind (local ip "::1:*"))',
      ].join("\n");
    case "deny-all":
    default:
      return "(deny network*)";
  }
}

function dedupeAbsolutePaths(paths: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const path of paths) {
    const absolute = resolve(path);
    if (seen.has(absolute)) continue;
    seen.add(absolute);
    out.push(absolute);
  }
  return out.sort();
}

/**
 * macOS often exposes `/tmp` → `/private/tmp` and `/var` → `/private/var`.
 * Allow both spellings when either appears so tools writing via either path work.
 */
function expandMacTempAliases(roots: readonly string[]): string[] {
  const extras: string[] = [];
  for (const root of roots) {
    if (root === "/tmp" || root.startsWith("/tmp/")) {
      extras.push(root.replace(/^\/tmp/u, "/private/tmp"));
    }
    if (root === "/private/tmp" || root.startsWith("/private/tmp/")) {
      extras.push(root.replace(/^\/private\/tmp/u, "/tmp"));
    }
    if (root === "/var" || root.startsWith("/var/")) {
      extras.push(root.replace(/^\/var/u, "/private/var"));
    }
    if (root === "/private/var" || root.startsWith("/private/var/")) {
      extras.push(root.replace(/^\/private\/var/u, "/var"));
    }
  }
  return dedupeAbsolutePaths([...roots, ...extras]);
}

/** Content digest used for profile cache file names. */
export function seatbeltProfileDigest(profile: string): string {
  return createHash("sha256").update(profile).digest("hex").slice(0, 16);
}

/**
 * Materialize a Seatbelt profile to a cached temp `.sb` file and return its path.
 */
export function ensureSeatbeltProfileFile(input: SeatbeltProfileInput): string {
  const profile = generateSeatbeltProfile(input);
  const digest = seatbeltProfileDigest(profile);
  const dir = join(tmpdir(), "projectos-seatbelt");
  const file = join(dir, `profile-${digest}.sb`);
  mkdirSync(dir, { recursive: true });
  if (!existsSync(file)) {
    writeFileSync(file, profile, { encoding: "utf8", mode: 0o600 });
  }
  return file;
}

export interface WrapSpawnForSeatbeltInput {
  command: string;
  args: readonly string[];
  capability: SandboxCapability;
  profilePath: string;
}

/**
 * When Seatbelt is active, rewrite spawn argv to
 * `sandbox-exec -f <profile> -- <command> …args`.
 * Soft / bwrap modes return the original command unchanged here.
 */
export function wrapSpawnForSeatbelt(input: WrapSpawnForSeatbeltInput): {
  command: string;
  args: string[];
  wrapped: boolean;
} {
  if (
    input.capability.isolationMode !== "macos-seatbelt" ||
    !input.capability.sandboxExecPath
  ) {
    return {
      command: input.command,
      args: [...input.args],
      wrapped: false,
    };
  }
  return {
    command: input.capability.sandboxExecPath,
    args: ["-f", input.profilePath, "--", input.command, ...input.args],
    wrapped: true,
  };
}

/**
 * V26: How to mask a host path inside linux-bwrap.
 * - `tmpfs` for directories (empty overlay)
 * - `ro-bind-null` for regular files (`--ro-bind /dev/null <path>`) —
 *   `--tmpfs` on a file crashes bwrap with "Destination is not a directory"
 * Symlinks are skipped (neither overlay is safe / portable).
 */
export type BwrapHideOverlayKind = "tmpfs" | "ro-bind-null";

export interface BwrapHideOverlay {
  path: string;
  kind: BwrapHideOverlayKind;
}

export interface BuildBwrapArgvInput {
  command: string;
  args: readonly string[];
  workspaceRoot: string;
  /**
   * Absolute directory for `--chdir`. Defaults to `workspaceRoot`. Must stay
   * inside the workspace (caller-enforced).
   */
  chdir?: string;
  /** When false (default), add `--unshare-net`. */
  allowNetwork?: boolean;
  /** Absolute bwrap binary. */
  bwrapPath: string;
  /** Extra writable roots (bound RW in addition to workspace + /tmp). */
  writableRoots?: readonly string[];
  /** Home directory used to hide credential paths. */
  homeDir?: string;
  /**
   * Extra read-only toolchain bin dirs (host `node_modules/.bin`, …).
   * Bound with `--ro-bind` when outside system prefixes, and prepended onto
   * PATH via `--setenv`.
   */
  extraReadOnlyBinDirs?: readonly string[];
  /**
   * Base PATH / env for `--setenv` injection. Defaults to `process.env`.
   * When network is denied, also sets offline npm knobs.
   */
  env?: NodeJS.ProcessEnv;
  /**
   * Test / advanced override for sibling hide overlays. When set, skips the
   * live `/workspace/eval-sandbox` probe and applies these overlays instead.
   */
  siblingHideOverlays?: readonly BwrapHideOverlay[];
}

function isPathUnder(root: string, path: string): boolean {
  return path === root || path.startsWith(`${root}/`);
}

/**
 * Classify a sibling path for bwrap masking. Directories → `--tmpfs`;
 * regular files → `--ro-bind /dev/null`; symlinks / missing → skip.
 */
export function classifyBwrapHideOverlay(
  entryPath: string,
  lstat?: (path: string) => Pick<Stats, "isDirectory" | "isSymbolicLink" | "isFile"> | null,
): BwrapHideOverlay | null {
  const probe =
    lstat ??
    ((p: string) => {
      try {
        return lstatSync(p);
      } catch {
        return null;
      }
    });
  const st = probe(entryPath);
  if (!st) return null;
  if (st.isSymbolicLink()) return null;
  if (st.isDirectory()) return { path: entryPath, kind: "tmpfs" };
  if (st.isFile()) return { path: entryPath, kind: "ro-bind-null" };
  // Other node types (fifo/socket/device): skip rather than crash bwrap.
  return null;
}

function pushHideOverlay(
  overlays: BwrapHideOverlay[],
  seen: Set<string>,
  overlay: BwrapHideOverlay | null,
): void {
  if (!overlay) return;
  const key = `${overlay.kind}:${overlay.path}`;
  if (seen.has(key)) return;
  seen.add(key);
  overlays.push(overlay);
}

/**
 * V25/V26: Compute overlays that hide sibling `/workspace` trees
 * (eval-sandbox peers + local-secrets) while keeping the active workspace
 * reachable. When the workspace lives outside `/workspace` (typical `/tmp`
 * eval materialization), the entire `/workspace` host tree is hidden so
 * agents cannot browse sibling eval sandboxes or secrets.
 *
 * V26: sibling entries under eval-sandbox are classified per-node — directories
 * use `--tmpfs`, regular files use `--ro-bind /dev/null` (never `--tmpfs` on
 * a file, which crashes bwrap).
 *
 * Toolchain dirs under a hidden prefix must be re-`--ro-bind`'d afterward
 * (see {@link buildBwrapArgv}).
 */
export function computeBwrapSiblingHideOverlays(input: {
  workspaceRoot: string;
  /** Filesystem probe override (tests). */
  pathExists?: (path: string) => boolean;
  /** Directory listing override for `/workspace/eval-sandbox` (tests). */
  listDir?: (path: string) => string[];
  /** lstat override for sibling file-vs-dir classification (tests). */
  lstat?: (
    path: string,
  ) => Pick<Stats, "isDirectory" | "isSymbolicLink" | "isFile"> | null;
}): BwrapHideOverlay[] {
  const workspace = resolve(input.workspaceRoot);
  const exists = input.pathExists ?? ((p: string) => existsSync(p));
  const listDir =
    input.listDir ??
    ((p: string): string[] => {
      try {
        return readdirSync(p);
      } catch {
        return [];
      }
    });

  const overlays: BwrapHideOverlay[] = [];
  const seen = new Set<string>();
  const workspaceHost = "/workspace";
  const evalSandbox = "/workspace/eval-sandbox";
  const localSecrets = "/workspace/local-secrets";

  // When the active workspace is NOT under /workspace at all (e.g. /tmp/...),
  // hide the entire /workspace host mount so agents cannot walk sibling trees.
  // Toolchain under /workspace is re-exposed via later --ro-bind. Nested
  // eval-sandbox / local-secrets overlays are unnecessary once /workspace
  // itself is tmpfs'd (and would fail because those paths vanish).
  //
  // Also treat the realpath of a /workspace symlink as the same host tree —
  // string-prefix checks against /workspace miss workspaces that live on the
  // realpath. `appendBwrapHideOverlay` resolves symlinks before `--tmpfs`.
  const workspaceHostReal = (() => {
    try {
      return exists(workspaceHost) ? realpathSync(workspaceHost) : null;
    } catch {
      return null;
    }
  })();
  const workspaceUnderHost =
    isPathUnder(workspaceHost, workspace) ||
    (workspaceHostReal !== null && isPathUnder(workspaceHostReal, workspace));
  if (exists(workspaceHost) && !workspaceUnderHost) {
    pushHideOverlay(overlays, seen, {
      path: workspaceHost,
      kind: "tmpfs",
    });
    return overlays;
  }

  if (exists(localSecrets) && !isPathUnder(localSecrets, workspace)) {
    pushHideOverlay(overlays, seen, {
      path: localSecrets,
      kind: "tmpfs",
    });
  }

  if (exists(evalSandbox)) {
    if (!isPathUnder(evalSandbox, workspace)) {
      // Active workspace is under /workspace but outside eval-sandbox —
      // hide the whole eval-sandbox tree.
      pushHideOverlay(overlays, seen, {
        path: evalSandbox,
        kind: "tmpfs",
      });
    } else {
      // Active workspace is inside eval-sandbox — hide sibling entries only.
      // V26: directories → tmpfs; regular files → ro-bind /dev/null.
      for (const name of listDir(evalSandbox)) {
        if (!name || name === "." || name === "..") continue;
        const sibling = join(evalSandbox, name);
        if (isPathUnder(sibling, workspace)) continue;
        if (!exists(sibling)) continue;
        pushHideOverlay(
          overlays,
          seen,
          classifyBwrapHideOverlay(sibling, input.lstat),
        );
      }
    }
  }

  return overlays;
}

/** Absolute paths from {@link computeBwrapSiblingHideOverlays} (test helper). */
export function bwrapHideOverlayPaths(
  overlays: readonly BwrapHideOverlay[],
): string[] {
  return overlays.map((o) => o.path);
}

/**
 * Resolve a tmpfs mount target. bwrap cannot `--tmpfs` a symlink (fails with
 * "No such file or directory" on `/newroot/<symlink>`); hide the real
 * directory instead. Returns null when the path is missing / not a dir.
 */
export function resolveBwrapTmpfsMountPath(path: string): string | null {
  try {
    const st = lstatSync(path);
    if (st.isSymbolicLink()) {
      try {
        const real = realpathSync(path);
        return existsSync(real) ? real : null;
      } catch {
        return null;
      }
    }
    if (st.isDirectory()) return path;
    return null;
  } catch {
    return null;
  }
}

function appendBwrapHideOverlay(args: string[], overlay: BwrapHideOverlay): void {
  if (overlay.kind === "tmpfs") {
    const target = resolveBwrapTmpfsMountPath(overlay.path) ?? overlay.path;
    // Skip tmpfs when the active workspace lives under the resolved hide
    // root (e.g. /workspace → repo realpath and workspace is inside it).
    args.push("--tmpfs", target);
    return;
  }
  // Mask regular files without asking bwrap to mount a tmpfs on a non-dir.
  args.push("--ro-bind", "/dev/null", overlay.path);
}

/**
 * Construct bubblewrap argv that:
 * - remounts the root filesystem read-only
 * - binds the workspace (and optional extras) writable
 * - V26: overlays `/tmp` with a private `--tmpfs` so sibling host `/tmp/*`
 *   dirs are invisible; when the workspace itself lives under `/tmp`,
 *   re-`--bind`s only the active workspace afterward
 * - provides a private `/dev` and `/proc`
 * - overlays sensitive credential dirs with empty tmpfs when present
 * - V25/V26: overlays sibling `/workspace/eval-sandbox` + `/workspace/local-secrets`
 *   (or the whole `/workspace` host tree when the workspace is elsewhere);
 *   regular-file siblings use `--ro-bind /dev/null` (not `--tmpfs`)
 * - optionally unshares the network namespace
 * - injects read-only toolchain bin dirs onto PATH (offline-safe npm knobs)
 */
export function buildBwrapArgv(input: BuildBwrapArgvInput): {
  command: string;
  args: string[];
  /** Effective env mirrors (PATH / npm offline) applied via `--setenv`. */
  env: NodeJS.ProcessEnv;
} {
  const workspace = resolve(input.workspaceRoot);
  const chdir = resolve(input.chdir ?? workspace);
  const home = resolve(input.homeDir ?? homedir());
  const allowNetwork = input.allowNetwork === true;
  const workspaceUnderTmp = isPathUnder("/tmp", workspace);
  const writable = dedupeAbsolutePaths([
    workspace,
    "/tmp",
    ...(input.writableRoots ?? []).map((root) => resolve(root)),
  ]);

  const binDirs = discoverToolchainBinDirs({
    workspaceRoot: workspace,
    ...(input.extraReadOnlyBinDirs
      ? { extraReadOnlyBinDirs: input.extraReadOnlyBinDirs }
      : {}),
  });
  const toolchainEnv = buildSandboxToolchainEnv({
    allowNetwork,
    binDirs,
    ...(input.env ? { baseEnv: input.env } : {}),
  });

  const args: string[] = [
    "--ro-bind",
    "/",
    "/",
    "--dev",
    "/dev",
    "--proc",
    "/proc",
  ];

  // Bind writable roots outside /tmp first. Host `/tmp` itself is never
  // bound — V26 replaces it with a private tmpfs so sibling `/tmp/*` leaks
  // (stale fake `tsc`, peer eval dirs) stay invisible. Paths under /tmp
  // (workspace + explicit extras) are re-bound after the tmpfs overlay.
  const rebindUnderTmp: string[] = [];
  for (const root of writable) {
    if (root === "/tmp") continue;
    if (isPathUnder("/tmp", root)) {
      rebindUnderTmp.push(root);
      continue;
    }
    args.push("--bind", root, root);
  }

  // V26: private /tmp — empty, writable, no host siblings.
  args.push("--tmpfs", "/tmp");

  // Re-expose the active workspace / explicit writable roots under /tmp.
  for (const root of dedupeAbsolutePaths([
    ...(workspaceUnderTmp ? [workspace] : []),
    ...rebindUnderTmp,
  ])) {
    args.push("--bind", root, root);
  }

  // Soft-sandbox node preloads + seatbelt profile cache live under
  // `/tmp/projectos-*`. Re-bind them read-only after the private tmpfs so
  // linux-bwrap + soft-guard keep working without revealing sibling /tmp dirs.
  for (const infra of [
    join("/tmp", "projectos-soft-sandbox"),
    join("/tmp", "projectos-seatbelt"),
  ]) {
    if (existsSync(infra)) {
      args.push("--ro-bind", infra, infra);
    }
  }

  // V25/V26: hide sibling host trees BEFORE toolchain RO binds so a later
  // `--ro-bind` of `projectos/node_modules/.bin` (often under /workspace)
  // still exposes `tsc` on PATH after `/workspace` itself is tmpfs'd.
  const siblingHides =
    input.siblingHideOverlays ??
    computeBwrapSiblingHideOverlays({
      workspaceRoot: workspace,
    });
  for (const hide of siblingHides) {
    appendBwrapHideOverlay(args, hide);
  }

  for (const dir of toolchainDirsNeedingRoBind(binDirs)) {
    // Explicit RO bind for host toolchain dirs outside system prefixes.
    args.push("--ro-bind", dir, dir);
  }

  // X8-D: read-only language toolchain caches (Maven/Gradle/.NET/Composer/Swift…)
  // Never bind these writable — workspace write lockdown stays intact.
  for (const cacheRoot of discoverToolchainCacheRoots({ homeDir: home })) {
    if (isPathUnder(workspace, cacheRoot)) continue;
    args.push("--ro-bind", cacheRoot, cacheRoot);
  }

  for (const suffix of SENSITIVE_HOME_SUFFIXES) {
    const sensitive = join(home, suffix);
    // Only overlay paths that exist; bwrap rejects missing --tmpfs targets.
    if (existsSync(sensitive)) {
      args.push("--tmpfs", sensitive);
    }
  }

  if (!allowNetwork) {
    args.push("--unshare-net");
  }

  // PATH + offline npm knobs inside the sandbox (belt-and-suspenders with spawn env).
  // Combined with non-login `bash -c` (V26), /etc/profile cannot wipe this PATH.
  if (toolchainEnv.PATH) {
    args.push("--setenv", "PATH", toolchainEnv.PATH);
  }
  if (!allowNetwork) {
    for (const [key, value] of Object.entries(offlineNpmEnvVars())) {
      args.push("--setenv", key, value);
    }
  }

  args.push(
    "--die-with-parent",
    "--chdir",
    chdir,
    "--",
    input.command,
    ...input.args,
  );

  return {
    command: input.bwrapPath,
    args,
    env: toolchainEnv,
  };
}

export interface WrapSpawnForOsSandboxInput {
  command: string;
  args: readonly string[];
  capability: SandboxCapability;
  workspaceRoot: string;
  writableRoots: readonly string[];
  network: SandboxNetworkPolicy;
  homeDir?: string;
  /** Absolute command cwd for bwrap `--chdir` (defaults to workspace). */
  chdir?: string;
  /** Extra read-only toolchain bin dirs injected onto PATH. */
  extraReadOnlyBinDirs?: readonly string[];
  /** Base env for PATH / offline npm injection. */
  env?: NodeJS.ProcessEnv;
}

/**
 * Rewrite spawn argv for the active OS sandbox mode. Soft-policy returns the
 * original command unchanged (caller applies argv policy separately).
 * Always returns `env` with toolchain PATH (+ offline npm when network denied).
 */
export function wrapSpawnForOsSandbox(input: WrapSpawnForOsSandboxInput): {
  command: string;
  args: string[];
  wrapped: boolean;
  isolationMode: ShellSandboxIsolationMode;
  profilePath?: string;
  env: NodeJS.ProcessEnv;
  binDirs: string[];
} {
  const mode = canonicalizeIsolationMode(input.capability.isolationMode);
  const allowNetwork = input.network === "allow-all";
  const binDirs = discoverToolchainBinDirs({
    workspaceRoot: input.workspaceRoot,
    ...(input.extraReadOnlyBinDirs
      ? { extraReadOnlyBinDirs: input.extraReadOnlyBinDirs }
      : {}),
  });
  const env = buildSandboxToolchainEnv({
    allowNetwork,
    binDirs,
    ...(input.env ? { baseEnv: input.env } : {}),
  });

  if (mode === "macos-seatbelt" && input.capability.sandboxExecPath) {
    const profilePath = ensureSeatbeltProfileFile({
      workspaceRoot: input.workspaceRoot,
      writableRoots: input.writableRoots,
      network: input.network,
      ...(input.homeDir ? { homeDir: input.homeDir } : {}),
      // Expand .bin → parent node_modules + symlink targets so tsc shims resolve.
      extraReadOnlyRoots: expandToolchainReadOnlyRoots(binDirs),
    });
    const wrapped = wrapSpawnForSeatbelt({
      command: input.command,
      args: input.args,
      capability: input.capability,
      profilePath,
    });
    return {
      ...wrapped,
      isolationMode: "macos-seatbelt",
      profilePath,
      env,
      binDirs,
    };
  }

  if (mode === "linux-bwrap" && input.capability.bwrapPath) {
    const wrapped = buildBwrapArgv({
      command: input.command,
      args: input.args,
      workspaceRoot: input.workspaceRoot,
      bwrapPath: input.capability.bwrapPath,
      allowNetwork,
      writableRoots: input.writableRoots,
      ...(input.chdir ? { chdir: input.chdir } : {}),
      ...(input.homeDir ? { homeDir: input.homeDir } : {}),
      ...(input.extraReadOnlyBinDirs
        ? { extraReadOnlyBinDirs: input.extraReadOnlyBinDirs }
        : {}),
      ...(input.env ? { env: input.env } : {}),
    });
    return {
      command: wrapped.command,
      args: wrapped.args,
      wrapped: true,
      isolationMode: "linux-bwrap",
      env: wrapped.env,
      binDirs,
    };
  }

  return {
    command: input.command,
    args: [...input.args],
    wrapped: false,
    isolationMode: "soft-policy",
    env,
    binDirs,
  };
}
