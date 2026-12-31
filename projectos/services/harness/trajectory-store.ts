/**
 * Path C V15-3 — Trajectory Store & Self-Improvement Regression Generator.
 *
 * Persists sanitized coding-agent run trajectories (tool calls, stopReason,
 * token/cache profile, git diff paths, verifier diagnostics) so failed runs
 * become durable evidence for regression fixtures and self-improvement reports.
 *
 * Modular by design: no imports from agent-tool-loop.ts or DeepSeek runners.
 */
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import {
  createDurableFilePersistencePrimitives,
  writeDurableTextReplacing,
} from "../../persistence/durable-file.js";

/** AG-14 trajectory failure taxonomy (kept local — harness must not import evals). */
export type TrajectoryFailureClass =
  | "context_overflow"
  | "edit_mismatch"
  | "stuck_loop"
  | "test_regression"
  | "permission_denied"
  | "timeout_or_hang"
  | "incomplete_plan"
  | "unknown";

export interface CodingTrajectoryTokens {
  input: number;
  output: number;
  cachedInput: number;
  subagentTokens: number;
  effectiveTokens: number;
}

export interface CodingTrajectoryToolCall {
  turn: number;
  name: string;
  argsSummary: string;
  ok: boolean;
  durationMs: number;
  outputPreview: string;
}

export interface CodingTrajectoryRecord {
  trajectoryId: string;
  timestamp: string;
  taskId: string;
  suite: string;
  runner: string;
  model: string;
  passed: boolean;
  stopReason: string;
  turns: number;
  durationMs: number;
  tokens: CodingTrajectoryTokens;
  toolCalls: CodingTrajectoryToolCall[];
  changedPaths: string[];
  verifierSummary?: string;
  /** V21: dead-end circuit-breaker pivots / hard-blocks. */
  deadEndBreakerTriggers?: number;
  /** V24 Path #3: git-native dead-end rollbacks (0 or 1). */
  deadEndRollbacks?: number;
  /**
   * V26: dead-end rollback backend armed for this run
   * (`git` | `snapshot` | `disabled`).
   */
  rollbackBackend?: "git" | "snapshot" | "disabled";
  /** V21: behavioral-verification nudges injected. */
  behavioralNudges?: number;
  /**
   * V27/V27.1: count of tool-output stubs created by long-horizon
   * KV-safe context compaction.
   */
  compactedToolOutputs?: number;
  /**
   * V27/V27.1: approximate characters saved by long-horizon context
   * compaction.
   */
  compactedCharsSaved?: number;
  /**
   * V29 Track A / V28 Track B: true when clean-context architectural
   * diagnosis was injected after a dead-end rollback.
   */
  rollbackDiagnosisUsed?: boolean;
  /**
   * V29 Track A: count of cross-file `[TS Diagnostics]` caller lines
   * actually surfaced to the model this run (post compact/debounce).
   */
  crossFileDiagnosticsSurfaced?: number;
  /**
   * V29 Track A: count of `[Import Cycle]` lines surfaced this run.
   */
  importCycleDiagnosticsSurfaced?: number;
  /** V21 Path #4: SPEC/contract verifier counters. */
  specVerifier?: {
    checks: number;
    catches: number;
    repairs: number;
  };
  failureClass?: TrajectoryFailureClass;
  errorSummary?: string;
}

export interface TrajectoryFailureCluster {
  failureClass: string;
  stopReason: string;
  count: number;
  taskIds: string[];
  trajectoryIds: string[];
}

export interface TrajectoryFailureHotspot {
  key: string;
  failureClass: string;
  stopReason: string;
  count: number;
  share: number;
}

export interface TrajectoryFailureAnalysis {
  totalRecords: number;
  failedCount: number;
  passedCount: number;
  clusters: TrajectoryFailureCluster[];
  topHotspots: TrajectoryFailureHotspot[];
  zeroDiffRate: number;
  budgetExhaustionRate: number;
  markdownReport: string;
}

export interface RegressionCaseManifest {
  schemaVersion: 1;
  sourceTrajectoryId: string;
  taskId: string;
  suite: string;
  runner: string;
  model: string;
  failureSignature: {
    failureClass: string;
    stopReason: string;
    zeroDiff: boolean;
  };
  /** Deterministic invariant the promoted eval case should enforce. */
  expectedInvariant: string;
  sanitizedTraceSummary: {
    turns: number;
    durationMs: number;
    toolCallNames: string[];
    changedPathCount: number;
    changedPaths: string[];
    verifierSummary?: string;
    errorSummary?: string;
    tokens: CodingTrajectoryTokens;
  };
}

