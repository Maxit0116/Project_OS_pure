/**
 * Milestone X1-D — Git-Linked ADR Decision Memory & Auto-Staleness.
 *
 * Deterministically extracts architectural decisions / invariants from diffs
 * + rationale text, persists them into the layered {@link ExperienceStore}
 * (repo-scoped private layer by default), and marks memories stale when their
 * bound paths/symbols change on git HEAD.
 *
 * Never logs secrets or API keys. Uses only synthetic-safe text persistence
 * via ExperienceUnit fields already audited by the ExperienceStore redactors.
 */

import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";

import type { ExperienceUnit } from "../harness/experience-distiller.js";
import {
  ExperienceStore,
  type ExperienceStoreOptions,
} from "./experience-store.js";

// ---------------------------------------------------------------------------
// ADR decision record
// ---------------------------------------------------------------------------

export interface AdrDecisionRecord {
  id: string;
  title: string;
  why: string;
  invariant: string;
  boundPaths: string[];
  boundSymbols: string[];
  commitSha: string;
  stale: boolean;
  staleReason?: string;
  changedBoundPaths?: string[];
  /** ISO timestamp when the decision was extracted / last reconciled. */
  updatedAt: string;
}

export interface ExtractAdrDecisionsInput {
  diffText: string;
  rationaleText: string;
  commitSha: string;
  /** Optional clock override (tests). */
  now?: string;
  /**
   * When provided, each extracted decision is upserted into the store's
   * private layer (default). Pass `null` to skip persistence.
   */
  store?: ExperienceStore | null;
}

export interface ExtractAdrDecisionsResult {
  records: AdrDecisionRecord[];
  persistedUnitIds: string[];
}

export interface ReconcileMemoryStalenessInput {
  workspaceRoot: string;
  records: readonly AdrDecisionRecord[];
  /**
   * Explicit changed-file list. When omitted, runs
   * `git diff --name-only <recordCommit>..HEAD` per distinct commitSha.
   */
  changedFiles?: readonly string[];
  /** Optional clock override (tests). */
  now?: string;
  /** Injectable git diff runner (tests). */
  gitNameOnlyDiff?: (
    workspaceRoot: string,
    fromCommit: string,
  ) => string[];
}

export interface ReconcileMemoryStalenessResult {
  records: AdrDecisionRecord[];
  newlyStaleIds: string[];
}

export interface CodingPreference {
  /** Stable preference id (e.g. `style.no-default-exports`). */
  id: string;
  /** Human-readable preference / red-line rule. */
  text: string;
  /** `red_line` rules are listed first and never dropped before soft prefs. */
  kind?: "preference" | "red_line";
}

export const DEFAULT_PREFERENCE_CARD_MAX_TOKENS = 300;

const DIFF_PATH_RE = /^(?:\+\+\+\s+b\/|---\s+a\/)(.+)$/gmu;
const DIFF_GIT_HEADER_RE = /^diff --git a\/(.+?) b\/(.+)$/gmu;
const ADDED_SYMBOL_RE =
  /^\+\s*(?:export\s+)?(?:async\s+)?(?:function|class|type|interface|const|enum|let|var)\s+([A-Za-z_][A-Za-z0-9_]*)/gmu;
