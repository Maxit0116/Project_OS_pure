/**
 * Milestone X6-C — Failure-Mode Anti-Pattern Brief for Worktree Best-of-N.
 *
 * When Attempt 1 fails (stuck_loop / max_turns / oscillation / test_regression /
 * protected_file_violation / …), synthesize a compact, deterministic brief
 * capped at ≤200 tokens. Candidate 2+ must run in a fresh isolated worktree
 * with only the task prompt + this brief — never the bloated Attempt 1
 * transcript.
 */

import { estimateTokens } from "./scout-subagent.js";

/** Hard cap for Anti-Pattern Briefs fed to escalated candidates. */
export const ANTI_PATTERN_BRIEF_MAX_TOKENS = 200;

export type AntiPatternFailureClass =
  | "stuck_loop"
  | "max_turns"
  | "edit_oscillation"
  | "oscillation"
  | "test_regression"
  | "protected_file_violation"
  | "verification_failed"
  | "stall"
  | "rollback_dead_end"
  | "error"
  | "unknown";

export interface FailingAssertionSignature {
  /** Compact assertion fingerprint, e.g. `expected 2 to be 4`. */
  signature: string;
  name?: string;
  path?: string;
}

export interface AntiPatternBriefInput {
  /** Explicit failure class when known. */
  failureClass?: AntiPatternFailureClass | string;
  /** Fallback primary outcome label (success / stall / …). */
  primaryKind?: string;
  message?: string;
  /** Files Attempt 1 actually modified. */
  modifiedFiles?: readonly string[];
  /** Files the task required / expected to touch. */
  requiredFiles?: readonly string[];
  /** Files Attempt 1 oscillated on (edit thrash). */
  oscillatedFiles?: readonly string[];
  /** Protected paths Attempt 1 illegally mutated. */
  protectedPathViolations?: readonly string[];
  /** Top failing test assertion signatures. */
  failingAssertions?: readonly FailingAssertionSignature[];
  /**
   * Optional verifier check details used when failingAssertions is omitted
   * (name + detail → signature).
   */
  failedChecks?: ReadonlyArray<{ name: string; detail?: string }>;
}

export interface AntiPatternBrief {
  failureClass: AntiPatternFailureClass | string;
  modifiedFiles: string[];
  untouchedRequiredFiles: string[];
  failingAssertionSignatures: string[];
  protectedPathViolations: string[];
  /** Explicit strategy-diversity directive for Candidate 2+. */
  strategyDiversityDirective: string;
  /** Compact prompt appendix — always ≤ {@link ANTI_PATTERN_BRIEF_MAX_TOKENS}. */
  text: string;
  tokenEstimate: number;
}

