/**
 * V30 Track A — Completion & Checkpoint Guard (core coding-agent loop ceiling).
 *
 * Fixes three V29 live-eval failure modes without overlapping Track B (bash /
 * golden primitives) or Track C (eval scripts):
 *
 * 1. Best-checkpoint rollback — never wipe partial progress back to empty HEAD;
 *    restore the lightest git/file snapshot that achieved the best test score.
 * 2. Time-to-first-edit budget — force a concrete edit after prolonged
 *    explore-only turns (git porcelain mutation check).
 * 3. Pre-finish completion gate — reject premature text-only finishes for
 *    zero-edit / untouched prompt-named files / dirty-since-last-test
 *    (hard-capped at 2 rejections per run).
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

import { parseFailedTestCount } from "./tool-result.js";

/** Turn threshold before the first-edit nudge may fire. */
export const TIME_TO_FIRST_EDIT_TURN_THRESHOLD = 8;
/** Cumulative tool-call threshold before the first-edit nudge may fire. */
export const TIME_TO_FIRST_EDIT_TOOL_CALL_THRESHOLD = 16;
/** Minimum turns between successive first-edit nudges. */
export const TIME_TO_FIRST_EDIT_NUDGE_COOLDOWN_TURNS = 4;
/** After a best-checkpoint restore, nudge if this many turns pass with 0 edits. */
export const POST_ROLLBACK_ZERO_EDIT_TURNS = 2;
/** Hard cap on pre-finish gate rejections (prevents infinite loops). */
export const PRE_FINISH_GATE_MAX_REJECTIONS = 2;
/** Consecutive flat/regressed edit→test cycles required before rollback. */
export const FLAT_REGRESS_CYCLE_THRESHOLD = 3;
/** Max lines in the compact Attempt & Diff Ledger preserved across prune. */
export const ATTEMPT_LEDGER_MAX_LINES = 12;

const SNAPSHOT_SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "coverage",
  ".next",
  ".turbo",
  "eval-output",
  ".projectos",
]);

const MAX_SNAPSHOT_FILE_BYTES = 1 * 1024 * 1024;

const SOURCE_PATH_RE =
  /\.(?:[cm]?[jt]sx?|mjs|cjs|json|md|py|go|rs|java|kt|swift|css|scss|html|vue|svelte)$/i;

export interface TestScore {
  passed: number;
  failed: number;
}

export interface BestCheckpoint {
  /** Git tree SHA when backend is git; synthetic id for snapshot. */
  id: string;
  backend: "git" | "snapshot";
  score: TestScore;
  editedPaths: string[];
  capturedAtTurn: number;
  /** In-memory file snapshot (snapshot backend only). */
  files?: Map<string, string>;
}

export interface CompletionAndCheckpointGuardOptions {
  /** Opt out entirely (default enabled). */
  enabled?: boolean;
  /** Override flat/regress cycle threshold (default 3). */
  flatRegressCycleThreshold?: number;
  /** Override pre-finish rejection cap (default 2). */
  preFinishMaxRejections?: number;
}

export interface CompletionAndCheckpointTelemetry {
  bestCheckpointRestores: number;
  zeroEditGuardTriggers: number;
  preFinishGateTriggers: number;
}

export type PreFinishGateReason =
  | "zero_edit"
  | "prompt_named_untouched"
  | "dirty_since_last_test";

export interface PreFinishGateRejection {
  reason: PreFinishGateReason;
  message: string;
}

export interface TimeToFirstEditNudge {
  kind: "time_to_first_edit" | "post_rollback_edit";
  message: string;
}

export const TIME_TO_FIRST_EDIT_NUDGE =
  "Time-to-first-edit budget: stop exploring the repo. Apply your first " +
  "concrete code fix NOW (edit_file / write_file or a targeted patch), then " +
  "run the specific failing test. Do not spend another turn on open-ended reads.";

export const POST_ROLLBACK_EDIT_NUDGE =
  "Post-rollback: 0 source edits since restore. Make a targeted code edit in " +
  "your next turn rather than re-reading the whole repo, then re-run the " +
  "failing test.";

export const ZERO_EDIT_FINISH_REJECT =
  "Finish rejected: git status shows 0 modified/created source files. " +
  "Apply a concrete code fix before finishing.";

