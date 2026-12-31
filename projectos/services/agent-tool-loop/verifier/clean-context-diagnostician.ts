/**
 * V28 Track B — Clean-Context Architectural Diagnostician on Dead-End Rollback.
 * V29 Track B — `buildPostRollbackPivotBrief` for true history pruning.
 *
 * When a dead-end rollback restores the clean/green checkpoint (max 1×/run),
 * invoke a **1-shot** clean-context LLM call with ZERO prior coding-turn
 * history. The diagnostician sees ONLY:
 *   1. original user task prompt
 *   2. reverted diff summary / files touched
 *   3. latest failing test/error output
 *   4. workspace file list (bounded)
 *
 * and returns a crisp 3-bullet alternative root-cause diagnosis + pivot plan,
 * injected into the V29 pruned post-rollback transcript as the sole trailing
 * `user` pivot brief (`pruneRevertedTurnsOnRollback` → length 3).
 *
 * Failures / timeouts NEVER crash the main loop — rollback + history prune
 * still succeed with the default fresh-start pivot (no diagnosis bullets).
 */

import {
  existsSync,
  readdirSync,
  statSync,
  type Dirent,
} from "node:fs";
import { join, relative, resolve, sep } from "node:path";

import type { AgentLoopMessage, AgentToolLoopModel } from "../types.js";

/** Soft caps so the diagnostician brief stays under ~1.5k tokens. */
export const DIAGNOSIS_MAX_DIFF_CHARS = 4_000;
export const DIAGNOSIS_MAX_FAILING_OUTPUT_CHARS = 3_000;
export const DIAGNOSIS_MAX_WORKSPACE_FILES = 40;
/** Bounded output tokens for the 1-shot diagnosis turn. */
export const DIAGNOSIS_MAX_OUTPUT_TOKENS = 600;
/** Hard wall-clock for the diagnostician call (never blocks the loop). */
export const DIAGNOSIS_TIMEOUT_MS = 12_000;

const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "coverage",
  ".next",
  ".turbo",
  "eval-output",
  ".projectos",
]);

export const CLEAN_CONTEXT_DIAGNOSIS_SYSTEM_PROMPT = [
  "You are an independent architectural diagnostician for a coding agent.",
  "The agent just hit a dead-end: its recent edits were rolled back to a clean checkpoint.",
  "You receive ONLY: (1) the original task, (2) the reverted diff / files touched,",
  "(3) the latest failing test/error output, (4) a workspace file list.",
  "You have NO access to the agent's prior conversation — do not invent it.",
  "",
  "Identify WHY the previous approach failed. Common failure modes:",
  "- fixing a symptom in the wrong layer/file (e.g. lock.ts) instead of the",
  "  caller/coordinator layer (e.g. pool.ts / orchestrator);",
  "- local micro-edits that cannot restore a broken invariant;",
  "- chasing test output without checking ownership / call-graph boundaries.",
  "",
  "Propose a concrete ALTERNATIVE strategy naming specific files and invariants",
  "to inspect or change next. Do NOT repeat the reverted approach.",
  "",
  "Reply with EXACTLY 3 concise bullet lines (no preamble, no markdown fences):",
  "- Root cause: …",
  "- Wrong layer/file: …",
  "- Pivot plan: …",
].join("\n");

export interface CleanContextDiagnosisInput {
  /** Original user task prompt. */
  taskPrompt: string;
  /** Unified / textual summary of the approach that was just reverted. */
  revertedDiffSummary: string;
  /** Paths restored by the dead-end rollback. */
  restoredPaths: readonly string[];
  /** Latest failing test / verification / bash output. */
  failingOutput: string;
  /** Bounded workspace file list (relative paths). */
  workspaceFiles: readonly string[];
  signal?: AbortSignal;
}

export interface CleanContextDiagnosisResult {
  /** Formatted 3-bullet diagnosis (empty when unused / failed). */
  diagnosisText: string;
  /** True only when a usable diagnosis was produced. */
  used: boolean;
  durationMs: number;
  rawOutput?: string;
  /** True when the call timed out, threw, or returned unusable text. */
  skipped?: boolean;
  skipReason?: string;
}

/** Injectable reviewer for deterministic unit / loop tests. */
export type CleanContextDiagnostician = (
  input: CleanContextDiagnosisInput,
) => Promise<CleanContextDiagnosisResult> | CleanContextDiagnosisResult;

export interface CleanContextDiagnosisDeps {
  /** Live model (loop's model). Ignored when `diagnose` is provided. */
  model?: AgentToolLoopModel;
  /** Injectable diagnostician (preferred in tests). */
  diagnose?: CleanContextDiagnostician;
  /** Override timeout (ms). */
  timeoutMs?: number;
  /** Override max output tokens (default 600). */
  maxOutputTokens?: number;
}

export function truncateBounded(
  text: string,
  maxChars: number,
): { text: string; truncated: boolean } {
  if (text.length <= maxChars) return { text, truncated: false };
  return {
    text:
      text.slice(0, maxChars) +
      `\n…[truncated ${text.length - maxChars} chars]`,
    truncated: true,
  };
}