function normalizePath(path: string): string {
  return path
    .trim()
    .replace(/\\/gu, "/")
    .replace(/^\.\//u, "")
    .replace(/^\/+/u, "");
}

function uniqueSorted(paths: readonly string[]): string[] {
  return [
    ...new Set(
      paths
        .map(normalizePath)
        .filter((path) => path.length > 0 && path !== "." && path !== ".."),
    ),
  ].sort((a, b) => a.localeCompare(b));
}

function truncateChars(value: string, max: number): string {
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(0, max - 1))}…`;
}

/** Clamp text so `estimateTokens(text) ≤ maxTokens`. */
export function clampTextToTokens(text: string, maxTokens: number): string {
  const cap =
    typeof maxTokens === "number" && Number.isFinite(maxTokens) && maxTokens > 0
      ? Math.floor(maxTokens)
      : ANTI_PATTERN_BRIEF_MAX_TOKENS;
  if (estimateTokens(text) <= cap) return text;
  const maxChars = Math.max(1, cap * 4);
  return truncateChars(text, maxChars);
}

const KNOWN_FAILURE_CLASSES = new Set<string>([
  "stuck_loop",
  "max_turns",
  "edit_oscillation",
  "oscillation",
  "test_regression",
  "protected_file_violation",
  "verification_failed",
  "stall",
  "rollback_dead_end",
  "error",
  "unknown",
]);

/**
 * Infer a deterministic failure class from explicit input + message cues.
 */
export function inferAntiPatternFailureClass(
  input: AntiPatternBriefInput,
): AntiPatternFailureClass | string {
  const explicit = input.failureClass?.trim();
  if (explicit) {
    const normalized = explicit.toLowerCase().replace(/\s+/gu, "_");
    if (normalized === "oscillation") return "edit_oscillation";
    return KNOWN_FAILURE_CLASSES.has(normalized)
      ? (normalized as AntiPatternFailureClass)
      : explicit;
  }

  if ((input.protectedPathViolations?.length ?? 0) > 0) {
    return "protected_file_violation";
  }
  if ((input.oscillatedFiles?.length ?? 0) > 0) {
    return "edit_oscillation";
  }

  const haystack = `${input.message ?? ""} ${input.primaryKind ?? ""}`.toLowerCase();
  if (/protected[_\s-]?file|protected[_\s-]?path/u.test(haystack)) {
    return "protected_file_violation";
  }
  if (/edit[_\s-]?oscillat|oscillat/u.test(haystack)) {
    return "edit_oscillation";
  }
  if (/stuck[_\s-]?loop/u.test(haystack)) return "stuck_loop";
  if (/max[_\s-]?turns/u.test(haystack)) return "max_turns";
  if (/test[_\s-]?regression/u.test(haystack)) return "test_regression";

  const kind = (input.primaryKind ?? "").toLowerCase();
  if (kind === "stall") return "stall";
  if (kind === "verification_failed") return "verification_failed";
  if (kind === "rollback_dead_end" || kind === "dead_end_breaker") {
    return "rollback_dead_end";
  }
  if (kind === "error") return "error";
  return "unknown";
}

function collectAssertionSignatures(
  input: AntiPatternBriefInput,
  limit = 3,
): string[] {
  const out: string[] = [];
  for (const entry of input.failingAssertions ?? []) {
    const sig = (entry.signature || entry.name || "").trim();
    if (!sig) continue;
    const loc = entry.path ? `${normalizePath(entry.path)}: ` : "";
    out.push(truncateChars(`${loc}${sig}`, 120));
    if (out.length >= limit) return out;
  }
  for (const check of input.failedChecks ?? []) {
    const detail = check.detail?.trim();
    const sig = detail
      ? `${check.name}: ${detail}`
      : check.name;
    if (!sig.trim()) continue;
    out.push(truncateChars(sig, 120));
    if (out.length >= limit) return out;
  }
  return out;
}

function formatPathList(paths: readonly string[], limit = 4): string {
  if (paths.length === 0) return "(none)";
  const head = paths.slice(0, limit);
  const more = paths.length > limit ? ` +${paths.length - limit}` : "";
  return `${head.join(", ")}${more}`;
}

/**
 * Build an explicit strategy-diversity directive so Candidate 2+ does not
 * replay Attempt 1's trajectory.
 */
export function buildStrategyDiversityDirective(input: {
  failureClass: AntiPatternFailureClass | string;
  modifiedFiles: readonly string[];
  untouchedRequiredFiles: readonly string[];
  oscillatedFiles?: readonly string[];
  protectedPathViolations?: readonly string[];
  failingAssertionSignatures?: readonly string[];
}): string {
  const modified = formatPathList(input.modifiedFiles, 3);
  const untouched = formatPathList(input.untouchedRequiredFiles, 3);
  const oscillated = formatPathList(input.oscillatedFiles ?? [], 3);
  const protectedHits = formatPathList(input.protectedPathViolations ?? [], 3);
  const topFail = input.failingAssertionSignatures?.[0];

  switch (input.failureClass) {
    case "edit_oscillation":
    case "oscillation":
      return (
        `Attempt 1 failed by oscillating on \`${oscillated !== "(none)" ? oscillated : modified}\` ` +
        `without modifying \`${untouched}\`; take a structurally different approach starting from the untouched module`
      );
    case "stuck_loop":
      return (
        `Attempt 1 failed with stuck_loop on \`${modified}\` while \`${untouched}\` stayed untouched; ` +
        `change strategy — inspect/edit the untouched required module first and avoid repeating the same tool calls`
      );
    case "max_turns":
      return (
        `Attempt 1 hit max_turns without finishing; prioritize highest-leverage untouched required files (\`${untouched}\`) ` +
        `with a shorter, structurally different plan — do not replay Attempt 1 edits on \`${modified}\``
      );
    case "test_regression":
      return (
        `Attempt 1 caused test_regression` +
        (topFail ? ` (${topFail})` : "") +
        `; keep previously-green tests passing and fix via a different edit locus than \`${modified}\`, ` +
        `starting from untouched required files (\`${untouched}\`)`
      );
    case "protected_file_violation":
      return (
        `Attempt 1 violated protected path(s) \`${protectedHits}\`; never modify protected files — ` +
        `solve via allowed modules, preferring untouched required files (\`${untouched}\`)`
      );
    case "stall":
      return (
        `Attempt 1 stalled after touching \`${modified}\` while leaving \`${untouched}\` untouched; ` +
        `take a structurally different approach starting from the untouched required module`
      );
    case "verification_failed":
      return (
        `Attempt 1 failed verification` +
        (topFail ? ` (${topFail})` : "") +
        ` after editing \`${modified}\`; retry in a clean worktree with a different strategy focused on \`${untouched}\``
      );
    case "rollback_dead_end":
      return (
        `Attempt 1 hit a rollback dead-end on \`${modified}\`; abandon that trajectory and start from untouched required files (\`${untouched}\`)`
      );
    case "error":
      return (
        `Attempt 1 errored after touching \`${modified}\`; restart clean and pursue a different approach via \`${untouched}\``
      );
    default:
      return (
        `Attempt 1 failed (${input.failureClass}) after modifying \`${modified}\` while \`${untouched}\` stayed untouched; ` +
        `take a structurally different approach starting from the untouched module`
      );
  }
}

