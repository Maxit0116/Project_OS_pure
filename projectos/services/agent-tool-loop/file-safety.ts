/**
 * X13-A — Live agent-tool-loop wiring for X12-A file/repo safety primitives.
 *
 * The X12-A guards live under `services/agent-tools/file-safety/` and were
 * previously only consumed by `services/agent-tools/primitives.ts`. This
 * module applies the same protections on the live coding path
 * (`services/agent-tool-loop/tools/*`) without replacing
 * RecoverableWriteTransactionKernel (which already does durable temp+rename
 * writes and preserves POSIX mode bits).
 *
 * Discovery ignore policy (Pass@1-aware):
 * - Always apply default secret exclusions (`.env*`, `*.pem`, `*.key`,
 *   `id_rsa*`, `.git/`).
 * - Also honor `.projectosignore` and `.gitignore` so discovery matches
 *   ripgrep's default ignore behavior and stays out of generated trees.
 * - Heavy noise dirs (`node_modules`, `dist`, `build`, …) are already skipped
 *   by `walkWorkspaceFiles` independently of ignore rules.
 * - Explicit opt-out: tool arg `include_ignored: true` (or a disabled matcher)
 *   when a task genuinely needs ignored/secret paths.
 */

import { existsSync } from "node:fs";
import { join } from "node:path";

import {
  DEFAULT_MAX_READ_BYTES,
  FileFidelity,
  LockfileGuard,
  WorkspaceIgnoreMatcher,
  assertLockfileMutable,
  captureWriteHints,
  inspectTextFile,
  preserveWritePayload,
  type FileFidelityReadOptions,
  type LockfileGuardOptions,
  type WorkspaceIgnoreMatcherOptions,
  type WritePreservationHints,
} from "../agent-tools/file-safety/index.js";

export {
  DEFAULT_MAX_READ_BYTES,
  FILE_FIDELITY_MARKER,
  LOCKFILE_GUARD_MARKER,
  WorkspaceIgnoreMatcher,
  assertLockfileMutable,
  inspectTextFile,
  preserveWritePayload,
  captureWriteHints,
} from "../agent-tools/file-safety/index.js";

export type LiveIgnoreResolveOptions = {
  /**
   * When true, skip all ignore matching (secrets + gitignore + projectosignore).
   * Intended for explicit model opt-out / benchmark fixtures.
   */
  includeIgnored?: boolean;
  /** Override matcher (tests). */
  ignoreMatcher?: WorkspaceIgnoreMatcher;
  ignoreOptions?: WorkspaceIgnoreMatcherOptions;
};

export type LiveReadSafetyOptions = FileFidelityReadOptions & {
  allowBinary?: boolean;
  maxBytes?: number;
};

export type LiveLockfileOptions = LockfileGuardOptions & {
  /** Tool-arg alias accepted from model JSON. */
  allow_lockfile_mutation?: boolean;
};

/** Resolve the ignore matcher used by grep / glob / list_dir. */
export function resolveLiveIgnoreMatcher(
  workspaceRoot: string,
  options: LiveIgnoreResolveOptions = {},
): WorkspaceIgnoreMatcher {
  if (options.includeIgnored === true) {
    return WorkspaceIgnoreMatcher.disabled();
  }
  if (options.ignoreMatcher) return options.ignoreMatcher;
  return WorkspaceIgnoreMatcher.fromWorkspaceRoot(
    workspaceRoot,
    options.ignoreOptions ?? {},
  );
}

/** Parse common boolean opt-out flags from tool args. */
export function parseIncludeIgnoredFlag(args: Record<string, unknown>): boolean {
  return args.include_ignored === true || args.includeIgnored === true;
}

/** Parse lockfile override flags from tool args. */
export function parseAllowLockfileMutation(
  args: Record<string, unknown>,
): boolean {
  return (
    args.allowLockfileMutation === true ||
    args.allow_lockfile_mutation === true
  );
}

/**
 * Read a workspace text file with binary + max-byte guards.
 * Returns the utf8 text on success, or an actionable denial message.
 */
