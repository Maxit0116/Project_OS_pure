/**
 * Milestone X4-C — Repo-Scoped Experience Compounding Hook.
 *
 * Distills verified-passing coding-run lessons into the private layer of
 * {@link ExperienceStore}, and recalls a compact ≤200-token Turn-1 block of
 * the top-3 non-stale lessons ranked by path/symbol overlap with the task
 * prompt. Staleness filtering reuses {@link reconcileMemoryStaleness} from
 * `adr-memory-sync`.
 *
 * Privacy default: local-private only. Secrets, tokens, and absolute home
 * paths are scrubbed via experience-distiller redactors before persistence.
 * Modular export — do not re-export via `services/harness/index.ts`.
 */

import { createHash } from "node:crypto";
import { join } from "node:path";

import {
  ExperienceUnitSchema,
  auditExperiencePrivacy,
  redactForExperience,
  type ExperienceUnit,
} from "./experience-distiller.js";
import {
  ExperienceStore,
} from "../next-gen-bot/experience-store.js";
import {
  reconcileMemoryStaleness,
  type AdrDecisionRecord,
  type ReconcileMemoryStalenessInput,
} from "../next-gen-bot/adr-memory-sync.js";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const REPO_LESSON_KIND_TAG = "kind:repo_lesson";
export const REPO_LESSON_SCOPE_TAG = "scope:private";
export const DEFAULT_RECALL_MAX_LESSONS = 3;
export const DEFAULT_RECALL_MAX_TOKENS = 200;
export const DEFAULT_RECORD_MAX_LESSONS = 2;

export type RepoLessonKind =
  | "build_test_quirk"
  | "failure_gotcha"
  | "architectural_invariant";

const LESSON_KIND_PREFIX = "lesson_kind:";
const BOUND_PATH_PREFIX = "bound_path:";
const BOUND_SYMBOL_PREFIX = "bound_symbol:";
const DEDUPE_PREFIX = "dedupe:";

const TOKEN_RE = /[a-z0-9][a-z0-9_./:+-]{1,}/giu;

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export type VerifiedRunLessonCandidate = {
  kind: RepoLessonKind;
  /** Concise lesson text (will be redacted). */
  text: string;
  /** File paths this lesson is bound to (repo-relative preferred). */
  boundPaths?: readonly string[];
  /** Optional symbols this lesson protects / references. */
  boundSymbols?: readonly string[];
};

export type RecordVerifiedRunLessonInput = {
  store: ExperienceStore;
  /**
   * Must be true together with `passed`. Failed or unverified runs never
   * write lessons.
   */
  verified: boolean;
  /** Must be true — only verified *passing* runs compound experience. */
  passed: boolean;
  /**
   * Explicit lesson candidates. When omitted/empty, lessons are distilled
   * from `buildTestCommands` / `failureGotchas` / `architecturalInvariants`.
   */
  lessons?: readonly VerifiedRunLessonCandidate[];
  /** Verified build/test command quirks observed on the passing run. */
  buildTestCommands?: readonly string[];
  /** Recurring failure gotchas that were avoided / fixed this run. */
  failureGotchas?: readonly string[];
  /** Architectural invariants bound to touched paths. */
  architecturalInvariants?: readonly string[];
  /** Paths touched by the verified run (used for binding + ranking). */
  touchedPaths?: readonly string[];
  /** Optional symbols touched / preserved. */
  boundSymbols?: readonly string[];
  /** Optional commit SHA for ADR-compatible staleness records. */
  commitSha?: string;
  /** Clock override (tests). */
  now?: string;
  /** Cap distilled lessons at 1–2 (default 2). */
  maxLessons?: number;
};

export type RecordVerifiedRunLessonResult = {
  recorded: ExperienceUnit[];
  skippedReason: string | null;
  /** Candidate count before privacy/dedupe filters. */
  candidateCount: number;
  /** Dedupe hits against existing private repo lessons. */
  dedupedCount: number;
  /** Privacy-audit rejects. */
  rejectedCount: number;
};

