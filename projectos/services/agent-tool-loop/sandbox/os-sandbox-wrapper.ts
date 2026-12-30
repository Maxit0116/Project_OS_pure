/**
 * V7-3 OS-Native Lightweight Sandbox wrapper for AgentToolLoop.
 *
 * Confinement ceiling (highest available wins):
 * 1. macOS Seatbelt (`sandbox-exec`) — kernel FS write + credential-read denials
 * 2. Linux bubblewrap (`bwrap`) — RO root + RW workspace/tmp + optional netns
 * 3. Soft-policy fallback — workspace-bounded argv policy (AG-11) that allows
 *    standard POSIX inspection tools while blocking destructive / escape patterns
 *
 * Integrates cleanly with SubprocessWatchdog: wrap argv first, then spawn under
 * process-group timeout + AbortSignal.
 */

import { homedir, tmpdir } from "node:os";
import { isAbsolute, relative, resolve, sep } from "node:path";

import type { ShellSandboxIsolationMode } from "../../../contracts/shell-sandbox.js";
import {
  buildBwrapArgv,
  canonicalizeIsolationMode,
  ensureSeatbeltProfileFile,
  generateSeatbeltProfile,
  getSandboxCapability,
  networkPolicyFromConfig,
  resetSandboxCapabilityCache,
  resolveSandboxCapability,
  wrapSpawnForOsSandbox,
  wrapSpawnForSeatbelt,
  type SandboxCapability,
  type SandboxNetworkPolicy,
  type SeatbeltProfileInput,
} from "../../harness/seatbelt-profile.js";
import {
  classifyCommand,
  type CommandPolicyDecision,
  type CommandPolicyInput,
} from "./command-policy.js";

/** Canonical V7-3 sandbox modes reported in tool execution metadata. */
export type OsSandboxMode = "macos-seatbelt" | "linux-bwrap" | "soft-policy";

export interface OsSandboxCapability {
  mode: OsSandboxMode;
  softOnly: boolean;
  fallbackReason?: string;
  sandboxExecPath?: string;
  bwrapPath?: string;
}

export interface OsSandboxWrapperOptions {
  workspaceRoot: string;
  /**
   * When false (default), deny outbound network under OS sandboxes and treat
   * network binaries as ask under soft-policy.
   */
  allowNetwork?: boolean;
  /** Extra writable roots beyond workspace + temp. */
  additionalWritableRoots?: readonly string[];
  /** Allow `/tmp` (and platform temp) writes. Default true. */
  allowTempWrites?: boolean;
  /** Override capability probe (tests). */
  capability?: OsSandboxCapability | SandboxCapability;
  /** Home directory for credential-path denies (tests). */
  homeDir?: string;
}

export interface OsSandboxWrapInput {
  command: string;
  args?: readonly string[];
  cwd?: string;
  /**
   * Soft-policy only: explicit approval for ask-tier commands.
   * Hard denies (rm -rf /, sudo, …) stay blocked.
   */
  approved?: boolean;
}

export interface OsSandboxWrapResult {
  /** True when the caller must not execute the command. */
  blocked: boolean;
  blockReason?: string;
  /** Soft-policy classification (always present). */
  policy: CommandPolicyDecision;
  /** Argv to hand to SubprocessWatchdog / spawn. */
  command: string;
  args: string[];
  mode: OsSandboxMode;
  softOnly: boolean;
  wrapped: boolean;
  fallbackReason?: string;
  profilePath?: string;
  isolationMode: OsSandboxMode;
}

function toOsMode(capability: SandboxCapability | OsSandboxCapability): OsSandboxMode {
  if ("mode" in capability && capability.mode) {
    return capability.mode;
  }
  return canonicalizeIsolationMode(
    (capability as SandboxCapability).isolationMode,
  ) as OsSandboxMode;
}

function toSandboxCapability(
  capability: SandboxCapability | OsSandboxCapability,
): SandboxCapability {
  if ("isolationMode" in capability) {
    return capability;
  }
  const mode = capability.mode;
  return {
    softOnly: capability.softOnly,
    isolationMode: mode,
    ...(capability.fallbackReason
      ? { fallbackReason: capability.fallbackReason }
      : {}),
    ...(capability.sandboxExecPath
      ? { sandboxExecPath: capability.sandboxExecPath }
      : {}),
    ...(capability.bwrapPath ? { bwrapPath: capability.bwrapPath } : {}),
  };
}

/**
 * Probe host OS sandbox availability and map onto V7-3 mode labels.
 */
export function resolveOsSandboxCapability(
  options: Parameters<typeof resolveSandboxCapability>[0] = {},
): OsSandboxCapability {
  const cap = resolveSandboxCapability(options);
  const mode = canonicalizeIsolationMode(cap.isolationMode) as OsSandboxMode;
  return {
    mode,
    softOnly: cap.softOnly,
    ...(cap.fallbackReason ? { fallbackReason: cap.fallbackReason } : {}),
    ...(cap.sandboxExecPath ? { sandboxExecPath: cap.sandboxExecPath } : {}),
    ...(cap.bwrapPath ? { bwrapPath: cap.bwrapPath } : {}),
  };
}

