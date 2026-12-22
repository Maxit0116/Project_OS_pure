import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import type {
  ShellSandboxConfig,
  ShellSandboxIsolationMode,
} from "../../contracts/shell-sandbox.js";

/** Default location of Apple's Seatbelt launcher on macOS. */
export const SANDBOX_EXEC_PATH = "/usr/bin/sandbox-exec";

/**
 * Read-only system prefixes interpreters and toolchains need (dyld, Homebrew,
 * Xcode CLT, language runtimes). Writes under these stay denied by default.
 */
export const SYSTEM_READ_PREFIXES = [
  "/usr",
  "/bin",
  "/sbin",
  "/opt",
  "/Library",
  "/System",
  "/private/var/db",
  "/private/etc",
  "/etc",
  "/dev",
  "/Applications",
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
}

export interface SandboxCapability {
  softOnly: boolean;
  isolationMode: ShellSandboxIsolationMode;
  fallbackReason?: string;
  /** Absolute path to `sandbox-exec` when Seatbelt is usable. */
  sandboxExecPath?: string;
}

export interface ResolveSandboxCapabilityOptions {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  /** Override filesystem probe (tests). */
  sandboxExecExists?: boolean;
  /** Override binary path (tests). */
  sandboxExecPath?: string;
}

let cachedCapability: SandboxCapability | undefined;

/** Clear the cached capability probe (tests). */
export function resetSandboxCapabilityCache(): void {
  cachedCapability = undefined;
}

/**
 * Detect whether macOS Seatbelt can wrap spawns. Non-darwin platforms and
 * missing `sandbox-exec` fall back to soft mode with an explicit reason.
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
      isolationMode: "soft",
      fallbackReason: "forced_soft:PROJECTOS_SANDBOX_FORCE_SOFT",
    };
  }

  if (platform !== "darwin") {
    return {
      softOnly: true,
      isolationMode: "soft",
      fallbackReason: `sandbox_exec_unavailable:platform_${platform}`,
    };
  }

  const exists =
    typeof options.sandboxExecExists === "boolean"
      ? options.sandboxExecExists
      : existsSync(execPath);

  if (!exists) {
    return {
      softOnly: true,
      isolationMode: "soft",
      fallbackReason: "sandbox_exec_unavailable:binary_missing",
    };
  }

  return {
    softOnly: false,
    isolationMode: "macos-seatbelt",
    sandboxExecPath: execPath,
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

/**
 * Build a deterministic Seatbelt (SBPL) profile that:
 * - allows process exec/fork so interpreters and toolchains can run
 * - allows broad read of system tool paths + the workspace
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

  const label = input.label ?? "projectos-shell";
  const readPrefixes = dedupeAbsolutePaths([
    ...SYSTEM_READ_PREFIXES,
    workspace,
    ...withTempAliases,
  ]);

  const networkBlock = seatbeltNetworkRules(input.network);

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
 * Soft mode returns the original command unchanged.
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
