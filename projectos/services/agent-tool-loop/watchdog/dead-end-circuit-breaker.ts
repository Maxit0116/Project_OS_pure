/**
 * Path C V19 — Dead-End Circuit Breaker.
 *
 * Stops two live DeepSeek failure modes:
 * 1. Identical / no-op `edit_file` death spirals (≥2 consecutive identical
 *    target+args or no-op/same-failure) — hard-blocks the duplicate call and
 *    returns a concise error with a file snippet + any active TS diagnostics.
 * 2. Repetitive failing `bash` test/probe runs (≥3 consecutive identical /
 *    near-identical failures with no intervening file edits) — injects a
 *    trailing **user** pivot nudge (never mid-run `system`, so the KV-cache
 *    prefix stays byte-identical).
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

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

const DEFAULT_IDENTICAL_EDIT_THRESHOLD = 2;
const DEFAULT_REPETITIVE_BASH_THRESHOLD = 3;
const SNIPPET_RADIUS = 4;
const MAX_SNIPPET_CHARS = 1_200;

export interface DeadEndCircuitBreakerOptions {
  /** Consecutive identical edit signatures before hard-block (default 2). */
  identicalEditThreshold?: number;
  /** Consecutive identical failing bash probes before pivot nudge (default 3). */
  repetitiveBashThreshold?: number;
}

export type DeadEndEditBlockReason =
  | "identical_arguments"
  | "identical_no_op"
  | "identical_failure";

export interface DeadEndEditBlock {
  blocked: true;
  reason: DeadEndEditBlockReason;
  fingerprint: string;
  streak: number;
  /** Tool result content for the model (includes snippet + diagnostics). */
  content: string;
  path?: string;
}

export interface DeadEndBashPivot {
  kind: "pivot";
  fingerprint: string;
  streak: number;
  /** Trailing user-message text (KV-cache prefix untouched). */
  userMessage: string;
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
    /\bnode\b/.test(c) && /--test\b/.test(c) ||
    /\b(vitest|jest|pytest|mocha|tap)\b/.test(c) ||
    /\bcurl\b/.test(c) ||
    /\bwget\b/.test(c) ||
    /\bfetch\b/.test(c) ||
    /\/(health|sse|drain|api)\b/.test(c) ||
    /\btsc\b/.test(c) ||
    /\bnode\s+--check\b/.test(c)
  );
}

function extractBashCommand(args: Record<string, unknown>): string {
  if (typeof args.command === "string") return args.command;
  if (Array.isArray(args.args)) {
    return [args.command, ...args.args].filter(Boolean).join(" ");
  }
  return stableStringify(args);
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
  if (center < 0) center = Math.min(20, Math.floor(lines.length / 2));
  const start = Math.max(0, center - SNIPPET_RADIUS);
  const end = Math.min(lines.length, center + SNIPPET_RADIUS + 1);
  const body = lines
    .slice(start, end)
    .map((line, idx) => `${String(start + idx + 1).padStart(4, " ")}| ${line}`)
    .join("\n");
  const clipped =
    body.length > MAX_SNIPPET_CHARS
      ? `${body.slice(0, MAX_SNIPPET_CHARS)}\n…[truncated]`
      : body;
  return `Current file snippet (${relativePath}):\n${clipped}`;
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
        : "identical edit_file failure";
  const lines = [
    `Dead-end circuit breaker: blocked duplicate ${reasonLabel} ` +
      `(streak=${input.streak}).`,
    input.path ? `Target: ${input.path}` : undefined,
    "Do NOT re-issue the same edit. Inspect the actual lines below, form a " +
      "new hypothesis, or revert with `git checkout -- <file>` and try a different fix.",
    input.diagnosticsBlock,
    input.snippet,
  ].filter(Boolean);
  return lines.join("\n\n");
}

/**
 * Stateful V19 dead-end detector for coding agent loops.
 */
export class DeadEndCircuitBreaker {
  private readonly identicalEditThreshold: number;
  private readonly repetitiveBashThreshold: number;

  private lastEditSignature: string | null = null;
  private lastEditOutcomeKey: string | null = null;
  private editStreak = 0;

  private lastBashFingerprint: string | null = null;
  private bashFailStreak = 0;
  private editsSinceBashFailure = 0;
  private lastBashPivotFingerprint: string | null = null;

