/**
 * Path C V19 / V20 / V24 / X5-A — Dead-End Circuit Breaker.
 *
 * Stops live DeepSeek failure modes:
 * 1. Identical / no-op `edit_file` death spirals — X3-A caps consecutive
 *    repeating/no-op streaks at 3 per `(tool, path)`:
 *    strike 2 → inject a 40-line file slice into the tool result;
 *    strike 3 → hard-block that `(tool, path)` with a concrete strategy pivot.
 *    Identical full-args duplicates also hard-block at the same threshold.
 * 2. Repetitive failing `bash` test/probe runs (≥3 consecutive identical /
 *    near-identical failures with no intervening file edits) — injects a
 *    trailing **user** pivot nudge (never mid-run `system`, so the KV-cache
 *    prefix stays byte-identical).
 * 3. V20: Exit-0 repetitive probe / no-progress spins — ≥3 consecutive
 *    no-edit `bash` calls with repeated normalized output OR soft-failure
 *    signals (`ECONNREFUSED`, `ok: false`, …) regardless of exit code.
 *    First trigger → trailing user pivot; second consecutive trigger
 *    (≥ hard-block threshold) → hard-block the duplicate bash call.
 * 4. V24 / V25 / V27.1: Post-edit zero-edit exit-0 bash spin — after any
 *    source edit, count ALL consecutive exit-0 bash commands (command string
 *    ignored). Soft nudge at streak 3; hard-block further zero-edit bash at
 *    streak ≥5. Resets on any source edit or non-zero bash exit.
 *    V25: "conclude immediately" ONLY when `lastVerificationPassed === true`.
 *    When verification is still failing / unverified, emit pivot/redesign
 *    (never "conclude") so dead-end rollback can rescue stuck runs.
 *    V27.1: `lastVerificationPassed` latches ONLY from DiffVerifier with
 *    `testsSkipped === false` or an official repo test runner (never
 *    `/tmp` / `-e` scratch probes). Official tests are never hard-blocked
 *    by the zero-edit breaker while verification is still red.
 * 5. X5-A anti-thrash: hard-block the next identical failing test command
 *    after 2 consecutive no-edit retries, OR after the same failing-test
 *    signature appears 3 times in a row — and cap total failing-test
 *    escalations so a task cannot burn 10 breaker trips to `max_turns`.
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { fingerprintTestFailureOutput } from "../../harness/bash-test-watchdog.js";
import {
  collectInlineTsDiagnostics,
  formatTsDiagnosticsBlock,
  isTsEditPath,
} from "../../harness/ts-language-service.js";
import {
  fingerprintToolObservation,
  normalizeText,
} from "./stuck-loop-breaker.js";
import type { ToolCallObservation } from "./types.js";

/** Golden edit primitives only — legacy edit_patch stays with StuckLoopBreaker. */
const EDIT_TOOL_NAMES = new Set(["edit_file", "write_file"]);

const BASH_TOOL_NAMES = new Set(["bash", "run_shell"]);

/** X3-A: hard-block at strike 3 (never allow streak > 3 on identical no-ops). */
const DEFAULT_IDENTICAL_EDIT_THRESHOLD = 3;
/** X3-A: inject a 40-line file slice into the tool result at this strike. */
const DEFAULT_EDIT_SLICE_STRIKE = 2;
const DEFAULT_REPETITIVE_BASH_THRESHOLD = 3;
/** V20: hard-block duplicate no-edit probe after a prior pivot (≈5–6 probes). */
const DEFAULT_NO_EDIT_BASH_HARD_BLOCK_THRESHOLD = 5;
/** V24: soft nudge after N consecutive zero-edit exit-0 bash (any command). */
const DEFAULT_ZERO_EDIT_EXIT0_SOFT_THRESHOLD = 3;
/** V24: hard-block further zero-edit exit-0 bash at this streak. */
const DEFAULT_ZERO_EDIT_EXIT0_HARD_THRESHOLD = 5;
/**
 * X5-A: after this many consecutive identical failing commands with no
 * intervening source edit, hard-block the next identical retry.
 */
const DEFAULT_FAILING_COMMAND_HARD_BLOCK_THRESHOLD = 2;
/**
 * X5-A: after this many consecutive identical failing-test signatures,
 * hard-block the next identical retry (even across minor source tweaks).
 */
const DEFAULT_FAILING_SIGNATURE_HARD_BLOCK_THRESHOLD = 3;
/** X5-A: cap failing-test thrash escalations per run (prevents breaker=10). */
const DEFAULT_MAX_FAILING_TEST_ESCALATIONS = 3;
/** X3-A: ~40-line window (20 above + target + 19 below). */
const SNIPPET_RADIUS = 20;
const MAX_SNIPPET_CHARS = 4_000;
const MAX_SNIPPET_LINES = 40;

/** Soft-failure signals that appear inside exit-0 probe stdout/stderr. */
const SOFT_FAILURE_RE =
  /\bECONNREFUSED\b|\bok:\s*false\b|\bFAIL\b|\bAssertionError\b|\bERR_[A-Z0-9_]+\b|\btimeout\b|\baborted\b/i;

/** Ports / ephemeral listen addresses that thrash between probe runs. */
const PORT_RE =
  /\b(?:127\.0\.0\.1|0\.0\.0\.0|localhost|\[::1?\]):\d{2,5}\b/gi;
const BARE_PORT_RE = /(?::)\d{4,5}\b/g;
const PID_RE = /\b(?:pid|process)[=:\s]+\d+\b/gi;

export interface DeadEndCircuitBreakerOptions {
  /** Consecutive identical / no-op edits before hard-block (default 3). */
  identicalEditThreshold?: number;
  /**
   * X3-A: strike at which a 40-line file slice is injected into the tool
   * result without hard-blocking (default 2). Must be < identicalEditThreshold.
   */
  editSliceStrike?: number;
  /** Consecutive identical failing / no-edit probes before pivot nudge (default 3). */
  repetitiveBashThreshold?: number;
  /**
   * V20: consecutive no-edit repetitive probes before hard-blocking bash
   * (default 5). Must be > repetitiveBashThreshold.
   */
  noEditBashHardBlockThreshold?: number;
  /**
   * V24: consecutive zero-edit exit-0 bash (any command string) before soft
   * trailing nudge (default 3).
   */
  zeroEditExit0SoftThreshold?: number;
  /**
   * V24: consecutive zero-edit exit-0 bash before hard-block (default 5).
   * Must be > zeroEditExit0SoftThreshold.
   */
  zeroEditExit0HardThreshold?: number;
  /**
   * X5-A: consecutive identical failing test commands (no intervening source
   * edit) before hard-blocking the next retry (default 2).
   */
  failingCommandHardBlockThreshold?: number;
  /**
   * X5-A: consecutive identical failing-test signatures before hard-blocking
   * the next retry (default 3).
   */
  failingSignatureHardBlockThreshold?: number;
  /**
   * X5-A: max failing-test thrash escalations per run (default 3).
   * Prevents looping breaker trips all the way to max_turns.
   */
  maxFailingTestEscalations?: number;
}

export type DeadEndEditBlockReason =
  | "identical_arguments"
  | "identical_no_op"
  | "identical_failure"
  | "path_repetition";