/**
 * Shallow workspace file listing for the diagnostician brief (≤40 paths).
 * Skips heavy/generated dirs; best-effort and never throws.
 */
export function listWorkspaceFilesForDiagnosis(
  workspaceRoot: string,
  maxFiles: number = DIAGNOSIS_MAX_WORKSPACE_FILES,
): string[] {
  const root = resolve(workspaceRoot);
  const out: string[] = [];
  if (!existsSync(root)) return out;

  const walk = (dir: string): void => {
    if (out.length >= maxFiles) return;
    let entries: Dirent[] = [];
    try {
      entries = readdirSync(dir, {
        withFileTypes: true,
        encoding: "utf8",
      }) as Dirent[];
    } catch {
      return;
    }
    // Prefer stable order for KV / test determinism.
    entries.sort((a, b) => String(a.name).localeCompare(String(b.name)));
    for (const entry of entries) {
      if (out.length >= maxFiles) return;
      const name = String(entry.name);
      if (name === "." || name === "..") continue;
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(name)) continue;
        walk(join(dir, name));
        continue;
      }
      if (!entry.isFile()) continue;
      try {
        const abs = join(dir, name);
        const st = statSync(abs);
        if (st.size > 1_000_000) continue;
        out.push(relative(root, abs).split(sep).join("/"));
      } catch {
        // skip
      }
    }
  };

  walk(root);
  return out.slice(0, maxFiles);
}

/**
 * Build the brand-new 2-message context for the diagnostician.
 * Exported for tests that assert zero tunnel-vision history leakage.
 */
export function buildCleanContextDiagnosisMessages(
  input: CleanContextDiagnosisInput,
): AgentLoopMessage[] {
  const diff = truncateBounded(
    input.revertedDiffSummary.trim() ||
      (input.restoredPaths.length > 0
        ? `(no unified diff; restored paths: ${input.restoredPaths
            .slice(0, 20)
            .join(", ")})`
        : "(empty reverted diff)"),
    DIAGNOSIS_MAX_DIFF_CHARS,
  );
  const failing = truncateBounded(
    input.failingOutput.trim() || "(no failing output recorded)",
    DIAGNOSIS_MAX_FAILING_OUTPUT_CHARS,
  );
  const files = input.workspaceFiles
    .slice(0, DIAGNOSIS_MAX_WORKSPACE_FILES)
    .map((p) => `- ${p}`);

  const userContent = [
    "## Original task",
    input.taskPrompt.trim() || "(empty)",
    "",
    "## Reverted files",
    input.restoredPaths.length > 0
      ? input.restoredPaths.slice(0, 40).map((p) => `- ${p}`).join("\n")
      : "(none)",
    "",
    `## Reverted diff summary${diff.truncated ? " (truncated)" : ""}`,
    "```diff",
    diff.text,
    "```",
    "",
    `## Latest failing output${failing.truncated ? " (truncated)" : ""}`,
    "```",
    failing.text,
    "```",
    "",
    "## Workspace files (bounded)",
    files.length > 0 ? files.join("\n") : "(none)",
  ].join("\n");

  return [
    { role: "system", content: CLEAN_CONTEXT_DIAGNOSIS_SYSTEM_PROMPT },
    { role: "user", content: userContent },
  ];
}

/**
 * Extract up to 3 bullet lines from free-form / structured diagnostician output.
 */