export interface TrajectoryStoreOptions {
  /** Root directory for JSONL + per-run JSON. Defaults outside the repo. */
  dir?: string;
  /** Soft cap on persisted tool-call rows (oldest kept first). */
  maxToolCalls?: number;
  /** Soft cap on argsSummary / outputPreview character length. */
  previewMaxChars?: number;
}

export const DEFAULT_TRAJECTORY_STORE_DIR = join(
  tmpdir(),
  "projectos-trajectories",
);
export const TRAJECTORY_JSONL_NAME = "trajectories.jsonl";
export const TRAJECTORY_RUNS_DIR_NAME = "runs";
export const DEFAULT_MAX_TOOL_CALLS = 200;
export const DEFAULT_PREVIEW_MAX_CHARS = 800;
export const REDACTED_SECRET_PLACEHOLDER = "[REDACTED]";

const persistence = createDurableFilePersistencePrimitives();

/**
 * Patterns that must never land on disk in trajectory artifacts.
 * Fake test keys like `sk-test-fake-0000` are intentionally matched.
 */
const TRAJECTORY_SECRET_PATTERNS: readonly RegExp[] = [
  // Named env assignments used by eval / build runners
  /\b(?:DEEPSEEK_API_KEY|GROK_BUILD_API_KEY|CURSOR_API_KEY|OPENAI_API_KEY|ANTHROPIC_API_KEY|AWS_SECRET_ACCESS_KEY|AWS_ACCESS_KEY_ID)\s*=\s*["']?[^\s"'\\]+["']?/giu,
  // Authorization header (Bearer or raw token)
  /\bAuthorization\s*:\s*Bearer\s+[A-Za-z0-9._~+/=-]+/giu,
  /\bAuthorization\s*:\s*[A-Za-z0-9._~+/=-]+/giu,
  // Bearer tokens outside headers
  /\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/giu,
  // Provider API key shapes
  /\bsk-[A-Za-z0-9_-]{4,}\b/gu,
  /\bkey_[A-Za-z0-9_-]{4,}\b/gu,
  /\bxai-[A-Za-z0-9_-]{4,}\b/gu,
  // GitHub PATs / tokens
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/gu,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/gu,
  // AWS access key ids
  /\bAKIA[0-9A-Z]{16}\b/gu,
  // Generic api_key / api-key assignments
  /\bapi[_-]?key["']?\s*[:=]\s*["']?[A-Za-z0-9._~+/=-]{8,}/giu,
];

const BUDGET_EXHAUSTION_STOP_REASONS = new Set([
  "token_budget",
  "cost_budget",
  "max_turns",
  "wall_clock",
  "budget_exhausted",
]);

function clonePattern(pattern: RegExp): RegExp {
  return new RegExp(pattern.source, pattern.flags);
}

function redactString(text: string): string {
  return TRAJECTORY_SECRET_PATTERNS.reduce(
    (current, pattern) =>
      current.replace(clonePattern(pattern), REDACTED_SECRET_PLACEHOLDER),
    text,
  );
}

/**
 * Recursively scrub secrets from any JSON-serializable value before disk I/O.
 * Walks strings inside nested objects/arrays (tool args, outputs, summaries).
 */
export function redactTrajectorySecrets<T>(value: T): T {
  if (typeof value === "string") {
    return redactString(value) as T;
  }
  if (Array.isArray(value)) {
    return value.map((entry) => redactTrajectorySecrets(entry)) as T;
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(
      value as Record<string, unknown>,
    )) {
      out[key] = redactTrajectorySecrets(child);
    }
    return out as T;
  }
  return value;
}

function safeTrajectoryId(id: string): string {
  const trimmed = id.trim();
  if (!trimmed || trimmed.length > 200 || /[\\/\0]/u.test(trimmed)) {
    throw new Error(`Unsafe trajectoryId: ${JSON.stringify(id)}`);
  }
  return trimmed.replace(/[^A-Za-z0-9._-]+/gu, "_");
}