export interface DeadEndEditBlock {
  blocked: true;
  reason: DeadEndEditBlockReason;
  fingerprint: string;
  streak: number;
  /** Tool result content for the model (includes snippet + diagnostics). */
  content: string;
  path?: string;
}

/** X3-A: soft annotation returned on strike 2 (file slice, no hard-block). */
export interface DeadEndEditSliceWarning {
  blocked: false;
  kind: "file_slice";
  streak: number;
  path: string;
  content: string;
}

export type DeadEndBashPivotKind = "pivot" | "hard_block" | "soft_nudge";

export interface DeadEndBashPivot {
  kind: DeadEndBashPivotKind;
  fingerprint: string;
  streak: number;
  /** Trailing user-message text (KV-cache prefix untouched). */
  userMessage: string;
  /** Present when kind === "hard_block" — tool result content. */
  content?: string;
}

export type DeadEndBashBlockReason =
  | "repetitive_no_edit_probe"
  | "zero_edit_exit0_spin"
  | "repeated_failing_command"
  | "repeated_failing_signature"
  | "failing_test_escalation_cap";

export interface DeadEndBashBlock {
  blocked: true;
  reason: DeadEndBashBlockReason;
  fingerprint: string;
  streak: number;
  content: string;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
    .join(",")}}`;
}

function hashParts(parts: readonly string[]): string {
  return createHash("sha256")
    .update(parts.join("\u0000"))
    .digest("hex")
    .slice(0, 24);
}

function extractEditPath(args: Record<string, unknown>): string | undefined {
  if (typeof args.path === "string" && args.path.trim()) {
    return args.path.trim().replace(/\\/gu, "/");
  }
  return undefined;
}

/** Normalize edit_file / write_file args for duplicate detection. */
export function normalizeEditSignature(
  toolName: string,
  args: Record<string, unknown>,
): string {
  const path = extractEditPath(args) ?? "";
  const name = normalizeText(toolName);
  // Drop volatile keys; keep the patch body / contents.
  const focused: Record<string, unknown> = {};
  for (const key of [
    "path",
    "old_string",
    "new_string",
    "oldText",
    "newText",
    "replace_all",
    "replaceAll",
    "edits",
    "hunks",
    "contents",
  ]) {
    if (args[key] !== undefined) focused[key] = args[key];
  }
  return hashParts([name, normalizeText(path), normalizeText(stableStringify(focused))]);
}

function isEditTool(name: string): boolean {
  return EDIT_TOOL_NAMES.has(name.toLowerCase());
}

function isBashTool(name: string): boolean {
  return BASH_TOOL_NAMES.has(name.toLowerCase());
}

function looksLikeTestOrProbe(command: string): boolean {
  const c = command.toLowerCase();
  return (
    /\b(npm|pnpm|yarn)\s+(test|run\s+test)\b/.test(c) ||
    (/\bnode\b/.test(c) && /--test\b/.test(c)) ||
    /\b(vitest|jest|pytest|mocha|tap)\b/.test(c) ||
    /\bcurl\b/.test(c) ||
    /\bwget\b/.test(c) ||
    /\bfetch\b/.test(c) ||
    /\b(keepalive|drain|sse|health)\b/.test(c) ||
    /\/(health|sse|drain|api|events)\b/.test(c) ||
    /\btsc\b/.test(c) ||
    /\bnode\s+--check\b/.test(c) ||
    // Ad-hoc debug / probe scripts (idempotency race exit-0 spin).
    /\bnode\s+[^\n]*\.(mjs|cjs|js)\b/.test(c) ||
    /\b(ok:\s*false|econnrefused)\b/.test(c)
  );
}

/**
 * V20: normalize probe stdout/stderr so ports/PIDs/timestamps do not break
 * exit-0 repetition fingerprints.
 */
export function normalizeProbeOutput(input: string): string {
  return normalizeText(input)
    .replace(PORT_RE, "<hostport>")
    .replace(BARE_PORT_RE, ":<port>")
    .replace(PID_RE, "pid=<pid>");
}

/** True when stdout/stderr carries soft-failure signals (even at exit 0). */
export function hasSoftFailureSignal(content: string): boolean {
  return SOFT_FAILURE_RE.test(content);
}

/**
 * Fingerprint a bash probe by normalized command + output (exit-code agnostic
 * for the V20 no-edit spin detector).
 */
export function fingerprintBashProbe(input: {
  toolName: string;
  arguments: Record<string, unknown>;
  content: string;
}): string {
  return hashParts([
    "probe",
    normalizeText(input.toolName),
    normalizeProbeOutput(stableStringify(input.arguments ?? {})),
    normalizeProbeOutput(input.content),
  ]);
}

function extractBashCommand(args: Record<string, unknown>): string {
  if (typeof args.command === "string") return args.command;
  if (Array.isArray(args.args)) {
    return [args.command, ...args.args].filter(Boolean).join(" ");
  }
  return stableStringify(args);
}

/** Canonicalize a bash command for thrash detection (whitespace / quotes). */
export function normalizeBashCommand(command: string): string {
  return normalizeText(command)
    .replace(/['"`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function buildFailingTestBlockContent(input: {
  reason: DeadEndBashBlockReason;
  streak: number;
  command?: string;
}): string {
  const cmd = input.command ? ` \`${input.command.slice(0, 120)}\`` : "";
  if (input.reason === "failing_test_escalation_cap") {
    return (
      `Dead-end circuit breaker: failing-test thrash escalation cap reached ` +
      `(${input.streak}). Stop re-running the same failing test${cmd}. ` +
      `Inspect the failing assertion/symbol, change strategy (different root ` +
      `cause or file), and only re-test after a meaningful source edit.`
    );
  }
  if (input.reason === "repeated_failing_signature") {
    return (
      `Dead-end circuit breaker: identical failing test signature repeated ` +
      `${input.streak}x in a row${cmd}. Do not re-run the same failing command. ` +
      `Inspect the failing assertion/symbol and change approach before testing again.`
    );
  }
  return (
    `Dead-end circuit breaker: blocked duplicate failing test command${cmd} ` +
    `(${input.streak} consecutive failures with no intervening source edit). ` +
    `Inspect the failing assertion/symbol and edit source — do not re-run the ` +
    `same failing command.`
  );
}

function snippetAroundTarget(
  workspaceRoot: string,
  relativePath: string,
  args: Record<string, unknown>,
): string | undefined {
  const absolute = join(workspaceRoot, relativePath);
  if (!existsSync(absolute)) return undefined;
  let text: string;
  try {
    text = readFileSync(absolute, "utf8");
  } catch {
    return undefined;
  }
  const lines = text.split(/\r?\n/u);
  let center = -1;
  const needle =
    (typeof args.old_string === "string" && args.old_string) ||
    (typeof args.oldText === "string" && args.oldText) ||
    (Array.isArray(args.edits) &&
      args.edits[0] &&
      typeof (args.edits[0] as { old_string?: string }).old_string === "string" &&
      (args.edits[0] as { old_string: string }).old_string) ||
    "";
  if (needle) {
    const firstLine = needle.split(/\r?\n/u)[0] ?? needle;
    center = lines.findIndex((line) => line.includes(firstLine.slice(0, 80)));
  }
  // Prefer the middle of the file when the needle is absent so a ~40-line
  // window still covers the typical edit region (not just the file head).
  if (center < 0) center = Math.floor(lines.length / 2);
  let start = Math.max(0, center - SNIPPET_RADIUS);
  let end = Math.min(lines.length, center + SNIPPET_RADIUS + 1);
  // Cap to MAX_SNIPPET_LINES (~40) centered on the target region.
  if (end - start > MAX_SNIPPET_LINES) {
    start = Math.max(0, center - Math.floor(MAX_SNIPPET_LINES / 2));
    end = Math.min(lines.length, start + MAX_SNIPPET_LINES);
  }
  const body = lines
    .slice(start, end)
    .map((line, idx) => `${String(start + idx + 1).padStart(4, " ")}| ${line}`)
    .join("\n");
  const clipped =
    body.length > MAX_SNIPPET_CHARS
      ? `${body.slice(0, MAX_SNIPPET_CHARS)}\n…[truncated]`
      : body;
  return `Current file snippet (${relativePath}, ${end - start} lines):\n${clipped}`;
}

