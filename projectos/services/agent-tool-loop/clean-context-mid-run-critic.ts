/**
 * X7-A — Clean-Context Mid-Run Root-Cause Critic.
 *
 * When the loop is trapped by cognitive anchoring inside a polluted 20+ turn
 * context (oscillation / dead-end breaker pressure), issue ONE independent
 * clean-context LLM call that sees ZERO bloated conversation history.
 *
 * Triggers AT MOST ONCE per run when:
 *   (oscillationBlocks >= 2 OR deadEndBreakerTriggers >= 3)
 *   AND currentTurn >= 12
 *   AND tests are still failing
 *
 * Injects the critic's ≤180-token diagnosis as a `[CLEAN_CONTEXT_CRITIC]`
 * trailing user message — system prefix stays byte-identical.
 */

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import type { AgentLoopMessage, AgentToolLoopModel } from "./types.js";
import { extractSharpestFailingAssertion } from "./mid-run-diagnostic-pivot.js";

export const CLEAN_CONTEXT_CRITIC_MARKER = "[CLEAN_CONTEXT_CRITIC]";
export const CLEAN_CONTEXT_CRITIC_TURN_FLOOR = 12;
export const CLEAN_CONTEXT_CRITIC_OSCILLATION_THRESHOLD = 2;
export const CLEAN_CONTEXT_CRITIC_BREAKER_THRESHOLD = 3;
export const CLEAN_CONTEXT_CRITIC_MAX_ASSERTION_CHARS = 600;
export const CLEAN_CONTEXT_CRITIC_MAX_SOURCE_LINES = 80;
export const CLEAN_CONTEXT_CRITIC_MAX_DIAGNOSIS_TOKENS = 180;
export const CLEAN_CONTEXT_CRITIC_MAX_OUTPUT_TOKENS = 220;
export const CLEAN_CONTEXT_CRITIC_TIMEOUT_MS = 12_000;

export const CLEAN_CONTEXT_CRITIC_SYSTEM_PROMPT = [
  "You are an independent root-cause critic for a coding agent.",
  "You receive ONLY: (1) the failing test assertion, (2) a short source slice,",
  "(3) a 3-line Anti-Pattern note of what already failed.",
  "You have NO access to the agent's prior conversation — do not invent it.",
  "Identify the single wrong assumption or missing invariant causing this test failure.",
  "Reply with ≤4 concise bullet lines. No preamble, no markdown fences.",
].join("\n");

/** X8-A hang-escalation system prompt (still clean-context / no history). */
export const CLEAN_CONTEXT_HANG_CRITIC_SYSTEM_PROMPT = [
  "You are an independent deadlock/concurrency root-cause critic for a coding agent.",
  "You receive ONLY: (1) the hung test/build command + timeout excerpt,",
  "(2) a short source slice of modified files, (3) a 3-line Anti-Pattern note.",
  "You have NO access to the agent's prior conversation — do not invent it.",
  "Identify the single deadlock, missing unlock, await-order, or shared-state bug.",
  "Reply with ≤4 concise bullet lines. No preamble, no markdown fences.",
].join("\n");

export interface CleanContextMidRunCriticState {
  /** How many critic injections landed this run (hard-capped at 1). */
  triggers: number;
  /** True once we attempted the critic (even if the LLM call failed). */
  used: boolean;
}

export function createCleanContextMidRunCriticState(): CleanContextMidRunCriticState {
  return { triggers: 0, used: false };
}

