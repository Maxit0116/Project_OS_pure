/**
 * X2-C — Read-Only Parallel Scout Coordinator.
 *
 * Dispatches 2–4 read-only reconnaissance scouts in parallel across disjoint
 * repo slices / questions. Each scout is capped by a strict read-only tool
 * allowlist and per-scout token / wall-clock budget. Overlapping file
 * references are deduplicated, then synthesized into a compact ≤1200-token
 * structured brief for the main coding agent.
 */

import { resolve } from "node:path";

import { normalizeRelPath, WorktreeOrchestratorError } from "./git-utils.js";

/** Strict read-only tool allowlist for scout children. */
export const SCOUT_READONLY_TOOLS = [
  "glob",
  "grep",
  "read_file",
  "list_dir",
] as const;

export type ScoutReadOnlyTool = (typeof SCOUT_READONLY_TOOLS)[number];

const WRITE_TOOL_PATTERN =
  /^(edit_|write_|apply_|bash|run_shell|run_diagnostics|mcp_|delegate_)/u;

/** Hard cap on the synthesized brief (~4 chars/token heuristic). */
export const SCOUT_BRIEF_MAX_TOKENS = 1_200;
export const SCOUT_BRIEF_MAX_CHARS = SCOUT_BRIEF_MAX_TOKENS * 4;

export const DEFAULT_SCOUT_MAX_TOKENS = 4_000;
export const DEFAULT_SCOUT_MAX_WALL_CLOCK_MS = 30_000;
export const DEFAULT_SCOUT_MIN_COUNT = 2;
export const DEFAULT_SCOUT_MAX_COUNT = 4;

export interface ScoutSlice {
  id: string;
  /** Focused reconnaissance question for this scout. */
  question: string;
  /** Disjoint workspace-relative path prefixes this scout may inspect. */
  pathPrefixes: string[];
}

export interface ScoutToolCall {
  tool: string;
  args?: Record<string, unknown>;
}

export interface ScoutFileHit {
  path: string;
  role?: string;
  lineRange?: string;
  note?: string;
}

export interface ScoutFinding {
  scoutId: string;
  files: ScoutFileHit[];
  symbols: string[];
  notes: string[];
  tokensUsed: number;
  durationMs: number;
  toolCalls?: number;
  truncated?: boolean;
  error?: string;
}

export interface ScoutContext {
  repoRoot: string;
  slice: ScoutSlice;
  allowlist: readonly ScoutReadOnlyTool[];
  maxTokens: number;
  maxWallClockMs: number;
  signal: AbortSignal;
  /** Refuse non-allowlisted / write tools. */
  assertReadOnlyTool: (toolName: string) => void;
}

export interface ScoutFileBriefEntry {
  path: string;
  roles: string[];
  scoutIds: string[];
  notes: string[];
}

export interface ScoutAnswerEntry {
  scoutId: string;
  question: string;
  summary: string;
}

export interface ScoutBrief {
  files: ScoutFileBriefEntry[];
  symbols: string[];
  answers: ScoutAnswerEntry[];
  /** Estimated tokens of {@link text} (chars/4). */
  tokenEstimate: number;
  /** Compact structured brief, always ≤ {@link SCOUT_BRIEF_MAX_TOKENS} tokens. */
  text: string;
  scoutCount: number;
  truncated: boolean;
}

export interface ParallelScoutOptions {
  repoRoot: string;
  /** 2–4 disjoint reconnaissance slices. */
  slices: ScoutSlice[];
  /** Injected scout executor (tests / production agent runner). */
  runScout: (ctx: ScoutContext) => Promise<ScoutFinding>;
  maxTokensPerScout?: number;
  maxWallClockMsPerScout?: number;
  briefMaxTokens?: number;
  signal?: AbortSignal;
}

export function isScoutReadOnlyTool(name: string): name is ScoutReadOnlyTool {
  return (SCOUT_READONLY_TOOLS as readonly string[]).includes(name);
}

export function isScoutWriteTool(name: string): boolean {
  return WRITE_TOOL_PATTERN.test(name) || name === "bash" || name === "edit_file";
}

export function assertScoutReadOnlyTool(toolName: string): void {
  if (!isScoutReadOnlyTool(toolName) || isScoutWriteTool(toolName)) {
    throw new WorktreeOrchestratorError(
      "scout_read_only_violation",
      `Scout refused non-allowlisted / write tool "${toolName}"`,
    );
  }
}

/** Rough token estimate used for the brief budget (chars / 4). */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}

function clampScoutCount(n: number): number {
  return Math.min(
    DEFAULT_SCOUT_MAX_COUNT,
    Math.max(DEFAULT_SCOUT_MIN_COUNT, Math.floor(n)),
  );
}

