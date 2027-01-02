/**
 * Milestone X8-B — Git worktree / workspace path boundary enforcement for
 * native CLI adapters (Claude Code / Codex / ACP).
 *
 * Every adapter must spawn with an explicit `cwd` inside the isolated
 * worktree (or workspace root) and reject path escapes before the child
 * process starts. Self-contained: does not import Path A agent-tool-loop.
 */

import { isAbsolute, resolve, sep } from "node:path";

import type { WorktreeBinding } from "./types.js";

export class WorktreeBoundaryError extends Error {
  readonly code:
    | "missing_cwd"
    | "cwd_not_absolute"
    | "path_escape"
    | "worktree_escape";

  constructor(
    code: WorktreeBoundaryError["code"],
    message: string,
  ) {
    super(message);
    this.name = "WorktreeBoundaryError";
    this.code = code;
  }
}

function normalizeRoot(path: string): string {
  const resolved = resolve(path);
  // Strip trailing separators except for filesystem root.
  if (resolved.length > 1 && (resolved.endsWith("/") || resolved.endsWith("\\"))) {
    return resolved.replace(/[/\\]+$/u, "");
  }
  return resolved;
}

/**
 * True when `candidate` is exactly `root` or a path under it.
 * Uses string-prefix checks on resolved absolute paths (no realpath) so
 * offline unit tests do not need the directories to exist on disk.
 */
export function isPathInsideRoot(root: string, candidate: string): boolean {
  const realRoot = normalizeRoot(root);
  const realCandidate = normalizeRoot(candidate);
  if (realCandidate === realRoot) return true;
  const prefix = realRoot.endsWith(sep) ? realRoot : `${realRoot}${sep}`;
  return realCandidate.startsWith(prefix);
}

/**
 * Assert that `cwd` is absolute and contained inside `workspaceRoot`
 * (when provided). Also ensures `worktree.worktreePath` (if set) stays
 * inside the same root / matches the cwd binding.
 */
export function assertWorktreeBoundary(input: {
  cwd: string;
  workspaceRoot?: string;
  worktree?: WorktreeBinding;
}): WorktreeBinding {
  const cwdRaw = input.cwd?.trim() || input.worktree?.cwd?.trim() || "";
  if (!cwdRaw) {
    throw new WorktreeBoundaryError(
      "missing_cwd",
      "Native CLI adapters require an explicit worktree cwd",
    );
  }
  if (!isAbsolute(cwdRaw)) {
    throw new WorktreeBoundaryError(
      "cwd_not_absolute",
      `Worktree cwd must be absolute (got '${cwdRaw}')`,
    );
  }
  const cwd = normalizeRoot(cwdRaw);
  const workspaceRoot = input.workspaceRoot?.trim()
    ? normalizeRoot(input.workspaceRoot.trim())
    : undefined;
  const worktreePathRaw =
    input.worktree?.worktreePath?.trim() || undefined;
  const worktreePath = worktreePathRaw
    ? normalizeRoot(worktreePathRaw)
    : undefined;

  const boundaryRoot = workspaceRoot ?? worktreePath ?? cwd;

  if (!isPathInsideRoot(boundaryRoot, cwd)) {
    throw new WorktreeBoundaryError(
      "path_escape",
      `Worktree cwd escapes boundary root: cwd='${cwd}' root='${boundaryRoot}'`,
    );
  }

  if (worktreePath && !isPathInsideRoot(boundaryRoot, worktreePath)) {
    throw new WorktreeBoundaryError(
      "worktree_escape",
      `worktreePath escapes boundary root: path='${worktreePath}' root='${boundaryRoot}'`,
    );
  }

  // When both cwd and worktreePath are set on an isolated binding, cwd must
  // live inside the worktree path (or equal it).
  if (
    worktreePath &&
    input.worktree?.isolated !== false &&
    !isPathInsideRoot(worktreePath, cwd) &&
    cwd !== worktreePath
  ) {
    // Allow cwd === worktreePath (already handled) or cwd under worktree.
    // If worktree is a parent of cwd that's fine; if cwd is outside worktree
    // but still under workspaceRoot, reject for isolated runs.
    if (input.worktree?.isolated === true || worktreePath !== cwd) {
      if (!isPathInsideRoot(worktreePath, cwd)) {
        throw new WorktreeBoundaryError(
          "worktree_escape",
          `Isolated run cwd '${cwd}' is outside worktreePath '${worktreePath}'`,
        );
      }
    }
  }

  return {
    ...(input.worktree ?? {}),
    cwd,
    ...(worktreePath ? { worktreePath } : {}),
  };
}

/**
 * Reject a candidate file path that escapes the worktree / workspace root.
 * Used when forwarding structured permission requests that include a path.
 */
export function assertPathWithinWorktree(
  root: string,
  candidatePath: string,
  label = "path",
): string {
  const trimmed = candidatePath.trim();
  if (!trimmed) {
    throw new WorktreeBoundaryError("missing_cwd", `${label} must be non-empty`);
  }
  const absolute = isAbsolute(trimmed)
    ? normalizeRoot(trimmed)
    : normalizeRoot(resolve(root, trimmed));
  if (!isPathInsideRoot(root, absolute)) {
    throw new WorktreeBoundaryError(
      "path_escape",
      `${label} escapes worktree boundary: '${absolute}' not under '${normalizeRoot(root)}'`,
    );
  }
  return absolute;
}

/**
 * Scan approval / tool input for obvious path fields and reject escapes.
 * Returns the first offending path message, or `undefined` when safe.
 */
export function findEscapingPathInToolInput(
  root: string,
  input: unknown,
): string | undefined {
  if (input === null || input === undefined) return undefined;
  const queue: unknown[] = [input];
  const seen = new Set<unknown>();
  while (queue.length > 0) {
    const current = queue.shift();
    if (current === null || current === undefined) continue;
    if (typeof current === "string") {
      // Only inspect absolute-looking paths or ones with `..` segments.
      if (
        (isAbsolute(current) || current.includes("..")) &&
        /[\\/]/u.test(current)
      ) {
        try {
          assertPathWithinWorktree(root, current);
        } catch (error) {
          if (error instanceof WorktreeBoundaryError) {
            return error.message;
          }
          throw error;
        }
      }
      continue;
    }
    if (typeof current !== "object") continue;
    if (seen.has(current)) continue;
    seen.add(current);
    if (Array.isArray(current)) {
      for (const item of current) queue.push(item);
      continue;
    }
    for (const value of Object.values(current as Record<string, unknown>)) {
      queue.push(value);
    }
  }
  return undefined;
}