/** Cached process-wide OS sandbox capability. */
export function getOsSandboxCapability(): OsSandboxCapability {
  const cap = getSandboxCapability();
  return {
    mode: canonicalizeIsolationMode(cap.isolationMode) as OsSandboxMode,
    softOnly: cap.softOnly,
    ...(cap.fallbackReason ? { fallbackReason: cap.fallbackReason } : {}),
    ...(cap.sandboxExecPath ? { sandboxExecPath: cap.sandboxExecPath } : {}),
    ...(cap.bwrapPath ? { bwrapPath: cap.bwrapPath } : {}),
  };
}

export { resetSandboxCapabilityCache as resetOsSandboxCapabilityCache };

/**
 * Soft-policy evaluator: sane non-blocking read-only allowlist that permits
 * `ls -la`, `git status`, `node`, `npm`, `vitest`, `tsc`, … while still
 * denying `rm -rf /`, `sudo`, credential exfil paths, and workspace escapes.
 */
export function evaluateSoftPolicy(
  input: CommandPolicyInput,
): CommandPolicyDecision {
  return classifyCommand(input);
}

function resolveWritableRoots(
  workspaceRoot: string,
  options: OsSandboxWrapperOptions,
): string[] {
  const roots = [resolve(workspaceRoot)];
  if (options.allowTempWrites !== false) {
    roots.push(tmpdir());
    roots.push("/tmp");
  }
  for (const extra of options.additionalWritableRoots ?? []) {
    roots.push(resolve(workspaceRoot, extra));
  }
  return roots;
}

function networkPolicy(allowNetwork: boolean): SandboxNetworkPolicy {
  return networkPolicyFromConfig({
    networkAccess: allowNetwork,
    allowLocalhost: false,
  });
}

function pathUnderRoots(absolutePath: string, roots: readonly string[]): boolean {
  const target = resolve(absolutePath);
  for (const root of roots) {
    const base = resolve(root);
    if (target === base) return true;
    const rel = relative(base, target);
    if (rel && !rel.startsWith("..") && !isAbsolute(rel)) return true;
    if (target.startsWith(base.endsWith(sep) ? base : `${base}${sep}`)) return true;
  }
  return false;
}

/**
 * True when every deny reason is a path_escape whose target still lies under an
 * allowed writable root (workspace /tmp). Used so `node --check` of temp copies
 * is not false-positive blocked once OS/temp roots are in scope.
 */
function isWritableRootPathEscapeOnly(
  policy: CommandPolicyDecision,
  writableRoots: readonly string[],
  cwd: string,
): boolean {
  if (policy.decision !== "deny") return false;
  if (policy.reasons.length === 0) return false;
  if (!policy.reasons.every((reason) => reason.startsWith("path_escape:"))) {
    return false;
  }
  for (const reason of policy.reasons) {
    const arg = reason.slice("path_escape:".length);
    if (!arg) return false;
    const absolute = isAbsolute(arg) ? resolve(arg) : resolve(cwd, arg);
    if (!pathUnderRoots(absolute, writableRoots)) return false;
  }
  return true;
}

/**
 * OS-native sandbox wrapper used by AgentToolLoop shell runners.
 */
export class OsSandboxWrapper {
  private readonly workspaceRoot: string;
  private readonly allowNetwork: boolean;
  private readonly writableRoots: string[];
  private readonly capability: SandboxCapability;
  private readonly homeDir: string;

  constructor(options: OsSandboxWrapperOptions) {
    this.workspaceRoot = resolve(options.workspaceRoot);
    this.allowNetwork = options.allowNetwork === true;
    this.writableRoots = resolveWritableRoots(this.workspaceRoot, options);
    this.homeDir = options.homeDir ?? homedir();
    this.capability = options.capability
      ? toSandboxCapability(options.capability)
      : toSandboxCapability(getOsSandboxCapability());
  }

  /** Active sandbox mode for metadata / telemetry. */
  get mode(): OsSandboxMode {
    return toOsMode(this.capability);
  }

  get softOnly(): boolean {
    return this.capability.softOnly;
  }

  get isolationMode(): OsSandboxMode {
    return this.mode;
  }

  metadata(): {
    isolationMode: OsSandboxMode;
    softOnly: boolean;
    platform: "darwin" | "linux" | "win32" | "other";
    fallbackReason?: string;
  } {
    const platform =
      process.platform === "darwin"
        ? "darwin"
        : process.platform === "linux"
          ? "linux"
          : process.platform === "win32"
            ? "win32"
            : "other";
    return {
      isolationMode: this.mode,
      softOnly: this.softOnly,
      platform,
      ...(this.capability.fallbackReason
        ? { fallbackReason: this.capability.fallbackReason }
        : {}),
    };
  }