export type RecallRepoLessonsInput = {
  store: ExperienceStore;
  /** Current task prompt used for path/symbol overlap ranking. */
  taskPrompt: string;
  /** Workspace root forwarded to {@link reconcileMemoryStaleness}. */
  workspaceRoot: string;
  /**
   * Explicit changed-file list for staleness. When omitted, git diff is used
   * (same contract as adr-memory-sync).
   */
  changedFiles?: readonly string[];
  /** Injectable git diff runner (tests). */
  gitNameOnlyDiff?: ReconcileMemoryStalenessInput["gitNameOnlyDiff"];
  /** Clock override (tests). */
  now?: string;
  /** Max lessons to return (default 3). */
  maxLessons?: number;
  /** Soft token budget for the injection block (default 200). */
  maxTokens?: number;
};

export type RecallRepoLessonsResult = {
  lessons: ExperienceUnit[];
  scores: number[];
  /** Compact Turn-1 injection block (≤ maxTokens). */
  injection: string;
  tokenEstimate: number;
  staleFilteredIds: string[];
};

// ---------------------------------------------------------------------------
// Token estimate (matches adr-memory-sync / harness convention)
// ---------------------------------------------------------------------------

/** Rough tokens ≈ ceil(chars / 4), minimum 1 for non-empty strings. */
export function estimateRepoLessonTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

function clampMaxLessons(value: number | undefined, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(1, Math.min(2, Math.floor(value)));
}

function clampRecallCount(value: number | undefined, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(3, Math.floor(value)));
}

function normalizePath(path: string): string {
  return path
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.\//u, "")
    .replace(/^\/+/u, "");
}

function uniqueSorted(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const trimmed = value.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  out.sort((a, b) => a.localeCompare(b));
  return out;
}

function shaShort(parts: string[]): string {
  return createHash("sha256")
    .update(parts.join("|"), "utf8")
    .digest("hex")
    .slice(0, 20);
}

function tokenize(text: string): string[] {
  if (!text) return [];
  const matches = text.toLowerCase().match(TOKEN_RE);
  return matches ?? [];
}

function uniqueTokens(tokens: readonly string[]): string[] {
  return [...new Set(tokens)];
}

function normalizeLessonText(text: string): string {
  return redactForExperience(text)
    .trim()
    .replace(/\s+/gu, " ")
    .toLowerCase();
}

function dedupeKey(kind: RepoLessonKind, text: string): string {
  return `${kind}|${normalizeLessonText(text)}`;
}

function isRepoLessonUnit(unit: ExperienceUnit): boolean {
  return unit.domainTags.includes(REPO_LESSON_KIND_TAG);
}

function lessonKindOf(unit: ExperienceUnit): RepoLessonKind | null {
  const signal = unit.verificationSignals.find((s) =>
    s.startsWith(LESSON_KIND_PREFIX),
  );
  if (!signal) return null;
  const kind = signal.slice(LESSON_KIND_PREFIX.length);
  if (
    kind === "build_test_quirk" ||
    kind === "failure_gotcha" ||
    kind === "architectural_invariant"
  ) {
    return kind;
  }
  return null;
}

function boundPathsOf(unit: ExperienceUnit): string[] {
  return uniqueSorted(
    unit.verificationSignals
      .filter((s) => s.startsWith(BOUND_PATH_PREFIX))
      .map((s) => normalizePath(s.slice(BOUND_PATH_PREFIX.length))),
  );
}

function boundSymbolsOf(unit: ExperienceUnit): string[] {
  return uniqueSorted(
    unit.verificationSignals
      .filter((s) => s.startsWith(BOUND_SYMBOL_PREFIX))
      .map((s) => s.slice(BOUND_SYMBOL_PREFIX.length).trim())
      .filter(Boolean),
  );
}