export const DIRTY_SINCE_LAST_TEST_REJECT =
  "Finish rejected: workspace files changed after the last passing test run. " +
  "Re-run the test suite to verify the final edits before finishing.";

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
  // Do NOT trim leading whitespace — `git status --porcelain` encodes the
  // index/worktree status in the first two columns (` M path` vs `M  path`).
  // Only strip a trailing newline so callers can split lines cleanly.
  const stdout = String(result.stdout ?? "").replace(/\n$/, "");
  const stderr = String(result.stderr ?? "").replace(/\n$/, "").trimEnd();
  return {
    ok: result.status === 0 && !result.error,
    stdout,
    stderr,
  };
}

export function isGitRepo(workspaceRoot: string): boolean {
  const root = resolve(workspaceRoot);
  if (!existsSync(root)) return false;
  return runGit(root, ["rev-parse", "--is-inside-work-tree"]).ok;
}

function isProbablySourcePath(relPath: string): boolean {
  const normalized = relPath.replace(/\\/g, "/");
  if (!normalized || normalized.startsWith(".git/")) return false;
  if (
    /(^|\/)(node_modules|dist|coverage|\.next|\.turbo|eval-output)(\/|$)/.test(
      normalized,
    )
  ) {
    return false;
  }
  return SOURCE_PATH_RE.test(normalized);
}

/**
 * Fast porcelain scan for modified/created source-like paths.
 * Returns [] when not a git repo (graceful no-op).
 */
export function listModifiedSourceFiles(workspaceRoot: string): string[] {
  const root = resolve(workspaceRoot);
  if (!isGitRepo(root)) return [];
  const status = runGit(root, ["status", "--porcelain"]);
  if (!status.ok || !status.stdout) return [];
  const out: string[] = [];
  for (const line of status.stdout.split("\n")) {
    if (!line.trim()) continue;
    // porcelain: XY PATH or XY ORIG -> PATH
    let pathPart = line.slice(3);
    const rename = pathPart.indexOf(" -> ");
    if (rename >= 0) pathPart = pathPart.slice(rename + 4);
    const rel = pathPart.replace(/^"|"$/g, "").trim();
    if (isProbablySourcePath(rel)) out.push(rel.replace(/\\/g, "/"));
  }
  return [...new Set(out)].sort();
}

/** `git diff --name-only` (+ untracked from porcelain) for untouched checks. */
export function listDiffNameOnly(workspaceRoot: string): string[] {
  const root = resolve(workspaceRoot);
  if (!isGitRepo(root)) return [];
  const names = new Set<string>();
  const diff = runGit(root, ["diff", "--name-only", "HEAD"]);
  if (diff.ok && diff.stdout) {
    for (const line of diff.stdout.split("\n")) {
      const p = line.trim().replace(/\\/g, "/");
      if (p) names.add(p);
    }
  }
  const cached = runGit(root, ["diff", "--name-only", "--cached"]);
  if (cached.ok && cached.stdout) {
    for (const line of cached.stdout.split("\n")) {
      const p = line.trim().replace(/\\/g, "/");
      if (p) names.add(p);
    }
  }
  for (const p of listModifiedSourceFiles(root)) names.add(p);
  return [...names].sort();
}

/**
 * Parse pass/fail counts from vitest / jest / node --test / mocha / tsc output.
 * Returns null when the output is not recognizable as a test/typecheck summary.
 */