export function readLiveWorkspaceTextFile(
  absolutePath: string,
  options: LiveReadSafetyOptions = {},
):
  | { ok: true; text: string; byteLength: number; hadBom: boolean }
  | { ok: false; error: string; reason: "binary" | "too_large" | "io_error" } {
  const inspected = inspectTextFile(absolutePath, {
    maxBytes: options.maxBytes ?? DEFAULT_MAX_READ_BYTES,
    ...(options.allowBinary === true ? { allowBinary: true } : {}),
  });
  if (!inspected.ok) {
    return {
      ok: false,
      error: inspected.message,
      reason: inspected.reason,
    };
  }
  return {
    ok: true,
    text: inspected.text,
    byteLength: inspected.byteLength,
    hadBom: inspected.hadBom,
  };
}

/**
 * Gate write/edit/patch mutations on lockfiles and generated artifacts.
 * Preserves existing protected-files behavior by running as a separate check.
 */
export function gateLiveLockfileMutation(
  relativePath: string,
  options: LiveLockfileOptions = {},
): { ok: true } | { ok: false; error: string } {
  const allow =
    options.allowLockfileMutation === true ||
    options.allow_lockfile_mutation === true;
  const result = assertLockfileMutable(relativePath, {
    allowLockfileMutation: allow,
  });
  if (!result.allowed) {
    return {
      ok: false,
      error: result.message ?? "lockfile mutation blocked",
    };
  }
  return { ok: true };
}

/** Gate many paths (multi-file patch); first denial wins. */
export function gateLiveLockfileMutations(
  relativePaths: readonly string[],
  options: LiveLockfileOptions = {},
): { ok: true } | { ok: false; error: string; path: string } {
  for (const path of relativePaths) {
    const gate = gateLiveLockfileMutation(path, options);
    if (!gate.ok) {
      return { ok: false, error: gate.error, path };
    }
  }
  return { ok: true };
}

/**
 * Preserve BOM + CRLF/LF on overwrite when the destination already exists.
 * Executable bits are already restored by RecoverableWriteTransactionKernel
 * via captured `mode`; this only adjusts the text payload.
 */
export function preserveLiveWriteContents(
  absolutePath: string,
  contents: string,
): { contents: string; hints: WritePreservationHints } {
  if (!existsSync(absolutePath)) {
    return { contents, hints: { hadBom: false, lineEnding: "\n" } };
  }
  const hints = captureWriteHints(absolutePath);
  return {
    contents: preserveWritePayload(contents, hints),
    hints,
  };
}

/** Filter relative paths through the live ignore matcher. */
export function filterIgnoredPaths(
  matcher: WorkspaceIgnoreMatcher,
  relativePaths: readonly string[],
  options: { isDirectory?: (path: string) => boolean } = {},
): string[] {
  return matcher.filter(relativePaths, options);
}

/**
 * True when a discovery hit should be dropped under the current matcher.
 * Directory-ness is inferred from a trailing `/` when present.
 */
export function isLivePathIgnored(
  matcher: WorkspaceIgnoreMatcher,
  relativePath: string,
  options: { isDirectory?: boolean } = {},
): boolean {
  const trimmed = relativePath.replace(/\\/gu, "/");
  const isDirectory =
    options.isDirectory ??
    (trimmed.endsWith("/") ? true : undefined);
  return matcher.isIgnored(trimmed.replace(/\/+$/u, "") || trimmed, {
    ...(isDirectory !== undefined ? { isDirectory } : {}),
  });
}

/** Convenience façade used by tests. */
export class LiveFileSafety {
  readonly fidelity: FileFidelity;
  readonly lockfiles: LockfileGuard;

  constructor(
    private readonly workspaceRoot: string,
    private readonly ignoreOptions: LiveIgnoreResolveOptions = {},
  ) {
    this.fidelity = new FileFidelity();
    this.lockfiles = new LockfileGuard();
  }

  ignoreMatcher(): WorkspaceIgnoreMatcher {
    return resolveLiveIgnoreMatcher(this.workspaceRoot, this.ignoreOptions);
  }

  absolute(relativePath: string): string {
    return join(this.workspaceRoot, relativePath);
  }
}