function existingDedupeKeys(store: ExperienceStore): Set<string> {
  const keys = new Set<string>();
  for (const unit of store.getPrivateLayer().units) {
    if (!isRepoLessonUnit(unit)) continue;
    const explicit = unit.verificationSignals.find((s) =>
      s.startsWith(DEDUPE_PREFIX),
    );
    if (explicit) {
      keys.add(explicit.slice(DEDUPE_PREFIX.length));
      continue;
    }
    const kind = lessonKindOf(unit) ?? "failure_gotcha";
    keys.add(dedupeKey(kind, unit.approachSummary));
  }
  return keys;
}

function distillCandidates(
  input: RecordVerifiedRunLessonInput,
  maxLessons: number,
): VerifiedRunLessonCandidate[] {
  const touched = uniqueSorted(
    (input.touchedPaths ?? []).map(normalizePath).filter(Boolean),
  );
  const symbols = uniqueSorted(input.boundSymbols ?? []);
  const out: VerifiedRunLessonCandidate[] = [];

  const push = (candidate: VerifiedRunLessonCandidate) => {
    const text = candidate.text.trim();
    if (!text) return;
    out.push({
      kind: candidate.kind,
      text,
      boundPaths:
        candidate.boundPaths && candidate.boundPaths.length > 0
          ? uniqueSorted(candidate.boundPaths.map(normalizePath))
          : touched,
      boundSymbols:
        candidate.boundSymbols && candidate.boundSymbols.length > 0
          ? uniqueSorted(candidate.boundSymbols)
          : symbols,
    });
  };

  if (input.lessons && input.lessons.length > 0) {
    for (const lesson of input.lessons) {
      push(lesson);
      if (out.length >= maxLessons) break;
    }
    return out.slice(0, maxLessons);
  }

  for (const cmd of input.buildTestCommands ?? []) {
    if (out.length >= maxLessons) break;
    push({
      kind: "build_test_quirk",
      text: `Verified build/test quirk: ${cmd}`,
      boundPaths: touched,
      boundSymbols: symbols,
    });
  }
  for (const gotcha of input.failureGotchas ?? []) {
    if (out.length >= maxLessons) break;
    push({
      kind: "failure_gotcha",
      text: `Recurring gotcha: ${gotcha}`,
      boundPaths: touched,
      boundSymbols: symbols,
    });
  }
  for (const invariant of input.architecturalInvariants ?? []) {
    if (out.length >= maxLessons) break;
    push({
      kind: "architectural_invariant",
      text: `Architectural invariant: ${invariant}`,
      boundPaths: touched,
      boundSymbols: symbols,
    });
  }

  return out.slice(0, maxLessons);
}

/**
 * Repo-relative bound paths are intentional for staleness filtering, but the
 * shared high-entropy residual detector treats long `a/b/c/...` strings as
 * tokens. Neutralize path-shaped fields for audit only — persisted units keep
 * real paths.
 */
function neutralizePathishForAudit(text: string): string {
  return text
    .replace(/(bound_path:)(\S+)/gu, (_m, prefix: string, path: string) =>
      `${prefix}${path.replace(/\//gu, " ")}`,
    )
    .replace(/(?:^|[,;]\s*)(path:)(\S+)/gu, (match, prefix: string, path: string) =>
      match.replace(`${prefix}${path}`, `${prefix}${path.replace(/\//gu, " ")}`),
    )
    .replace(/(paths=)([^;]*)/gu, (_m, prefix: string, paths: string) =>
      `${prefix}${paths.replace(/\//gu, " ")}`,
    );
}

function auditRepoLessonPrivacy(unit: ExperienceUnit) {
  const neutralized = {
    ...unit,
    problemSignature: neutralizePathishForAudit(unit.problemSignature),
    domainTags: unit.domainTags.map(neutralizePathishForAudit),
    approachSummary: neutralizePathishForAudit(unit.approachSummary),
    pitfallsAvoided: unit.pitfallsAvoided.map(neutralizePathishForAudit),
    verificationSignals: unit.verificationSignals.map(neutralizePathishForAudit),
  };
  return auditExperiencePrivacy(neutralized);
}

