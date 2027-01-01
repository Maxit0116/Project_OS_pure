/**
 * X12-A — Atomic file writer + symlink escape guard.
 *
 * Resolves workspace boundaries with `fs.realpathSync` (safe for missing
 * parents), writes via same-directory temp + `renameSync`, cleans up on error,
 * and preserves permissions via FileFidelity hints.
 */

import {
  chmodSync,
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  renameSync,
  realpathSync,
  rmSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  resolve,
  sep,
  win32,
} from "node:path";

import {
  captureWriteHints,
  preserveWritePayload,
  restoreExecutableMode,
  type WritePreservationHints,
} from "./file-fidelity.js";
import { normalizeRelativePath } from "./workspace-ignore-matcher.js";

export const ATOMIC_WRITE_MARKER = "[ATOMIC_WRITE]";

export class SymlinkEscapeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SymlinkEscapeError";
  }
}

export interface AtomicWriteOptions {
  /** When provided, skip re-capturing hints from disk. */
  hints?: WritePreservationHints;
  /** Explicit file mode for new files (default 0o644). */
  mode?: number;
  /** Create parent directories recursively. Default true. */
  ensureParents?: boolean;
  /** Preserve BOM / EOL from existing file. Default true. */
  preserveFidelity?: boolean;
}

export interface AtomicWriteResult {
  absolutePath: string;
  bytesWritten: number;
  hints: WritePreservationHints;
}

/**
 * Resolve a workspace-relative path to a real absolute path, rejecting
 * symlink escapes outside `workspaceRoot`. Handles non-existent leaf (and
 * missing intermediate parents by walking up to the nearest existing ancestor).
 */
export function resolveWorkspaceBoundPath(
  workspaceRoot: string,
  relativePath: string,
): string {
  const normalized = assertContainedRelative(relativePath);
  const realRoot = realpathSync(workspaceRoot);
  const candidate = resolve(realRoot, normalized);

  assertWithinRoot(realRoot, candidate, "Path escapes workspace root");

  if (existsSync(candidate)) {
    const realCandidate = realpathSync(candidate);
    assertWithinRoot(
      realRoot,
      realCandidate,
      "Resolved path escapes workspace root (symlink)",
    );
    return realCandidate;
  }

  // Walk up until we find an existing ancestor, realpath it, then rebuild.
  const leafName = basename(candidate);
  let parent = dirname(candidate);
  const missing: string[] = [];
  while (!existsSync(parent)) {
    missing.push(basename(parent));
    const next = dirname(parent);
    if (next === parent) break;
    parent = next;
  }

  const realParent = realpathSync(parent);
  assertWithinRoot(
    realRoot,
    realParent,
    "Resolved parent escapes workspace root (symlink)",
  );

  let rebuilt = realParent;
  for (const part of missing.reverse()) {
    rebuilt = join(rebuilt, part);
    assertWithinRoot(realRoot, rebuilt, "Path escapes workspace root");
  }
  const destination = join(rebuilt, leafName);
  assertWithinRoot(realRoot, destination, "Path escapes workspace root");

  // Case-insensitive FS edge: if a differently-cased sibling exists and
  // realpaths outside the root somehow, reject. Otherwise return destination.
  return destination;
}

function assertContainedRelative(relativePath: string): string {
  const normalized = normalizeRelativePath(relativePath);
  if (
    !normalized ||
    normalized.includes("\0") ||
    isAbsolute(normalized) ||
    win32.isAbsolute(normalized) ||
    normalized.split("/").includes("..")
  ) {
    throw new SymlinkEscapeError(
      `${ATOMIC_WRITE_MARKER} Path must be a contained workspace-relative path: '${relativePath}'`,
    );
  }
  return normalized;
}

function assertWithinRoot(root: string, path: string, message: string): void {
  const normalizedRoot = root.endsWith(sep) ? root.slice(0, -sep.length) : root;
  // Case-insensitive comparison for roots on case-folding volumes.
  const rootKey = normalizedRoot.toLowerCase();
  const pathKey = path.toLowerCase();
  if (
    path !== normalizedRoot &&
    pathKey !== rootKey &&
    !path.startsWith(`${normalizedRoot}${sep}`) &&
    !pathKey.startsWith(`${rootKey}${sep}`)
  ) {
    throw new SymlinkEscapeError(`${ATOMIC_WRITE_MARKER} ${message}: ${path}`);
  }
}