export function shouldRunCleanContextMidRunCritic(input: {
  state: CleanContextMidRunCriticState;
  turn: number;
  oscillationBlocks: number;
  deadEndBreakerTriggers: number;
  testsFailing: boolean;
  /** Override turn floor (default 12). */
  turnFloor?: number;
  /** Override oscillationBlocks threshold (default 2). */
  oscillationThreshold?: number;
  /** Override deadEndBreakerTriggers threshold (default 3). */
  breakerThreshold?: number;
}): boolean {
  if (input.state.used || input.state.triggers >= 1) return false;
  if (!input.testsFailing) return false;
  const turnFloor = input.turnFloor ?? CLEAN_CONTEXT_CRITIC_TURN_FLOOR;
  const oscThreshold =
    input.oscillationThreshold ?? CLEAN_CONTEXT_CRITIC_OSCILLATION_THRESHOLD;
  const breakerThreshold =
    input.breakerThreshold ?? CLEAN_CONTEXT_CRITIC_BREAKER_THRESHOLD;
  if (input.turn < turnFloor) return false;
  const pressure =
    input.oscillationBlocks >= oscThreshold ||
    input.deadEndBreakerTriggers >= breakerThreshold;
  return pressure;
}

export interface CleanContextMidRunCriticHangContext {
  /** Hung test/build command that was killed. */
  hungCommand: string;
  /** Stderr / timeout excerpt from the hang. */
  hangExcerpt: string;
  /** Currently modified source files (workspace-relative). */
  modifiedFiles: readonly string[];
}

export interface CleanContextMidRunCriticInput {
  failingAssertionOutput: string;
  sourceFilePath: string;
  sourceSlice: string;
  antiPatterns: readonly string[];
  signal?: AbortSignal;
  /**
   * X8-A: optional hang-to-critic escalation context. When set, the critic
   * focuses on deadlock / concurrency root cause from the hang kill + probe
   * spin (still ZERO bloated conversation history).
   */
  hangContext?: CleanContextMidRunCriticHangContext;
}

export interface CleanContextMidRunCriticResult {
  diagnosisText: string;
  used: boolean;
  durationMs: number;
  rawOutput?: string;
  skipped?: boolean;
  skipReason?: string;
  /** Exact messages sent to the critic model (for tests — never main history). */
  criticMessages?: AgentLoopMessage[];
}

export type CleanContextMidRunCriticFn = (
  input: CleanContextMidRunCriticInput,
) => Promise<CleanContextMidRunCriticResult> | CleanContextMidRunCriticResult;

export interface CleanContextMidRunCriticDeps {
  model?: AgentToolLoopModel;
  critic?: CleanContextMidRunCriticFn;
  timeoutMs?: number;
  maxOutputTokens?: number;
}