function candidateToUnit(
  candidate: VerifiedRunLessonCandidate,
  options: {
    commitSha: string;
    now: string;
    dedupe: string;
  },
): ExperienceUnit | null {
  const text = redactForExperience(candidate.text).trim().slice(0, 400);
  if (!text) return null;

  const boundPaths = uniqueSorted(
    (candidate.boundPaths ?? []).map(normalizePath).filter(Boolean),
  ).slice(0, 8);
  const boundSymbols = uniqueSorted(candidate.boundSymbols ?? []).slice(0, 8);
  const id = `repo_lesson_${shaShort([
    candidate.kind,
    options.dedupe,
    boundPaths.join(","),
    boundSymbols.join(","),
  ])}`;

  const pathTags = boundPaths.map((p) => `path:${p}`);
  const symbolTags = boundSymbols.map((s) => `symbol:${s}`);

  const draft: ExperienceUnit = {
    id,
    status: "private_verified",
    problemSignature: redactForExperience(
      [
        `lesson=${candidate.kind}`,
        `commit=${options.commitSha}`,
        `paths=${boundPaths.slice(0, 6).join(",") || "-"}`,
        `symbols=${boundSymbols.slice(0, 6).join(",") || "-"}`,
      ].join(";"),
    ),
    domainTags: uniqueSorted([
      REPO_LESSON_KIND_TAG,
      REPO_LESSON_SCOPE_TAG,
      `kind:${candidate.kind}`,
      ...pathTags,
      ...symbolTags,
    ]).map(redactForExperience),
    approachSummary: text,
    pitfallsAvoided: [text],
    verificationSignals: uniqueSorted([
      `${LESSON_KIND_PREFIX}${candidate.kind}`,
      `${DEDUPE_PREFIX}${options.dedupe}`,
      `commit:${options.commitSha}`,
      "verified_passing_run",
      ...boundPaths.map((p) => `${BOUND_PATH_PREFIX}${p}`),
      ...boundSymbols.map((s) => `${BOUND_SYMBOL_PREFIX}${s}`),
    ]).map(redactForExperience),
    confidenceScore: 0.78,
    verifiedRunCount: 1,
    failedRunCount: 0,
    lastVerifiedAt: options.now,
  };

  const scrubbed = ExperienceUnitSchema.parse({
    ...draft,
    problemSignature: redactForExperience(draft.problemSignature),
    domainTags: draft.domainTags.map(redactForExperience),
    approachSummary: redactForExperience(draft.approachSummary),
    pitfallsAvoided: draft.pitfallsAvoided.map(redactForExperience),
    verificationSignals: draft.verificationSignals.map(redactForExperience),
  });

  const audit = auditRepoLessonPrivacy(scrubbed);
  if (!audit.ok) return null;
  return scrubbed;
}

/**
 * Convert a repo lesson unit into an ADR-shaped record so
 * {@link reconcileMemoryStaleness} can mark bound-path invalidation.
 */
export function repoLessonToAdrRecord(
  unit: ExperienceUnit,
  options: { now?: string } = {},
): AdrDecisionRecord {
  const boundPaths = boundPathsOf(unit);
  const boundSymbols = boundSymbolsOf(unit);
  const commitMatch = /commit=([^;]+)/u.exec(unit.problemSignature);
  const commitSha = (commitMatch?.[1] ?? "unknown").trim() || "unknown";
  const kind = lessonKindOf(unit) ?? "failure_gotcha";
  const staleSignal = unit.verificationSignals.find((s) =>
    s.startsWith("stale:"),
  );
  const stale =
    unit.status === "deprecated" ||
    Boolean(staleSignal) ||
    unit.confidenceScore < 0.3;

  const record: AdrDecisionRecord = {
    id: unit.id,
    title: `Repo lesson (${kind})`,
    why: unit.approachSummary,
    invariant: unit.pitfallsAvoided[0] ?? unit.approachSummary,
    boundPaths,
    boundSymbols,
    commitSha,
    stale,
    updatedAt: options.now ?? unit.lastVerifiedAt ?? new Date(0).toISOString(),
  };
  if (staleSignal) {
    record.staleReason = staleSignal.slice("stale:".length) || "bound_change";
  } else if (stale) {
    record.staleReason = "deprecated_unit";
  }
  return record;
}