export function parseTestRunnerScore(output: string): TestScore | null {
  if (!output || !output.trim()) return null;
  const text = output.replace(/\r\n/g, "\n");

  // Vitest: "Tests  2 failed | 8 passed (10)" / "Test Files  1 failed | 2 passed"
  const vitest = text.match(
    /\bTests\b[^\n]*?(\d+)\s+failed[^\n]*?(\d+)\s+passed/i,
  );
  if (vitest) {
    return { failed: Number(vitest[1]), passed: Number(vitest[2]) };
  }
  const vitestPassFirst = text.match(
    /\bTests\b[^\n]*?(\d+)\s+passed[^\n]*?(\d+)\s+failed/i,
  );
  if (vitestPassFirst) {
    return { passed: Number(vitestPassFirst[1]), failed: Number(vitestPassFirst[2]) };
  }
  const vitestPassOnly = text.match(/\bTests\b[^\n]*?(\d+)\s+passed\b/i);
  if (vitestPassOnly && !/\bfailed\b/i.test(vitestPassOnly[0])) {
    return { passed: Number(vitestPassOnly[1]), failed: 0 };
  }

  // Jest: "Tests:       2 failed, 8 passed, 10 total"
  const jest = text.match(
    /\bTests:\s*(?:(\d+)\s+failed,\s*)?(\d+)\s+passed/i,
  );
  if (jest) {
    return {
      failed: jest[1] ? Number(jest[1]) : 0,
      passed: Number(jest[2]),
    };
  }

  // node --test: TAP (`# tests 10`) or spec reporter (`ℹ tests 10`, Node 20+).
  const nodeTests = text.match(/(?:#|ℹ)\s*tests\s+(\d+)/i);
  const nodePass = text.match(/(?:#|ℹ)\s*pass(?:es)?\s+(\d+)/i);
  const nodeFail = text.match(/(?:#|ℹ)\s*fail(?:ures?)?\s+(\d+)/i);
  if (nodePass || nodeFail || nodeTests) {
    const passed = nodePass ? Number(nodePass[1]) : 0;
    const failed = nodeFail
      ? Number(nodeFail[1])
      : nodeTests
        ? Math.max(0, Number(nodeTests[1]) - passed)
        : 0;
    return { passed, failed };
  }

  // Mocha: "8 passing" / "2 failing"
  const mochaPass = text.match(/(\d+)\s+passing\b/i);
  const mochaFail = text.match(/(\d+)\s+failing\b/i);
  if (mochaPass || mochaFail) {
    return {
      passed: mochaPass ? Number(mochaPass[1]) : 0,
      failed: mochaFail ? Number(mochaFail[1]) : 0,
    };
  }

  // Fallback: harness parseFailedTestCount + optional passed sibling.
  const failedOnly = parseFailedTestCount(text);
  if (failedOnly !== null) {
    const passedMatch = text.match(/(\d+)\s+passed\b/i);
    return {
      failed: failedOnly,
      passed: passedMatch ? Number(passedMatch[1]) : 0,
    };
  }

  // tsc --noEmit: count error lines; treat clean typecheck as 1 "passed".
  const tscErrors = text.match(/error TS\d+/g);
  if (tscErrors && tscErrors.length > 0) {
    return { passed: 0, failed: tscErrors.length };
  }
  if (
    /\btsc\b/i.test(text) &&
    /found 0 errors|0 error|typecheck passed|no errors found/i.test(text)
  ) {
    return { passed: 1, failed: 0 };
  }

  return null;
}

/** True when `next` is strictly better than `prev` (more pass OR fewer fail). */
export function isStrictlyBetterScore(
  next: TestScore,
  prev: TestScore | null,
): boolean {
  if (!prev) return true;
  if (next.passed > prev.passed) return true;
  if (next.passed === prev.passed && next.failed < prev.failed) return true;
  return false;
}

/**
 * Extract explicit repo-relative file paths mentioned in the user prompt that
 * currently exist on disk (e.g. `src/types.ts`, `src/builder.ts`).
 */
export function extractPromptNamedExistingPaths(
  userPrompt: string,
  workspaceRoot: string,
): string[] {
  const root = resolve(workspaceRoot);
  const found = new Set<string>();
  const re =
    /(?<![A-Za-z0-9_./-])((?:src|lib|app|tests?|scripts?|packages?|services?|projectos)\/[A-Za-z0-9_./-]+\.[A-Za-z0-9]+)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(userPrompt)) !== null) {
    const rel = match[1]!.replace(/\\/g, "/");
    const abs = join(root, rel);
    if (existsSync(abs) && statSync(abs).isFile()) {
      found.add(rel);
    }
  }
  // Also catch bare `foo/bar.ts` style paths that exist.
  const bare =
    /(?<![A-Za-z0-9_./-])([A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+\.[A-Za-z0-9]+)/g;
  while ((match = bare.exec(userPrompt)) !== null) {
    const rel = match[1]!.replace(/\\/g, "/");
    if (rel.includes("node_modules")) continue;
    const abs = join(root, rel);
    try {
      if (existsSync(abs) && statSync(abs).isFile()) found.add(rel);
    } catch {
      // ignore
    }
  }
  return [...found].sort();
}

export function formatUntouchedPromptFilesWarning(
  untouched: readonly string[],
): string {
  const listed = untouched
    .slice(0, 6)
    .map((p) => `\`${p}\``)
    .join(", ");
  return (
    `Prompt explicitly mentions ${listed} which is unmodified — verify ` +
    `whether it must be updated before finishing.`
  );
}

function writeTreeSnapshot(workspaceRoot: string): string | null {
  const root = resolve(workspaceRoot);
  if (!isGitRepo(root)) return null;
  const tmpIndex = runGit(root, [
    "rev-parse",
    "--git-path",
    "projectos-best-ckpt-tmp-index",
  ]);
  if (!tmpIndex.ok) return null;
  const indexFile = resolve(root, tmpIndex.stdout);
  const env = { GIT_INDEX_FILE: indexFile };
  const head = runGit(root, ["rev-parse", "HEAD"]);
  if (head.ok && head.stdout) {
    runGit(root, ["read-tree", "HEAD"], env);
  }
  runGit(root, ["add", "-u", "--", "."], env);
  // Also stage untracked source-like files so partial progress is preserved.
  const porcelain = runGit(root, ["status", "--porcelain"]);
  if (porcelain.ok && porcelain.stdout) {
    for (const line of porcelain.stdout.split("\n")) {
      if (!line.startsWith("?? ")) continue;
      const rel = line.slice(3).trim().replace(/\\/g, "/");
      if (isProbablySourcePath(rel)) {
        runGit(root, ["add", "--", rel], env);
      }
    }
  }
  const tree = runGit(root, ["write-tree"], env);
  try {
    if (existsSync(indexFile)) rmSync(indexFile, { force: true });
  } catch {
    // ignore
  }
  return tree.ok && tree.stdout ? tree.stdout : null;
}

function restoreTrackedToTree(
  workspaceRoot: string,
  treeSha: string,
): string[] {
  const root = resolve(workspaceRoot);
  const diff = runGit(root, [
    "diff",
    "--name-only",
    "--diff-filter=ACDMR",
    treeSha,
  ]);
  const changed = diff.ok && diff.stdout
    ? diff.stdout
        .split("\n")
        .map((p) => p.trim())
        .filter(Boolean)
    : [];
  if (changed.length > 0) {
    const restored = runGit(root, [
      "restore",
      `--source=${treeSha}`,
      "--worktree",
      "--",
      ...changed,
    ]);
    if (!restored.ok) {
      runGit(root, ["checkout", treeSha, "--", ...changed]);
    }
  }
  // Also restore paths present in the tree but missing in the worktree
  // (deleted after the best checkpoint).
  const ls = runGit(root, ["ls-tree", "-r", "--name-only", treeSha]);
  if (ls.ok && ls.stdout) {
    for (const rel of ls.stdout.split("\n")) {
      const p = rel.trim();
      if (!p) continue;
      const abs = join(root, p);
      if (!existsSync(abs)) {
        runGit(root, ["restore", `--source=${treeSha}`, "--worktree", "--", p]);
      }
    }
  }
  return changed;
}

function shouldSkipSnapshotDir(name: string): boolean {
  return SNAPSHOT_SKIP_DIRS.has(name);
}

function isProbablyBinary(buf: Buffer): boolean {
  return buf.subarray(0, Math.min(buf.length, 8_192)).includes(0);
}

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
        // skip
      }
    }
  };
  walk(root);
  return out.sort();
}

function captureFileSnapshot(
  workspaceRoot: string,
): { id: string; files: Map<string, string> } | null {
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
  return {
    id: `snapshot:${files.size}:${Date.now().toString(36)}`,
    files,
  };
}

function restoreFileSnapshot(
  workspaceRoot: string,
  files: Map<string, string>,
): string[] {
  const root = resolve(workspaceRoot);
  const restored: string[] = [];
  const baseline = new Set(files.keys());
  for (const [rel, content] of files) {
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
  for (const rel of listSnapshotSourceFiles(root)) {
    if (baseline.has(rel)) continue;
    if (!isProbablySourcePath(rel)) continue;
    try {
      rmSync(join(root, rel), { force: true });
      restored.push(rel);
    } catch {
      // ignore
    }
  }
  return [...new Set(restored)].sort();
}

function extractFailingAssertionSummary(output: string): string {
  const lines = output.replace(/\r\n/g, "\n").split("\n");
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (
      /AssertionError|assert\.(?:equal|strictEqual|deepEqual)|Expected[: ]|Received[: ]|FAIL\s|error TS\d+/i.test(
        trimmed,
      )
    ) {
      return trimmed.slice(0, 220);
    }
  }
  const failed = parseFailedTestCount(output);
  if (failed !== null) {
    return `test runner reported ${failed} failed`;
  }
  const compact = output.replace(/\s+/g, " ").trim();
  return compact.slice(0, 220);
}

/**
 * Compact Attempt & Diff Ledger preserved across dead-end context prune
 * (≤ {@link ATTEMPT_LEDGER_MAX_LINES} lines).
 */
export function buildAttemptAndDiffLedger(input: {
  editedPaths: readonly string[];
  bestScore: TestScore | null;
  lastFailingAssertion: string;
  restoredFromBestCheckpoint: boolean;
}): string {
  const paths =
    input.editedPaths.length > 0
      ? input.editedPaths.slice(0, 8).join(", ")
      : "(none recorded)";
  const score = input.bestScore
    ? `${input.bestScore.passed} passed / ${input.bestScore.failed} failed`
    : "n/a";
  const fail = input.lastFailingAssertion
    ? input.lastFailingAssertion.slice(0, 200)
    : "(no assertion captured)";
  const lines = [
    "Attempt & Diff Ledger:",
    `- Files previously edited: ${paths}`,
    `- Best passing score restored: ${score}` +
      (input.restoredFromBestCheckpoint ? " (restored)" : ""),
    `- Last failing assertion: ${fail}`,
    `- Mandate: Make a targeted code edit in your next turn rather than re-reading the whole repo.`,
  ];
  return lines.slice(0, ATTEMPT_LEDGER_MAX_LINES).join("\n");
}

/**
 * Stateful V30 Track A guard used by the coding AgentToolLoop.
 */
export class CompletionAndCheckpointGuard {
  private readonly enabled: boolean;
  private readonly flatRegressCycleThreshold: number;
  private readonly preFinishMaxRejections: number;

  private bestCheckpoint: BestCheckpoint | null = null;
  private lastScore: TestScore | null = null;
  private hasParsedScore = false;
  private consecutiveFlatOrRegressed = 0;
  private lastCycleImproved = false;
  private pendingEditSinceTest = false;
  private editedPaths = new Set<string>();
  private lastFailingAssertion = "";

  private dirtySinceLastPassingTest = false;
  private everHadPassingTest = false;

  private bestCheckpointRestores = 0;
  private zeroEditGuardTriggers = 0;
  private preFinishGateTriggers = 0;

  private lastFirstEditNudgeTurn = -Infinity;
  private turnsSinceRollback = 0;
  private awaitingPostRollbackEdit = false;
  private editsSinceRollback = 0;
  private postRollbackNudgeInjected = false;

  constructor(options: CompletionAndCheckpointGuardOptions = {}) {
    this.enabled = options.enabled !== false;
    this.flatRegressCycleThreshold = Math.max(
      1,
      options.flatRegressCycleThreshold ?? FLAT_REGRESS_CYCLE_THRESHOLD,
    );
    this.preFinishMaxRejections = Math.max(
      1,
      options.preFinishMaxRejections ?? PRE_FINISH_GATE_MAX_REJECTIONS,
    );
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  getTelemetry(): CompletionAndCheckpointTelemetry {
    return {
      bestCheckpointRestores: this.bestCheckpointRestores,
      zeroEditGuardTriggers: this.zeroEditGuardTriggers,
      preFinishGateTriggers: this.preFinishGateTriggers,
    };
  }

  getBestCheckpoint(): BestCheckpoint | null {
    return this.bestCheckpoint;
  }

  getConsecutiveFlatOrRegressed(): number {
    return this.consecutiveFlatOrRegressed;
  }

  getLastScore(): TestScore | null {
    return this.lastScore;
  }

  hasBestCheckpointWithEdits(): boolean {
    return (
      this.bestCheckpoint !== null &&
      this.bestCheckpoint.editedPaths.length > 0
    );
  }

  /** Record a real source edit (edit_file / write_file / bash mutation). */
  observeSourceEdit(paths: readonly string[] = []): void {
    if (!this.enabled) return;
    this.pendingEditSinceTest = true;
    this.dirtySinceLastPassingTest = true;
    for (const p of paths) {
      const rel = p.trim().replace(/\\/g, "/");
      if (rel) this.editedPaths.add(rel);
    }
    if (this.awaitingPostRollbackEdit) {
      this.editsSinceRollback += 1;
    }
  }

  /**
   * Observe a test / typecheck runner output after an edit→test cycle.
   * Captures bestCheckpoint on strictly better scores with a non-empty
   * source diff. Updates flat/regress streak for rollback gating.
   */
  observeTestOutput(input: {
    output: string;
    workspaceRoot: string;
    turn: number;
    /** When true, treat as an official verification command. */
    isVerificationCommand?: boolean;
  }): {
    score: TestScore | null;
    capturedBestCheckpoint: boolean;
    improved: boolean;
  } {
    if (!this.enabled) {
      return { score: null, capturedBestCheckpoint: false, improved: false };
    }
    if (input.isVerificationCommand === false) {
      return { score: null, capturedBestCheckpoint: false, improved: false };
    }

    const score = parseTestRunnerScore(input.output);
    if (!score) {
      // Still clear pending-edit so we don't double-count; unknown scores do
      // not advance the flat/regress streak (defer to legacy rollback).
      this.pendingEditSinceTest = false;
      return { score: null, capturedBestCheckpoint: false, improved: false };
    }

    this.hasParsedScore = true;
    // First parsed score is a baseline, not an "improving" cycle. Treating it
    // as improved reset the flat/regress streak and blocked the legacy 3×
    // edit→fail rollback (V24/V28/V29 loop tests).
    const improvedVsPrevious =
      this.lastScore !== null &&
      isStrictlyBetterScore(score, this.lastScore);
    const captureWorthy =
      this.lastScore === null ||
      isStrictlyBetterScore(score, this.lastScore);
    this.lastCycleImproved = improvedVsPrevious;

    if (score.failed > 0 || score.passed === 0) {
      this.lastFailingAssertion = extractFailingAssertionSummary(input.output);
    }

    if (score.failed === 0 && score.passed > 0) {
      this.everHadPassingTest = true;
      this.dirtySinceLastPassingTest = false;
    }

    let capturedBestCheckpoint = false;
    const modified = listModifiedSourceFiles(input.workspaceRoot);
    // Non-git fallback: use observed edit paths.
    const edited =
      modified.length > 0 ? modified : [...this.editedPaths].sort();

    if (captureWorthy && edited.length > 0) {
      capturedBestCheckpoint = this.captureBestCheckpoint({
        workspaceRoot: input.workspaceRoot,
        score,
        editedPaths: edited,
        turn: input.turn,
      });
    }

    if (improvedVsPrevious) {
      this.consecutiveFlatOrRegressed = 0;
    } else if (this.pendingEditSinceTest) {
      // Baseline, flat, or regressed after an edit→test cycle.
      this.consecutiveFlatOrRegressed += 1;
    }

    this.lastScore = score;
    this.pendingEditSinceTest = false;
    return {
      score,
      capturedBestCheckpoint,
      improved: improvedVsPrevious,
    };
  }

  /**
   * Gate dead-end rollback: never while the failure count is improving;
   * only after ≥N consecutive flat/regressed edit→test cycles once scores
   * have been observed. When no scores were ever parsed, defer (allow).
   */
  shouldAllowDeadEndRollback(): boolean {
    if (!this.enabled) return true;
    if (!this.hasParsedScore) return true;
    if (this.lastCycleImproved) return false;
    return this.consecutiveFlatOrRegressed >= this.flatRegressCycleThreshold;
  }

  /**
   * Restore `bestCheckpoint` (git tree or file snapshot). Returns restored
   * paths, or null when no usable best checkpoint exists.
   */
  restoreBestCheckpoint(workspaceRoot: string): {
    restoredPaths: string[];
    checkpoint: BestCheckpoint;
    ledger: string;
  } | null {
    if (!this.enabled) return null;
    const ckpt = this.bestCheckpoint;
    if (!ckpt || ckpt.editedPaths.length === 0) return null;

    let restoredPaths: string[] = [];
    if (ckpt.backend === "git") {
      restoredPaths = restoreTrackedToTree(workspaceRoot, ckpt.id);
    } else if (ckpt.files) {
      restoredPaths = restoreFileSnapshot(workspaceRoot, ckpt.files);
    } else {
      return null;
    }

    this.bestCheckpointRestores += 1;
    this.awaitingPostRollbackEdit = true;
    this.turnsSinceRollback = 0;
    this.editsSinceRollback = 0;
    this.postRollbackNudgeInjected = false;
    this.consecutiveFlatOrRegressed = 0;
    this.lastCycleImproved = false;
    this.pendingEditSinceTest = false;
    this.dirtySinceLastPassingTest = false;

    const ledger = buildAttemptAndDiffLedger({
      editedPaths: ckpt.editedPaths,
      bestScore: ckpt.score,
      lastFailingAssertion: this.lastFailingAssertion,
      restoredFromBestCheckpoint: true,
    });

    return { restoredPaths, checkpoint: ckpt, ledger };
  }

  /**
   * Build a ledger even when we only pruned context (no best restore).
   */
  buildLedgerForPrune(restoredFromBestCheckpoint: boolean): string {
    return buildAttemptAndDiffLedger({
      editedPaths: this.bestCheckpoint?.editedPaths ?? [...this.editedPaths],
      bestScore: this.bestCheckpoint?.score ?? this.lastScore,
      lastFailingAssertion: this.lastFailingAssertion,
      restoredFromBestCheckpoint,
    });
  }

  /** Call once per completed turn after a rollback to track zero-edit streak. */
  observeTurnAfterRollback(): void {
    if (!this.enabled || !this.awaitingPostRollbackEdit) return;
    this.turnsSinceRollback += 1;
    if (this.editsSinceRollback > 0) {
      this.awaitingPostRollbackEdit = false;
    }
  }

  /**
   * Time-to-first-edit / post-rollback edit nudge. At most once every
   * {@link TIME_TO_FIRST_EDIT_NUDGE_COOLDOWN_TURNS} turns for the explore budget;
   * post-rollback nudge is single-shot.
   */
  maybeTimeToFirstEditNudge(input: {
    turn: number;
    toolCalls: number;
    workspaceRoot: string;
  }): TimeToFirstEditNudge | null {
    if (!this.enabled) return null;

    const modified = listModifiedSourceFiles(input.workspaceRoot);

    if (
      this.awaitingPostRollbackEdit &&
      !this.postRollbackNudgeInjected &&
      this.editsSinceRollback === 0 &&
      this.turnsSinceRollback >= POST_ROLLBACK_ZERO_EDIT_TURNS
    ) {
      this.postRollbackNudgeInjected = true;
      this.zeroEditGuardTriggers += 1;
      return {
        kind: "post_rollback_edit",
        message: POST_ROLLBACK_EDIT_NUDGE,
      };
    }

    const noSourceMutation =
      modified.length === 0 && this.editedPaths.size === 0;
    if (!noSourceMutation) return null;

    const overBudget =
      input.turn >= TIME_TO_FIRST_EDIT_TURN_THRESHOLD ||
      input.toolCalls >= TIME_TO_FIRST_EDIT_TOOL_CALL_THRESHOLD;
    if (!overBudget) return null;

    if (
      input.turn - this.lastFirstEditNudgeTurn <
      TIME_TO_FIRST_EDIT_NUDGE_COOLDOWN_TURNS
    ) {
      return null;
    }

    this.lastFirstEditNudgeTurn = input.turn;
    this.zeroEditGuardTriggers += 1;
    return {
      kind: "time_to_first_edit",
      message: TIME_TO_FIRST_EDIT_NUDGE,
    };
  }

  /**
   * Pre-finish completion gate. Returns a rejection (and increments counters)
   * or null when finish is allowed / rejection budget exhausted.
   */
  evaluatePreFinishGate(input: {
    userPrompt: string;
    workspaceRoot: string;
    /** Soft skip for non-coding / ask-only runs. */
    isCodingTask?: boolean;
  }): PreFinishGateRejection | null {
    if (!this.enabled) return null;
    if (input.isCodingTask === false) return null;
    if (this.preFinishGateTriggers >= this.preFinishMaxRejections) {
      return null;
    }

    const modified = listModifiedSourceFiles(input.workspaceRoot);
    const diffNames = new Set(listDiffNameOnly(input.workspaceRoot));
    for (const p of this.editedPaths) diffNames.add(p);

    // (a) Zero-edit guard
    if (modified.length === 0 && this.editedPaths.size === 0) {
      this.preFinishGateTriggers += 1;
      this.zeroEditGuardTriggers += 1;
      return {
        reason: "zero_edit",
        message: ZERO_EDIT_FINISH_REJECT,
      };
    }

    // (b) Prompt-named file check
    const named = extractPromptNamedExistingPaths(
      input.userPrompt,
      input.workspaceRoot,
    );
    const untouched = named.filter((p) => !diffNames.has(p));
    if (untouched.length > 0) {
      this.preFinishGateTriggers += 1;
      return {
        reason: "prompt_named_untouched",
        message: formatUntouchedPromptFilesWarning(untouched),
      };
    }

    // (c) Dirty-since-last-test
    if (this.everHadPassingTest && this.dirtySinceLastPassingTest) {
      this.preFinishGateTriggers += 1;
      return {
        reason: "dirty_since_last_test",
        message: DIRTY_SINCE_LAST_TEST_REJECT,
      };
    }

    return null;
  }

  private captureBestCheckpoint(input: {
    workspaceRoot: string;
    score: TestScore;
    editedPaths: string[];
    turn: number;
  }): boolean {
    const root = resolve(input.workspaceRoot);
    if (isGitRepo(root)) {
      // Prefer git stash create when available (lighter object; still a tree).
      const stash = runGit(root, ["stash", "create"]);
      const treeId =
        stash.ok && stash.stdout
          ? (() => {
              // stash create returns a commit-ish; peel to tree for restore.
              const tree = runGit(root, ["rev-parse", `${stash.stdout}^{tree}`]);
              return tree.ok && tree.stdout ? tree.stdout : null;
            })()
          : writeTreeSnapshot(root);
      if (treeId) {
        this.bestCheckpoint = {
          id: treeId,
          backend: "git",
          score: { ...input.score },
          editedPaths: [...input.editedPaths],
          capturedAtTurn: input.turn,
        };
        return true;
      }
    }

    const snap = captureFileSnapshot(root);
    if (!snap) return false;
    this.bestCheckpoint = {
      id: snap.id,
      backend: "snapshot",
      score: { ...input.score },
      editedPaths: [...input.editedPaths],
      capturedAtTurn: input.turn,
      files: snap.files,
    };
    return true;
  }
}

export function createCompletionAndCheckpointGuard(
  options?: CompletionAndCheckpointGuardOptions,
): CompletionAndCheckpointGuard {
  return new CompletionAndCheckpointGuard(options);
}

/**
 * Default-on for the builtin coding path (same convention as codingDiscipline /
 * dead-end rollback). Explicit `false` disables.
 */
export function resolveCompletionAndCheckpointGuard(
  options: {
    includeBuiltins?: boolean;
    completionAndCheckpointGuard?:
      | boolean
      | CompletionAndCheckpointGuardOptions;
  },
): CompletionAndCheckpointGuard | null {
  const raw = options.completionAndCheckpointGuard;
  const defaultOn = options.includeBuiltins !== false;
  if (raw === false) return null;
  if (raw === undefined) {
    return defaultOn ? createCompletionAndCheckpointGuard() : null;
  }
  if (raw === true) return createCompletionAndCheckpointGuard();
  if (raw.enabled === false) return null;
  return createCompletionAndCheckpointGuard(raw);
}