function buildSliceWarningContent(input: {
  streak: number;
  path: string;
  snippet?: string;
  diagnosticsBlock?: string;
}): string {
  const lines = [
    `Dead-end circuit breaker: repeating/no-op edit on ${input.path} ` +
      `(streak=${input.streak}/${DEFAULT_IDENTICAL_EDIT_THRESHOLD}).`,
    "Your last edit was a no-op or mismatched the file. Inspect the actual " +
      "40-line slice below, then pivot: re-read the failing test, inspect types, " +
      "or try a different region/file. One more identical (tool, path) repetition " +
      "will be hard-blocked.",
    input.diagnosticsBlock,
    input.snippet,
  ].filter(Boolean);
  return lines.join("\n\n");
}

function buildBlockContent(input: {
  reason: DeadEndEditBlockReason;
  streak: number;
  path?: string;
  snippet?: string;
  diagnosticsBlock?: string;
}): string {
  const reasonLabel =
    input.reason === "identical_arguments"
      ? "identical edit_file arguments"
      : input.reason === "identical_no_op"
        ? "identical no-op edit (file unchanged)"
        : input.reason === "path_repetition"
          ? "repeating (tool, path) no-op/fail edits"
          : "identical edit_file failure";
  const lines = [
    `Dead-end circuit breaker: blocked duplicate ${reasonLabel} ` +
      `(streak=${input.streak}).`,
    input.path ? `Target: ${input.path}` : undefined,
    "STRATEGY PIVOT REQUIRED: Do NOT re-issue the same edit on this path. " +
      "Re-read the failing test, inspect types/diagnostics, try a different file " +
      "or approach, or revert with `git checkout -- <file>` before editing again.",
    input.diagnosticsBlock,
    input.snippet,
  ].filter(Boolean);
  return lines.join("\n\n");
}

function pathKey(toolName: string, path: string | undefined): string | null {
  if (!path) return null;
  return `${normalizeText(toolName)}:${normalizeText(path)}`;
}

function buildNoEditProbePivotMessage(streak: number): string {
  return [
    `Dead-end circuit breaker: ${streak} consecutive bash probes produced ` +
      `repeated / soft-failing output with ZERO source edits.`,
    "Stop re-running the same probe. Either inspect and edit the actual source " +
      "(server listen / drain / SSE route / root cause), OR — if the official " +
      "workspace tests already pass — run the final verification once and stop immediately.",
  ].join(" ");
}

function buildNoEditProbeBlockContent(streak: number): string {
  return [
    `Dead-end circuit breaker: hard-blocked repetitive no-edit bash probe ` +
      `(streak=${streak}).`,
    buildNoEditProbePivotMessage(streak),
  ].join("\n\n");
}

function buildZeroEditExit0SoftNudge(
  streak: number,
  lastVerificationPassed: boolean,
): string {
  if (lastVerificationPassed) {
    return [
      `Post-green zero-edit bash guard: ${streak} consecutive exit-0 bash ` +
        `commands ran with ZERO source edits since the last edit.`,
      "Verification already passed with no new edits; conclude now unless you " +
        "have a concrete source edit to make. Do not keep re-probing with " +
        "slightly varied bash commands.",
    ].join(" ");
  }
  return [
    `Zero-edit bash spin guard: ${streak} consecutive exit-0 probe bash ` +
      `commands ran with ZERO source edits while verification is still ` +
      `FAILING or unverified.`,
    "Stop spinning on cat/ls/node -e probes. Pivot/redesign (or inspect the " +
      "failing assertion directly) — keep fixing until tests pass.",
  ].join(" ");
}

function buildZeroEditExit0BlockContent(
  streak: number,
  lastVerificationPassed: boolean,
): string {
  if (lastVerificationPassed) {
    return [
      `Dead-end circuit breaker: hard-blocked zero-edit exit-0 bash spin ` +
        `(streak=${streak}).`,
      "Verification already passed with no new edits; conclude now. " +
        "Stop spinning and conclude immediately. No further zero-edit probe " +
        "bash is allowed until you make a real source edit (or a command fails).",
    ].join("\n\n");
  }
  return [
    `Dead-end circuit breaker: hard-blocked zero-edit exit-0 bash spin ` +
      `(streak=${streak}) while verification is still FAILING or unverified.`,
    "Stop spinning on idle probes. Pivot/redesign (or inspect the failing " +
      "assertion directly). Make a real source edit toward a different fix " +
      "before probing again.",
  ].join("\n\n");
}

/**
 * V27.1 / X14: True only for an official repo test / build runner command.
 *
 * Allowed: `vitest`, `jest`, `pytest`, `go test`, `cargo test`,
 * `npm`/`pnpm`/`yarn`/`bun` `test`, `node --test`, plus polyglot runners
 * (`make test|check|build`, `mvn`, `gradle`/`gradlew`, `ctest`, `javac`/`java`).
 *
 * Explicitly rejects `/tmp/` scratch targets, `node`/`tsx` `-e`/`--eval`
 * inline scripts, and generic probe commands (`cat`/`ls`/`grep`/…).
 * Typecheck-only commands (`tsc`, `node --check`) do NOT latch green.
 */