function renderAntiPatternBriefText(parts: {
  failureClass: string;
  modified: readonly string[];
  untouched: readonly string[];
  assertions: readonly string[];
  protectedHits: readonly string[];
  directive: string;
}): string {
  const lines: string[] = [
    "# Anti-Pattern Brief",
    `failure_class=${parts.failureClass}`,
    `modified=${formatPathList(parts.modified, 6)}`,
    `untouched_required=${formatPathList(parts.untouched, 6)}`,
  ];
  if (parts.protectedHits.length > 0) {
    lines.push(`protected_violations=${formatPathList(parts.protectedHits, 4)}`);
  }
  if (parts.assertions.length > 0) {
    lines.push(`failing_assertions=${parts.assertions.join(" | ")}`);
  }
  lines.push(`directive: ${parts.directive}`);
  lines.push(
    "Clean worktree only — task prompt + this brief. Never replay Attempt 1 transcript.",
  );
  return lines.join("\n");
}

/**
 * Build a deterministic ≤200-token Anti-Pattern Brief from Attempt 1's outcome.
 */
export function buildAntiPatternBrief(
  input: AntiPatternBriefInput,
  maxTokens: number = ANTI_PATTERN_BRIEF_MAX_TOKENS,
): AntiPatternBrief {
  const failureClass = inferAntiPatternFailureClass(input);
  const modifiedFiles = uniqueSorted(input.modifiedFiles ?? []);
  const requiredFiles = uniqueSorted(input.requiredFiles ?? []);
  const modifiedSet = new Set(modifiedFiles);
  const untouchedRequiredFiles = requiredFiles.filter(
    (path) => !modifiedSet.has(path),
  );
  const oscillatedFiles = uniqueSorted(input.oscillatedFiles ?? []);
  const protectedPathViolations = uniqueSorted(
    input.protectedPathViolations ?? [],
  );
  const failingAssertionSignatures = collectAssertionSignatures(input, 3);

  // Shrink lists until the rendered brief fits the token budget.
  let modified = modifiedFiles;
  let untouched = untouchedRequiredFiles;
  let assertions = failingAssertionSignatures;
  let protectedHits = protectedPathViolations;
  let directive = buildStrategyDiversityDirective({
    failureClass,
    modifiedFiles: modified,
    untouchedRequiredFiles: untouched,
    oscillatedFiles,
    protectedPathViolations: protectedHits,
    failingAssertionSignatures: assertions,
  });

  let text = renderAntiPatternBriefText({
    failureClass: String(failureClass),
    modified,
    untouched,
    assertions,
    protectedHits,
    directive,
  });
  let tokenEstimate = estimateTokens(text);

  const shrink = (): void => {
    directive = buildStrategyDiversityDirective({
      failureClass,
      modifiedFiles: modified,
      untouchedRequiredFiles: untouched,
      oscillatedFiles: oscillatedFiles.slice(0, Math.max(1, modified.length)),
      protectedPathViolations: protectedHits,
      failingAssertionSignatures: assertions,
    });
    text = renderAntiPatternBriefText({
      failureClass: String(failureClass),
      modified,
      untouched,
      assertions,
      protectedHits,
      directive,
    });
    tokenEstimate = estimateTokens(text);
  };

  while (tokenEstimate > maxTokens && assertions.length > 1) {
    assertions = assertions.slice(0, -1);
    shrink();
  }
  while (tokenEstimate > maxTokens && protectedHits.length > 1) {
    protectedHits = protectedHits.slice(0, -1);
    shrink();
  }
  while (tokenEstimate > maxTokens && modified.length > 1) {
    modified = modified.slice(0, -1);
    shrink();
  }
  while (tokenEstimate > maxTokens && untouched.length > 1) {
    untouched = untouched.slice(0, -1);
    shrink();
  }
  if (tokenEstimate > maxTokens) {
    text = clampTextToTokens(text, maxTokens);
    tokenEstimate = estimateTokens(text);
  }

  return {
    failureClass,
    modifiedFiles,
    untouchedRequiredFiles,
    failingAssertionSignatures,
    protectedPathViolations,
    strategyDiversityDirective: directive,
    text,
    tokenEstimate,
  };
}