function validateSlices(slices: readonly ScoutSlice[]): ScoutSlice[] {
  if (slices.length < DEFAULT_SCOUT_MIN_COUNT) {
    throw new WorktreeOrchestratorError(
      "scout_slice_count",
      `Scout coordinator requires at least ${DEFAULT_SCOUT_MIN_COUNT} slices`,
    );
  }
  const limited = slices.slice(0, clampScoutCount(slices.length));
  for (const slice of limited) {
    if (!slice.id.trim()) {
      throw new WorktreeOrchestratorError("scout_slice_id", "Scout slice id is required");
    }
    if (!slice.question.trim()) {
      throw new WorktreeOrchestratorError(
        "scout_slice_question",
        `Scout slice '${slice.id}' is missing a question`,
      );
    }
    if (!slice.pathPrefixes.length) {
      throw new WorktreeOrchestratorError(
        "scout_slice_paths",
        `Scout slice '${slice.id}' must declare at least one path prefix`,
      );
    }
  }
  // Soft-check disjointness: warn via error only when two slices share an exact equal prefix set overlap.
  for (let i = 0; i < limited.length; i += 1) {
    for (let j = i + 1; j < limited.length; j += 1) {
      const a = limited[i]!;
      const b = limited[j]!;
      for (const left of a.pathPrefixes) {
        for (const right of b.pathPrefixes) {
          const l = normalizeRelPath(left);
          const r = normalizeRelPath(right);
          if (l === r) {
            throw new WorktreeOrchestratorError(
              "scout_slice_overlap",
              `Scout slices '${a.id}' and '${b.id}' share path prefix '${l}'`,
            );
          }
        }
      }
    }
  }
  return limited.map((s) => ({
    id: s.id,
    question: s.question,
    pathPrefixes: s.pathPrefixes.map(normalizeRelPath),
  }));
}

function whenAborted(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    if (signal.aborted) {
      reject(new WorktreeOrchestratorError("aborted", "Scout aborted"));
      return;
    }
    signal.addEventListener(
      "abort",
      () => reject(new WorktreeOrchestratorError("aborted", "Scout aborted")),
      { once: true },
    );
  });
}

async function runScoutWithBudget(
  options: ParallelScoutOptions,
  slice: ScoutSlice,
  maxTokens: number,
  maxWallClockMs: number,
): Promise<ScoutFinding> {
  const controller = new AbortController();
  const parent = options.signal;
  const onParentAbort = () => controller.abort();
  if (parent) {
    if (parent.aborted) controller.abort();
    else parent.addEventListener("abort", onParentAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), maxWallClockMs);
  const started = Date.now();
  try {
    const finding = await Promise.race([
      options.runScout({
        repoRoot: resolve(options.repoRoot),
        slice,
        allowlist: SCOUT_READONLY_TOOLS,
        maxTokens,
        maxWallClockMs,
        signal: controller.signal,
        assertReadOnlyTool: assertScoutReadOnlyTool,
      }),
      whenAborted(controller.signal),
    ]);
    return {
      ...finding,
      scoutId: finding.scoutId || slice.id,
      durationMs: finding.durationMs || Math.max(1, Date.now() - started),
      tokensUsed: Math.min(finding.tokensUsed, maxTokens),
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      scoutId: slice.id,
      files: [],
      symbols: [],
      notes: [`scout_failed: ${message}`],
      tokensUsed: 0,
      durationMs: Math.max(1, Date.now() - started),
      truncated: true,
      error: message,
    };
  } finally {
    clearTimeout(timer);
    if (parent) parent.removeEventListener("abort", onParentAbort);
  }
}

/** Deduplicate overlapping file references across scout findings. */
export function dedupeScoutFiles(
  findings: readonly ScoutFinding[],
): ScoutFileBriefEntry[] {
  const map = new Map<string, ScoutFileBriefEntry>();
  for (const finding of findings) {
    for (const hit of finding.files) {
      const path = normalizeRelPath(hit.path);
      if (!path) continue;
      const existing = map.get(path);
      const role = hit.role?.trim() || "relevant";
      const note = hit.note?.trim();
      if (!existing) {
        map.set(path, {
          path,
          roles: [role],
          scoutIds: [finding.scoutId],
          notes: note ? [note] : [],
        });
        continue;
      }
      if (!existing.scoutIds.includes(finding.scoutId)) {
        existing.scoutIds.push(finding.scoutId);
      }
      if (!existing.roles.includes(role)) {
        existing.roles.push(role);
      }
      if (note && !existing.notes.includes(note)) {
        existing.notes.push(note);
      }
    }
  }
  return [...map.values()].sort((a, b) => a.path.localeCompare(b.path));
}

function dedupeSymbols(findings: readonly ScoutFinding[]): string[] {
  const set = new Set<string>();
  for (const finding of findings) {
    for (const sym of finding.symbols) {
      const value = sym.trim();
      if (value) set.add(value);
    }
  }
  return [...set].sort();
}