function clampPreview(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars)}…[truncated ${text.length - maxChars} chars]`;
}

function normalizeTokens(
  tokens: CodingTrajectoryTokens | undefined,
): CodingTrajectoryTokens {
  return {
    input: Math.max(0, Number(tokens?.input) || 0),
    output: Math.max(0, Number(tokens?.output) || 0),
    cachedInput: Math.max(0, Number(tokens?.cachedInput) || 0),
    subagentTokens: Math.max(0, Number(tokens?.subagentTokens) || 0),
    effectiveTokens: Math.max(0, Number(tokens?.effectiveTokens) || 0),
  };
}

function boundToolCalls(
  toolCalls: readonly CodingTrajectoryToolCall[] | undefined,
  maxToolCalls: number,
  previewMaxChars: number,
): CodingTrajectoryToolCall[] {
  const list = Array.isArray(toolCalls) ? toolCalls.slice(0, maxToolCalls) : [];
  return list.map((call) => ({
    turn: Number(call.turn) || 0,
    name: String(call.name ?? ""),
    argsSummary: clampPreview(String(call.argsSummary ?? ""), previewMaxChars),
    ok: Boolean(call.ok),
    durationMs: Math.max(0, Number(call.durationMs) || 0),
    outputPreview: clampPreview(
      String(call.outputPreview ?? ""),
      previewMaxChars,
    ),
  }));
}

function sanitizeRecord(
  record: CodingTrajectoryRecord,
  maxToolCalls: number,
  previewMaxChars: number,
): CodingTrajectoryRecord {
  const trajectoryId = safeTrajectoryId(record.trajectoryId);
  const bounded: CodingTrajectoryRecord = {
    trajectoryId,
    timestamp: String(record.timestamp || new Date().toISOString()),
    taskId: String(record.taskId ?? ""),
    suite: String(record.suite ?? ""),
    runner: String(record.runner ?? ""),
    model: String(record.model ?? ""),
    passed: Boolean(record.passed),
    stopReason: String(record.stopReason ?? "unknown"),
    turns: Math.max(0, Number(record.turns) || 0),
    durationMs: Math.max(0, Number(record.durationMs) || 0),
    tokens: normalizeTokens(record.tokens),
    toolCalls: boundToolCalls(record.toolCalls, maxToolCalls, previewMaxChars),
    changedPaths: Array.isArray(record.changedPaths)
      ? record.changedPaths.map((p) => String(p))
      : [],
    ...(record.verifierSummary !== undefined
      ? { verifierSummary: String(record.verifierSummary) }
      : {}),
    ...(record.deadEndBreakerTriggers !== undefined
      ? {
          deadEndBreakerTriggers: Math.max(
            0,
            Number(record.deadEndBreakerTriggers) || 0,
          ),
        }
      : {}),
    ...(record.deadEndRollbacks !== undefined
      ? {
          deadEndRollbacks: Math.max(
            0,
            Number(record.deadEndRollbacks) || 0,
          ),
        }
      : {}),
    ...(record.rollbackBackend === "git" ||
    record.rollbackBackend === "snapshot" ||
    record.rollbackBackend === "disabled"
      ? { rollbackBackend: record.rollbackBackend }
      : {}),
    ...(record.behavioralNudges !== undefined
      ? {
          behavioralNudges: Math.max(
            0,
            Number(record.behavioralNudges) || 0,
          ),
        }
      : {}),
    ...(record.compactedToolOutputs !== undefined
      ? {
          compactedToolOutputs: Math.max(
            0,
            Number(record.compactedToolOutputs) || 0,
          ),
        }
      : {}),
    ...(record.compactedCharsSaved !== undefined
      ? {
          compactedCharsSaved: Math.max(
            0,
            Number(record.compactedCharsSaved) || 0,
          ),
        }
      : {}),
    ...(record.rollbackDiagnosisUsed === true
      ? { rollbackDiagnosisUsed: true }
      : {}),
    ...(record.crossFileDiagnosticsSurfaced !== undefined
      ? {
          crossFileDiagnosticsSurfaced: Math.max(
            0,
            Number(record.crossFileDiagnosticsSurfaced) || 0,
          ),
        }
      : {}),
    ...(record.importCycleDiagnosticsSurfaced !== undefined
      ? {
          importCycleDiagnosticsSurfaced: Math.max(
            0,
            Number(record.importCycleDiagnosticsSurfaced) || 0,
          ),
        }
      : {}),
    ...(record.specVerifier
      ? {
          specVerifier: {
            checks: Math.max(0, Number(record.specVerifier.checks) || 0),
            catches: Math.max(0, Number(record.specVerifier.catches) || 0),
            repairs: Math.max(0, Number(record.specVerifier.repairs) || 0),
          },
        }
      : {}),
    ...(record.failureClass !== undefined
      ? { failureClass: record.failureClass }
      : {}),
    ...(record.errorSummary !== undefined
      ? { errorSummary: String(record.errorSummary) }
      : {}),
  };
  return redactTrajectorySecrets(bounded);
}

function isTrajectoryRecord(value: unknown): value is CodingTrajectoryRecord {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const row = value as Record<string, unknown>;
  return (
    typeof row.trajectoryId === "string" &&
    typeof row.taskId === "string" &&
    typeof row.passed === "boolean" &&
    typeof row.stopReason === "string" &&
    Array.isArray(row.toolCalls) &&
    Array.isArray(row.changedPaths) &&
    row.tokens !== null &&
    typeof row.tokens === "object"
  );
}

function isZeroDiff(record: CodingTrajectoryRecord): boolean {
  return !record.passed && record.changedPaths.length === 0;
}

function isBudgetExhaustion(record: CodingTrajectoryRecord): boolean {
  const reason = record.stopReason.trim().toLowerCase();
  if (BUDGET_EXHAUSTION_STOP_REASONS.has(reason)) return true;
  return /budget|max[_-]?turns|wall[_-]?clock|token[_-]?limit/i.test(
    record.stopReason,
  );
}

function expectedInvariantFor(record: CodingTrajectoryRecord): string {
  const failureClass = record.failureClass ?? "unknown";
  if (isZeroDiff(record)) {
    return `must_produce_workspace_diff_when_failure_class_is_${failureClass}`;
  }
  if (isBudgetExhaustion(record)) {
    return `must_not_exhaust_budget_before_meaningful_edit_${failureClass}`;
  }
  return `must_not_reproduce_failure_class_${failureClass}`;
}

function buildMarkdownReport(analysis: Omit<TrajectoryFailureAnalysis, "markdownReport">): string {
  const lines: string[] = [];
  lines.push(`# Trajectory self-improvement report`);
  lines.push("");
  lines.push(`Generated from **${analysis.totalRecords}** stored trajectories.`);
  lines.push("");
  lines.push(`## Headline`);
  lines.push("");
  lines.push(`| Metric | Value |`);
  lines.push(`|---|---:|`);
  lines.push(`| Passed | ${analysis.passedCount} |`);
  lines.push(`| Failed | ${analysis.failedCount} |`);
  lines.push(
    `| Zero-diff rate (failed, no changed paths) | ${(analysis.zeroDiffRate * 100).toFixed(1)}% |`,
  );
  lines.push(
    `| Budget-exhaustion rate (failed) | ${(analysis.budgetExhaustionRate * 100).toFixed(1)}% |`,
  );
  lines.push("");
  lines.push(`## Failure hotspots (\`failureClass\` × \`stopReason\`)`);
  lines.push("");
  if (analysis.topHotspots.length === 0) {
    lines.push(`_No failed trajectories._`);
  } else {
    lines.push(`| Rank | Cluster | Count | Share of failures |`);
    lines.push(`|---:|---|---:|---:|`);
    analysis.topHotspots.forEach((hotspot, index) => {
      lines.push(
        `| ${index + 1} | \`${hotspot.key}\` | ${hotspot.count} | ${(hotspot.share * 100).toFixed(1)}% |`,
      );
    });
  }
  lines.push("");
  lines.push(`## Actionable next steps`);
  lines.push("");
  if (analysis.failedCount === 0) {
    lines.push(`- No failures to promote — keep collecting trajectories.`);
  } else {
    if (analysis.zeroDiffRate > 0) {
      lines.push(
        `- Zero-diff failures are ${(analysis.zeroDiffRate * 100).toFixed(1)}% of fails — tighten finish gates / explore→edit nudges and export regression fixtures for those taskIds.`,
      );
    }
    if (analysis.budgetExhaustionRate > 0) {
      lines.push(
        `- Budget exhaustion is ${(analysis.budgetExhaustionRate * 100).toFixed(1)}% of fails — raise turn/token budgets only after confirming the agent is making progress (non-zero diffs, verifier signals).`,
      );
    }
    for (const hotspot of analysis.topHotspots.slice(0, 5)) {
      lines.push(
        `- Cluster \`${hotspot.key}\` (${hotspot.count}): promote failed trajectories into eval regression cases that assert invariant coverage for this signature.`,
      );
    }
  }
  lines.push("");
  return `${lines.join("\n").trimEnd()}\n`;
}

