/**
 * Path C V24 / V25 — Dead-End Rollback Checkpoint (Path #3).
 * V29 Track B — True post-rollback history pruning (`pruneRevertedTurnsOnRollback`).
 *
 * Records a non-invasive clean/green checkpoint and restores source files when
 * the agent layers broken micro-edits without recovering.
 *
 * Backends:
 * - `git` — `git write-tree` / `git restore --worktree` (preferred when the
 *   workspace is a git repo). Never mutates branches, commits, or the real
 *   index for the capture path (temp `GIT_INDEX_FILE`).
 * - `snapshot` — lightweight file-content fallback for non-git workspaces
 *   (skipping `node_modules`, `.git`, `dist`, and binaries >1MB).
 * - `disabled` — explicit opt-out or capture failure (surfaced via
 *   `rollbackBackend` / `rollbackDisabledReason` so silent disables are
 *   impossible).
 *
 * Trigger (at most once per run, default-on for Path C):
 * - `deadEndBreakerTriggers >= 2` OR `editFailCycles >= 3`
 */

import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
  type Dirent,
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

import type { AgentLoopMessage } from "../types.js";

export type DeadEndRollbackBackend = "git" | "snapshot" | "disabled";

export interface DeadEndRollbackCheckpointOptions {
  /** Opt out of mid-run rollback (default enabled). */
  enabled?: boolean;
  /** deadEndBreakerTriggers threshold (default 2). */
  breakerTriggerThreshold?: number;
  /** Distinct edit→fail cycles before rollback (default 3). */
  editFailCycleThreshold?: number;
  /**
   * Force a specific backend (tests). Default: auto-detect git, else snapshot.
   */
  forceBackend?: Exclude<DeadEndRollbackBackend, "disabled">;
}

export interface DeadEndRollbackResult {
  restoredPaths: string[];
  /** Git tree SHA when backend is git; synthetic id for snapshot. */
  treeSha: string;
  headUnchanged: boolean;
  /** Which restore backend performed the rollback. */
  rollbackBackend: Exclude<DeadEndRollbackBackend, "disabled">;
}

export interface DeadEndRollbackAction {
  rolledBack: true;
  result: DeadEndRollbackResult;
  /** Trailing user message (KV-cache prefix untouched). */
  userMessage: string;
  editFailCycles: number;
  deadEndBreakerTriggers: number;
  rollbackBackend: Exclude<DeadEndRollbackBackend, "disabled">;
  /**
   * V28: latest failing verification / bash signature observed before
   * rollback (for clean-context architectural diagnosis).
   */
  failureSignature?: string;
  /**
   * V28: brief unified / textual summary of the broken approach that was
   * just reverted (captured BEFORE restore; bounded ~4k chars).
   */
  revertedDiffSummary?: string;
}

/** Skip dirs when walking for the file-snapshot backend. */
const SNAPSHOT_SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "coverage",
  ".next",
  ".turbo",
  "eval-output",
]);

const MAX_SNAPSHOT_FILE_BYTES = 1 * 1024 * 1024;

function runGit(
  cwd: string,
  args: string[],
  env?: NodeJS.ProcessEnv,
): { ok: boolean; stdout: string; stderr: string } {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
    env: env ? { ...process.env, ...env } : process.env,
  });
  return {
    ok: result.status === 0 && !result.error,
    stdout: (result.stdout ?? "").trim(),
    stderr: (result.stderr ?? "").trim(),
  };
}

function isGitRepo(workspaceRoot: string): boolean {
  const root = resolve(workspaceRoot);
  if (!existsSync(root)) return false;
  return runGit(root, ["rev-parse", "--is-inside-work-tree"]).ok;
}

function readHead(root: string): string {
  const r = runGit(root, ["rev-parse", "HEAD"]);
  return r.ok ? r.stdout : "UNBORN";
}

/**
 * Capture current worktree state into an ephemeral tree object without
 * touching HEAD, the real index, or any branch ref.
 */
