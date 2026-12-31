/**
 * X2-D — Multi-language real commit-replay benchmark types.
 *
 * A fixture is a mini-repo with a known bugfix commit. The runner reverts
 * production sources to the parent while keeping the fix commit's verification
 * tests, then scores an agent on restoring green verification.
 */

export type CommitReplayLanguage = "typescript" | "python" | "go" | "rust";

export type CommitReplaySkipReason =
  | "missing-binary"
  | "materialize-failed"
  | "verify-unavailable";

export interface CommitReplayVerifyCommand {
  /** Executable basename or absolute path. */
  command: string;
  args?: readonly string[];
  /** Soft timeout for verification (default 60_000). */
  timeoutMs?: number;
}

export interface CommitReplayFixtureMeta {
  id: string;
  name: string;
  language: CommitReplayLanguage;
  /** Short blind prompt — no file paths or line numbers. */
  prompt: string;
  /**
   * Host binaries required to run verification. When absent, the fixture is
   * skipped (still counts as deterministic offline-runnable when present).
   */
  requiredBinaries: readonly string[];
  verify: CommitReplayVerifyCommand;
  /**
   * Paths treated as verification tests. During replay these are taken from
   * the fix commit while everything else reverts to the parent tree.
   */
  testPathGlobs: readonly string[];
  /** Optional paths that must remain untouched by a correct agent patch. */
  mustNotTouchPaths?: readonly string[];
}

/**
 * In-memory / on-disk representation of a two-commit mini-repo.
 * `parentFiles` = buggy tree; `fixFiles` = fixed tree (superset / overlay).
 */
export interface CommitReplayFixtureDefinition extends CommitReplayFixtureMeta {
  parentFiles: Record<string, string>;
  fixFiles: Record<string, string>;
}

export interface CommitReplayMaterializeResult {
  fixtureId: string;
  workspaceDir: string;
  parentCommit: string;
  fixCommit: string;
  /** HEAD after replay setup (parent sources + fix tests). */
  replayHead: string;
  language: CommitReplayLanguage;
  prompt: string;
  dispose: () => void;
}

export interface CommitReplayAgentTrace {
  fixtureId: string;
  durationMs: number;
  filesWritten: string[];
  notes?: string;
  error?: string;
  timedOut?: boolean;
}

export interface CommitReplayAgentContext {
  fixture: CommitReplayFixtureMeta;
  workspaceDir: string;
  prompt: string;
  signal?: AbortSignal;
}

export interface CommitReplayAgentRunner {
  id: string;
  runTask(ctx: CommitReplayAgentContext): Promise<CommitReplayAgentTrace>;
}

export interface CommitReplayVerifyResult {
  ok: boolean;
  skipped: boolean;
  skipReason?: CommitReplaySkipReason;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  command: string;
  args: string[];
}

export interface CommitReplayGradeResult {
  fixtureId: string;
  language: CommitReplayLanguage;
  passed: boolean;
  skipped: boolean;
  skipReason?: CommitReplaySkipReason;
  reasons: string[];
  verify: CommitReplayVerifyResult;
  baselineFailed: boolean;
  trace: CommitReplayAgentTrace;
}

export interface CommitReplaySuiteResult {
  runnerId: string;
  grades: CommitReplayGradeResult[];
  passed: number;
  failed: number;
  skipped: number;
}