function pathSymbolOverlapScore(
  taskPrompt: string,
  unit: ExperienceUnit,
): number {
  const promptTokens = new Set(uniqueTokens(tokenize(taskPrompt)));
  if (promptTokens.size === 0) return 0;

  const paths = boundPathsOf(unit);
  const symbols = boundSymbolsOf(unit);
  let score = 0;

  for (const path of paths) {
    const lower = path.toLowerCase();
    const base = lower.split("/").pop() ?? lower;
    if (taskPrompt.toLowerCase().includes(lower)) score += 3;
    else if (promptTokens.has(base.replace(/\.[a-z0-9]+$/u, ""))) score += 2;
    else {
      for (const part of lower.split(/[/.]/u)) {
        if (part.length > 2 && promptTokens.has(part)) {
          score += 1;
          break;
        }
      }
    }
  }

  for (const symbol of symbols) {
    const lower = symbol.toLowerCase();
    if (promptTokens.has(lower) || taskPrompt.includes(symbol)) {
      score += 2.5;
    }
  }

  // Soft text overlap against approach summary.
  const summaryTokens = uniqueTokens(tokenize(unit.approachSummary));
  let hits = 0;
  for (const token of summaryTokens) {
    if (promptTokens.has(token)) hits += 1;
  }
  score += Math.min(2, hits * 0.25);
  score *= 0.35 + 0.65 * unit.confidenceScore;
  return Math.round(score * 1000) / 1000;
}

function formatLessonLine(unit: ExperienceUnit, index: number): string {
  const kind = lessonKindOf(unit) ?? "lesson";
  const paths = boundPathsOf(unit).slice(0, 3);
  const pathHint = paths.length > 0 ? ` [${paths.join(", ")}]` : "";
  const text = unit.approachSummary.replace(/\s+/gu, " ").trim();
  return `${index}. (${kind})${pathHint} ${text}`;
}

/**
 * Render recalled lessons into a cache-friendly Turn-1 block capped at
 * `maxTokens` (default 200).
 */