function siblingTempPath(targetPath: string): string {
  const id =
    typeof globalThis.crypto?.randomUUID === "function"
      ? globalThis.crypto.randomUUID()
      : `${process.pid}-${Date.now()}`;
  return join(
    dirname(targetPath),
    `.${basename(targetPath)}.projectos-atomic-${id}.tmp`,
  );
}

/**
 * Atomically write `content` to `absolutePath` via same-directory temp + rename.
 * Cleans up the temp file on error. Preserves executable bits / BOM / EOL when
 * editing an existing file (unless `preserveFidelity: false`).
 */
export function writeFileAtomic(
  absolutePath: string,
  content: string | Buffer | Uint8Array,
  options: AtomicWriteOptions = {},
): AtomicWriteResult {
  const ensureParents = options.ensureParents !== false;
  if (ensureParents) {
    mkdirSync(dirname(absolutePath), { recursive: true });
  }

  const preserve = options.preserveFidelity !== false;
  const hints =
    options.hints ??
    (preserve
      ? captureWriteHints(absolutePath)
      : { hadBom: false, lineEnding: "\n" as const });

  let payload: string | Buffer | Uint8Array = content;
  if (typeof content === "string" && preserve) {
    payload = preserveWritePayload(content, hints);
  }

  const mode =
    options.mode ??
    (hints.mode !== undefined ? hints.mode & 0o7777 : 0o644);

  const tempPath = siblingTempPath(absolutePath);
  try {
    const bytes =
      typeof payload === "string"
        ? Buffer.from(payload, "utf8")
        : Buffer.from(payload);

    let fd: number | undefined;
    try {
      fd = openSync(tempPath, "wx", mode);
      writeSync(fd, bytes);
      try {
        chmodSync(tempPath, mode);
      } catch {
        // Best-effort on platforms that ignore mode.
      }
      fsyncSync(fd);
      closeSync(fd);
      fd = undefined;
    } catch (error) {
      if (fd !== undefined) {
        try {
          closeSync(fd);
        } catch {
          /* preserve original */
        }
      }
      throw error;
    }

    renameSync(tempPath, absolutePath);
    restoreExecutableMode(absolutePath, hints.mode);

    return {
      absolutePath,
      bytesWritten: bytes.byteLength,
      hints,
    };
  } catch (error) {
    try {
      if (existsSync(tempPath)) {
        rmSync(tempPath, { force: true });
      }
    } catch {
      /* swallow cleanup errors */
    }
    throw error;
  }
}

/**
 * Resolve + atomic write in one call, enforcing the workspace boundary.
 */
export function writeWorkspaceFileAtomic(
  workspaceRoot: string,
  relativePath: string,
  content: string | Buffer | Uint8Array,
  options: AtomicWriteOptions = {},
): AtomicWriteResult {
  const absolutePath = resolveWorkspaceBoundPath(workspaceRoot, relativePath);
  return writeFileAtomic(absolutePath, content, options);
}

/** Class-style façade. */
export class AtomicFileWriter {
  constructor(private readonly workspaceRoot: string) {}

  resolve(relativePath: string): string {
    return resolveWorkspaceBoundPath(this.workspaceRoot, relativePath);
  }

  write(
    relativePath: string,
    content: string | Buffer | Uint8Array,
    options: AtomicWriteOptions = {},
  ): AtomicWriteResult {
    return writeWorkspaceFileAtomic(
      this.workspaceRoot,
      relativePath,
      content,
      options,
    );
  }
}

/** Exported for tests — write without going through string fidelity. */
export function writeFileAtomicRaw(
  absolutePath: string,
  bytes: Uint8Array,
  mode = 0o644,
): void {
  mkdirSync(dirname(absolutePath), { recursive: true });
  const tempPath = siblingTempPath(absolutePath);
  try {
    writeFileSync(tempPath, bytes, { mode, flag: "wx" });
    renameSync(tempPath, absolutePath);
  } catch (error) {
    try {
      if (existsSync(tempPath)) rmSync(tempPath, { force: true });
    } catch {
      /* swallow */
    }
    throw error;
  }
}
