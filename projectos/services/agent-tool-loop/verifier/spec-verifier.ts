/**
 * V21 Path #4 — Independent Clean-Context SPEC / Contract Verifier.
 *
 * Triggered only when the coding agent is ready to complete after editing
 * source files AND DiffVerifier had no automated test suite to run (e.g.
 * pure runtime / JS server tasks where only `node --check` or ad-hoc probes
 * ran). Zero extra cost on large-repo / any workspace with passing unit tests.
 *
 * Runs at most ONE lightweight clean-context LLM audit turn that sees ONLY:
 *   1. original user task prompt / SPEC contract
 *   2. current git diff (bounded)
 *   3. agent's last verification output
 *
 * On FAIL: inject a single concise trailing `user` repair message (KV-cache
 * safe). Never loops more than once. Gracefully no-ops without a live LLM
 * (injectable `specReviewer` for deterministic unit tests).
 */

import type { AgentLoopMessage, AgentToolLoopModel } from "../types.js";
import type { DiffSummary, VerificationReport } from "./types.js";

/** Soft cap on diff / file payload forwarded to the reviewer (~12KB). */
export const DEFAULT_SPEC_DIFF_CHAR_BUDGET = 12_288;

export type SpecVerifierVerdict = "pass" | "fail";

export interface SpecVerifierMetrics {
  checks: number;
  catches: number;
  repairs: number;
}

export function emptySpecVerifierMetrics(): SpecVerifierMetrics {
  return { checks: 0, catches: 0, repairs: 0 };
}

export interface SpecVerifierResult {
  verdict: SpecVerifierVerdict;
  /** Concrete contract violations (empty on pass / skip). */
  violations: string[];
  /** Raw model / reviewer output (truncated). */
  rawOutput?: string;
  durationMs: number;
  /**
   * True when the reviewer was unavailable / unparseable and we no-op'd
   * instead of blocking completion (mock / offline path).
   */
  skipped?: boolean;
  modelId?: string;
}

export interface SpecVerifierInput {
  /** Original task requirements / SPEC contract. */
  taskRequirements: string;
  /** Unified diff + changed-file summary (already collected by DiffVerifier). */
  diffSummary: DiffSummary;
  /** Last deterministic VerificationReport (notes + behavioral flags). */
  report: VerificationReport;
  /** Optional last agent verification / probe stdout snippet. */
  lastVerificationOutput?: string;
  signal?: AbortSignal;
}

/** Injectable reviewer for deterministic unit tests / offline mocks. */
export type SpecReviewer = (
  input: SpecVerifierInput,
) => Promise<SpecVerifierResult> | SpecVerifierResult;

export interface SpecVerifierDeps {
  /** Optional injectable reviewer (preferred in tests). */
  specReviewer?: SpecReviewer;
  /** Live model used when no `specReviewer` is provided. */
  model?: AgentToolLoopModel;
  modelId?: string;
  /** Max chars of unified diff retained in the reviewer prompt. */
  maxDiffChars?: number;
}

export const SPEC_VERIFIER_SYSTEM_PROMPT = [
  "You are an independent SPEC / contract verifier for a coding agent.",
  "You receive ONLY: (1) the original task SPEC/contract, (2) the git/workspace diff,",
  "(3) the agent's last verification output. You have NO coding-turn history.",
  "",
  "Check EVERY explicit contract requirement line-by-line, including:",
  "- exact JSON field names and semantics (e.g. pagination nextCursor = last item id",
  "  on the page, NOT the next page's first id)",
  "- HTTP status codes, SSE headers/events/completion frames",
  "- SIGTERM graceful drain / 503-while-draining behavior",
  "- concurrency / edge-case clauses stated in the SPEC",
  "",
  "Schema / payload preservation (REQUIRED):",
  "- When an existing endpoint already emits a concrete JSON/SSE payload shape",
  "  (e.g. health `{\"ok\":true}` or SSE `event: ready\\ndata: {\"ok\":true}`), the",
  "  diff MUST preserve that exact schema unless the SPEC explicitly requests a",
  "  change.",
  "- Flag unrequested EXTRA JSON keys on existing endpoints (e.g. adding `\"ts\"`",
  "  to `{\"ok\":true}` so it becomes `{\"ok\":true,\"ts\":...}`) as FAIL — even if the",
  "  original keys remain. Payload subsetting / silent field invention is a",
  "  contract violation.",
  "- SSE frames must keep the stated `event:` name AND the exact `data:` JSON",
  "  object keys (no invented timestamps, request ids, or wrappers).",
  "",
  "Reply with EXACTLY one of:",
  "  PASS",
  "  FAIL: <semicolon-separated concrete contract violations>",
  "No markdown fences. No preamble.",
].join("\n");

