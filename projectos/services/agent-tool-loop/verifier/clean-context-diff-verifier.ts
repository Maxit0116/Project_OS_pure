/**
 * Independent Clean-Context Critic / Verifier (`CleanContextDiffVerifier`).
 *
 * Invoked with a **brand-new, single-turn message list** containing ONLY:
 *   1. original task requirements
 *   2. git diff / DiffSummary
 *   3. VerificationReport
 *
 * Zero polluted coding-turn history. Uses ModelTierRouter's `verifier` tier
 * when available. Emits approve | needs_repair + actionable repairInstructions.
 */

import type { AgentLoopMessage, AgentToolLoopModel } from "../types.js";
import type { ModelTierRouter } from "../model-tiering/router.js";
import type {
  CleanContextDiffVerifierDeps,
  CleanContextDiffVerifierInput,
  CleanContextDiffVerifierResult,
  DiffVerifierVerdict,
  VerificationReport,
} from "./types.js";
import { formatVerificationReportSummary } from "./workspace-verification.js";

export const CLEAN_CONTEXT_SYSTEM_PROMPT = [
  "You are an independent post-edit verifier for a coding agent.",
  "You receive ONLY: (1) the original task requirements, (2) the git/workspace diff,",
  "(3) a deterministic VerificationReport (tsc/tests).",
  "You have NO access to the coding agent's prior conversation — do not invent it.",
  "",
  "Decide whether the diff fully satisfies the requirements AND the verification report is clean.",
  "Reply with a single JSON object (no markdown fences) of the form:",
  '{"verdict":"approve"|"needs_repair","repairInstructions":["..."]}',
  "",
  "Rules:",
  "- verdict=approve only when requirements are met and there are no blocking gaps.",
  "- verdict=needs_repair when anything is missing: type errors, broken exports/barrels,",
  "  missing acceptance criteria, wrong behavior, incomplete tests, or report failures.",
  "- Each repairInstructions item must be concise and actionable: exact file, line when known,",
  "  error code/message, and the missing acceptance criterion.",
  "- repairInstructions must be [] when verdict=approve.",
].join("\n");

function reportToCompactJson(report: VerificationReport): string {
  return JSON.stringify(
    {
      passed: report.passed,
      durationMs: report.durationMs,
      typecheckSkipped: report.typecheckSkipped ?? false,
      testsSkipped: report.testsSkipped ?? false,
      typecheckErrors: report.typecheckErrors.slice(0, 40),
      testFailures: report.testFailures.slice(0, 40),
      notes: report.notes ?? [],
      diffSummary: {
        source: report.diffSummary.source,
        truncated: report.diffSummary.truncated,
        changedFiles: report.diffSummary.changedFiles,
      },
    },
    null,
    2,
  );
}

/**
 * Build the brand-new single-turn message list for the clean-context critic.
 * Exported for tests that assert zero coding-history leakage.
 */
export function buildCleanContextMessages(
  input: CleanContextDiffVerifierInput,
): AgentLoopMessage[] {
  const diffBlock =
    input.diffSummary.unifiedDiff.trim() ||
    "(empty diff — no textual changes captured)";
  const userContent = [
    "## Task requirements",
    input.taskRequirements.trim(),
    "",
    "## Changed files",
    input.diffSummary.changedFiles.length > 0
      ? input.diffSummary.changedFiles.map((p) => `- ${p}`).join("\n")
      : "(none)",
    "",
    `## Diff (source=${input.diffSummary.source}${
      input.diffSummary.truncated ? ", truncated" : ""
    })`,
    "```diff",
    diffBlock,
    "```",
    "",
    `## VerificationReport (${formatVerificationReportSummary(input.report)})`,
    "```json",
    reportToCompactJson(input.report),
    "```",
  ].join("\n");

  return [
    { role: "system", content: CLEAN_CONTEXT_SYSTEM_PROMPT },
    { role: "user", content: userContent },
  ];
}

function extractJsonObject(raw: string): unknown | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Prefer fenced JSON if present.
  const fence = /```(?:json)?\s*([\s\S]*?)```/u.exec(trimmed);
  const candidate = fence?.[1]?.trim() ?? trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    // Fall through: try first {...} slice.
  }
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(candidate.slice(start, end + 1));
    } catch {
      return null;
    }
  }
  return null;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => (typeof item === "string" ? item.trim() : ""))
    .filter(Boolean);
}

/**
 * Parse critic model output into a structured verdict.
 * Fail-closed: unparseable output → needs_repair with a generic instruction.
 */