function buildAnswers(
  slices: readonly ScoutSlice[],
  findings: readonly ScoutFinding[],
): ScoutAnswerEntry[] {
  const byId = new Map(findings.map((f) => [f.scoutId, f]));
  return slices.map((slice) => {
    const finding = byId.get(slice.id);
    const parts: string[] = [];
    if (finding?.notes.length) {
      parts.push(finding.notes.slice(0, 3).join("; "));
    }
    if (finding?.files.length) {
      parts.push(
        `files=${finding.files
          .slice(0, 5)
          .map((f) => normalizeRelPath(f.path))
          .join(",")}`,
      );
    }
    if (finding?.error) {
      parts.push(`error=${finding.error}`);
    }
    return {
      scoutId: slice.id,
      question: slice.question,
      summary: parts.join(" | ") || "(no findings)",
    };
  });
}

/**
 * Render a compact structured brief and trim to the token budget.
 * Prefer keeping files + symbols; truncate answers last.
 */
export function synthesizeScoutBrief(
  slices: readonly ScoutSlice[],
  findings: readonly ScoutFinding[],
  briefMaxTokens = SCOUT_BRIEF_MAX_TOKENS,
): ScoutBrief {
  const files = dedupeScoutFiles(findings);
  const symbols = dedupeSymbols(findings);
  const answers = buildAnswers(slices, findings);
  const truncated = findings.some((f) => Boolean(f.truncated || f.error));

  const render = (
    fileEntries: ScoutFileBriefEntry[],
    symbolEntries: string[],
    answerEntries: ScoutAnswerEntry[],
  ): string => {
    const lines: string[] = [
      "# Scout Brief",
      `scouts=${slices.length} files=${fileEntries.length} symbols=${symbolEntries.length}`,
      "",
      "## Files",
    ];
    for (const file of fileEntries) {
      const roles = file.roles.join("|");
      const scouts = file.scoutIds.join(",");
      const note = file.notes[0] ? ` — ${file.notes[0]}` : "";
      lines.push(`- ${file.path} [${roles}] (${scouts})${note}`);
    }
    lines.push("", "## Symbols");
    if (symbolEntries.length === 0) {
      lines.push("- (none)");
    } else {
      lines.push(`- ${symbolEntries.join(", ")}`);
    }
    lines.push("", "## Answers");
    for (const answer of answerEntries) {
      lines.push(`- [${answer.scoutId}] ${answer.question}`);
      lines.push(`  ${answer.summary}`);
    }
    return lines.join("\n");
  };

  let fileEntries = files;
  let symbolEntries = symbols;
  let answerEntries = answers;
  let text = render(fileEntries, symbolEntries, answerEntries);
  let tokenEstimate = estimateTokens(text);

  // Shrink answers first, then symbols, then files — keep structure intact.
  while (tokenEstimate > briefMaxTokens && answerEntries.length > 0) {
    answerEntries = answerEntries.slice(0, -1);
    text = render(fileEntries, symbolEntries, answerEntries);
    tokenEstimate = estimateTokens(text);
  }
  while (tokenEstimate > briefMaxTokens && symbolEntries.length > 0) {
    symbolEntries = symbolEntries.slice(0, Math.max(0, symbolEntries.length - 3));
    text = render(fileEntries, symbolEntries, answerEntries);
    tokenEstimate = estimateTokens(text);
  }
  while (tokenEstimate > briefMaxTokens && fileEntries.length > 0) {
    fileEntries = fileEntries.slice(0, -1);
    text = render(fileEntries, symbolEntries, answerEntries);
    tokenEstimate = estimateTokens(text);
  }
  if (tokenEstimate > briefMaxTokens) {
    const maxChars = briefMaxTokens * 4;
    text = `${text.slice(0, Math.max(0, maxChars - 1))}…`;
    tokenEstimate = estimateTokens(text);
  }

  return {
    files: fileEntries,
    symbols: symbolEntries,
    answers: answerEntries,
    tokenEstimate,
    text,
    scoutCount: slices.length,
    truncated: truncated || files.length !== fileEntries.length,
  };
}

/**
 * Dispatch 2–4 read-only scouts in parallel and synthesize a ≤1200-token brief.
 */
export async function runParallelScouts(
  options: ParallelScoutOptions,
): Promise<ScoutBrief> {
  const slices = validateSlices(options.slices);
  const maxTokens = options.maxTokensPerScout ?? DEFAULT_SCOUT_MAX_TOKENS;
  const maxWallClockMs =
    options.maxWallClockMsPerScout ?? DEFAULT_SCOUT_MAX_WALL_CLOCK_MS;
  const briefMaxTokens = options.briefMaxTokens ?? SCOUT_BRIEF_MAX_TOKENS;

  const findings = await Promise.all(
    slices.map((slice) =>
      runScoutWithBudget(options, slice, maxTokens, maxWallClockMs),
    ),
  );

  return synthesizeScoutBrief(slices, findings, briefMaxTokens);
}