function writeTreeSnapshot(workspaceRoot: string): string | null {
  const root = resolve(workspaceRoot);
  if (!isGitRepo(root)) return null;

  // Prefer a temp index so we never mutate the real index.
  const tmpIndex = runGit(root, [
    "rev-parse",
    "--git-path",
    "projectos-dead-end-tmp-index",
  ]);
  if (!tmpIndex.ok) return null;
  const indexFile = resolve(root, tmpIndex.stdout);
  const env = { GIT_INDEX_FILE: indexFile };

  // Seed from HEAD when available, then stage worktree (tracked + ignored-off).
  const head = readHead(root);
  if (head !== "UNBORN") {
    runGit(root, ["read-tree", "HEAD"], env);
  }
  // Stage tracked modifications only (`git add -u`) so untracked stay alone.
  const add = runGit(root, ["add", "-u", "--", "."], env);
  if (!add.ok) {
    // Fallback: write-tree from the real index as-is (still non-mutating when
    // we only call write-tree — but prefer temp index).
  }
  const tree = runGit(root, ["write-tree"], env);
  // Best-effort cleanup of temp index file (never under user's real index).
  try {
    if (existsSync(indexFile)) rmSync(indexFile, { force: true });
  } catch {
    // ignore
  }
  return tree.ok && tree.stdout ? tree.stdout : null;
}

function listChangedTrackedPaths(workspaceRoot: string, treeSha: string): string[] {
  const root = resolve(workspaceRoot);
  const diff = runGit(root, [
    "diff",
    "--name-only",
    "--diff-filter=ACDMR",
    treeSha,
  ]);
  if (!diff.ok || !diff.stdout) return [];
  return diff.stdout
    .split("\n")
    .map((p) => p.trim())
    .filter(Boolean);
}

/**
 * Restore tracked files that differ from the clean/green tree. Never moves
 * HEAD, never rewrites the real index wholesale, never deletes untracked.
 */
function restoreTrackedToTree(
  workspaceRoot: string,
  treeSha: string,
): DeadEndRollbackResult {
  const root = resolve(workspaceRoot);
  const headBefore = readHead(root);
  const changed = listChangedTrackedPaths(root, treeSha);

  if (changed.length > 0) {
    // Worktree-only restore from the clean tree — does not move HEAD / branch
    // and avoids rewriting unrelated index entries.
    const restored = runGit(root, [
      "restore",
      `--source=${treeSha}`,
      "--worktree",
      "--",
      ...changed,
    ]);
    if (!restored.ok) {
      // Older git fallback: checkout path from tree (may stage those paths).
      runGit(root, ["checkout", treeSha, "--", ...changed]);
    }
  }

  const headAfter = readHead(root);
  return {
    restoredPaths: changed,
    treeSha,
    headUnchanged: headBefore === headAfter,
    rollbackBackend: "git",
  };
}

function shouldSkipSnapshotDir(name: string): boolean {
  if (SNAPSHOT_SKIP_DIRS.has(name)) return true;
  if (name === ".projectos") return false;
  return false;
}

function isProbablyBinary(buf: Buffer): boolean {
  const sample = buf.subarray(0, Math.min(buf.length, 8_192));
  return sample.includes(0);
}

/** Walk workspace source files suitable for the snapshot backend. */
function listSnapshotSourceFiles(workspaceRoot: string): string[] {
  const root = resolve(workspaceRoot);
  const out: string[] = [];
  const walk = (dir: string): void => {
    let entries: Dirent[] = [];
    try {
      entries = readdirSync(dir, {
        withFileTypes: true,
        encoding: "utf8",
      }) as Dirent[];
    } catch {
      return;
    }
    for (const entry of entries) {
      const name = String(entry.name);
      if (name === "." || name === "..") continue;
      if (entry.isDirectory()) {
        if (shouldSkipSnapshotDir(name)) continue;
        walk(join(dir, name));
        continue;
      }
      if (!entry.isFile()) continue;
      const abs = join(dir, name);
      try {
        const st = statSync(abs);
        if (st.size > MAX_SNAPSHOT_FILE_BYTES) continue;
        const buf = readFileSync(abs);
        if (isProbablyBinary(buf)) continue;
        out.push(relative(root, abs).split(sep).join("/"));
      } catch {
        // skip unreadable
      }
    }
  };
  walk(root);
  return out.sort();
}

interface FileSnapshot {
  /** Relative path → UTF-8 content at capture time. */
  files: Map<string, string>;
  /** Synthetic id for diagnostics (not a git object). */
  id: string;
}

function captureFileSnapshot(workspaceRoot: string): FileSnapshot | null {
  const root = resolve(workspaceRoot);
  if (!existsSync(root)) return null;
  const files = new Map<string, string>();
  for (const rel of listSnapshotSourceFiles(root)) {
    try {
      files.set(rel, readFileSync(join(root, rel), "utf8"));
    } catch {
      // skip
    }
  }
  // Always allow empty snapshots (empty fixture) — still a valid baseline.
  const id = `snapshot:${files.size}:${Date.now().toString(36)}`;
  return { files, id };
}