  constructor(options: DeadEndCircuitBreakerOptions = {}) {
    this.identicalEditThreshold =
      options.identicalEditThreshold ?? DEFAULT_IDENTICAL_EDIT_THRESHOLD;
    this.repetitiveBashThreshold =
      options.repetitiveBashThreshold ?? DEFAULT_REPETITIVE_BASH_THRESHOLD;
  }

  /**
   * Pre-execution gate for edit_file / write_file. Returns a hard-block when
   * the normalized target+args match the previous edit (≥ threshold).
   */
  maybeBlockEdit(input: {
    toolName: string;
    arguments: Record<string, unknown>;
    workspaceRoot: string;
  }): DeadEndEditBlock | null {
    if (!isEditTool(input.toolName)) return null;
    const signature = normalizeEditSignature(input.toolName, input.arguments);
    if (this.lastEditSignature !== signature) {
      // Different edit — allow; streak resets after observation.
      return null;
    }
    // Same signature as last call. Streak already counts the prior execution;
    // blocking starts when the *next* identical call would push past threshold.
    const nextStreak = this.editStreak + 1;
    if (nextStreak < this.identicalEditThreshold) return null;

    const path = extractEditPath(input.arguments);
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
    const reason: DeadEndEditBlockReason =
      this.lastEditOutcomeKey === "noop"
        ? "identical_no_op"
        : this.lastEditOutcomeKey === "fail"
          ? "identical_failure"
          : "identical_arguments";
    return {
      blocked: true,
      reason,
      fingerprint: signature,
      streak: nextStreak,
      content: buildBlockContent({
        reason,
        streak: nextStreak,
        ...(path ? { path } : {}),
        ...(snippet ? { snippet } : {}),
        ...(diagnosticsBlock ? { diagnosticsBlock } : {}),
      }),
      ...(path ? { path } : {}),
    };
  }

  /**
   * Record an edit_file / write_file outcome (or a blocked duplicate).
   * Call after execution (or immediately after a hard-block).
   */
  observeEditResult(input: {
    toolName: string;
    arguments: Record<string, unknown>;
    ok: boolean;
    /** True when the tool reported no content change. */
    noOp?: boolean;
    content?: string;
  }): void {
    if (!isEditTool(input.toolName)) return;
    this.editsSinceBashFailure += 1;
    this.bashFailStreak = 0;
    this.lastBashFingerprint = null;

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
  }

  /**
   * Observe a bash / run_shell result. When ≥3 consecutive identical failing
   * probes occur with no intervening edits, returns a trailing user pivot.
   */
  observeBashResult(input: {
    toolName: string;
    arguments: Record<string, unknown>;
    ok: boolean;
    isError?: boolean;
    content: string;
    turn: number;
  }): DeadEndBashPivot | null {
    if (!isBashTool(input.toolName)) return null;
    const command = extractBashCommand(input.arguments);
    if (!looksLikeTestOrProbe(command)) {
      // Non-probe bash still breaks the edit streak linkage for bash fails.
      if (input.ok) {
        this.bashFailStreak = 0;
        this.lastBashFingerprint = null;
      }
      return null;
    }

    const failed = input.isError === true || input.ok === false;
    if (!failed) {
      this.bashFailStreak = 0;
      this.lastBashFingerprint = null;
      return null;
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

    if (this.bashFailStreak < this.repetitiveBashThreshold) return null;
    if (this.lastBashPivotFingerprint === fingerprint) return null;

    this.lastBashPivotFingerprint = fingerprint;
    return {
      kind: "pivot",
      fingerprint,
      streak: this.bashFailStreak,
      userMessage: [
        `Dead-end circuit breaker: ${this.bashFailStreak} consecutive identical failing bash probes with no file edits.`,
        "Stop re-running the same failing command. Rethink the hypothesis, inspect the failing output, or roll back to the last clean git state (`git checkout -- .` / `git status`) and try a different fix before probing again.",
      ].join(" "),
    };
  }

  /** Test helpers */
  getEditStreak(): number {
    return this.editStreak;
  }

  getBashFailStreak(): number {
    return this.bashFailStreak;
  }
}

export function createDeadEndCircuitBreaker(
  options?: DeadEndCircuitBreakerOptions,
): DeadEndCircuitBreaker {
  return new DeadEndCircuitBreaker(options);
}