export function looksLikeVerificationCommand(command: string): boolean {
  const c = command.toLowerCase();
  // Scratch /tmp targets and inline eval never count as official verification.
  if (
    /(?:^|[\s"'`=])\/tmp\//.test(c) ||
    /(?:^|[\s])(?:-e|--eval)\b/.test(c) ||
    /\b(?:node|tsx|npx|bunx)\s+[^\n]*\/tmp\//.test(c)
  ) {
    return false;
  }
  // Generic filesystem / probe commands never latch green.
  if (
    /^\s*(?:cat|ls|grep|rg|find|echo|pwd|which|type|head|tail|wc)\b/.test(c)
  ) {
    return false;
  }
  return (
    /\b(?:npm|pnpm|yarn|bun)\s+(?:test|run\s+test)\b/.test(c) ||
    (/\bnode\b/.test(c) && /--test\b/.test(c)) ||
    /\b(?:npx\s+|bunx\s+)?vitest\b/.test(c) ||
    /\b(?:npx\s+|bunx\s+)?jest\b/.test(c) ||
    /\bpytest\b/.test(c) ||
    /\bgo\s+test\b/.test(c) ||
    /\bcargo\s+test\b/.test(c) ||
    /\bctest\b/.test(c) ||
    /\bmvn\b[^|\n]*\b(?:test|verify|package|install|compile)\b/.test(c) ||
    /\b(?:gradle|gradlew)\b[^|\n]*\b(?:test|check|build|assemble)\b/.test(c) ||
    /\bmake\b[^|\n]*\b(?:test|check|build|all)\b/.test(c) ||
    /\bjavac\b/.test(c) ||
    // Bare `java …` runners (exclude `javascript` false-positives via word boundary).
    /(?:^|[\s;|&])java(?:\s|$)/.test(c)
  );
}

/**
 * Stateful V19/V20 dead-end detector for coding agent loops.
 */
export class DeadEndCircuitBreaker {
  private readonly identicalEditThreshold: number;
  private readonly editSliceStrike: number;
  private readonly repetitiveBashThreshold: number;
  private readonly noEditBashHardBlockThreshold: number;
  private readonly zeroEditExit0SoftThreshold: number;
  private readonly zeroEditExit0HardThreshold: number;
  private readonly failingCommandHardBlockThreshold: number;
  private readonly failingSignatureHardBlockThreshold: number;
  private readonly maxFailingTestEscalations: number;

  private lastEditSignature: string | null = null;
  private lastEditOutcomeKey: string | null = null;
  private editStreak = 0;
  /**
   * X3-A: consecutive no-op / failing edits keyed by `(tool, path)` so slight
   * argument variations cannot bypass the streak cap.
   */
  private lastPathKey: string | null = null;
  private pathEditStreak = 0;
  private lastPathOutcomeKey: string | null = null;
  /** Paths currently hard-blocked until a successful non-noop edit elsewhere. */
  private blockedPathKeys = new Set<string>();

  /** V19: non-zero / isError failing bash streak. */
  private lastBashFingerprint: string | null = null;
  private bashFailStreak = 0;
  private editsSinceBashFailure = 0;
  private lastBashPivotFingerprint: string | null = null;

  /**
   * X5-A: canonical (normalizedCommand, failingTestSignature) thrash tracker.
   */
  private lastFailingCommand: string | null = null;
  private consecutiveSameFailingCommand = 0;
  private lastFailingSignature: string | null = null;
  private consecutiveSameFailingSignature = 0;
  private failingTestEscalations = 0;
  private blockedFailingCommand: string | null = null;
  private blockedFailingSignature: string | null = null;
  private failingTestEscalationCapHit = false;

  /**
   * V20: consecutive no-edit bash probes (any exit code) with repeated /
   * soft-failing output.
   */
  private lastNoEditProbeFingerprint: string | null = null;
  private noEditProbeStreak = 0;
  private softFailureStreak = 0;
  private noEditProbePivotCount = 0;
  private lastNoEditPivotFingerprint: string | null = null;

  /**
   * V24: consecutive exit-0 bash with zero intervening source edits after at
   * least one source edit has been observed. Command string is ignored —
   * slight variations no longer bypass the breaker.
   */
  private hasSourceEditObserved = false;
  private zeroEditExit0BashStreak = 0;
  private zeroEditSoftNudgeFired = false;
  private zeroEditHardBlockFired = false;

  /**
   * V25: last DiffVerifier / official test signal. True only after a green
   * verification; reset on any source edit or failing test/bash.
   * Gates "conclude immediately" vs "pivot/redesign" messaging.
   */
  private lastVerificationPassed = false;

  constructor(options: DeadEndCircuitBreakerOptions = {}) {
    this.identicalEditThreshold = Math.max(
      2,
      options.identicalEditThreshold ?? DEFAULT_IDENTICAL_EDIT_THRESHOLD,
    );
    this.editSliceStrike = Math.max(
      1,
      Math.min(
        this.identicalEditThreshold - 1,
        options.editSliceStrike ?? DEFAULT_EDIT_SLICE_STRIKE,
      ),
    );
    this.repetitiveBashThreshold =
      options.repetitiveBashThreshold ?? DEFAULT_REPETITIVE_BASH_THRESHOLD;
    this.noEditBashHardBlockThreshold = Math.max(
      this.repetitiveBashThreshold + 1,
      options.noEditBashHardBlockThreshold ??
        DEFAULT_NO_EDIT_BASH_HARD_BLOCK_THRESHOLD,
    );
    this.zeroEditExit0SoftThreshold = Math.max(
      1,
      options.zeroEditExit0SoftThreshold ??
        DEFAULT_ZERO_EDIT_EXIT0_SOFT_THRESHOLD,
    );
    this.zeroEditExit0HardThreshold = Math.max(
      this.zeroEditExit0SoftThreshold + 1,
      options.zeroEditExit0HardThreshold ??
        DEFAULT_ZERO_EDIT_EXIT0_HARD_THRESHOLD,
    );
    this.failingCommandHardBlockThreshold = Math.max(
      2,
      options.failingCommandHardBlockThreshold ??
        DEFAULT_FAILING_COMMAND_HARD_BLOCK_THRESHOLD,
    );
    this.failingSignatureHardBlockThreshold = Math.max(
      2,
      options.failingSignatureHardBlockThreshold ??
        DEFAULT_FAILING_SIGNATURE_HARD_BLOCK_THRESHOLD,
    );
    this.maxFailingTestEscalations = Math.max(
      1,
      options.maxFailingTestEscalations ??
        DEFAULT_MAX_FAILING_TEST_ESCALATIONS,
    );
  }

  /**
   * Pre-execution gate for edit_file / write_file. Returns a hard-block when:
   * - the normalized target+args match the previous edit (≥ threshold), OR
   * - the same `(tool, path)` has already hit the no-op/fail streak cap, OR
   * - the next `(tool, path)` repetition would push streak past the cap.
   */
  maybeBlockEdit(input: {
    toolName: string;
    arguments: Record<string, unknown>;
    workspaceRoot: string;
  }): DeadEndEditBlock | null {
    if (!isEditTool(input.toolName)) return null;
    const path = extractEditPath(input.arguments);
    const pKey = pathKey(input.toolName, path);
    const signature = normalizeEditSignature(input.toolName, input.arguments);

    const buildBlock = (
      reason: DeadEndEditBlockReason,
      streak: number,
      fingerprint: string,
    ): DeadEndEditBlock => {
      const snippet = path
        ? snippetAroundTarget(input.workspaceRoot, path, input.arguments)
        : undefined;
      let diagnosticsBlock: string | undefined;
      if (path && isTsEditPath(path)) {
        try {
          const diags = collectInlineTsDiagnostics({
            workspaceRoot: input.workspaceRoot,
            filePath: path,
          });
          diagnosticsBlock = formatTsDiagnosticsBlock(diags);
        } catch {
          // ignore
        }
      }
      return {
        blocked: true,
        reason,
        fingerprint,
        streak,
        content: buildBlockContent({
          reason,
          streak,
          ...(path ? { path } : {}),
          ...(snippet ? { snippet } : {}),
          ...(diagnosticsBlock ? { diagnosticsBlock } : {}),
        }),
        ...(path ? { path } : {}),
      };
    };

    // Already hard-blocked this (tool, path) for the current dead-end streak.
    if (pKey && this.blockedPathKeys.has(pKey)) {
      return buildBlock(
        "path_repetition",
        Math.max(this.pathEditStreak + 1, this.identicalEditThreshold),
        pKey,
      );
    }

    // Same (tool, path) no-op/fail streak about to exceed the cap.
    if (
      pKey &&
      this.lastPathKey === pKey &&
      (this.lastPathOutcomeKey === "noop" ||
        this.lastPathOutcomeKey === "fail") &&
      this.pathEditStreak + 1 >= this.identicalEditThreshold
    ) {
      this.blockedPathKeys.add(pKey);
      return buildBlock(
        this.lastPathOutcomeKey === "noop"
          ? "identical_no_op"
          : "path_repetition",
        this.pathEditStreak + 1,
        pKey,
      );
    }

    if (this.lastEditSignature !== signature) {
      // Different full-args edit — allow; path streak handled above / on observe.
      return null;
    }
    // Same signature as last call. Streak already counts the prior execution;
    // blocking starts when the *next* identical call would push past threshold.
    const nextStreak = this.editStreak + 1;
    if (nextStreak < this.identicalEditThreshold) return null;

    const reason: DeadEndEditBlockReason =
      this.lastEditOutcomeKey === "noop"
        ? "identical_no_op"
        : this.lastEditOutcomeKey === "fail"
          ? "identical_failure"
          : "identical_arguments";
    // Only latch a path-wide block for no-op/fail streaks. Identical-args
    // blocks after a successful edit must still allow a *different* edit on
    // the same path (V19 contract).
    if (
      pKey &&
      (this.lastEditOutcomeKey === "noop" || this.lastEditOutcomeKey === "fail")
    ) {
      this.blockedPathKeys.add(pKey);
    }
    return buildBlock(reason, nextStreak, signature);
  }

  /**
   * V20/V24/X5-A: Pre-execution gate for bash / run_shell.
   * - X5-A: hard-blocks repeated failing test commands / signatures and caps
   *   total failing-test thrash escalations.
   * - V20: hard-blocks when the no-edit repetitive probe streak already hit
   *   the pivot once and the next call would continue the same spin.
   * - V24: hard-blocks when the zero-edit exit-0 streak already reached the
   *   hard threshold (command-string-agnostic post-green spin).
   */
  maybeBlockBash(input: {
    toolName: string;
    arguments: Record<string, unknown>;
  }): DeadEndBashBlock | null {
    if (!isBashTool(input.toolName)) return null;

    const command = extractBashCommand(input.arguments);
    const normalizedCommand = normalizeBashCommand(command);

    // X5-A: failing-test anti-thrash (applies to official tests too — that is
    // the thrash we saw on tier3 max_turns burns).
    if (looksLikeTestOrProbe(command) || looksLikeVerificationCommand(command)) {
      if (this.failingTestEscalationCapHit) {
        return {
          blocked: true,
          reason: "failing_test_escalation_cap",
          fingerprint: `fail_cap:${this.failingTestEscalations}`,
          streak: this.failingTestEscalations,
          content: buildFailingTestBlockContent({
            reason: "failing_test_escalation_cap",
            streak: this.failingTestEscalations,
            command: normalizedCommand,
          }),
        };
      }
      if (
        this.blockedFailingCommand &&
        this.blockedFailingCommand === normalizedCommand
      ) {
        return {
          blocked: true,
          reason: "repeated_failing_command",
          fingerprint: `fail_cmd:${normalizedCommand}`,
          streak: Math.max(
            this.consecutiveSameFailingCommand,
            this.failingCommandHardBlockThreshold,
          ),
          content: buildFailingTestBlockContent({
            reason: "repeated_failing_command",
            streak: Math.max(
              this.consecutiveSameFailingCommand,
              this.failingCommandHardBlockThreshold,
            ),
            command: normalizedCommand,
          }),
        };
      }
      if (
        this.consecutiveSameFailingCommand >=
          this.failingCommandHardBlockThreshold &&
        this.lastFailingCommand === normalizedCommand &&
        this.editsSinceBashFailure === 0
      ) {
        this.blockedFailingCommand = normalizedCommand;
        return {
          blocked: true,
          reason: "repeated_failing_command",
          fingerprint: `fail_cmd:${normalizedCommand}`,
          streak: this.consecutiveSameFailingCommand,
          content: buildFailingTestBlockContent({
            reason: "repeated_failing_command",
            streak: this.consecutiveSameFailingCommand,
            command: normalizedCommand,
          }),
        };
      }
      if (
        this.blockedFailingSignature &&
        this.lastFailingSignature === this.blockedFailingSignature
      ) {
        // Block retries that would continue the same signature thrash.
        // Command may vary slightly; signature latch is the authority.
        return {
          blocked: true,
          reason: "repeated_failing_signature",
          fingerprint: `fail_sig:${this.blockedFailingSignature}`,
          streak: Math.max(
            this.consecutiveSameFailingSignature,
            this.failingSignatureHardBlockThreshold,
          ),
          content: buildFailingTestBlockContent({
            reason: "repeated_failing_signature",
            streak: Math.max(
              this.consecutiveSameFailingSignature,
              this.failingSignatureHardBlockThreshold,
            ),
            command: normalizedCommand,
          }),
        };
      }
      if (
        this.consecutiveSameFailingSignature >=
          this.failingSignatureHardBlockThreshold &&
        this.lastFailingSignature
      ) {
        this.blockedFailingSignature = this.lastFailingSignature;
        return {
          blocked: true,
          reason: "repeated_failing_signature",
          fingerprint: `fail_sig:${this.lastFailingSignature}`,
          streak: this.consecutiveSameFailingSignature,
          content: buildFailingTestBlockContent({
            reason: "repeated_failing_signature",
            streak: this.consecutiveSameFailingSignature,
            command: normalizedCommand,
          }),
        };
      }
    }

    // V27.1: never hard-block an official repo test under the zero-edit
    // exit-0 breaker while verification is still FAILING / unverified —
    // the canary false-green path was blocking `node --test test.ts`.
    const allowOfficialTestThrough =
      looksLikeVerificationCommand(command) && !this.lastVerificationPassed;

    // V24: zero-edit exit-0 spin — block once streak already hit hard threshold
    // (or the next call would push past it after a soft nudge).
    if (
      !allowOfficialTestThrough &&
      this.hasSourceEditObserved &&
      this.zeroEditExit0BashStreak >= this.zeroEditExit0HardThreshold
    ) {
      const nextStreak = this.zeroEditExit0BashStreak + 1;
      return {
        blocked: true,
        reason: "zero_edit_exit0_spin",
        fingerprint: `zero_edit_exit0:${this.zeroEditExit0BashStreak}`,
        streak: nextStreak,
        content: buildZeroEditExit0BlockContent(
          nextStreak,
          this.lastVerificationPassed,
        ),
      };
    }
    if (
      !allowOfficialTestThrough &&
      this.hasSourceEditObserved &&
      this.zeroEditSoftNudgeFired &&
      this.zeroEditExit0BashStreak + 1 >= this.zeroEditExit0HardThreshold
    ) {
      const nextStreak = this.zeroEditExit0BashStreak + 1;
      return {
        blocked: true,
        reason: "zero_edit_exit0_spin",
        fingerprint: `zero_edit_exit0:${nextStreak}`,
        streak: nextStreak,
        content: buildZeroEditExit0BlockContent(
          nextStreak,
          this.lastVerificationPassed,
        ),
      };
    }

    if (this.noEditProbePivotCount < 1) return null;
    if (this.noEditProbeStreak + 1 < this.noEditBashHardBlockThreshold) {
      return null;
    }
    // Only block when we have an active repetitive/soft-fail streak.
    if (this.noEditProbeStreak < this.repetitiveBashThreshold) return null;

    const fingerprint =
      this.lastNoEditProbeFingerprint ??
      fingerprintBashProbe({
        toolName: input.toolName,
        arguments: input.arguments,
        content: "",
      });
    const nextStreak = this.noEditProbeStreak + 1;
    return {
      blocked: true,
      reason: "repetitive_no_edit_probe",
      fingerprint,
      streak: nextStreak,
      content: buildNoEditProbeBlockContent(nextStreak),
    };
  }

  /**
   * Record an edit_file / write_file outcome (or a blocked duplicate).
   * Call after execution (or immediately after a hard-block).
   *
   * X3-A: on strike {@link editSliceStrike} of a repeating/no-op `(tool, path)`
   * edit, returns a soft file-slice warning to append to the tool result.
   * Hard-block remains the job of {@link maybeBlockEdit} at strike ≥ threshold.
   */
  observeEditResult(input: {
    toolName: string;
    arguments: Record<string, unknown>;
    ok: boolean;
    /** True when the tool reported no content change. */
    noOp?: boolean;
    content?: string;
    workspaceRoot?: string;
  }): DeadEndEditSliceWarning | null {
    if (!isEditTool(input.toolName)) return null;
    this.editsSinceBashFailure += 1;
    this.bashFailStreak = 0;
    this.lastBashFingerprint = null;
    // V20: intervening source mutation resets the no-edit probe spin.
    this.noEditProbeStreak = 0;
    this.softFailureStreak = 0;
    this.lastNoEditProbeFingerprint = null;
    this.noEditProbePivotCount = 0;
    this.lastNoEditPivotFingerprint = null;
    // V24: any source edit resets the zero-edit exit-0 bash streak.
    // V25: any source edit also clears the green verification latch.
    this.hasSourceEditObserved = true;
    this.zeroEditExit0BashStreak = 0;
    this.zeroEditSoftNudgeFired = false;
    this.zeroEditHardBlockFired = false;
    this.lastVerificationPassed = false;
    // X5-A: an intervening source edit clears command thrash + hard-block
    // latches, and grants one more test attempt against a sticky signature.
    this.consecutiveSameFailingCommand = 0;
    this.blockedFailingCommand = null;
    if (this.blockedFailingSignature) {
      this.blockedFailingSignature = null;
      this.consecutiveSameFailingSignature = Math.max(
        0,
        this.failingSignatureHardBlockThreshold - 1,
      );
    }

    const path = extractEditPath(input.arguments);
    const pKey = pathKey(input.toolName, path);
    const signature = normalizeEditSignature(input.toolName, input.arguments);
    const outcomeKey = !input.ok
      ? "fail"
      : input.noOp
        ? "noop"
        : "ok";
    const combined = `${signature}:${outcomeKey}`;

    if (
      this.lastEditSignature === signature &&
      (this.lastEditOutcomeKey === outcomeKey ||
        outcomeKey === "fail" ||
        outcomeKey === "noop" ||
        this.lastEditOutcomeKey === "fail" ||
        this.lastEditOutcomeKey === "noop")
    ) {
      this.editStreak += 1;
    } else if (this.lastEditSignature === signature) {
      this.editStreak += 1;
    } else {
      this.editStreak = 1;
    }
    this.lastEditSignature = signature;
    this.lastEditOutcomeKey = outcomeKey;
    // Keep combined for debugging callers.
    void combined;

    // X3-A path-keyed streak: consecutive no-op/fail on the same (tool, path),
    // even when arguments vary slightly between attempts.
    let sliceWarning: DeadEndEditSliceWarning | null = null;
    if (outcomeKey === "ok") {
      // Successful mutation clears path block + streak.
      if (pKey) this.blockedPathKeys.delete(pKey);
      this.lastPathKey = pKey;
      this.pathEditStreak = 0;
      this.lastPathOutcomeKey = "ok";
      return null;
    }

    if (pKey && this.lastPathKey === pKey) {
      this.pathEditStreak += 1;
    } else {
      this.pathEditStreak = 1;
      this.lastPathKey = pKey;
    }
    this.lastPathOutcomeKey = outcomeKey;

    if (
      pKey &&
      path &&
      this.pathEditStreak === this.editSliceStrike &&
      input.workspaceRoot
    ) {
      const snippet = snippetAroundTarget(
        input.workspaceRoot,
        path,
        input.arguments,
      );
      let diagnosticsBlock: string | undefined;
      if (isTsEditPath(path)) {
        try {
          const diags = collectInlineTsDiagnostics({
            workspaceRoot: input.workspaceRoot,
            filePath: path,
          });
          diagnosticsBlock = formatTsDiagnosticsBlock(diags);
        } catch {
          // ignore
        }
      }
      sliceWarning = {
        blocked: false,
        kind: "file_slice",
        streak: this.pathEditStreak,
        path,
        content: buildSliceWarningContent({
          streak: this.pathEditStreak,
          path,
          ...(snippet ? { snippet } : {}),
          ...(diagnosticsBlock ? { diagnosticsBlock } : {}),
        }),
      };
    }

    // Cap recorded streak — never allow conceptual streak > threshold.
    if (this.pathEditStreak > this.identicalEditThreshold) {
      this.pathEditStreak = this.identicalEditThreshold;
    }
    if (pKey && this.pathEditStreak >= this.identicalEditThreshold) {
      this.blockedPathKeys.add(pKey);
    }

    return sliceWarning;
  }

  /**
   * Observe a bash / run_shell result.
   *
   * V19: ≥3 consecutive identical *failing* probes with no intervening edits
   * → trailing user pivot.
   *
   * V20: ≥3 consecutive no-edit probes with repeated normalized output OR
   * soft-failure signals (exit 0 included) → trailing user pivot; a second
   * consecutive trigger at the hard-block threshold returns kind "hard_block"
   * (callers should also use {@link maybeBlockBash} pre-exec).
   *
   * V24 / V25: after any source edit, ALL consecutive exit-0 bash (command
   * string ignored) count toward `zeroEditExit0BashStreak`. Soft nudge at soft
   * threshold; hard-block at hard threshold. Messaging is green-gated:
   * conclude only when `lastVerificationPassed`; otherwise pivot/redesign.
   */
  observeBashResult(input: {
    toolName: string;
    arguments: Record<string, unknown>;
    ok: boolean;
    isError?: boolean;
    content: string;
    turn: number;
    /** When true, this observation came from a hard-blocked bash call. */
    blocked?: boolean;
  }): DeadEndBashPivot | null {
    if (!isBashTool(input.toolName)) return null;
    const command = extractBashCommand(input.arguments);
    const normalizedCommand = normalizeBashCommand(command);
    const probeLike = looksLikeTestOrProbe(command);
    const verificationCmd = looksLikeVerificationCommand(command);
    const softFail = hasSoftFailureSignal(input.content);
    const failed = input.isError === true || input.ok === false;

    // X5-A: count hard-block escalations for failing-test thrash.
    if (
      input.blocked &&
      (probeLike || verificationCmd) &&
      /failing test|failing-test|fail_cmd|fail_sig|fail_cap|Identical failing/i.test(
        input.content,
      )
    ) {
      this.noteFailingTestEscalation();
      return {
        kind: "hard_block",
        fingerprint: `fail_block:${normalizedCommand}`,
        streak: Math.max(
          this.consecutiveSameFailingCommand,
          this.consecutiveSameFailingSignature,
          1,
        ),
        userMessage: input.content,
        content: input.content,
      };
    }

    // V25: official test / typecheck commands latch green vs red.
    if (verificationCmd && !input.blocked) {
      if (failed || softFail) {
        this.lastVerificationPassed = false;
      } else if (input.ok) {
        this.lastVerificationPassed = true;
      }
    } else if (failed && softFail) {
      // Soft-fail probes (AssertionError / ok:false) also clear green.
      this.lastVerificationPassed = false;
    }

    // V24 zero-edit exit-0 tracker — command-string agnostic.
    const zeroEditPivot = this.observeZeroEditExit0Bash({
      ok: input.ok,
      failed,
      blocked: input.blocked === true,
      toolName: input.toolName,
      arguments: input.arguments,
    });

    // V20 no-edit probe tracker — applies to probe-like commands OR any bash
    // that emits soft-failure signals (covers ad-hoc debug scripts).
    let noEditPivot: DeadEndBashPivot | null = null;
    if (probeLike || softFail || input.blocked) {
      noEditPivot = this.observeNoEditProbe({
        toolName: input.toolName,
        arguments: input.arguments,
        content: input.content,
        softFail,
        blocked: input.blocked === true,
      });
    } else if (input.ok) {
      // Non-probe success breaks soft-fail linkage without wiping V19 fail streak
      // handling below.
      this.noEditProbeStreak = 0;
      this.softFailureStreak = 0;
      this.lastNoEditProbeFingerprint = null;
    }

    // Prefer V24 hard-block / soft-nudge when it fires (command-agnostic).
    if (zeroEditPivot) {
      // V19 path still updates fail streaks below when relevant; return V24 first.
      if (!probeLike || !failed) {
        if (input.ok && !softFail) {
          this.bashFailStreak = 0;
          this.lastBashFingerprint = null;
          this.resetFailingTestThrashOnSuccess();
        }
        return zeroEditPivot;
      }
    }

    // V19 path: explicit failing probes only.
    if (!probeLike && !verificationCmd) {
      if (input.ok && !softFail) {
        this.bashFailStreak = 0;
        this.lastBashFingerprint = null;
        this.resetFailingTestThrashOnSuccess();
      }
      return zeroEditPivot ?? noEditPivot;
    }

    if (!failed) {
      this.bashFailStreak = 0;
      this.lastBashFingerprint = null;
      this.resetFailingTestThrashOnSuccess();
      return zeroEditPivot ?? noEditPivot;
    }

    // X5-A: update (normalizedCommand, failingTestSignature) thrash state and
    // latch hard-blocks for the *next* retry via maybeBlockBash (do not change
    // this observation's return into a hard_block — that would steal the V19
    // pivot cadence on the threshold strike itself).
    this.observeFailingTestThrash({
      normalizedCommand,
      content: input.content,
    });
    if (
      this.consecutiveSameFailingCommand >=
        this.failingCommandHardBlockThreshold &&
      this.editsSinceBashFailure === 0
    ) {
      this.blockedFailingCommand = normalizedCommand;
    }
    if (
      this.consecutiveSameFailingSignature >=
      this.failingSignatureHardBlockThreshold
    ) {
      this.blockedFailingSignature = this.lastFailingSignature;
    }

    const observation: ToolCallObservation = {
      turn: input.turn,
      toolName: input.toolName,
      arguments: input.arguments,
      ok: false,
      isError: true,
      content: input.content,
    };
    const fingerprint = fingerprintToolObservation(observation);

    if (
      this.lastBashFingerprint === fingerprint &&
      this.editsSinceBashFailure === 0
    ) {
      this.bashFailStreak += 1;
    } else {
      this.lastBashFingerprint = fingerprint;
      this.bashFailStreak = 1;
      this.editsSinceBashFailure = 0;
    }

    if (this.bashFailStreak < this.repetitiveBashThreshold) {
      return zeroEditPivot ?? noEditPivot;
    }
    if (this.lastBashPivotFingerprint === fingerprint) {
      return zeroEditPivot ?? noEditPivot;
    }

    this.lastBashPivotFingerprint = fingerprint;
    this.noteFailingTestEscalation();
    const v19Pivot: DeadEndBashPivot = {
      kind: "pivot",
      fingerprint,
      streak: this.bashFailStreak,
      userMessage: [
        `Dead-end circuit breaker: ${this.bashFailStreak} consecutive identical failing bash probes with no file edits.`,
        "Stop re-running the same failing command. Rethink the hypothesis, inspect the failing output, or roll back to the last clean git state (`git checkout -- .` / `git status`) and try a different fix before probing again.",
      ].join(" "),
    };
    // Explicit non-zero failures keep the V19 pivot copy; V20 messaging is for
    // exit-0 / soft-fail no-edit spins (when noEditPivot fired without failed).
    return v19Pivot;
  }

  private observeFailingTestThrash(input: {
    normalizedCommand: string;
    content: string;
  }): void {
    const signature = fingerprintTestFailureOutput(input.content);

    if (
      this.lastFailingCommand === input.normalizedCommand &&
      this.editsSinceBashFailure === 0
    ) {
      this.consecutiveSameFailingCommand += 1;
    } else {
      this.lastFailingCommand = input.normalizedCommand;
      this.consecutiveSameFailingCommand = 1;
    }

    if (this.lastFailingSignature === signature) {
      this.consecutiveSameFailingSignature += 1;
    } else {
      this.lastFailingSignature = signature;
      this.consecutiveSameFailingSignature = 1;
      // New signature unlocks a previously blocked signature latch.
      this.blockedFailingSignature = null;
    }
  }

  private resetFailingTestThrashOnSuccess(): void {
    this.lastFailingCommand = null;
    this.consecutiveSameFailingCommand = 0;
    this.lastFailingSignature = null;
    this.consecutiveSameFailingSignature = 0;
    this.blockedFailingCommand = null;
    this.blockedFailingSignature = null;
  }

  private noteFailingTestEscalation(): void {
    this.failingTestEscalations += 1;
    if (this.failingTestEscalations >= this.maxFailingTestEscalations) {
      this.failingTestEscalationCapHit = true;
    }
  }

  /**
   * V24: track consecutive exit-0 bash with no intervening source edits.
   * Ignores command-string variation so post-green verification loops cannot
   * burn turns by slightly rewriting `bash` probes.
   */
  private observeZeroEditExit0Bash(input: {
    ok: boolean;
    failed: boolean;
    blocked: boolean;
    toolName: string;
    arguments: Record<string, unknown>;
  }): DeadEndBashPivot | null {
    if (!this.hasSourceEditObserved) return null;

    if (input.blocked) {
      // Hard-blocked call: keep streak at/above hard threshold; surface once.
      if (this.zeroEditHardBlockFired) return null;
      this.zeroEditHardBlockFired = true;
      const streak = Math.max(
        this.zeroEditExit0BashStreak,
        this.zeroEditExit0HardThreshold,
      );
      this.zeroEditExit0BashStreak = streak;
      const green = this.lastVerificationPassed;
      return {
        kind: "hard_block",
        fingerprint: `zero_edit_exit0:${streak}`,
        streak,
        userMessage: buildZeroEditExit0SoftNudge(streak, green),
        content: buildZeroEditExit0BlockContent(streak, green),
      };
    }

    if (input.failed || !input.ok) {
      this.zeroEditExit0BashStreak = 0;
      this.zeroEditSoftNudgeFired = false;
      this.zeroEditHardBlockFired = false;
      return null;
    }

    // Exit-0 success — command string ignored.
    this.zeroEditExit0BashStreak += 1;
    const streak = this.zeroEditExit0BashStreak;
    const green = this.lastVerificationPassed;

    if (streak >= this.zeroEditExit0HardThreshold) {
      if (this.zeroEditHardBlockFired) return null;
      this.zeroEditHardBlockFired = true;
      return {
        kind: "hard_block",
        fingerprint: `zero_edit_exit0:${streak}`,
        streak,
        userMessage: buildZeroEditExit0SoftNudge(streak, green),
        content: buildZeroEditExit0BlockContent(streak, green),
      };
    }

    if (
      streak === this.zeroEditExit0SoftThreshold &&
      !this.zeroEditSoftNudgeFired
    ) {
      this.zeroEditSoftNudgeFired = true;
      return {
        kind: "soft_nudge",
        fingerprint: `zero_edit_exit0:${streak}`,
        streak,
        userMessage: buildZeroEditExit0SoftNudge(streak, green),
      };
    }

    return null;
  }

  /**
   * V25: DiffVerifier / official workspace tests passed — latch green so the
   * zero-edit bash guard may emit "conclude" (not pivot/redesign).
   */
  observeVerificationPassed(): void {
    this.lastVerificationPassed = true;
  }

  /**
   * V25: DiffVerifier / official workspace tests failed — clear green.
   */
  observeVerificationFailed(): void {
    this.lastVerificationPassed = false;
  }

  private observeNoEditProbe(input: {
    toolName: string;
    arguments: Record<string, unknown>;
    content: string;
    softFail: boolean;
    blocked: boolean;
  }): DeadEndBashPivot | null {
    const fingerprint = fingerprintBashProbe({
      toolName: input.toolName,
      arguments: input.arguments,
      content: input.content,
    });

    const sameFingerprint =
      this.lastNoEditProbeFingerprint !== null &&
      this.lastNoEditProbeFingerprint === fingerprint;

    // Consecutive no-edit probe counter:
    // - identical/near-identical output continues the repetition streak
    // - soft-failure signals continue a soft-fail streak (even if output differs)
    // - otherwise reset
    if (sameFingerprint) {
      this.noEditProbeStreak += 1;
    } else if (input.softFail || input.blocked) {
      // Soft-fail chain: count consecutive soft failures across probes.
      this.noEditProbeStreak =
        this.softFailureStreak > 0 || this.noEditProbeStreak > 0
          ? this.noEditProbeStreak + 1
          : 1;
    } else {
      this.noEditProbeStreak = 1;
    }

    if (input.softFail || input.blocked) {
      this.softFailureStreak += 1;
    } else if (!sameFingerprint) {
      this.softFailureStreak = 0;
    } else {
      // Identical output without soft-fail keywords still counts as spin.
      this.softFailureStreak = 0;
    }

    this.lastNoEditProbeFingerprint = fingerprint;

    const triggerStreak = Math.max(
      sameFingerprint || input.blocked ? this.noEditProbeStreak : 0,
      this.softFailureStreak,
    );
    const shouldTrigger =
      input.blocked || triggerStreak >= this.repetitiveBashThreshold;
    if (!shouldTrigger) return null;

    const streak = Math.max(this.noEditProbeStreak, this.softFailureStreak, 1);

    // Hard-block after a prior pivot once the hard threshold is reached.
    if (
      input.blocked ||
      (this.noEditProbePivotCount >= 1 &&
        streak >= this.noEditBashHardBlockThreshold)
    ) {
      this.noEditProbePivotCount += 1;
      return {
        kind: "hard_block",
        fingerprint,
        streak,
        userMessage: buildNoEditProbePivotMessage(streak),
        content: buildNoEditProbeBlockContent(streak),
      };
    }

    // Already pivoted once for this no-edit spin — wait for hard-block gate.
    if (this.noEditProbePivotCount >= 1) {
      return null;
    }

    // Deduplicate pivot for the same fingerprint.
    if (this.lastNoEditPivotFingerprint === fingerprint) {
      return null;
    }

    this.lastNoEditPivotFingerprint = fingerprint;
    this.noEditProbePivotCount += 1;
    return {
      kind: "pivot",
      fingerprint,
      streak,
      userMessage: buildNoEditProbePivotMessage(streak),
    };
  }

  /** Test helpers */
  getEditStreak(): number {
    return this.editStreak;
  }

  /** X3-A: consecutive no-op/fail streak for the current (tool, path). */
  getPathEditStreak(): number {
    return this.pathEditStreak;
  }

  /** X3-A: whether `(tool, path)` is currently hard-blocked. */
  isPathBlocked(toolName: string, path: string): boolean {
    const key = pathKey(toolName, path);
    return key ? this.blockedPathKeys.has(key) : false;
  }

  getBashFailStreak(): number {
    return this.bashFailStreak;
  }

  getNoEditProbeStreak(): number {
    return this.noEditProbeStreak;
  }

  getNoEditProbePivotCount(): number {
    return this.noEditProbePivotCount;
  }

  /** V24: consecutive zero-edit exit-0 bash streak. */
  getZeroEditExit0BashStreak(): number {
    return this.zeroEditExit0BashStreak;
  }

  /** V24: whether any source edit has been observed this run. */
  hasObservedSourceEdit(): boolean {
    return this.hasSourceEditObserved;
  }

  /** V25: whether the last verification/test signal is green. */
  getLastVerificationPassed(): boolean {
    return this.lastVerificationPassed;
  }

  /** X5-A: consecutive identical failing commands with no intervening edit. */
  getConsecutiveSameFailingCommand(): number {
    return this.consecutiveSameFailingCommand;
  }

  /** X5-A: consecutive identical failing-test signatures. */
  getConsecutiveSameFailingSignature(): number {
    return this.consecutiveSameFailingSignature;
  }

  /** X5-A: failing-test thrash escalations this run. */
  getFailingTestEscalations(): number {
    return this.failingTestEscalations;
  }

  /** X5-A: whether the per-run escalation cap latched. */
  isFailingTestEscalationCapHit(): boolean {
    return this.failingTestEscalationCapHit;
  }
}

export function createDeadEndCircuitBreaker(
  options?: DeadEndCircuitBreakerOptions,
): DeadEndCircuitBreaker {
  return new DeadEndCircuitBreaker(options);
}