function restoreFileSnapshot(
  workspaceRoot: string,
  snapshot: FileSnapshot,
): DeadEndRollbackResult {
  const root = resolve(workspaceRoot);
  const restored: string[] = [];
  const baseline = new Set(snapshot.files.keys());

  // Restore / recreate snapshotted files.
  for (const [rel, content] of snapshot.files) {
    const abs = join(root, rel);
    let current: string | null = null;
    try {
      if (existsSync(abs) && statSync(abs).isFile()) {
        current = readFileSync(abs, "utf8");
      }
    } catch {
      current = null;
    }
    if (current !== content) {
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, content, "utf8");
      restored.push(rel);
    }
  }

  // Delete newly-created source-like scratch files from the failed attempt
  // (present now, absent in the snapshot). Keep skip-dirs / large binaries alone.
  for (const rel of listSnapshotSourceFiles(root)) {
    if (baseline.has(rel)) continue;
    // Only remove likely scratch artifacts under common source/test roots.
    if (
      !/^(src|lib|app|test|tests|scripts)\b|\.(?:[cm]?[jt]sx?|mjs|cjs|json|md)$/i.test(
        rel,
      )
    ) {
      continue;
    }
    try {
      rmSync(join(root, rel), { force: true });
      restored.push(rel);
    } catch {
      // ignore
    }
  }

  return {
    restoredPaths: [...new Set(restored)].sort(),
    treeSha: snapshot.id,
    headUnchanged: true,
    rollbackBackend: "snapshot",
  };
}

function buildFreshStartMessage(input: {
  restoredPaths: string[];
  editFailCycles: number;
  deadEndBreakerTriggers: number;
  failureSignature?: string;
  backend: Exclude<DeadEndRollbackBackend, "disabled">;
}): string {
  const paths =
    input.restoredPaths.length > 0
      ? input.restoredPaths.slice(0, 12).join(", ")
      : "(no diffs vs checkpoint)";
  const failNote = input.failureSignature
    ? ` Recent failure signature: ${input.failureSignature.slice(0, 240)}`
    : "";
  const backendLabel =
    input.backend === "git" ? "git checkpoint" : "file-snapshot checkpoint";
  return [
    `Dead-end rollback: restored ${input.restoredPaths.length} file(s) ` +
      `to the last clean/green ${backendLabel} (editFailCycles=${input.editFailCycles}, ` +
      `deadEndBreakerTriggers=${input.deadEndBreakerTriggers}, backend=${input.backend}).`,
    `Reverted paths: ${paths}.`,
    "Start fresh from this clean checkpoint with a DIFFERENT approach — " +
      "do not re-apply the same broken micro-edits." +
      failNote,
  ].join(" ");
}

const REVERTED_DIFF_CHAR_BUDGET = 4_000;

/**
 * Capture a brief summary of the broken worktree vs the clean checkpoint
 * BEFORE restore, for the V28 clean-context diagnostician.
 */
function captureRevertedDiffSummary(input: {
  workspaceRoot: string;
  backend: Exclude<DeadEndRollbackBackend, "disabled">;
  treeSha: string | null;
  fileSnapshot: FileSnapshot | null;
}): string {
  const root = resolve(input.workspaceRoot);
  if (input.backend === "git" && input.treeSha) {
    const diff = runGit(root, [
      "diff",
      "--no-color",
      "--stat",
      input.treeSha,
    ]);
    const unified = runGit(root, [
      "diff",
      "--no-color",
      input.treeSha,
    ]);
    const parts: string[] = [];
    if (diff.ok && diff.stdout) parts.push(diff.stdout);
    if (unified.ok && unified.stdout) parts.push(unified.stdout);
    const joined = parts.join("\n").trim();
    if (joined) {
      return joined.length > REVERTED_DIFF_CHAR_BUDGET
        ? joined.slice(0, REVERTED_DIFF_CHAR_BUDGET) +
            `\n…[truncated ${joined.length - REVERTED_DIFF_CHAR_BUDGET} chars]`
        : joined;
    }
  }

  if (input.backend === "snapshot" && input.fileSnapshot) {
    const lines: string[] = [];
    for (const [rel, baseline] of input.fileSnapshot.files) {
      const abs = join(root, rel);
      let current: string | null = null;
      try {
        if (existsSync(abs) && statSync(abs).isFile()) {
          current = readFileSync(abs, "utf8");
        }
      } catch {
        current = null;
      }
      if (current === null || current === baseline) continue;
      lines.push(`--- a/${rel}`);
      lines.push(`+++ b/${rel}`);
      // Keep a tiny before/after snippet only (bounded overall below).
      const before = baseline.slice(0, 400).replace(/\n/g, "\\n");
      const after = current.slice(0, 400).replace(/\n/g, "\\n");
      lines.push(`@@ reverted @@`);
      lines.push(`-${before}`);
      lines.push(`+${after}`);
      if (lines.join("\n").length > REVERTED_DIFF_CHAR_BUDGET) break;
    }
    const joined = lines.join("\n").trim();
    if (joined) {
      return joined.length > REVERTED_DIFF_CHAR_BUDGET
        ? joined.slice(0, REVERTED_DIFF_CHAR_BUDGET) + "\n…[truncated]"
        : joined;
    }
  }

  return "";
}