const ADR_BLOCK_RE =
  /(?:^|\n)\s*(?:ADR|Decision)\s*[:.#-]?\s*(.+?)(?:\n|$)/giu;
const WHY_RE = /(?:^|\n)\s*(?:Why|Rationale)\s*[:.-]\s*(.+?)(?:\n|$)/giu;
const INVARIANT_RE =
  /(?:^|\n)\s*(?:Invariant|Must|Red[- ]?line)\s*[:.-]\s*(.+?)(?:\n|$)/giu;
const TITLE_LINE_RE =
  /(?:^|\n)\s*(?:#{1,3}\s+|(?:Title|Decision)\s*[:.-]\s*)(.+?)(?:\n|$)/iu;

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

/** Rough tokens ≈ ceil(chars / 4), matching harness context-compactor. */
export function estimatePreferenceTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

function shaShort(parts: string[]): string {
  return createHash("sha256")
    .update(parts.join("|"), "utf8")
    .digest("hex")
    .slice(0, 20);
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

function extractBoundPaths(diffText: string): string[] {
  const paths: string[] = [];
  for (const match of diffText.matchAll(DIFF_GIT_HEADER_RE)) {
    const a = match[1] ? normalizePath(match[1]) : "";
    const b = match[2] ? normalizePath(match[2]) : "";
    if (a && a !== "/dev/null") paths.push(a);
    if (b && b !== "/dev/null") paths.push(b);
  }
  for (const match of diffText.matchAll(DIFF_PATH_RE)) {
    const raw = match[1]?.trim() ?? "";
    if (!raw || raw === "/dev/null") continue;
    paths.push(normalizePath(raw));
  }
  return uniqueSorted(paths);
}

function extractBoundSymbols(diffText: string): string[] {
  const symbols: string[] = [];
  for (const match of diffText.matchAll(ADDED_SYMBOL_RE)) {
    const name = match[1]?.trim();
    if (name) symbols.push(name);
  }
  return uniqueSorted(symbols);
}

function firstMatch(re: RegExp, text: string): string | undefined {
  re.lastIndex = 0;
  const match = re.exec(text);
  const value = match?.[1]?.trim();
  return value || undefined;
}

function allMatches(re: RegExp, text: string): string[] {
  const out: string[] = [];
  re.lastIndex = 0;
  for (const match of text.matchAll(re)) {
    const value = match[1]?.trim();
    if (value) out.push(value);
  }
  return out;
}

function defaultTitleFromPaths(paths: readonly string[]): string {
  if (paths.length === 0) return "Architectural decision";
  if (paths.length === 1) return `Decision bound to ${paths[0]}`;
  return `Decision spanning ${paths.length} paths`;
}

function defaultInvariant(
  symbols: readonly string[],
  paths: readonly string[],
): string {
  if (symbols.length > 0) {
    return `Preserve symbols ${symbols.slice(0, 4).join(", ")} across refactors`;
  }
  if (paths.length > 0) {
    return `Keep contracts in ${paths.slice(0, 3).join(", ")} stable`;
  }
  return "Preserve the stated architectural invariant";
}

/**
 * Convert an ADR record into an ExperienceUnit for private-layer persistence.
 * ADR metadata is encoded into existing ExperienceUnit fields (no schema fork).
 */
export function adrRecordToExperienceUnit(
  record: AdrDecisionRecord,
): ExperienceUnit {
  const pathTags = record.boundPaths.slice(0, 8).map((p) => `path:${p}`);
  const symbolTags = record.boundSymbols
    .slice(0, 8)
    .map((s) => `symbol:${s}`);
  return {
    id: record.id,
    status: record.stale ? "deprecated" : "observed_candidate",
    problemSignature: [
      `adr=${record.title}`,
      `commit=${record.commitSha}`,
      `paths=${record.boundPaths.slice(0, 6).join(",") || "-"}`,
      `symbols=${record.boundSymbols.slice(0, 6).join(",") || "-"}`,
    ].join(";"),
    domainTags: uniqueSorted([
      "domain:architecture",
      "kind:adr",
      ...pathTags,
      ...symbolTags,
    ]),
    approachSummary: record.why,
    pitfallsAvoided: [record.invariant],
    verificationSignals: uniqueSorted([
      `commit:${record.commitSha}`,
      ...(record.stale ? [`stale:${record.staleReason ?? "bound_change"}`] : []),
      ...record.boundPaths.slice(0, 8).map((p) => `bound_path:${p}`),
      ...record.boundSymbols.slice(0, 8).map((s) => `bound_symbol:${s}`),
    ]),
    confidenceScore: record.stale ? 0.15 : 0.7,
    verifiedRunCount: record.stale ? 0 : 1,
    failedRunCount: 0,
    lastVerifiedAt: record.updatedAt,
  };
}

/**
 * Best-effort reverse parse of an ExperienceUnit previously written by
 * {@link adrRecordToExperienceUnit}.
 */
export function experienceUnitToAdrRecord(
  unit: ExperienceUnit,
): AdrDecisionRecord | null {
  const sig = unit.problemSignature ?? "";
  const titleMatch = /adr=([^;]+)/u.exec(sig);
  const commitMatch = /commit=([^;]+)/u.exec(sig);
  if (!titleMatch?.[1] || !commitMatch?.[1]) return null;

  const boundPaths = unit.verificationSignals
    .filter((s) => s.startsWith("bound_path:"))
    .map((s) => s.slice("bound_path:".length));
  const boundSymbols = unit.verificationSignals
    .filter((s) => s.startsWith("bound_symbol:"))
    .map((s) => s.slice("bound_symbol:".length));
  const staleSignal = unit.verificationSignals.find((s) =>
    s.startsWith("stale:"),
  );
  const stale =
    unit.status === "deprecated" ||
    Boolean(staleSignal) ||
    unit.confidenceScore < 0.3;

  const record: AdrDecisionRecord = {
    id: unit.id,
    title: titleMatch[1].trim(),
    why: unit.approachSummary,
    invariant: unit.pitfallsAvoided[0] ?? "",
    boundPaths: uniqueSorted(boundPaths),
    boundSymbols: uniqueSorted(boundSymbols),
    commitSha: commitMatch[1].trim(),
    stale,
    updatedAt: unit.lastVerifiedAt ?? new Date(0).toISOString(),
  };
  if (staleSignal) {
    record.staleReason = staleSignal.slice("stale:".length) || "bound_change";
  } else if (stale) {
    record.staleReason = "deprecated_unit";
  }
  return record;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Deterministically extract structured ADR decisions from a unified diff +
 * rationale text, optionally persisting them into ExperienceStore private layer.
 */
export function extractAdrDecisionsFromDiff(
  input: ExtractAdrDecisionsInput,
): ExtractAdrDecisionsResult {
  const commitSha = input.commitSha.trim() || "unknown";
  const now = input.now ?? new Date().toISOString();
  const boundPaths = extractBoundPaths(input.diffText);
  const boundSymbols = extractBoundSymbols(input.diffText);
  const rationale = input.rationaleText.trim();

  const adrTitles = allMatches(ADR_BLOCK_RE, rationale);
  const whys = allMatches(WHY_RE, rationale);
  const invariants = allMatches(INVARIANT_RE, rationale);
  const headingTitle = firstMatch(TITLE_LINE_RE, rationale);

  const titles =
    adrTitles.length > 0
      ? adrTitles
      : headingTitle
        ? [headingTitle]
        : boundPaths.length > 0 || rationale.length > 0
          ? [defaultTitleFromPaths(boundPaths)]
          : [];

  if (titles.length === 0) {
    return { records: [], persistedUnitIds: [] };
  }

  const records: AdrDecisionRecord[] = titles.map((title, index) => {
    const why =
      whys[index] ??
      whys[0] ??
      (rationale
        ? rationale.split(/\n+/u).map((l) => l.trim()).find((l) => l.length > 12) ??
          rationale.slice(0, 240)
        : "Decision captured from diff context");
    const invariant =
      invariants[index] ??
      invariants[0] ??
      defaultInvariant(boundSymbols, boundPaths);
    const id = `adr_${shaShort([commitSha, title, boundPaths.join(","), String(index)])}`;
    return {
      id,
      title: title.slice(0, 200),
      why: why.slice(0, 600),
      invariant: invariant.slice(0, 400),
      boundPaths: [...boundPaths],
      boundSymbols: [...boundSymbols],
      commitSha,
      stale: false,
      updatedAt: now,
    };
  });

  const persistedUnitIds: string[] = [];
  if (input.store) {
    for (const record of records) {
      const unit = adrRecordToExperienceUnit(record);
      input.store.upsertPrivateUnit(unit);
      persistedUnitIds.push(unit.id);
    }
  }

  return { records, persistedUnitIds };
}

function defaultGitNameOnlyDiff(
  workspaceRoot: string,
  fromCommit: string,
): string[] {
  const result = spawnSync(
    "git",
    ["diff", "--name-only", `${fromCommit}..HEAD`],
    {
      cwd: workspaceRoot,
      encoding: "utf8",
      maxBuffer: 10 * 1024 * 1024,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: "0",
        GIT_EDITOR: "true",
      },
    },
  );
  if (result.status !== 0) {
    return [];
  }
  return (result.stdout ?? "")
    .split(/\r?\n/u)
    .map((line) => normalizePath(line))
    .filter(Boolean);
}

/**
 * Mark ADR memories stale when their bound paths (or symbol-bearing files)
 * changed since the recorded commit. Uses explicit `changedFiles` when given;
 * otherwise queries git for each distinct commitSha.
 */
export function reconcileMemoryStaleness(
  input: ReconcileMemoryStalenessInput,
): ReconcileMemoryStalenessResult {
  const now = input.now ?? new Date().toISOString();
  const gitDiff = input.gitNameOnlyDiff ?? defaultGitNameOnlyDiff;
  const explicitChanged = input.changedFiles
    ? uniqueSorted(input.changedFiles.map(normalizePath))
    : null;

  const changedByCommit = new Map<string, string[]>();
  const newlyStaleIds: string[] = [];
  const records: AdrDecisionRecord[] = [];

  for (const record of input.records) {
    const changedFiles =
      explicitChanged ??
      (() => {
        const cached = changedByCommit.get(record.commitSha);
        if (cached) return cached;
        const fresh = uniqueSorted(
          gitDiff(input.workspaceRoot, record.commitSha),
        );
        changedByCommit.set(record.commitSha, fresh);
        return fresh;
      })();

    const boundSet = new Set(record.boundPaths.map(normalizePath));
    const changedBoundPaths = changedFiles.filter((file) => boundSet.has(file));

    // Symbol heuristic: if any bound path changed, treat bound symbols as
    // potentially invalidated (path-level is the durable git signal).
    if (changedBoundPaths.length === 0) {
      records.push({
        ...record,
        stale: record.stale === true,
        updatedAt: now,
        ...(record.staleReason ? { staleReason: record.staleReason } : {}),
        ...(record.changedBoundPaths
          ? { changedBoundPaths: [...record.changedBoundPaths] }
          : {}),
      });
      continue;
    }

    const next: AdrDecisionRecord = {
      ...record,
      stale: true,
      staleReason: `bound_paths_changed_since_${record.commitSha.slice(0, 12)}`,
      changedBoundPaths,
      updatedAt: now,
    };
    if (!record.stale) {
      newlyStaleIds.push(record.id);
    }
    records.push(next);
  }

  return { records, newlyStaleIds };
}

/**
 * Render user coding preferences & red-line rules into a deterministic,
 * cache-friendly block capped at `maxTokens` (default 300).
 */
export function buildCompactPreferenceCard(
  preferences: readonly CodingPreference[],
  maxTokens: number = DEFAULT_PREFERENCE_CARD_MAX_TOKENS,
): string {
  const cap =
    typeof maxTokens === "number" && Number.isFinite(maxTokens) && maxTokens > 0
      ? Math.floor(maxTokens)
      : DEFAULT_PREFERENCE_CARD_MAX_TOKENS;

  const sorted = [...preferences]
    .filter((pref) => pref && typeof pref.text === "string" && pref.text.trim())
    .map((pref) => ({
      id: (pref.id || "pref").trim(),
      text: pref.text.trim(),
      kind: pref.kind === "red_line" ? ("red_line" as const) : ("preference" as const),
    }))
    .sort((a, b) => {
      const kindRank = (k: "red_line" | "preference") =>
        k === "red_line" ? 0 : 1;
      return (
        kindRank(a.kind) - kindRank(b.kind) ||
        a.id.localeCompare(b.id) ||
        a.text.localeCompare(b.text)
      );
    });

  const header = "## Coding Preferences";
  const lines: string[] = [header];
  let tokens = estimatePreferenceTokens(header);

  for (const pref of sorted) {
    const label = pref.kind === "red_line" ? "RED_LINE" : "PREF";
    const line = `- [${label}] ${pref.id}: ${pref.text}`;
    const lineTokens = estimatePreferenceTokens(line);
    if (tokens + lineTokens > cap) {
      break;
    }
    lines.push(line);
    tokens += lineTokens;
  }

  if (lines.length === 1) {
    const empty = `${header}\n- (none)`;
    return estimatePreferenceTokens(empty) <= cap ? empty : header;
  }

  return lines.join("\n");
}

/** Convenience: create a private-only ExperienceStore for ADR persistence. */
export function createAdrExperienceStore(
  options: ExperienceStoreOptions = {},
): ExperienceStore {
  return new ExperienceStore({
    ...options,
    allowCrossUserExport: options.allowCrossUserExport === true,
  });
}
