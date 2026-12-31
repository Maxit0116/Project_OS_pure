/**
 * V28 Track D — Deterministic Trajectory → ExperienceUnit Distiller
 * & Privacy Redaction Firewall (Phase 1 Backend Foundation).
 *
 * Zero-LLM-cost: turns verified TrajectoryStore runs into structured,
 * secret-free, path-redacted ExperienceUnit candidates with confidence
 * scoring, anti-rot decay, and privacy audit gates.
 *
 * Modular by design: export directly from this file (do not re-export via
 * services/harness/index.ts — avoids Track C ownership conflicts).
 */
import { createHash } from "node:crypto";
import { z } from "zod";

import type { CodingTrajectoryRecord } from "./trajectory-store.js";

// ---------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------

export const EXPERIENCE_UNIT_STATUSES = [
  "observed_candidate",
  "private_verified",
  "deprecated",
] as const;

export type ExperienceUnitStatus = (typeof EXPERIENCE_UNIT_STATUSES)[number];

export const ExperienceUnitSchema = z
  .object({
    id: z.string().min(1),
    status: z.enum(EXPERIENCE_UNIT_STATUSES),
    problemSignature: z.string(),
    domainTags: z.array(z.string()),
    approachSummary: z.string(),
    pitfallsAvoided: z.array(z.string()),
    verificationSignals: z.array(z.string()),
    confidenceScore: z.number().min(0).max(1),
    verifiedRunCount: z.number().int().min(0),
    failedRunCount: z.number().int().min(0),
    lastVerifiedAt: z.string().nullable(),
  })
  .strict();

export type ExperienceUnit = z.infer<typeof ExperienceUnitSchema>;

export type ExperienceOutcomeInput = {
  passed: boolean;
  verifiedBy: "ci" | "unit_test" | "user_accept";
  /** ISO timestamp; defaults to now. */
  at?: string;
};

export type ExperiencePrivacyAudit = {
  ok: boolean;
  violations: string[];
};

export type DistillTrajectoryOptions = {
  /** Override generated id (tests). */
  id?: string;
  /** Clock override (tests). */
  now?: string;
};

export const EXPERIENCE_REDACTED = "[REDACTED]";
export const EXPERIENCE_PATH_PLACEHOLDER = "[PATH]";
export const EXPERIENCE_EMAIL_PLACEHOLDER = "[EMAIL]";
export const EXPERIENCE_CODE_PLACEHOLDER = "[CODE_REDACTED]";

/** Promote when confidence clears this floor and enough verified passes exist. */
export const PROMOTE_CONFIDENCE_THRESHOLD = 0.7;
export const PROMOTE_MIN_VERIFIED_RUNS = 2;

/** Deprecate when confidence collapses or failures dominate verified passes. */
export const DEPRECATE_CONFIDENCE_FLOOR = 0.2;
export const DEPRECATE_FAILURE_RATIO = 2;

const PASS_DELTA: Record<ExperienceOutcomeInput["verifiedBy"], number> = {
  ci: 0.18,
  unit_test: 0.14,
  user_accept: 0.1,
};

const FAIL_DELTA: Record<ExperienceOutcomeInput["verifiedBy"], number> = {
  ci: 0.22,
  unit_test: 0.18,
  user_accept: 0.14,
};

// ---------------------------------------------------------------------------
// Privacy / secret patterns (synthetic-safe; never log real secrets)
// ---------------------------------------------------------------------------