/** Remaining turns at/below which V23 pre-exhaustion SPEC rescue may fire. */
export const SPEC_VERIFIER_PRE_EXHAUSTION_REMAINING_TURNS = 4;

/**
 * Whether the SPEC verifier should run.
 *
 * Classic path (V21): model declared completed (`toolCallCount === 0`) after
 * a testless DiffVerifier pass.
 *
 * V23 rescue path: still at most 1×/task, but may fire early when the agent
 * is stuck (dead-end breaker) or near max_turns (remaining ≤ 4) — even if the
 * model keeps emitting tools. Zero overhead when unit tests already ran
 * (`testsSkipped === false`, e.g. large-repo).
 */
export function shouldRunSpecVerifier(input: {
  enabled: boolean;
  /** DiffVerifier reported tests were skipped / unavailable. */
  testsSkipped: boolean;
  /** True when runtime/source files were edited this run. */
  sourceEdited: boolean;
  /** Already ran once this loop — never loop >1×. */
  alreadyUsed: boolean;
  turn: number;
  maxTurns: number;
  toolCallCount: number;
  /** V23: dead-end breaker trips so far this run. */
  deadEndBreakerTriggers?: number;
}): boolean {
  if (!input.enabled) return false;
  if (input.alreadyUsed) return false;
  if (!input.sourceEdited) return false;
  if (!input.testsSkipped) return false;
  // Need at least one turn of headroom to act on a FAIL repair.
  if (input.turn >= input.maxTurns) return false;

  // Classic completion path: model stopped with no tools this turn.
  if (input.toolCallCount === 0) return true;

  // V23: pre-exhaustion / post-breaker rescue while the model is still looping.
  const remaining = input.maxTurns - input.turn;
  const breakerTripped =
    typeof input.deadEndBreakerTriggers === "number" &&
    Number.isFinite(input.deadEndBreakerTriggers) &&
    input.deadEndBreakerTriggers >= 1;
  if (breakerTripped || remaining <= SPEC_VERIFIER_PRE_EXHAUSTION_REMAINING_TURNS) {
    return true;
  }
  return false;
}

function truncateDiff(diff: string, maxChars: number): {
  text: string;
  truncated: boolean;
} {
  if (diff.length <= maxChars) return { text: diff, truncated: false };
  return {
    text:
      diff.slice(0, maxChars) +
      `\n…[truncated ${diff.length - maxChars} chars]`,
    truncated: true,
  };
}

/**
 * Build the brand-new single-turn message list for the SPEC reviewer.
 * Exported for tests that assert zero coding-history leakage.
 */
export function buildSpecVerifierMessages(
  input: SpecVerifierInput,
  maxDiffChars: number = DEFAULT_SPEC_DIFF_CHAR_BUDGET,
): AgentLoopMessage[] {
  const { text: diffText, truncated } = truncateDiff(
    input.diffSummary.unifiedDiff.trim() ||
      "(empty diff — no textual changes captured)",
    maxDiffChars,
  );
  const verifyOut = (input.lastVerificationOutput ?? "").trim();
  const userContent = [
    "## Task SPEC / contract",
    input.taskRequirements.trim() || "(empty)",
    "",
    "## Changed files",
    input.diffSummary.changedFiles.length > 0
      ? input.diffSummary.changedFiles.map((p) => `- ${p}`).join("\n")
      : "(none)",
    "",
    `## Diff (source=${input.diffSummary.source}${
      truncated || input.diffSummary.truncated ? ", truncated" : ""
    })`,
    "```diff",
    diffText,
    "```",
    "",
    "## Agent last verification output",
    verifyOut
      ? ["```", verifyOut.slice(0, 4_000), "```"].join("\n")
      : `(none recorded; DiffVerifier notes: ${(input.report.notes ?? []).join("; ") || "n/a"})`,
  ].join("\n");

  return [
    { role: "system", content: SPEC_VERIFIER_SYSTEM_PROMPT },
    { role: "user", content: userContent },
  ];
}

/**
 * Parse reviewer output into PASS / FAIL + concrete violations.
 * Unparseable output → skipped pass (graceful no-op for mock models).
 */