  /**
   * Classify + optionally wrap a structured argv command for sandboxed spawn.
   *
   * Soft-policy mode always applies AG-11 classification and blocks deny/ask
   * (unless approved). OS-native modes still apply hard denies (rm -rf /, sudo,
   * credential reads) as defense in depth, but allow otherwise-unknown binaries
   * because the kernel confines writes to the worktree.
   */
  wrap(input: OsSandboxWrapInput): OsSandboxWrapResult {
    const args = input.args ?? [];
    const policy = evaluateSoftPolicy({
      command: input.command,
      args,
      workspaceRoot: this.workspaceRoot,
      approved: input.approved,
      ...(input.cwd ? { cwd: input.cwd } : {}),
    });

    const mode = this.mode;
    const meta = {
      mode,
      softOnly: this.softOnly,
      isolationMode: mode,
      ...(this.capability.fallbackReason
        ? { fallbackReason: this.capability.fallbackReason }
        : {}),
    };

    const chdir = input.cwd
      ? isAbsolute(input.cwd)
        ? resolve(input.cwd)
        : resolve(this.workspaceRoot, input.cwd)
      : this.workspaceRoot;

    const tempEscapeOk = isWritableRootPathEscapeOnly(
      policy,
      this.writableRoots,
      chdir,
    );

    // Denies always block, except path_escape into allowed writable roots
    // (e.g. /tmp copies used by node --check diagnostics).
    if (policy.decision === "deny" && !tempEscapeOk) {
      return {
        blocked: true,
        blockReason: `os_sandbox_deny: ${policy.reasons.join("; ")}`,
        policy,
        command: input.command,
        args: [...args],
        wrapped: false,
        ...meta,
      };
    }

    if (mode === "soft-policy") {
      if (policy.decision === "ask" && !input.approved) {
        return {
          blocked: true,
          blockReason: `os_sandbox_ask: ${policy.reasons.join("; ")}`,
          policy,
          command: input.command,
          args: [...args],
          wrapped: false,
          ...meta,
        };
      }
      return {
        blocked: false,
        policy,
        command: input.command,
        args: [...args],
        wrapped: false,
        ...meta,
      };
    }

    // OS-native path: ask-tier / unknown binaries may proceed under confinement.
    // Still block credential-path reads that soft-policy elevates to ask unless approved.
    if (
      policy.decision === "ask" &&
      !input.approved &&
      policy.reasons.some(
        (reason) =>
          reason.includes("credential_path") ||
          reason.includes("env_exfiltration") ||
          reason.includes("always_blocked"),
      )
    ) {
      return {
        blocked: true,
        blockReason: `os_sandbox_ask: ${policy.reasons.join("; ")}`,
        policy,
        command: input.command,
        args: [...args],
        wrapped: false,
        ...meta,
      };
    }

    const wrapped = wrapSpawnForOsSandbox({
      command: input.command,
      args,
      capability: this.capability,
      workspaceRoot: this.workspaceRoot,
      writableRoots: this.writableRoots,
      network: networkPolicy(this.allowNetwork),
      homeDir: this.homeDir,
      chdir,
    });

    return {
      blocked: false,
      policy,
      command: wrapped.command,
      args: wrapped.args,
      wrapped: wrapped.wrapped,
      ...(wrapped.profilePath ? { profilePath: wrapped.profilePath } : {}),
      ...meta,
    };
  }

  /** Generate a Seatbelt profile for the current workspace (tests / debug). */
  generateSeatbeltProfile(
    overrides: Partial<SeatbeltProfileInput> = {},
  ): string {
    return generateSeatbeltProfile({
      workspaceRoot: this.workspaceRoot,
      writableRoots: this.writableRoots,
      network: networkPolicy(this.allowNetwork),
      homeDir: this.homeDir,
      ...overrides,
    });
  }

  /** Materialize Seatbelt `.sb` file path (macOS only; throws if unused). */
  ensureSeatbeltProfileFile(): string {
    return ensureSeatbeltProfileFile({
      workspaceRoot: this.workspaceRoot,
      writableRoots: this.writableRoots,
      network: networkPolicy(this.allowNetwork),
      homeDir: this.homeDir,
    });
  }
}

export function createOsSandboxWrapper(
  options: OsSandboxWrapperOptions,
): OsSandboxWrapper {
  return new OsSandboxWrapper(options);
}

export {
  buildBwrapArgv,
  generateSeatbeltProfile,
  wrapSpawnForSeatbelt,
  wrapSpawnForOsSandbox,
};

export type { SandboxCapability, SandboxNetworkPolicy, ShellSandboxIsolationMode };