const SECRET_PATTERNS: readonly RegExp[] = [
  /\b(?:DEEPSEEK_API_KEY|GROK_BUILD_API_KEY|CURSOR_API_KEY|OPENAI_API_KEY|ANTHROPIC_API_KEY|AWS_SECRET_ACCESS_KEY|AWS_ACCESS_KEY_ID)\s*=\s*["']?[^\s"'\\]+["']?/giu,
  /\bAuthorization\s*:\s*Bearer\s+[A-Za-z0-9._~+/=-]+/giu,
  /\bAuthorization\s*:\s*[A-Za-z0-9._~+/=-]+/giu,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/giu,
  /\bsk-[A-Za-z0-9_-]{4,}\b/gu,
  /\bkey_[A-Za-z0-9_-]{4,}\b/gu,
  /\bxai-[A-Za-z0-9_-]{4,}\b/gu,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/gu,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/gu,
  /\bAKIA[0-9A-Z]{16}\b/gu,
  /\bapi[_-]?key["']?\s*[:=]\s*["']?[A-Za-z0-9._~+/=-]{8,}/giu,
  /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{16,}\b/gu,
  /-----BEGIN ((?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY)-----[\s\S]*?(?:-----END \1-----|$)/gu,
];

/** Absolute local user / secret workspace paths that must never persist. */
const LOCAL_PATH_PATTERNS: readonly RegExp[] = [
  /\/Users\/[^\s"'`,;)}\]]+/gu,
  /\/home\/[^\s"'`,;)}\]]+/gu,
  /\/workspace\/local-secrets\/[^\s"'`,;)}\]]*/gu,
];

const EMAIL_PATTERN =
  /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gu;

/**
 * High-entropy / private-looking literals (assignments + quoted blobs).
 * Conservative: only strips clearly secret-shaped values, not ordinary code.
 */
const PRIVATE_CODE_LITERAL_PATTERNS: readonly RegExp[] = [
  /\b(?:password|passwd|secret|token|private[_-]?key)\s*[:=]\s*["'][^"']{6,}["']/giu,
  /\b(?:password|passwd|secret|token|private[_-]?key)\s*[:=]\s*[A-Za-z0-9/+=._-]{12,}/giu,
  /["'](?:FAKE_TEST_TOKEN_DO_NOT_USE|[A-Za-z0-9/+=]{40,})["']/gu,
];

/** Audit-only detectors (post-redaction leak checks). */
const AUDIT_SECRET_RESIDUAL: readonly { id: string; pattern: RegExp }[] = [
  { id: "sk_api_key", pattern: /\bsk-[A-Za-z0-9_-]{4,}\b/u },
  { id: "key_prefix", pattern: /\bkey_[A-Za-z0-9_-]{4,}\b/u },
  { id: "github_pat", pattern: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/u },
  { id: "bearer_token", pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/iu },
  { id: "aws_access_key", pattern: /\bAKIA[0-9A-Z]{16}\b/u },
  { id: "jwt_like", pattern: /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{8,}\./u },
  {
    id: "high_entropy_token",
    pattern: /\b[A-Za-z0-9_/+=-]{48,}\b/u,
  },
];

const AUDIT_PATH_RESIDUAL: readonly { id: string; pattern: RegExp }[] = [
  { id: "users_path", pattern: /\/Users\/[A-Za-z0-9._-]+/u },
  { id: "home_path", pattern: /\/home\/[A-Za-z0-9._-]+/u },
  {
    id: "local_secrets_path",
    pattern: /\/workspace\/local-secrets\//u,
  },
];

const AUDIT_EMAIL_RESIDUAL = {
  id: "email",
  pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/u,
};

function clonePattern(pattern: RegExp): RegExp {
  return new RegExp(pattern.source, pattern.flags);
}

function applyPatterns(
  text: string,
  patterns: readonly RegExp[],
  replacement: string,
): string {
  return patterns.reduce(
    (current, pattern) => current.replace(clonePattern(pattern), replacement),
    text,
  );
}

/**
 * Strict privacy & secret redaction firewall.
 * Strips API keys, Bearer/AWS/GitHub tokens, absolute local user paths,
 * emails, and raw private code literals before ANY candidate is persisted.
 */
export function redactForExperience(text: string): string {
  if (!text) return text;
  let out = text;
  out = applyPatterns(out, SECRET_PATTERNS, EXPERIENCE_REDACTED);
  out = applyPatterns(out, LOCAL_PATH_PATTERNS, EXPERIENCE_PATH_PLACEHOLDER);
  out = out.replace(clonePattern(EMAIL_PATTERN), EXPERIENCE_EMAIL_PLACEHOLDER);
  out = applyPatterns(out, PRIVATE_CODE_LITERAL_PATTERNS, EXPERIENCE_CODE_PLACEHOLDER);
  return out;
}

function collectStringLeaves(value: unknown, out: string[]): void {
  if (typeof value === "string") {
    out.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const entry of value) collectStringLeaves(entry, out);
    return;
  }
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value as Record<string, unknown>)) {
      collectStringLeaves(child, out);
    }
  }
}

/**
 * Independent privacy gate — rejects units that still contain secret-like
 * entropy, emails, or local user paths after redaction.
 */
export function auditExperiencePrivacy(
  unit: ExperienceUnit | Record<string, unknown>,
): ExperiencePrivacyAudit {
  const leaves: string[] = [];
  collectStringLeaves(unit, leaves);
  const blob = leaves.join("\n");
  const violations: string[] = [];

  for (const detector of AUDIT_SECRET_RESIDUAL) {
    if (clonePattern(detector.pattern).test(blob)) {
      violations.push(detector.id);
    }
  }
  for (const detector of AUDIT_PATH_RESIDUAL) {
    if (clonePattern(detector.pattern).test(blob)) {
      violations.push(detector.id);
    }
  }
  if (clonePattern(AUDIT_EMAIL_RESIDUAL.pattern).test(blob)) {
    violations.push(AUDIT_EMAIL_RESIDUAL.id);
  }

  // Deduplicate while preserving order.
  const seen = new Set<string>();
  const unique = violations.filter((v) => {
    if (seen.has(v)) return false;
    seen.add(v);
    return true;
  });

  return { ok: unique.length === 0, violations: unique };
}

function clamp01(n: number): number {
  if (Number.isNaN(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

function roundScore(n: number): number {
  return Math.round(clamp01(n) * 1000) / 1000;
}

function redactUnitFields(unit: ExperienceUnit): ExperienceUnit {
  return {
    ...unit,
    problemSignature: redactForExperience(unit.problemSignature),
    domainTags: unit.domainTags.map(redactForExperience),
    approachSummary: redactForExperience(unit.approachSummary),
    pitfallsAvoided: unit.pitfallsAvoided.map(redactForExperience),
    verificationSignals: unit.verificationSignals.map(redactForExperience),
  };
}

/**
 * Promote an observed candidate to private_verified when confidence and
 * verified-run thresholds are met. Deprecated units stay deprecated.
 */
export function promoteExperienceUnit(unit: ExperienceUnit): ExperienceUnit {
  const parsed = ExperienceUnitSchema.parse(unit);
  if (parsed.status === "deprecated") return parsed;
  if (
    parsed.confidenceScore >= PROMOTE_CONFIDENCE_THRESHOLD &&
    parsed.verifiedRunCount >= PROMOTE_MIN_VERIFIED_RUNS
  ) {
    return { ...parsed, status: "private_verified" };
  }
  return parsed;
}

function shouldDeprecate(unit: ExperienceUnit): boolean {
  if (unit.confidenceScore < DEPRECATE_CONFIDENCE_FLOOR) return true;
  if (
    unit.verifiedRunCount > 0 &&
    unit.failedRunCount >= unit.verifiedRunCount * DEPRECATE_FAILURE_RATIO
  ) {
    return true;
  }
  if (unit.verifiedRunCount === 0 && unit.failedRunCount >= 3) return true;
  return false;
}

/**
 * Record a verified outcome: boost confidence on passes, decay / deprecate
 * units that correlate with failures (anti-rot).
 */
export function recordExperienceOutcome(
  unit: ExperienceUnit,
  outcome: ExperienceOutcomeInput,
): ExperienceUnit {
  const parsed = ExperienceUnitSchema.parse(unit);
  if (parsed.status === "deprecated") return parsed;

  const at = outcome.at ?? new Date().toISOString();
  let next: ExperienceUnit = { ...parsed };

  if (outcome.passed) {
    const delta = PASS_DELTA[outcome.verifiedBy];
    next = {
      ...next,
      confidenceScore: roundScore(next.confidenceScore + delta),
      verifiedRunCount: next.verifiedRunCount + 1,
      lastVerifiedAt: at,
    };
    return promoteExperienceUnit(next);
  }

  const delta = FAIL_DELTA[outcome.verifiedBy];
  next = {
    ...next,
    confidenceScore: roundScore(next.confidenceScore - delta),
    failedRunCount: next.failedRunCount + 1,
  };
  if (shouldDeprecate(next)) {
    return { ...next, status: "deprecated" };
  }
  // Demote private_verified back to observed_candidate when confidence slips.
  if (
    next.status === "private_verified" &&
    next.confidenceScore < PROMOTE_CONFIDENCE_THRESHOLD
  ) {
    return { ...next, status: "observed_candidate" };
  }
  return next;
}

// ---------------------------------------------------------------------------
// Distillation from CodingTrajectoryRecord
// ---------------------------------------------------------------------------

function stableId(parts: string[]): string {
  const digest = createHash("sha256")
    .update(parts.join("|"), "utf8")
    .digest("hex")
    .slice(0, 24);
  return `exp_${digest}`;
}

function relativePathHint(path: string): string {
  const redacted = redactForExperience(path);
  // Prefer repo-relative style: strip drive/root noise already replaced.
  return redacted.replace(/\\/g, "/");
}

function buildProblemSignature(record: CodingTrajectoryRecord): string {
  const failure = record.passed
    ? "success"
    : (record.failureClass ?? "unknown");
  const tools = record.toolCalls
    .slice(0, 8)
    .map((c) => c.name)
    .join(",");
  const paths = record.changedPaths
    .slice(0, 6)
    .map(relativePathHint)
    .join(",");
  return redactForExperience(
    [
      `task=${record.taskId}`,
      `suite=${record.suite}`,
      `outcome=${failure}`,
      `stop=${record.stopReason}`,
      `tools=${tools || "-"}`,
      `paths=${paths || "-"}`,
    ].join(";"),
  );
}

function inferDomainTags(record: CodingTrajectoryRecord): string[] {
  const tags = new Set<string>();
  if (record.suite) tags.add(`suite:${record.suite}`);
  if (record.failureClass) tags.add(`failure:${record.failureClass}`);
  if (record.passed) tags.add("outcome:pass");
  else tags.add("outcome:fail");
  if ((record.deadEndBreakerTriggers ?? 0) > 0) tags.add("dead-end-breaker");
  if ((record.deadEndRollbacks ?? 0) > 0) tags.add("dead-end-rollback");
  if (record.specVerifier && record.specVerifier.catches > 0) {
    tags.add("spec-verifier");
  }
  const toolNames = new Set(record.toolCalls.map((c) => c.name));
  if (toolNames.has("edit_file") || toolNames.has("apply_patch")) {
    tags.add("domain:edit");
  }
  if (toolNames.has("run_shell") || toolNames.has("bash")) {
    tags.add("domain:shell");
  }
  if (toolNames.has("read_file") || toolNames.has("grep")) {
    tags.add("domain:read");
  }
  return [...tags].map(redactForExperience).sort();
}

function buildApproachSummary(record: CodingTrajectoryRecord): string {
  const toolSeq = record.toolCalls
    .slice(0, 12)
    .map((c) => `${c.name}${c.ok ? "" : "!"}`)
    .join(" → ");
  const parts = [
    `runner=${record.runner}`,
    `model=${record.model}`,
    `turns=${record.turns}`,
    `stop=${record.stopReason}`,
    toolSeq ? `tools=${toolSeq}` : "tools=-",
  ];
  if (record.changedPaths.length > 0) {
    parts.push(
      `changed=${record.changedPaths.slice(0, 5).map(relativePathHint).join(",")}`,
    );
  }
  return redactForExperience(parts.join("; "));
}

function buildPitfalls(record: CodingTrajectoryRecord): string[] {
  const pitfalls: string[] = [];
  if (!record.passed && record.failureClass) {
    pitfalls.push(`avoid_failure_class:${record.failureClass}`);
  }
  if (!record.passed && record.changedPaths.length === 0) {
    pitfalls.push("avoid_zero_diff_finish");
  }
  if ((record.deadEndBreakerTriggers ?? 0) > 0) {
    pitfalls.push(
      `dead_end_breaker_triggered:${record.deadEndBreakerTriggers}`,
    );
  }
  if ((record.deadEndRollbacks ?? 0) > 0) {
    pitfalls.push(`dead_end_rollback_used:${record.deadEndRollbacks}`);
  }
  const failingTools = record.toolCalls
    .filter((c) => !c.ok)
    .map((c) => c.name);
  const counts = new Map<string, number>();
  for (const name of failingTools) {
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const topFailing = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 3);
  for (const [name, count] of topFailing) {
    pitfalls.push(`tool_fail:${name}x${count}`);
  }
  if (record.errorSummary) {
    pitfalls.push(`error:${redactForExperience(record.errorSummary).slice(0, 160)}`);
  }
  return pitfalls.map(redactForExperience);
}

function buildVerificationSignals(record: CodingTrajectoryRecord): string[] {
  const signals: string[] = [];
  signals.push(record.passed ? "trajectory_passed" : "trajectory_failed");
  signals.push(`stop:${record.stopReason}`);
  if (record.verifierSummary) {
    signals.push(
      `verifier:${redactForExperience(record.verifierSummary).slice(0, 160)}`,
    );
  }
  if (record.specVerifier) {
    signals.push(
      `spec:checks=${record.specVerifier.checks},catches=${record.specVerifier.catches},repairs=${record.specVerifier.repairs}`,
    );
  }
  if ((record.behavioralNudges ?? 0) > 0) {
    signals.push(`behavioral_nudges:${record.behavioralNudges}`);
  }
  if ((record.compactedToolOutputs ?? 0) > 0) {
    signals.push(`compacted_outputs:${record.compactedToolOutputs}`);
  }
  return signals.map(redactForExperience);
}

function initialConfidence(record: CodingTrajectoryRecord): number {
  let score = record.passed ? 0.55 : 0.35;
  if (record.verifierSummary) score += 0.05;
  if (record.specVerifier && record.specVerifier.checks > 0) score += 0.05;
  if (record.specVerifier && record.specVerifier.catches > 0) score -= 0.05;
  if ((record.deadEndRollbacks ?? 0) > 0 && !record.passed) score -= 0.05;
  if (record.passed && record.changedPaths.length > 0) score += 0.05;
  return roundScore(score);
}

/**
 * Distill a TrajectoryStore record into a privacy-scrubbed ExperienceUnit
 * candidate. Returns null when the privacy audit rejects the candidate.
 */
export function distillTrajectoryToExperience(
  record: CodingTrajectoryRecord,
  options: DistillTrajectoryOptions = {},
): ExperienceUnit | null {
  const now = options.now ?? record.timestamp ?? new Date().toISOString();
  const problemSignature = buildProblemSignature(record);
  const id =
    options.id ??
    stableId([
      record.taskId,
      record.suite,
      record.failureClass ?? (record.passed ? "pass" : "fail"),
      record.stopReason,
      problemSignature,
    ]);

  const draft: ExperienceUnit = {
    id,
    status: "observed_candidate",
    problemSignature,
    domainTags: inferDomainTags(record),
    approachSummary: buildApproachSummary(record),
    pitfallsAvoided: buildPitfalls(record),
    verificationSignals: buildVerificationSignals(record),
    confidenceScore: initialConfidence(record),
    verifiedRunCount: record.passed ? 1 : 0,
    failedRunCount: record.passed ? 0 : 1,
    lastVerifiedAt: record.passed ? now : null,
  };

  const scrubbed = redactUnitFields(draft);
  const parsed = ExperienceUnitSchema.parse(scrubbed);
  const audit = auditExperiencePrivacy(parsed);
  if (!audit.ok) return null;
  return parsed;
}

/**
 * Parse + validate an unknown payload as ExperienceUnit (throws on invalid).
 */
export function parseExperienceUnit(input: unknown): ExperienceUnit {
  return ExperienceUnitSchema.parse(input);
}

/**
 * Safe parse helper for persistence boundaries.
 */
export function safeParseExperienceUnit(
  input: unknown,
):
  | { success: true; data: ExperienceUnit }
  | { success: false; error: z.ZodError } {
  const result = ExperienceUnitSchema.safeParse(input);
  if (result.success) return { success: true, data: result.data };
  return { success: false, error: result.error };
}