function truncateChars(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(0, maxChars - 1))}…`;
}

function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

function truncateToTokens(text: string, maxTokens: number): string {
  const cap = Math.max(1, Math.floor(maxTokens));
  if (estimateTokens(text) <= cap) return text;
  return truncateChars(text, cap * 4);
}

export function buildAntiPatternNote(
  tried: readonly string[],
): string[] {
  const lines = tried
    .map((t) => t.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .slice(0, 3);
  while (lines.length < 3) {
    lines.push(
      lines.length === 0
        ? "Repeated local micro-edits without checking the failing invariant."
        : lines.length === 1
          ? "Re-ran the same failing assertion without a new hypothesis."
          : "Assumed the first plausible filter/timeout semantics were correct.",
    );
  }
  return lines.slice(0, 3);
}

/**
 * Read ≤80 lines around the middle of the file (or a hinted line).
 */
export function readFailingSourceSlice(input: {
  workspaceRoot: string;
  relativePath: string;
  maxLines?: number;
  centerLine?: number;
}): { path: string; slice: string } {
  const maxLines = input.maxLines ?? CLEAN_CONTEXT_CRITIC_MAX_SOURCE_LINES;
  const rel = input.relativePath
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.\//u, "");
  if (!rel) return { path: "", slice: "(no source path)" };
  const abs = resolve(join(input.workspaceRoot, rel));
  const root = resolve(input.workspaceRoot);
  if (!abs.startsWith(root) || !existsSync(abs)) {
    return { path: rel, slice: `(missing file: ${rel})` };
  }
  try {
    const raw = readFileSync(abs, "utf8");
    const lines = raw.replace(/\r\n/g, "\n").split("\n");
    if (lines.length <= maxLines) {
      return { path: rel, slice: lines.join("\n") };
    }
    const center =
      typeof input.centerLine === "number" && Number.isFinite(input.centerLine)
        ? Math.max(1, Math.floor(input.centerLine))
        : Math.ceil(lines.length / 2);
    const half = Math.floor(maxLines / 2);
    let start = Math.max(0, center - half - 1);
    let end = Math.min(lines.length, start + maxLines);
    start = Math.max(0, end - maxLines);
    const numbered = lines.slice(start, end).map((line, i) => {
      const n = String(start + i + 1).padStart(4, " ");
      return `${n}| ${line}`;
    });
    return { path: rel, slice: numbered.join("\n") };
  } catch {
    return { path: rel, slice: `(unreadable: ${rel})` };
  }
}

export function buildCleanContextCriticMessages(
  input: CleanContextMidRunCriticInput,
): AgentLoopMessage[] {
  const anti = buildAntiPatternNote(input.antiPatterns);
  const source = truncateChars(
    input.sourceSlice || "(empty source slice)",
    CLEAN_CONTEXT_CRITIC_MAX_SOURCE_LINES * 120,
  );

  if (input.hangContext) {
    const hangCmd = truncateChars(
      input.hangContext.hungCommand.trim() || "(unknown command)",
      400,
    );
    const hangExcerpt = truncateChars(
      input.hangContext.hangExcerpt.trim() ||
        input.failingAssertionOutput.trim() ||
        "(no hang excerpt)",
      CLEAN_CONTEXT_CRITIC_MAX_ASSERTION_CHARS,
    );
    const modified =
      input.hangContext.modifiedFiles.length > 0
        ? input.hangContext.modifiedFiles.slice(0, 8).join(", ")
        : input.sourceFilePath || "(none recorded)";
    const user = [
      "Hung test/build command:",
      hangCmd,
      "",
      "Hang / timeout excerpt:",
      hangExcerpt,
      "",
      `Modified source files: ${modified}`,
      `Primary source slice (${input.sourceFilePath || "unknown"}):`,
      source,
      "",
      "Anti-Pattern note (already tried & failed):",
      `1. ${anti[0]}`,
      `2. ${anti[1]}`,
      `3. ${anti[2]}`,
      "",
      "Identify the single deadlock/concurrency root cause in ≤4 concise bullet lines. Stop probe-spinning — edit source next.",
    ].join("\n");
    return [
      { role: "system", content: CLEAN_CONTEXT_HANG_CRITIC_SYSTEM_PROMPT },
      { role: "user", content: user },
    ];
  }

  const assertion = truncateChars(
    extractSharpestFailingAssertion(input.failingAssertionOutput) ||
      input.failingAssertionOutput.trim() ||
      "(no assertion captured)",
    CLEAN_CONTEXT_CRITIC_MAX_ASSERTION_CHARS,
  );
  const user = [
    "Failing test assertion output:",
    assertion,
    "",
    `Failing source file (${input.sourceFilePath || "unknown"}):`,
    source,
    "",
    "Anti-Pattern note (already tried & failed):",
    `1. ${anti[0]}`,
    `2. ${anti[1]}`,
    `3. ${anti[2]}`,
    "",
    "Identify the single wrong assumption or missing invariant causing this test failure in ≤4 concise bullet lines.",
  ].join("\n");

  return [
    { role: "system", content: CLEAN_CONTEXT_CRITIC_SYSTEM_PROMPT },
    { role: "user", content: user },
  ];
}

function formatCriticDiagnosis(raw: string): string {
  const lines = raw
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.replace(/^[\s>*•\-]+/, "").trim())
    .filter((l) => l.length > 0 && !/^```/.test(l))
    .slice(0, 4);
  if (lines.length === 0) return "";
  const body = lines.map((l) => `- ${l}`).join("\n");
  const msg = `${CLEAN_CONTEXT_CRITIC_MARKER} Clean-context root-cause diagnosis (zero prior turns):\n${body}\nAct on this invariant — do not re-anchor on the failed assumption.`;
  return truncateToTokens(msg, CLEAN_CONTEXT_CRITIC_MAX_DIAGNOSIS_TOKENS);
}

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<T> {
  if (timeoutMs <= 0 && !signal) return promise;
  return new Promise<T>((resolvePromise, reject) => {
    let settled = false;
    const finish = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      fn();
    };
    const onAbort = (): void => {
      finish(() => reject(new Error("clean_context_critic_aborted")));
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        finish(() => reject(new Error("clean_context_critic_timeout")));
      }, timeoutMs);
    }
    if (signal) {
      if (signal.aborted) {
        if (timer) clearTimeout(timer);
        onAbort();
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });
    }
    promise.then(
      (value) => {
        if (timer) clearTimeout(timer);
        if (signal) signal.removeEventListener("abort", onAbort);
        finish(() => resolvePromise(value));
      },
      (err: unknown) => {
        if (timer) clearTimeout(timer);
        if (signal) signal.removeEventListener("abort", onAbort);
        finish(() => reject(err));
      },
    );
  });
}