export class TrajectoryStore {
  readonly dir: string;
  private readonly maxToolCalls: number;
  private readonly previewMaxChars: number;

  constructor(options: TrajectoryStoreOptions | string = {}) {
    if (typeof options === "string") {
      this.dir = options;
      this.maxToolCalls = DEFAULT_MAX_TOOL_CALLS;
      this.previewMaxChars = DEFAULT_PREVIEW_MAX_CHARS;
    } else {
      this.dir =
        options.dir?.trim() ||
        process.env.PROJECTOS_TRAJECTORY_DIR?.trim() ||
        DEFAULT_TRAJECTORY_STORE_DIR;
      this.maxToolCalls = options.maxToolCalls ?? DEFAULT_MAX_TOOL_CALLS;
      this.previewMaxChars = options.previewMaxChars ?? DEFAULT_PREVIEW_MAX_CHARS;
    }
  }

  jsonlPath(): string {
    return join(this.dir, TRAJECTORY_JSONL_NAME);
  }

  runsDir(): string {
    return join(this.dir, TRAJECTORY_RUNS_DIR_NAME);
  }

  runJsonPath(trajectoryId: string): string {
    return join(this.runsDir(), `${safeTrajectoryId(trajectoryId)}.json`);
  }

  /**
   * Persist a redacted trajectory as JSONL (append) + per-run JSON (atomic replace).
   */
  save(record: CodingTrajectoryRecord): CodingTrajectoryRecord {
    const sanitized = sanitizeRecord(
      record,
      this.maxToolCalls,
      this.previewMaxChars,
    );
    mkdirSync(this.runsDir(), { recursive: true });
    const json = `${JSON.stringify(sanitized)}\n`;
    writeDurableTextReplacing(
      this.runJsonPath(sanitized.trajectoryId),
      json,
      persistence,
    );
    appendFileSync(this.jsonlPath(), json, "utf8");
    return sanitized;
  }