export function parseSpecVerifierVerdict(
  raw: string,
): Pick<SpecVerifierResult, "verdict" | "violations" | "skipped"> {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { verdict: "pass", violations: [], skipped: true };
  }

  // JSON form: {"verdict":"fail","violations":["…"]}
  const jsonMatch = /\{[\s\S]*\}/u.exec(trimmed);
  if (jsonMatch) {
    try {
      const obj = JSON.parse(jsonMatch[0]) as Record<string, unknown>;
      const v = String(obj.verdict ?? "").trim().toLowerCase();
      if (v === "pass" || v === "approve") {
        return { verdict: "pass", violations: [] };
      }
      if (v === "fail" || v === "needs_repair") {
        const fromArr = Array.isArray(obj.violations)
          ? obj.violations
              .map((x) => (typeof x === "string" ? x.trim() : ""))
              .filter(Boolean)
          : [];
        const fromRepair = Array.isArray(obj.repairInstructions)
          ? obj.repairInstructions
              .map((x) => (typeof x === "string" ? x.trim() : ""))
              .filter(Boolean)
          : [];
        const violations = fromArr.length > 0 ? fromArr : fromRepair;
        return {
          verdict: "fail",
          violations:
            violations.length > 0
              ? violations
              : ["SPEC verifier returned FAIL without concrete violations"],
        };
      }
    } catch {
      // fall through to line form
    }
  }

  const firstLine = trimmed.split(/\r?\n/, 1)[0]!.trim();
  if (/^PASS\b/i.test(firstLine) || /^PASS$/i.test(trimmed)) {
    return { verdict: "pass", violations: [] };
  }

  const failMatch = /^FAIL\s*:?\s*([\s\S]+)$/i.exec(trimmed);
  if (failMatch) {
    const body = failMatch[1]!.trim();
    const violations = body
      .split(/\s*;\s*|\n+/)
      .map((s) => s.replace(/^[-*]\s*/, "").trim())
      .filter(Boolean);
    return {
      verdict: "fail",
      violations:
        violations.length > 0
          ? violations
          : ["SPEC verifier returned FAIL without concrete violations"],
    };
  }

  // Mock / offline models often return free-form "done" — never block.
  return { verdict: "pass", violations: [], skipped: true };
}

/** Concise trailing-user repair prompt (KV-cache prefix untouched). */
export function buildSpecVerifierRepairPrompt(
  result: SpecVerifierResult,
): string {
  const lines = [
    "V21 SPEC/contract verifier FAIL — independent clean-context review found concrete contract mismatches in your diff.",
    "Fix these exact issues in one shot, then re-verify before finishing:",
    "",
  ];
  for (const item of result.violations.slice(0, 12)) {
    lines.push(`- ${item}`);
  }
  lines.push(
    "",
    "Do not claim completion until every listed contract requirement matches the SPEC (exact field names, cursor semantics, status codes, SSE frames, drain behavior).",
    "Preserve existing endpoint payload schemas — do not invent extra JSON keys (e.g. do not add \"ts\" to {\"ok\":true}).",
  );
  return lines.join("\n");
}

/**
 * Run at most one SPEC/contract review. Never throws — failures degrade to
 * a skipped pass so mock/offline loops keep completing.
 */
export async function runSpecVerifier(
  input: SpecVerifierInput,
  deps: SpecVerifierDeps = {},
): Promise<SpecVerifierResult> {
  const started = Date.now();
  try {
    if (deps.specReviewer) {
      const result = await deps.specReviewer(input);
      return {
        ...result,
        durationMs: result.durationMs ?? Date.now() - started,
      };
    }

    if (!deps.model) {
      return {
        verdict: "pass",
        violations: [],
        skipped: true,
        durationMs: Date.now() - started,
      };
    }

    const maxDiffChars = deps.maxDiffChars ?? DEFAULT_SPEC_DIFF_CHAR_BUDGET;
    const messages = buildSpecVerifierMessages(input, maxDiffChars);
    const response = await deps.model.completeTurn({
      turn: 1,
      systemPrompt: SPEC_VERIFIER_SYSTEM_PROMPT,
      userPrompt: input.taskRequirements,
      messages,
      tools: [],
      ...(input.signal ? { signal: input.signal } : {}),
      phase: "verifier",
      ...(deps.modelId ? { modelId: deps.modelId } : {}),
    });

    const rawOutput = (response.output ?? "").slice(0, 4_000);
    const parsed = parseSpecVerifierVerdict(rawOutput);
    return {
      ...parsed,
      rawOutput,
      ...(deps.modelId ? { modelId: deps.modelId } : {}),
      durationMs: Date.now() - started,
    };
  } catch {
    return {
      verdict: "pass",
      violations: [],
      skipped: true,
      durationMs: Date.now() - started,
    };
  }
}