/**
 * Run the 1-shot clean-context mid-run critic. Never throws.
 * Passes ZERO main-loop conversation history to the model.
 */
export async function runCleanContextMidRunCritic(
  input: CleanContextMidRunCriticInput,
  deps: CleanContextMidRunCriticDeps = {},
): Promise<CleanContextMidRunCriticResult> {
  const started = Date.now();
  const criticMessages = buildCleanContextCriticMessages(input);
  const timeoutMs = deps.timeoutMs ?? CLEAN_CONTEXT_CRITIC_TIMEOUT_MS;

  try {
    if (deps.critic) {
      const result = await withTimeout(
        Promise.resolve(deps.critic(input)),
        timeoutMs,
        input.signal,
      );
      return {
        ...result,
        criticMessages,
        durationMs: result.durationMs ?? Date.now() - started,
      };
    }
    if (!deps.model) {
      return {
        diagnosisText: "",
        used: false,
        skipped: true,
        skipReason: "no_model",
        criticMessages,
        durationMs: Date.now() - started,
      };
    }

    const systemPrompt =
      criticMessages.find((m) => m.role === "system")?.content ??
      (input.hangContext
        ? CLEAN_CONTEXT_HANG_CRITIC_SYSTEM_PROMPT
        : CLEAN_CONTEXT_CRITIC_SYSTEM_PROMPT);
    const response = await withTimeout(
      deps.model.completeTurn({
        turn: 1,
        systemPrompt,
        userPrompt: criticMessages.find((m) => m.role === "user")?.content ?? "",
        messages: criticMessages,
        tools: [],
        maxOutputTokens:
          deps.maxOutputTokens ?? CLEAN_CONTEXT_CRITIC_MAX_OUTPUT_TOKENS,
        phase: "verifier",
        ...(input.signal ? { signal: input.signal } : {}),
      }),
      timeoutMs,
      input.signal,
    );

    const rawOutput = (response.output ?? "").slice(0, 2_000);
    const diagnosisText = formatCriticDiagnosis(rawOutput);
    if (!diagnosisText) {
      return {
        diagnosisText: "",
        used: false,
        skipped: true,
        skipReason: "empty_or_unparseable",
        rawOutput,
        criticMessages,
        durationMs: Date.now() - started,
      };
    }
    return {
      diagnosisText,
      used: true,
      rawOutput,
      criticMessages,
      durationMs: Date.now() - started,
    };
  } catch (err) {
    const reason =
      err instanceof Error && err.message.includes("timeout")
        ? "timeout"
        : err instanceof Error && err.message.includes("aborted")
          ? "aborted"
          : "error";
    return {
      diagnosisText: "",
      used: false,
      skipped: true,
      skipReason: reason,
      criticMessages,
      durationMs: Date.now() - started,
    };
  }
}

/**
 * Mark state + return injection text when the critic produced usable output.
 */
export function commitCleanContextCriticInjection(input: {
  state: CleanContextMidRunCriticState;
  result: CleanContextMidRunCriticResult;
}): string | null {
  input.state.used = true;
  if (!input.result.used || !input.result.diagnosisText.trim()) {
    return null;
  }
  input.state.triggers += 1;
  return input.result.diagnosisText.trim();
}