export function parseCleanContextVerdict(
  raw: string,
): Pick<CleanContextDiffVerifierResult, "verdict" | "repairInstructions"> {
  const parsed = extractJsonObject(raw);
  if (!parsed || typeof parsed !== "object") {
    return {
      verdict: "needs_repair",
      repairInstructions: [
        "Clean-context verifier returned unparseable output — re-check task requirements against the diff and VerificationReport, then fix any remaining gaps.",
      ],
    };
  }
  const obj = parsed as Record<string, unknown>;
  const rawVerdict = String(obj.verdict ?? "").trim().toLowerCase();
  const verdict: DiffVerifierVerdict =
    rawVerdict === "approve" ? "approve" : "needs_repair";
  const repairInstructions = asStringArray(obj.repairInstructions);
  if (verdict === "approve") {
    return { verdict: "approve", repairInstructions: [] };
  }
  if (repairInstructions.length === 0) {
    return {
      verdict: "needs_repair",
      repairInstructions: [
        "Clean-context verifier requested repair but did not list instructions — re-read the task requirements and close any unmet acceptance criteria.",
      ],
    };
  }
  return { verdict, repairInstructions };
}

export function buildCleanContextRepairPrompt(
  result: CleanContextDiffVerifierResult,
): string {
  const lines = [
    "Independent clean-context verifier returned needs_repair.",
    "You are receiving these instructions from a fresh reviewer that saw ONLY the task, git diff, and VerificationReport — not your prior conversation.",
    "Fix the exact gaps below, then stop only when they are resolved:",
    "",
  ];
  for (const item of result.repairInstructions.slice(0, 20)) {
    lines.push(`- ${item}`);
  }
  lines.push(
    "",
    "Apply minimal edits. Do not claim completion until these items are addressed.",
  );
  return lines.join("\n");
}

async function resolveVerifierModel(
  deps: CleanContextDiffVerifierDeps,
): Promise<{ model: AgentToolLoopModel; modelId?: string }> {
  if (deps.router) {
    const selection = deps.router.route({ phase: "verifier" });
    if (deps.resolveModel) {
      const resolved = await deps.resolveModel({
        modelId: selection.modelId,
        phase: "verifier",
      });
      if (resolved) {
        return { model: resolved, modelId: selection.modelId };
      }
    }
    // Fall back to primary model but still record the routed id for telemetry.
    return { model: deps.model, modelId: selection.modelId };
  }
  return { model: deps.model };
}

export class CleanContextDiffVerifier {
  private readonly deps: CleanContextDiffVerifierDeps;

  constructor(deps: CleanContextDiffVerifierDeps) {
    this.deps = deps;
  }

  /**
   * Run a single-turn clean-context review.
   * Guarantees the model request contains ONLY the constructed messages
   * (no coding-loop history).
   */
  async review(
    input: CleanContextDiffVerifierInput,
  ): Promise<CleanContextDiffVerifierResult> {
    const started = Date.now();
    const messages = buildCleanContextMessages(input);
    const { model, modelId } = await resolveVerifierModel(this.deps);

    const response = await model.completeTurn({
      turn: 1,
      systemPrompt: CLEAN_CONTEXT_SYSTEM_PROMPT,
      userPrompt: input.taskRequirements,
      messages,
      tools: [], // critic is judgment-only — no tools
      ...(input.signal ? { signal: input.signal } : {}),
      phase: "verifier",
      ...(modelId ? { modelId } : {}),
    });

    const rawOutput = (response.output ?? "").slice(0, 8_000);
    const parsed = parseCleanContextVerdict(rawOutput);

    return {
      ...parsed,
      rawOutput,
      ...(modelId ? { modelId } : {}),
      durationMs: Date.now() - started,
    };
  }
}

export function createCleanContextDiffVerifier(
  deps: CleanContextDiffVerifierDeps,
): CleanContextDiffVerifier {
  return new CleanContextDiffVerifier(deps);
}

/** Convenience: build deps from a primary model + optional router. */
export function cleanContextDiffVerifierFromRouter(input: {
  model: AgentToolLoopModel;
  router?: ModelTierRouter;
  resolveModel?: CleanContextDiffVerifierDeps["resolveModel"];
}): CleanContextDiffVerifier {
  return createCleanContextDiffVerifier({
    model: input.model,
    ...(input.router ? { router: input.router } : {}),
    ...(input.resolveModel ? { resolveModel: input.resolveModel } : {}),
  });
}