export function parseDiagnosisBullets(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];

  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const bullets: string[] = [];
  for (const line of lines) {
    const m = /^[-*•]\s+(.+)$/.exec(line) ?? /^\d+[.)]\s+(.+)$/.exec(line);
    if (m?.[1]) {
      bullets.push(m[1].trim());
      if (bullets.length >= 3) break;
      continue;
    }
    // Accept unlabeled Root cause / Wrong layer / Pivot plan lines.
    if (
      /^(root cause|wrong layer|wrong layer\/file|pivot plan)\b/i.test(line)
    ) {
      bullets.push(line.replace(/^[:\-\s]*/, "").trim());
      if (bullets.length >= 3) break;
    }
  }

  if (bullets.length >= 3) return bullets.slice(0, 3);
  if (bullets.length > 0) return bullets;

  // Fallback: take first 3 non-empty lines (strip fences).
  return lines
    .filter((l) => !/^```/.test(l))
    .slice(0, 3);
}

/** Format bullets for injection into the trailing rollback user message. */
export function formatDiagnosisForRollbackMessage(
  bullets: readonly string[],
): string {
  if (bullets.length === 0) return "";
  const lines = [
    "Clean-context architectural diagnosis (fresh reviewer — zero prior turns):",
  ];
  for (const b of bullets.slice(0, 3)) {
    lines.push(`- ${b}`);
  }
  lines.push(
    "Follow this pivot — do not re-apply the reverted micro-edits.",
  );
  return lines.join("\n");
}

/**
 * Append diagnosis text to the default fresh-start rollback message.
 * Returns `base` unchanged when diagnosis is empty.
 */
export function appendDiagnosisToFreshStartMessage(
  base: string,
  diagnosisText: string,
): string {
  const d = diagnosisText.trim();
  if (!d) return base;
  return `${base.trim()}\n\n${d}`;
}

/**
 * V29 Track B — compact post-rollback pivot brief (the sole trailing user
 * message after `pruneRevertedTurnsOnRollback`).
 *
 * Contains: what was tried & reverted, optional clean-context 3-bullet
 * diagnosis, and a clear "inspect caller/coordinator files fresh" instruction.
 */
export function buildPostRollbackPivotBrief(input: {
  restoredPaths: readonly string[];
  failureSignature?: string;
  /** Pre-formatted diagnosis block from `formatDiagnosisForRollbackMessage`. */
  diagnosisText?: string;
  backend?: "git" | "snapshot";
  editFailCycles?: number;
  deadEndBreakerTriggers?: number;
  /**
   * Optional prebuilt base (e.g. `DeadEndRollbackAction.userMessage`).
   * When omitted, a fresh base line is synthesized from the fields above.
   */
  baseFreshStartMessage?: string;
}): string {
  const paths =
    input.restoredPaths.length > 0
      ? input.restoredPaths.slice(0, 12).join(", ")
      : "(no diffs vs checkpoint)";
  const backend = input.backend ?? "git";
  const backendLabel =
    backend === "git" ? "git checkpoint" : "file-snapshot checkpoint";

  const metaParts: string[] = [];
  if (input.editFailCycles !== undefined) {
    metaParts.push(`editFailCycles=${input.editFailCycles}`);
  }
  if (input.deadEndBreakerTriggers !== undefined) {
    metaParts.push(`deadEndBreakerTriggers=${input.deadEndBreakerTriggers}`);
  }
  metaParts.push(`backend=${backend}`);

  const base =
    input.baseFreshStartMessage?.trim() ||
    [
      `Dead-end rollback: restored ${input.restoredPaths.length} file(s) ` +
        `to the last clean/green ${backendLabel} (${metaParts.join(", ")}).`,
      `Reverted paths: ${paths}.`,
    ].join(" ");

  const sections: string[] = [base];

  sections.push(`What was tried & reverted: ${paths}.`);
  if (input.failureSignature?.trim()) {
    sections.push(
      `Failure signature: ${input.failureSignature.trim().slice(0, 240)}`,
    );
  }

  const diagnosis = input.diagnosisText?.trim() ?? "";
  if (diagnosis) {
    sections.push(diagnosis);
  }

  sections.push(
    "Inspect the relevant caller/coordinator files FRESH (read before " +
      "editing) — do not re-apply the reverted micro-edits. Start a " +
      "DIFFERENT approach from this clean checkpoint.",
  );

  return sections.join("\n\n");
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
      finish(() => reject(new Error("clean_context_diagnosis_aborted")));
    };

    let timer: ReturnType<typeof setTimeout> | undefined;
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        finish(() => reject(new Error("clean_context_diagnosis_timeout")));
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
 * Run the 1-shot clean-context architectural diagnosis.
 * Never throws — timeouts / model errors degrade to `{ used: false }`.
 */
export async function runCleanContextDiagnosis(
  input: CleanContextDiagnosisInput,
  deps: CleanContextDiagnosisDeps = {},
): Promise<CleanContextDiagnosisResult> {
  const started = Date.now();
  const timeoutMs = deps.timeoutMs ?? DIAGNOSIS_TIMEOUT_MS;

  try {
    if (deps.diagnose) {
      const result = await withTimeout(
        Promise.resolve(deps.diagnose(input)),
        timeoutMs,
        input.signal,
      );
      return {
        ...result,
        durationMs: result.durationMs ?? Date.now() - started,
      };
    }

    if (!deps.model) {
      return {
        diagnosisText: "",
        used: false,
        skipped: true,
        skipReason: "no_model",
        durationMs: Date.now() - started,
      };
    }

    const messages = buildCleanContextDiagnosisMessages(input);
    const maxOutputTokens =
      deps.maxOutputTokens ?? DIAGNOSIS_MAX_OUTPUT_TOKENS;

    const response = await withTimeout(
      deps.model.completeTurn({
        turn: 1,
        systemPrompt: CLEAN_CONTEXT_DIAGNOSIS_SYSTEM_PROMPT,
        userPrompt: input.taskPrompt,
        messages,
        tools: [],
        maxOutputTokens,
        phase: "verifier",
        ...(input.signal ? { signal: input.signal } : {}),
      }),
      timeoutMs,
      input.signal,
    );

    const rawOutput = (response.output ?? "").slice(0, 4_000);
    const bullets = parseDiagnosisBullets(rawOutput);
    if (bullets.length === 0) {
      return {
        diagnosisText: "",
        used: false,
        skipped: true,
        skipReason: "empty_or_unparseable",
        rawOutput,
        durationMs: Date.now() - started,
      };
    }

    const diagnosisText = formatDiagnosisForRollbackMessage(bullets);
    return {
      diagnosisText,
      used: true,
      rawOutput,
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
      durationMs: Date.now() - started,
    };
  }
}