  /** Load every trajectory stored under `dir` (JSONL preferred; falls back to runs/). */
  static loadAll(dir: string): CodingTrajectoryRecord[] {
    const records = new Map<string, CodingTrajectoryRecord>();
    const jsonlPath = join(dir, TRAJECTORY_JSONL_NAME);
    if (existsSync(jsonlPath)) {
      const raw = readFileSync(jsonlPath, "utf8");
      for (const line of raw.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const parsed: unknown = JSON.parse(trimmed);
          if (isTrajectoryRecord(parsed)) {
            records.set(parsed.trajectoryId, parsed);
          }
        } catch {
          // skip corrupt lines
        }
      }
    }
    const runsDir = join(dir, TRAJECTORY_RUNS_DIR_NAME);
    if (existsSync(runsDir)) {
      for (const name of readdirSync(runsDir)) {
        if (!name.endsWith(".json")) continue;
        try {
          const parsed: unknown = JSON.parse(
            readFileSync(join(runsDir, name), "utf8"),
          );
          if (isTrajectoryRecord(parsed)) {
            records.set(parsed.trajectoryId, parsed);
          }
        } catch {
          // skip corrupt files
        }
      }
    }
    return [...records.values()].sort((a, b) =>
      a.timestamp.localeCompare(b.timestamp),
    );
  }

  loadAll(dir: string = this.dir): CodingTrajectoryRecord[] {
    return TrajectoryStore.loadAll(dir);
  }

  /**
   * Cluster failures by failureClass × stopReason and emit an actionable Markdown report.
   */
  analyzeFailures(
    records: readonly CodingTrajectoryRecord[],
  ): TrajectoryFailureAnalysis {
    const totalRecords = records.length;
    const failed = records.filter((r) => !r.passed);
    const passedCount = totalRecords - failed.length;
    const failedCount = failed.length;

    const clusterMap = new Map<string, TrajectoryFailureCluster>();
    for (const record of failed) {
      const failureClass = record.failureClass ?? "unknown";
      const stopReason = record.stopReason || "unknown";
      const key = `${failureClass}×${stopReason}`;
      const existing = clusterMap.get(key);
      if (existing) {
        existing.count += 1;
        if (!existing.taskIds.includes(record.taskId)) {
          existing.taskIds.push(record.taskId);
        }
        existing.trajectoryIds.push(record.trajectoryId);
      } else {
        clusterMap.set(key, {
          failureClass,
          stopReason,
          count: 1,
          taskIds: [record.taskId],
          trajectoryIds: [record.trajectoryId],
        });
      }
    }

    const clusters = [...clusterMap.values()].sort(
      (a, b) => b.count - a.count || a.failureClass.localeCompare(b.failureClass),
    );
    const topHotspots: TrajectoryFailureHotspot[] = clusters.map((cluster) => ({
      key: `${cluster.failureClass}×${cluster.stopReason}`,
      failureClass: cluster.failureClass,
      stopReason: cluster.stopReason,
      count: cluster.count,
      share: failedCount > 0 ? cluster.count / failedCount : 0,
    }));

    const zeroDiffCount = failed.filter(isZeroDiff).length;
    const budgetCount = failed.filter(isBudgetExhaustion).length;
    const zeroDiffRate = failedCount > 0 ? zeroDiffCount / failedCount : 0;
    const budgetExhaustionRate = failedCount > 0 ? budgetCount / failedCount : 0;

    const partial: Omit<TrajectoryFailureAnalysis, "markdownReport"> = {
      totalRecords,
      failedCount,
      passedCount,
      clusters,
      topHotspots,
      zeroDiffRate,
      budgetExhaustionRate,
    };

    return {
      ...partial,
      markdownReport: buildMarkdownReport(partial),
    };
  }

  /**
   * Convert **failed** trajectories into deterministic regression-case manifests.
   * Passing records are ignored.
   */
  exportRegressionFixtures(
    records: readonly CodingTrajectoryRecord[],
    outDir: string,
  ): RegressionCaseManifest[] {
    mkdirSync(outDir, { recursive: true });
    const exported: RegressionCaseManifest[] = [];
    for (const raw of records) {
      if (raw.passed) continue;
      const record = redactTrajectorySecrets(
        sanitizeRecord(raw, this.maxToolCalls, this.previewMaxChars),
      );
      const failureClass = record.failureClass ?? "unknown";
      const manifest: RegressionCaseManifest = {
        schemaVersion: 1,
        sourceTrajectoryId: record.trajectoryId,
        taskId: record.taskId,
        suite: record.suite,
        runner: record.runner,
        model: record.model,
        failureSignature: {
          failureClass,
          stopReason: record.stopReason,
          zeroDiff: isZeroDiff(record),
        },
        expectedInvariant: expectedInvariantFor(record),
        sanitizedTraceSummary: {
          turns: record.turns,
          durationMs: record.durationMs,
          toolCallNames: record.toolCalls.map((c) => c.name),
          changedPathCount: record.changedPaths.length,
          changedPaths: [...record.changedPaths],
          ...(record.verifierSummary !== undefined
            ? { verifierSummary: record.verifierSummary }
            : {}),
          ...(record.errorSummary !== undefined
            ? { errorSummary: record.errorSummary }
            : {}),
          tokens: { ...record.tokens },
        },
      };

      const folderName = `${safeTrajectoryId(record.taskId)}--${safeTrajectoryId(record.trajectoryId)}`;
      const caseDir = join(outDir, folderName);
      mkdirSync(caseDir, { recursive: true });
      const casePath = join(caseDir, "regression-case.json");
      writeDurableTextReplacing(
        casePath,
        `${JSON.stringify(manifest, null, 2)}\n`,
        persistence,
      );
      // Touch a tiny sidecar so fixture packs are easy to spot in listings.
      writeFileSync(
        join(caseDir, "README.md"),
        `# Regression case \`${basename(caseDir)}\`\n\n` +
          `Promoted from trajectory \`${record.trajectoryId}\` ` +
          `(failureClass=${failureClass}, stopReason=${record.stopReason}).\n` +
          `Expected invariant: \`${manifest.expectedInvariant}\`.\n`,
        "utf8",
      );
      exported.push(manifest);
    }
    return exported;
  }
}
