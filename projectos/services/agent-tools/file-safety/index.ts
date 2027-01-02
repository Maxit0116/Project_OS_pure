/**
 * X12-A — File & Repo Safety Primitives.
 *
 * Backend-only guards for agent read/write/glob/grep surfaces.
 */

export {
  WorkspaceIgnoreMatcher,
  DEFAULT_IGNORE_PATTERNS,
  parseIgnoreLine,
  parseIgnorePatterns,
  globToIgnoreRegExp,
  normalizeRelativePath,
  type IgnoreRule,
  type WorkspaceIgnoreMatcherOptions,
} from "./workspace-ignore-matcher.js";

export {
  LockfileGuard,
  LockfileGuardError,
  LOCKFILE_GUARD_MARKER,
  LOCKFILE_BASENAMES,
  GENERATED_FILE_SUFFIXES,
  assertLockfileMutable,
  isGuardedLockfileOrGenerated,
  recommendedCommandFor,
  formatLockfileGuardMessage,
  type LockfileGuardOptions,
  type LockfileGuardResult,
} from "./lockfile-guard.js";

export {
  FileFidelity,
  FILE_FIDELITY_MARKER,
  DEFAULT_MAX_READ_BYTES,
  BINARY_SCAN_BYTES,
  looksLikeBinary,
  detectUtf8Bom,
  detectLineEnding,
  stripUtf8Bom,
  preserveWritePayload,
  normalizeLineEndings,
  isExecutableMode,
  inspectTextFile,
  captureWriteHints,
  restoreExecutableMode,
  type LineEnding,
  type FileFidelityReadOptions,
  type FileFidelityReadResult,
  type FileFidelityReadDenial,
  type FileFidelityInspectResult,
  type WritePreservationHints,
} from "./file-fidelity.js";

export {
  AtomicFileWriter,
  SymlinkEscapeError,
  ATOMIC_WRITE_MARKER,
  resolveWorkspaceBoundPath,
  writeFileAtomic,
  writeWorkspaceFileAtomic,
  writeFileAtomicRaw,
  type AtomicWriteOptions,
  type AtomicWriteResult,
} from "./atomic-file-writer.js";