export function formatRepoLessonInjection(
  units: readonly ExperienceUnit[],
  maxTokens: number = DEFAULT_RECALL_MAX_TOKENS,
): string {
  const cap =
    typeof maxTokens === "number" && Number.isFinite(maxTokens) && maxTokens > 0
      ? Math.floor(maxTokens)
      : DEFAULT_RECALL_MAX_TOKENS;

  const header = "## Repo Lessons";
  if (units.length === 0) {
    const empty = `${header}\n- (none)`;
    return estimateRepoLessonTokens(empty) <= cap ? empty : header;
  }

  const lines: string[] = [header];
  let tokens = estimateRepoLessonTokens(header);

  for (let i = 0; i < units.length; i += 1) {
    const unit = units[i]!;
    let line = formatLessonLine(unit, i + 1);
    let lineTokens = estimateRepoLessonTokens(`\n${line}`);

    // Truncate a single over-budget line to fit remaining capacity.
    if (tokens + lineTokens > cap) {
      const remaining = Math.max(0, cap - tokens - 1);
      const maxChars = Math.max(0, remaining * 4);
      if (maxChars < 24) break;
      const truncated =
        line.length > maxChars
          ? `${line.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`
          : line;
      line = truncated;
      lineTokens = estimateRepoLessonTokens(`\n${line}`);
      if (tokens + lineTokens > cap) break;
    }

    lines.push(line);
    tokens += lineTokens;
  }

  if (lines.length === 1) {
    const empty = `${header}\n- (none)`;
    return estimateRepoLessonTokens(empty) <= cap ? empty : header;
  }

  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Distill at most 1–2 redacted lessons from a **verified passing** coding run
 * into the ExperienceStore private (repo-scoped) layer. Deduplicates against
 * existing private repo lessons. Never writes on failed/unverified runs.
 */
export function recordVerifiedRunLesson(
  input: RecordVerifiedRunLessonInput,
): RecordVerifiedRunLessonResult {
  if (input.verified !== true || input.passed !== true) {
    return {
      recorded: [],
      skippedReason: "not_verified_passing_run",
      candidateCount: 0,
      dedupedCount: 0,
      rejectedCount: 0,
    };
  }

  const maxLessons = clampMaxLessons(
    input.maxLessons,
    DEFAULT_RECORD_MAX_LESSONS,
  );
  const candidates = distillCandidates(input, maxLessons);
  if (candidates.length === 0) {
    return {
      recorded: [],
      skippedReason: "no_lesson_candidates",
      candidateCount: 0,
      dedupedCount: 0,
      rejectedCount: 0,
    };
  }

  const now = input.now ?? new Date().toISOString();
  const commitSha = (input.commitSha ?? "unspecified").trim() || "unspecified";
  const existing = existingDedupeKeys(input.store);
  const recorded: ExperienceUnit[] = [];
  let dedupedCount = 0;
  let rejectedCount = 0;

  for (const candidate of candidates) {
    const key = dedupeKey(candidate.kind, candidate.text);
    if (existing.has(key)) {
      dedupedCount += 1;
      continue;
    }
    const unit = candidateToUnit(candidate, {
      commitSha,
      now,
      dedupe: key,
    });
    if (!unit) {
      rejectedCount += 1;
      continue;
    }
    input.store.upsertPrivateUnit(unit);
    existing.add(key);
    recorded.push(unit);
  }

  return {
    recorded,
    skippedReason: recorded.length === 0 ? "all_filtered" : null,
    candidateCount: candidates.length,
    dedupedCount,
    rejectedCount,
  };
}

/**
 * Recall the top-3 non-stale repo lessons ranked by path/symbol overlap with
 * `taskPrompt`, formatted into a compact ≤200-token Turn-1 injection block.
 * Lessons whose bound paths are invalidated by
 * {@link reconcileMemoryStaleness} are filtered out.
 */
export function recallRepoLessons(
  input: RecallRepoLessonsInput,
): RecallRepoLessonsResult {
  const maxLessons = clampRecallCount(
    input.maxLessons,
    DEFAULT_RECALL_MAX_LESSONS,
  );
  const maxTokens =
    typeof input.maxTokens === "number" &&
    Number.isFinite(input.maxTokens) &&
    input.maxTokens > 0
      ? Math.floor(input.maxTokens)
      : DEFAULT_RECALL_MAX_TOKENS;

  const privateLessons = input.store
    .getPrivateLayer()
    .units.filter(
      (unit) =>
        isRepoLessonUnit(unit) &&
        unit.status !== "deprecated" &&
        unit.confidenceScore >= 0.3,
    );

  if (privateLessons.length === 0 || maxLessons === 0) {
    const injection = formatRepoLessonInjection([], maxTokens);
    return {
      lessons: [],
      scores: [],
      injection,
      tokenEstimate: estimateRepoLessonTokens(injection),
      staleFilteredIds: [],
    };
  }

  const now = input.now ?? new Date().toISOString();
  const adrRecords = privateLessons.map((unit) =>
    repoLessonToAdrRecord(unit, { now }),
  );

  const reconcileInput: ReconcileMemoryStalenessInput = {
    workspaceRoot: input.workspaceRoot,
    records: adrRecords,
    now,
  };
  if (input.changedFiles) {
    reconcileInput.changedFiles = input.changedFiles;
  }
  if (input.gitNameOnlyDiff) {
    reconcileInput.gitNameOnlyDiff = input.gitNameOnlyDiff;
  }

  const reconciled = reconcileMemoryStaleness(reconcileInput);
  const staleIds = new Set(
    reconciled.records.filter((r) => r.stale).map((r) => r.id),
  );
  const staleFilteredIds = [...staleIds].sort((a, b) => a.localeCompare(b));

  const active = privateLessons.filter((unit) => !staleIds.has(unit.id));
  const ranked = active
    .map((unit) => ({
      unit,
      score: pathSymbolOverlapScore(input.taskPrompt, unit),
    }))
    .filter((row) => row.score > 0)
    .sort(
      (a, b) =>
        b.score - a.score ||
        b.unit.confidenceScore - a.unit.confidenceScore ||
        a.unit.id.localeCompare(b.unit.id),
    )
    .slice(0, maxLessons);

  // If nothing overlapped, still surface the freshest non-stale lessons so
  // Turn-1 can benefit from general repo gotchas (still within budget).
  const selected =
    ranked.length > 0
      ? ranked
      : active
          .slice()
          .sort(
            (a, b) =>
              b.confidenceScore - a.confidenceScore ||
              (b.lastVerifiedAt ?? "").localeCompare(a.lastVerifiedAt ?? "") ||
              a.id.localeCompare(b.id),
          )
          .slice(0, maxLessons)
          .map((unit) => ({ unit, score: 0 }));

  const lessons = selected.map((row) => row.unit);
  const scores = selected.map((row) => row.score);
  const injection = formatRepoLessonInjection(lessons, maxTokens);

  return {
    lessons,
    scores,
    injection,
    tokenEstimate: estimateRepoLessonTokens(injection),
    staleFilteredIds,
  };
}

/** Convenience: private-only ExperienceStore for repo lesson compounding. */
export function createRepoLessonExperienceStore(
  options: ConstructorParameters<typeof ExperienceStore>[0] = {},
): ExperienceStore {
  return new ExperienceStore({
    ...options,
    allowCrossUserExport: options.allowCrossUserExport === true,
  });
}

/** Default on-disk private lesson store path (repo-scoped, never system-prefix). */
export const DEFAULT_REPO_LESSON_STORE_RELPATH =
  ".projectos/experience/repo-lessons.jsonl";

export function resolveRepoLessonStorePath(
  workspaceRoot: string,
  relPath: string = DEFAULT_REPO_LESSON_STORE_RELPATH,
): string {
  const root = workspaceRoot.trim();
  if (!root) {
    throw new Error("resolveRepoLessonStorePath requires a workspaceRoot");
  }
  const cleaned = relPath.replace(/\\/g, "/").replace(/^\/+/u, "");
  return join(root, ...cleaned.split("/").filter(Boolean));
}

/**
 * Load (or create empty) the repo-private lesson store under workspaceRoot.
 * Strictly repo-scoped — never touches a system/global prefix.
 */
export function loadRepoLessonExperienceStore(
  workspaceRoot: string,
  relPath: string = DEFAULT_REPO_LESSON_STORE_RELPATH,
): ExperienceStore {
  const filePath = resolveRepoLessonStorePath(workspaceRoot, relPath);
  try {
    return ExperienceStore.loadFromJsonl(filePath);
  } catch {
    return createRepoLessonExperienceStore();
  }
}

/**
 * Persist the private lesson store back to the repo-scoped JSONL path.
 */
export function saveRepoLessonExperienceStore(
  workspaceRoot: string,
  store: ExperienceStore,
  relPath: string = DEFAULT_REPO_LESSON_STORE_RELPATH,
): string {
  const filePath = resolveRepoLessonStorePath(workspaceRoot, relPath);
  store.saveToJsonl(filePath);
  return filePath;
}

export type TurnOneRepoExperienceInput = {
  workspaceRoot: string;
  taskPrompt: string;
  maxTokens?: number;
  changedFiles?: readonly string[];
  store?: ExperienceStore;
  storeRelPath?: string;
  now?: string;
  gitNameOnlyDiff?: RecallRepoLessonsInput["gitNameOnlyDiff"];
};

/**
 * Read-only Turn-1 user-context injection block (≤120 tokens by default).
 * NEVER intended for system-prompt injection — keeps zero system-prefix drift.
 */
export function getTurnOneRepoExperience(
  input: TurnOneRepoExperienceInput,
): RecallRepoLessonsResult & { storePath: string } {
  const maxTokens =
    typeof input.maxTokens === "number" &&
    Number.isFinite(input.maxTokens) &&
    input.maxTokens > 0
      ? Math.floor(input.maxTokens)
      : 120;
  const store =
    input.store ??
    loadRepoLessonExperienceStore(
      input.workspaceRoot,
      input.storeRelPath ?? DEFAULT_REPO_LESSON_STORE_RELPATH,
    );
  const recallInput: RecallRepoLessonsInput = {
    store,
    taskPrompt: input.taskPrompt,
    workspaceRoot: input.workspaceRoot,
    maxTokens,
    maxLessons: DEFAULT_RECALL_MAX_LESSONS,
  };
  if (input.changedFiles) recallInput.changedFiles = input.changedFiles;
  if (input.now) recallInput.now = input.now;
  if (input.gitNameOnlyDiff) {
    recallInput.gitNameOnlyDiff = input.gitNameOnlyDiff;
  }
  const recalled = recallRepoLessons(recallInput);
  return {
    ...recalled,
    storePath: resolveRepoLessonStorePath(
      input.workspaceRoot,
      input.storeRelPath ?? DEFAULT_REPO_LESSON_STORE_RELPATH,
    ),
  };
}

export type RunExperienceSummary = {
  verified: boolean;
  passed: boolean;
  lessons?: readonly VerifiedRunLessonCandidate[];
  buildTestCommands?: readonly string[];
  failureGotchas?: readonly string[];
  architecturalInvariants?: readonly string[];
  touchedPaths?: readonly string[];
  boundSymbols?: readonly string[];
  commitSha?: string;
  maxLessons?: number;
  now?: string;
};

/**
 * Persist distilled lessons from a verified-passing run into the repo-private
 * store. No-ops (and does not write) when verified/passed gates fail.
 */
export function recordRunExperience(
  workspaceRoot: string,
  runSummary: RunExperienceSummary,
  options?: {
    store?: ExperienceStore;
    storeRelPath?: string;
    persist?: boolean;
  },
): RecordVerifiedRunLessonResult & { storePath: string; persisted: boolean } {
  const storeRelPath =
    options?.storeRelPath ?? DEFAULT_REPO_LESSON_STORE_RELPATH;
  const store =
    options?.store ?? loadRepoLessonExperienceStore(workspaceRoot, storeRelPath);
  const recordInput: RecordVerifiedRunLessonInput = {
    store,
    verified: runSummary.verified,
    passed: runSummary.passed,
  };
  if (runSummary.lessons) recordInput.lessons = runSummary.lessons;
  if (runSummary.buildTestCommands) {
    recordInput.buildTestCommands = runSummary.buildTestCommands;
  }
  if (runSummary.failureGotchas) {
    recordInput.failureGotchas = runSummary.failureGotchas;
  }
  if (runSummary.architecturalInvariants) {
    recordInput.architecturalInvariants = runSummary.architecturalInvariants;
  }
  if (runSummary.touchedPaths) {
    recordInput.touchedPaths = runSummary.touchedPaths;
  }
  if (runSummary.boundSymbols) {
    recordInput.boundSymbols = runSummary.boundSymbols;
  }
  if (runSummary.commitSha) recordInput.commitSha = runSummary.commitSha;
  if (typeof runSummary.maxLessons === "number") {
    recordInput.maxLessons = runSummary.maxLessons;
  }
  if (runSummary.now) recordInput.now = runSummary.now;

  const result = recordVerifiedRunLesson(recordInput);
  const shouldPersist = options?.persist !== false && result.recorded.length > 0;
  let storePath = resolveRepoLessonStorePath(workspaceRoot, storeRelPath);
  if (shouldPersist) {
    storePath = saveRepoLessonExperienceStore(workspaceRoot, store, storeRelPath);
  }
  return { ...result, storePath, persisted: shouldPersist };
}