/**
 * Stateful mid-run green-checkpoint + single-shot dead-end rollback.
 */
export class DeadEndRollbackCheckpoint {
  private readonly enabled: boolean;
  private readonly breakerTriggerThreshold: number;
  private readonly editFailCycleThreshold: number;
  private readonly forceBackend:
    | Exclude<DeadEndRollbackBackend, "disabled">
    | undefined;

  private treeSha: string | null = null;
  private fileSnapshot: FileSnapshot | null = null;
  private backend: DeadEndRollbackBackend = "disabled";
  private disabledReason: string | undefined = "not_yet_captured";
  private captured = false;
  private editFailCycles = 0;
  private pendingEditSincePass = false;
  private rollbacks = 0;
  private lastFailureSignature = "";

  constructor(options: DeadEndRollbackCheckpointOptions = {}) {
    this.enabled = options.enabled !== false;
    this.breakerTriggerThreshold = Math.max(
      1,
      options.breakerTriggerThreshold ?? 2,
    );
    this.editFailCycleThreshold = Math.max(
      1,
      options.editFailCycleThreshold ?? 3,
    );
    this.forceBackend = options.forceBackend;
    if (!this.enabled) {
      this.backend = "disabled";
      this.disabledReason = "opted_out";
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  getEditFailCycles(): number {
    return this.editFailCycles;
  }

  getDeadEndRollbacks(): number {
    return this.rollbacks;
  }

  getTreeSha(): string | null {
    return this.treeSha;
  }

  /** Active rollback backend (`git` | `snapshot` | `disabled`). */
  getRollbackBackend(): DeadEndRollbackBackend {
    return this.backend;
  }

  /** Why rollback is disabled, when backend === "disabled". */
  getRollbackDisabledReason(): string | undefined {
    return this.backend === "disabled" ? this.disabledReason : undefined;
  }

  /** Diagnostics snapshot for telemetry / tests. */
  getDiagnostics(): {
    rollbackBackend: DeadEndRollbackBackend;
    rollbackDisabledReason?: string;
    treeSha: string | null;
    captured: boolean;
    rollbacks: number;
    editFailCycles: number;
  } {
    return {
      rollbackBackend: this.backend,
      ...(this.backend === "disabled" && this.disabledReason
        ? { rollbackDisabledReason: this.disabledReason }
        : {}),
      treeSha: this.treeSha,
      captured: this.captured,
      rollbacks: this.rollbacks,
      editFailCycles: this.editFailCycles,
    };
  }

  private captureCheckpoint(workspaceRoot: string): string | null {
    const root = resolve(workspaceRoot);
    const forced = this.forceBackend;
    const tryGit =
      forced === "git" || (forced !== "snapshot" && isGitRepo(root));

    if (forced === "git") {
      if (!isGitRepo(root)) {
        this.backend = "disabled";
        this.disabledReason = "forced_git_but_not_a_git_repo";
        return null;
      }
      const tree = writeTreeSnapshot(root);
      if (!tree) {
        this.backend = "disabled";
        this.disabledReason = "git_write_tree_failed";
        return null;
      }
      this.treeSha = tree;
      this.fileSnapshot = null;
      this.backend = "git";
      this.disabledReason = undefined;
      this.captured = true;
      return tree;
    }

    if (tryGit && isGitRepo(root)) {
      const tree = writeTreeSnapshot(root);
      if (tree) {
        this.treeSha = tree;
        this.fileSnapshot = null;
        this.backend = "git";
        this.disabledReason = undefined;
        this.captured = true;
        return tree;
      }
      // Fall through to snapshot when git capture fails unexpectedly.
    }

    const snap = captureFileSnapshot(root);
    if (!snap) {
      this.backend = "disabled";
      this.disabledReason = "snapshot_capture_failed";
      return null;
    }
    this.fileSnapshot = snap;
    this.treeSha = snap.id;
    this.backend = "snapshot";
    this.disabledReason = undefined;
    this.captured = true;
    return snap.id;
  }

  /**
   * Capture a clean checkpoint before the first source edit (or refresh when
   * still clean). Uses git when available, otherwise the file-snapshot fallback.
   */
  ensureCleanCheckpoint(workspaceRoot: string): string | null {
    if (!this.enabled) {
      this.backend = "disabled";
      this.disabledReason = "opted_out";
      return null;
    }
    if (this.captured && this.treeSha) return this.treeSha;
    return this.captureCheckpoint(workspaceRoot);
  }

  /**
   * Refresh the green checkpoint after DiffVerifier / tests pass.
   */
  refreshGreenCheckpoint(workspaceRoot: string): string | null {
    if (!this.enabled) {
      this.backend = "disabled";
      this.disabledReason = "opted_out";
      return null;
    }
    const id = this.captureCheckpoint(workspaceRoot);
    if (!id) return null;
    this.pendingEditSincePass = false;
    return id;
  }

  /** Call when a real source edit lands. */
  observeSourceEdit(): void {
    if (!this.enabled) return;
    this.pendingEditSincePass = true;
  }

  /**
   * Call after bash / verification following a source edit.
   * A failing cycle (edit then fail) increments `editFailCycles`.
   * A pass clears the pending-edit flag (and callers should refresh green).
   */
  observeVerificationOrBash(input: {
    ok: boolean;
    content?: string;
  }): void {
    if (!this.enabled) return;
    if (!this.pendingEditSincePass) return;
    if (input.ok) {
      this.pendingEditSincePass = false;
      return;
    }
    this.editFailCycles += 1;
    this.pendingEditSincePass = false;
    if (typeof input.content === "string" && input.content.trim()) {
      this.lastFailureSignature = input.content.trim().replace(/\s+/g, " ");
    }
  }

  /**
   * Possibly restore to the last clean/green checkpoint. At most once per run.
   */
  maybeRollback(input: {
    workspaceRoot: string;
    deadEndBreakerTriggers: number;
  }): DeadEndRollbackAction | null {
    if (!this.enabled) {
      this.backend = "disabled";
      this.disabledReason = "opted_out";
      return null;
    }
    if (this.rollbacks >= 1) return null;
    if (!this.captured || !this.treeSha) {
      if (this.backend !== "git" && this.backend !== "snapshot") {
        this.backend = "disabled";
        this.disabledReason =
          this.disabledReason ?? "no_checkpoint_captured";
      }
      return null;
    }

    const should =
      input.deadEndBreakerTriggers >= this.breakerTriggerThreshold ||
      this.editFailCycles >= this.editFailCycleThreshold;
    if (!should) return null;

    // V28: capture the broken approach BEFORE restore for clean-context
    // architectural diagnosis (workspace is still dirty here).
    const revertedDiffSummary = captureRevertedDiffSummary({
      workspaceRoot: input.workspaceRoot,
      backend: this.backend as Exclude<DeadEndRollbackBackend, "disabled">,
      treeSha: this.treeSha,
      fileSnapshot: this.fileSnapshot,
    });
    const failureSignature = this.lastFailureSignature || undefined;

    let result: DeadEndRollbackResult;
    if (this.backend === "git" && this.treeSha) {
      result = restoreTrackedToTree(input.workspaceRoot, this.treeSha);
    } else if (this.backend === "snapshot" && this.fileSnapshot) {
      result = restoreFileSnapshot(input.workspaceRoot, this.fileSnapshot);
    } else {
      this.backend = "disabled";
      this.disabledReason = "checkpoint_backend_missing_state";
      return null;
    }

    this.rollbacks += 1;
    // After rollback, treat the restored tree as the new green baseline and
    // clear the pending-edit flag so we don't immediately re-count cycles.
    this.pendingEditSincePass = false;
    this.editFailCycles = 0;

    return {
      rolledBack: true,
      result,
      editFailCycles: this.editFailCycles,
      deadEndBreakerTriggers: input.deadEndBreakerTriggers,
      rollbackBackend: result.rollbackBackend,
      userMessage: buildFreshStartMessage({
        restoredPaths: result.restoredPaths,
        editFailCycles: this.editFailCycleThreshold,
        deadEndBreakerTriggers: input.deadEndBreakerTriggers,
        backend: result.rollbackBackend,
        ...(failureSignature ? { failureSignature } : {}),
      }),
      ...(failureSignature ? { failureSignature } : {}),
      ...(revertedDiffSummary ? { revertedDiffSummary } : {}),
    };
  }
}

export function createDeadEndRollbackCheckpoint(
  options?: DeadEndRollbackCheckpointOptions,
): DeadEndRollbackCheckpoint {
  return new DeadEndRollbackCheckpoint(options);
}

/**
 * V29 Track B — True post-rollback history pruning.
 *
 * After a dead-end rollback restores the clean checkpoint (max 1×/run), drop
 * every reverted coding turn from `messages[]` while keeping the KV-cache
 * prefix byte-identical:
 *   messages[0] = system prompt
 *   messages[1] = original user task
 * followed by exactly ONE compact pivot `user` brief.
 *
 * This breaks attention-anchoring on failed lock.ts micro-edits / test spam
 * and drastically cuts tokens (e.g. 26 → 3). Default-on whenever dead-end
 * rollback fires — call from the loop immediately after restore + diagnosis.
 */
export function pruneRevertedTurnsOnRollback(
  messages: readonly AgentLoopMessage[],
  pivotBrief: string,
): AgentLoopMessage[] {
  const pivot: AgentLoopMessage = {
    role: "user",
    content: pivotBrief,
  };

  if (messages.length === 0) {
    return [pivot];
  }

  // Prefer the canonical cold-start layout: [system, originalUserTask, …].
  const first = messages[0]!;
  if (first.role === "system") {
    const second = messages[1];
    if (second && second.role === "user") {
      // Re-emit with identical content strings so KV-cache prefix stays
      // byte-identical to the first model turn.
      return [
        { role: "system", content: first.content },
        { role: "user", content: second.content },
        pivot,
      ];
    }
    // System present but no original user yet — keep system + pivot only.
    return [{ role: "system", content: first.content }, pivot];
  }

  // Degenerate transcripts without a leading system: keep first message if it
  // is the original user task, otherwise just the pivot.
  if (first.role === "user") {
    return [{ role: "user", content: first.content }, pivot];
  }

  return [pivot];
}

/**
 * Strict OpenAI/DeepSeek chat validity: every `tool` result must reference an
 * assistant `toolCalls` id, and every tool call id must have a matching tool
 * result. Used by V29 tests after history pruning (pruned transcripts have
 * zero tool messages — still must pass).
 */
export function assertOpenAiCompatibleMessagePairing(
  messages: readonly AgentLoopMessage[],
): { ok: true } | { ok: false; reason: string } {
  const pending = new Map<string, number>(); // toolCallId → assistant index
  for (let i = 0; i < messages.length; i += 1) {
    const m = messages[i]!;
    if (m.role === "assistant" && m.toolCalls && m.toolCalls.length > 0) {
      for (const call of m.toolCalls) {
        if (!call.id) {
          return { ok: false, reason: `assistant@${i} tool call missing id` };
        }
        if (pending.has(call.id)) {
          return {
            ok: false,
            reason: `duplicate tool call id ${call.id} at assistant@${i}`,
          };
        }
        pending.set(call.id, i);
      }
      continue;
    }
    if (m.role === "tool") {
      if (!m.toolCallId) {
        return { ok: false, reason: `tool@${i} missing toolCallId` };
      }
      if (!pending.has(m.toolCallId)) {
        return {
          ok: false,
          reason: `tool@${i} orphan toolCallId=${m.toolCallId} (no prior assistant tool call)`,
        };
      }
      pending.delete(m.toolCallId);
    }
  }
  if (pending.size > 0) {
    const ids = [...pending.keys()].join(", ");
    return {
      ok: false,
      reason: `unpaired assistant tool_calls without tool results: ${ids}`,
    };
  }
  return { ok: true };
}
