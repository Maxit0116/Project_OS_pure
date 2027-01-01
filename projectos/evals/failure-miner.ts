/**
 * V28 Track D — Eval Trajectory Failure-Pattern Miner.
 * V30 Track C — surfaces testHangKills, bashMutationEdits, and zeroEditRuns.
 *
 * Reads a directory of `trajectories.jsonl` files and deterministically
 * clusters failures by failureClass, stopReason, deadEndBreakerTriggers,
 * deadEndRollbacks, and top repeated failing tool patterns. Emits a concise
 * Markdown / JSON diagnostic summary for milestone planning.
 *
 * Zero-LLM-cost; pure filesystem + deterministic aggregation.
 */
import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
} from "node:fs";
import { join } from "node:path";

import {
  TRAJECTORY_JSONL_NAME,
  type CodingTrajectoryRecord,
} from "../services/harness/trajectory-store.js";
import {
  V30_TOOL_OUTPUT_MARKERS,
  type V30CeilingTelemetry,
} from "./telemetry.js";
import {
  accumulateX2AdoptionTotals,
  emptyX2AdoptionTotals,
  extractX2AdoptionFromTrajectory,
  extractX3AdoptionFromTrajectory,
  formatX2AdoptionTelemetryLine,
  hasX2AdoptionTotals,
  mergeX3AdoptionTelemetry,
  type EvalX2AdoptionTotals,
  type EvalX3AdoptionTelemetry,
  x2CachePrefixStableRate,
  x2RepoBootstrapInjectedRate,
  x2RepoBootstrapTokensAvg,
} from "./x2-adoption-telemetry.js";
import {
  detectProviderQuotaError,
  INVALID_DUE_TO_QUOTA,
  PROVIDER_QUOTA_TAXONOMY,
} from "./provider-quota.js";
import {
  emptyX6LiveTelemetry,
  extractX6LiveFromTrajectory,
  formatX6LiveTelemetryLine,
  sumX6LiveTelemetry,
  type X6LiveTelemetry,
} from "./x6-live-telemetry.js";

export type FailureMinerToolPattern = {
  /** Ordered failing tool names, e.g. `edit_file>run_shell`. */
  pattern: string;
  count: number;
  taskIds: string[];
};

export type FailureMinerCluster = {
  failureClass: string;
  stopReason: string;
  deadEndBreakerTriggers: number;
  deadEndRollbacks: number;
  count: number;
  taskIds: string[];
  trajectoryIds: string[];
  topFailingToolPatterns: FailureMinerToolPattern[];
};

export type FailureMinerV30Signals = {
  /** Sum of test-hang kills across mined records (structured + markers). */
  testHangKills: number;
  /** Sum of bash-mutation edit counts across mined records. */
  bashMutationEdits: number;
  /**
   * X7-B: sum of clean-context critic triggers (structured telemetry field;
   * 0 when absent / pre-X7-A).
   */
  cleanContextCriticTriggers: number;
  /** Records that ended with zero modified source files. */
  zeroEditRuns: number;
  /** Task ids for zero-edit runs (sorted, unique). */
  zeroEditTaskIds: string[];
  /** Failed records with at least one test-hang kill. */
  failedWithTestHangKills: number;
  /** Failed records with at least one bash-mutation edit. */
  failedWithBashMutationEdits: number;
};

export type FailureMinerX2AdoptionSignals = EvalX2AdoptionTotals & {
  cachePrefixStableRate: number;
  repoBootstrapInjectedRate: number;
  repoBootstrapTokensAvg: number;
};

export type FailureMinerX6LiveSignals = X6LiveTelemetry & {
  /** Failed records with at least one oscillation block. */
  failedWithOscillationBlocks: number;
  /** Failed records with at least one protected-file revert. */
  failedWithProtectedFileReverts: number;
};

export type FailureMinerReport = {
  schemaVersion: 1;
  sourceDir: string;
  jsonlFiles: string[];
  totalRecords: number;
  failedCount: number;
  passedCount: number;
  clusters: FailureMinerCluster[];
  /** Global top failing tool patterns across all failures. */
  topFailingToolPatterns: FailureMinerToolPattern[];
  /** Aggregate dead-end signal rates among failures (0–1). */
  deadEndBreakerRate: number;
  deadEndRollbackRate: number;
  /** V30 ceiling signals (always present; 0 when absent). */
  v30: FailureMinerV30Signals;
  /**
   * X3-B X2 adoption aggregates across mined trajectories (zeros when older
   * JSONL lacks x2Adoption).
   */
  x2Adoption: FailureMinerX2AdoptionSignals;
  /** Optional merged X3 counter bag when present on any record. */
  x3Adoption?: EvalX3AdoptionTelemetry;
  /** X6-B live-loop signals (always present; 0 when absent). */
  x6Live: FailureMinerX6LiveSignals;
  /**
   * X10-D: count of failures that are provider quota / auth (HTTP 402 /
   * Insufficient Balance / 401) — flagged `invalid_due_to_quota` and excluded
   * from capability-regression planning notes.
   */
  invalidDueToQuotaCount: number;
  /** Task ids invalidated by provider quota / auth. */
  invalidDueToQuotaTaskIds: string[];
  markdown: string;
};

/**
 * X10-D: reclassify a trajectory's failureClass when error/verifier text
 * clearly indicates HTTP 402 / Insufficient Balance / HTTP 401 / fatal quota,
 * even if an older runner persisted `incomplete_plan` / `test_regression`.
 */
export function resolveMinedFailureClass(
  record: Pick<
    CodingTrajectoryRecord,
    "failureClass" | "errorSummary" | "verifierSummary" | "stopReason"
  >,
): string {
  const quota = detectProviderQuotaError({
    error: record.errorSummary ?? null,
    notes: record.verifierSummary ?? null,
    stopReason: record.stopReason ?? null,
  });
  if (quota.matched) return PROVIDER_QUOTA_TAXONOMY;
  // Harness TrajectoryFailureClass predates provider_quota_error — compare as string.
  if ((record.failureClass as string | undefined) === PROVIDER_QUOTA_TAXONOMY) {
    return PROVIDER_QUOTA_TAXONOMY;
  }
  return record.failureClass ?? "unknown";
}

export type MineFailurePatternsOptions = {
  /** Max clusters in the report (default 25). */
  maxClusters?: number;
  /** Max tool patterns per cluster / global (default 5). */
  maxToolPatterns?: number;
  /** Soft cap on failing tools used to build a pattern (default 6). */
  maxToolsInPattern?: number;
};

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

/**
 * Recursively locate `trajectories.jsonl` files under `rootDir`.
 * Deterministic: paths sorted lexicographically.
 */
export function findTrajectoryJsonlFiles(rootDir: string): string[] {
  const found: string[] = [];

  function walk(dir: string): void {
    if (!existsSync(dir)) return;
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      return;
    }
    entries.sort((a, b) => a.localeCompare(b));
    for (const name of entries) {
      const full = join(dir, name);
      let st;
      try {
        st = statSync(full);
      } catch {
        continue;
      }
      if (st.isDirectory()) {
        // Skip common noise.
        if (name === "node_modules" || name === ".git") continue;
        walk(full);
      } else if (name === TRAJECTORY_JSONL_NAME) {
        found.push(full);
      }
    }
  }

  walk(rootDir);
  return found.sort((a, b) => a.localeCompare(b));
}

/**
 * Parse one JSONL file into trajectory records (skips corrupt lines).
 */
export function loadTrajectoriesFromJsonl(
  filePath: string,
): CodingTrajectoryRecord[] {
  if (!existsSync(filePath)) return [];
  const raw = readFileSync(filePath, "utf8");
  const records: CodingTrajectoryRecord[] = [];
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (isTrajectoryRecord(parsed)) records.push(parsed);
    } catch {
      // skip corrupt lines
    }
  }
  return records;
}

/**
 * Load every trajectory under a directory tree (all trajectories.jsonl files).
 * Later files override earlier ones with the same trajectoryId (deterministic
 * because files are sorted).
 */
export function loadTrajectoriesFromDirectory(
  rootDir: string,
): { records: CodingTrajectoryRecord[]; jsonlFiles: string[] } {
  const jsonlFiles = findTrajectoryJsonlFiles(rootDir);
  const byId = new Map<string, CodingTrajectoryRecord>();
  for (const file of jsonlFiles) {
    for (const record of loadTrajectoriesFromJsonl(file)) {
      byId.set(record.trajectoryId, record);
    }
  }
  const records = [...byId.values()].sort((a, b) =>
    a.timestamp.localeCompare(b.timestamp) ||
    a.trajectoryId.localeCompare(b.trajectoryId),
  );
  return { records, jsonlFiles };
}

function failingToolPattern(
  record: CodingTrajectoryRecord,
  maxTools: number,
): string {
  const failing = record.toolCalls
    .filter((c) => !c.ok)
    .slice(0, maxTools)
    .map((c) => c.name.trim() || "unknown");
  if (failing.length === 0) return "(no_failing_tools)";
  return failing.join(">");
}

function bumpToolPattern(
  map: Map<string, FailureMinerToolPattern>,
  pattern: string,
  taskId: string,
): void {
  const existing = map.get(pattern);
  if (existing) {
    existing.count += 1;
    if (!existing.taskIds.includes(taskId)) existing.taskIds.push(taskId);
  } else {
    map.set(pattern, { pattern, count: 1, taskIds: [taskId] });
  }
}

function rankToolPatterns(
  map: Map<string, FailureMinerToolPattern>,
  limit: number,
): FailureMinerToolPattern[] {
  return [...map.values()]
    .map((row) => ({
      ...row,
      taskIds: [...row.taskIds].sort((a, b) => a.localeCompare(b)),
    }))
    .sort(
      (a, b) =>
        b.count - a.count || a.pattern.localeCompare(b.pattern),
    )
    .slice(0, limit);
}

type ClusterAcc = {
  failureClass: string;
  stopReason: string;
  deadEndBreakerTriggers: number;
  deadEndRollbacks: number;
  count: number;
  taskIds: string[];
  trajectoryIds: string[];
  toolPatterns: Map<string, FailureMinerToolPattern>;
};

function clusterKey(
  failureClass: string,
  stopReason: string,
  deadEndBreakerTriggers: number,
  deadEndRollbacks: number,
): string {
  return [
    failureClass,
    stopReason,
    `breaker=${deadEndBreakerTriggers}`,
    `rollback=${deadEndRollbacks}`,
  ].join("×");
}

function countMarkerInText(text: string, marker: string): number {
  if (!text || !marker) return 0;
  let count = 0;
  let from = 0;
  while (from < text.length) {
    const idx = text.indexOf(marker, from);
    if (idx < 0) break;
    count += 1;
    from = idx + marker.length;
  }
  return count;
}

function readOptionalCount(
  record: CodingTrajectoryRecord,
  key: keyof V30CeilingTelemetry | "cleanContextCriticTriggers",
): number | undefined {
  const row = record as unknown as Record<string, unknown>;
  // Prefer the same source field A/B scorecards aggregate:
  // task.telemetry.<key> → persisted as top-level OR nested `telemetry`.
  const nested =
    row.telemetry !== null &&
    typeof row.telemetry === "object" &&
    !Array.isArray(row.telemetry)
      ? (row.telemetry as Record<string, unknown>)
      : null;
  const value = nested?.[key] ?? row[key];
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  return Math.max(0, Math.floor(value));
}

/**
 * Extract V30 hang / bash-mutation counters from a trajectory record.
 * Prefers the structured `bashMutationEdits` / `testHangKills` fields that
 * A/B scorecards sum from `task.telemetry` (top-level or nested `telemetry`
 * bag). Marker scans are a fallback only when structured counters are absent.
 */
export function extractV30SignalsFromTrajectory(
  record: CodingTrajectoryRecord,
): Pick<V30CeilingTelemetry, "testHangKills" | "bashMutationEdits"> & {
  zeroEdit: boolean;
  cleanContextCriticTriggers: number;
} {
  const structuredHang = readOptionalCount(record, "testHangKills");
  const structuredBash = readOptionalCount(record, "bashMutationEdits");
  const structuredCritic = readOptionalCount(
    record,
    "cleanContextCriticTriggers",
  );

  let markerHang = 0;
  let markerBash = 0;
  for (const call of record.toolCalls) {
    const preview = call.outputPreview ?? "";
    markerHang += countMarkerInText(
      preview,
      V30_TOOL_OUTPUT_MARKERS.testHang,
    );
    markerBash += countMarkerInText(
      preview,
      V30_TOOL_OUTPUT_MARKERS.bashMutation,
    );
  }
  const summaryBlob = [
    record.verifierSummary ?? "",
    record.errorSummary ?? "",
  ].join("\n");
  markerHang += countMarkerInText(
    summaryBlob,
    V30_TOOL_OUTPUT_MARKERS.testHang,
  );
  markerBash += countMarkerInText(
    summaryBlob,
    V30_TOOL_OUTPUT_MARKERS.bashMutation,
  );

  // Zero-edit analysis paralysis: trajectory ended with no modified paths.
  const zeroEdit = (record.changedPaths?.length ?? 0) === 0;

  return {
    testHangKills: structuredHang ?? markerHang,
    // Scorecard parity: structured telemetry.bashMutationEdits wins.
    bashMutationEdits: structuredBash ?? markerBash,
    cleanContextCriticTriggers: structuredCritic ?? 0,
    zeroEdit,
  };
}

function buildMarkdown(report: Omit<FailureMinerReport, "markdown">): string {
  const lines: string[] = [];
  lines.push(`# Trajectory failure-pattern report`);
  lines.push("");
  lines.push(`Source: \`${report.sourceDir}\``);
  lines.push(`JSONL files: **${report.jsonlFiles.length}**`);
  lines.push("");
  lines.push(`## Headline`);
  lines.push("");
  lines.push(`| Metric | Value |`);
  lines.push(`|---|---:|`);
  lines.push(`| Total records | ${report.totalRecords} |`);
  lines.push(`| Passed | ${report.passedCount} |`);
  lines.push(`| Failed | ${report.failedCount} |`);
  lines.push(
    `| invalid_due_to_quota | ${report.invalidDueToQuotaCount} |`,
  );
  lines.push(
    `| Dead-end breaker rate (failed) | ${(report.deadEndBreakerRate * 100).toFixed(1)}% |`,
  );
  lines.push(
    `| Dead-end rollback rate (failed) | ${(report.deadEndRollbackRate * 100).toFixed(1)}% |`,
  );
  lines.push(`| V30 testHangKills (sum) | ${report.v30.testHangKills} |`);
  lines.push(
    `| V30 bashMutationEdits (sum) | ${report.v30.bashMutationEdits} |`,
  );
  lines.push(
    `| cleanContextCriticTriggers (sum) | ${report.v30.cleanContextCriticTriggers ?? 0} |`,
  );
  lines.push(`| V30 zeroEditRuns | ${report.v30.zeroEditRuns} |`);
  lines.push(
    `| X2 surgicalExactEdits | ${report.x2Adoption.surgicalExactEdits} |`,
  );
  lines.push(
    `| X2 surgicalFuzzyEdits | ${report.x2Adoption.surgicalFuzzyEdits} |`,
  );
  lines.push(
    `| X2 surgicalAnchorEdits | ${report.x2Adoption.surgicalAnchorEdits} |`,
  );
  lines.push(
    `| X2 syntaxCheckRejections | ${report.x2Adoption.syntaxCheckRejections} |`,
  );
  lines.push(
    `| X2 outputCompressions | ${report.x2Adoption.outputCompressions} |`,
  );
  lines.push(
    `| X2 cachePrefixStable rate | ${(report.x2Adoption.cachePrefixStableRate * 100).toFixed(1)}% |`,
  );
  lines.push(
    `| X2 repoBootstrapInjected rate | ${(report.x2Adoption.repoBootstrapInjectedRate * 100).toFixed(1)}% |`,
  );
  lines.push(
    `| X2 repoBootstrapTokens avg | ${Number.isInteger(report.x2Adoption.repoBootstrapTokensAvg) ? report.x2Adoption.repoBootstrapTokensAvg : report.x2Adoption.repoBootstrapTokensAvg.toFixed(1)} |`,
  );
  lines.push(
    `| X6 adaptiveComped | ${report.x6Live.adaptiveComped} |`,
  );
  lines.push(
    `| X6 oscillationBlocks | ${report.x6Live.oscillationBlocks} |`,
  );
  lines.push(
    `| X6 runtimeVerifyTriggers | ${report.x6Live.runtimeVerifyTriggers} |`,
  );
  lines.push(
    `| X6 symbolGraphPivots | ${report.x6Live.symbolGraphPivots} |`,
  );
  lines.push(
    `| X6 protectedFileReverts | ${report.x6Live.protectedFileReverts} |`,
  );
  lines.push("");
  lines.push(`## V30 ceiling signals`);
  lines.push("");
  lines.push(
    `- testHangKills=${report.v30.testHangKills} (failed-with-hang=${report.v30.failedWithTestHangKills})`,
  );
  lines.push(
    `- bashMutationEdits=${report.v30.bashMutationEdits} (failed-with-bash-mutation=${report.v30.failedWithBashMutationEdits})`,
  );
  lines.push(
    `- cleanContextCriticTriggers=${report.v30.cleanContextCriticTriggers ?? 0}`,
  );
  lines.push(
    `- zeroEditRuns=${report.v30.zeroEditRuns}` +
      (report.v30.zeroEditTaskIds.length > 0
        ? ` (tasks: ${report.v30.zeroEditTaskIds
            .slice(0, 8)
            .map((id) => `\`${id}\``)
            .join(", ")}${report.v30.zeroEditTaskIds.length > 8 ? ", …" : ""})`
        : ""),
  );
  lines.push("");
  lines.push(`## X2 adoption signals`);
  lines.push("");
  if (!hasX2AdoptionTotals(report.x2Adoption)) {
    lines.push(`_No x2Adoption fields in mined trajectories (pre-X3-B)._`);
  } else {
    lines.push(formatX2AdoptionTelemetryLine(report.x2Adoption));
  }
  lines.push("");
  lines.push(`## X6 Live Telemetry`);
  lines.push("");
  lines.push(formatX6LiveTelemetryLine(report.x6Live));
  lines.push(
    `- failedWithOscillationBlocks=${report.x6Live.failedWithOscillationBlocks}`,
  );
  lines.push(
    `- failedWithProtectedFileReverts=${report.x6Live.failedWithProtectedFileReverts}`,
  );
  lines.push("");
  lines.push(
    `## Clusters (\`failureClass\` × \`stopReason\` × dead-end signals)`,
  );
  lines.push("");
  if (report.clusters.length === 0) {
    lines.push(`_No failed trajectories._`);
  } else {
    lines.push(
      `| Rank | failureClass | stopReason | breaker | rollback | Count | Top failing tools |`,
    );
    lines.push(`|---:|---|---|---:|---:|---:|---|`);
    report.clusters.forEach((cluster, index) => {
      const tools =
        cluster.topFailingToolPatterns
          .slice(0, 2)
          .map((p) => `\`${p.pattern}\`×${p.count}`)
          .join(", ") || "—";
      lines.push(
        `| ${index + 1} | \`${cluster.failureClass}\` | \`${cluster.stopReason}\` | ${cluster.deadEndBreakerTriggers} | ${cluster.deadEndRollbacks} | ${cluster.count} | ${tools} |`,
      );
    });
  }
  lines.push("");
  lines.push(`## Global top failing tool patterns`);
  lines.push("");
  if (report.topFailingToolPatterns.length === 0) {
    lines.push(`_None._`);
  } else {
    lines.push(`| Rank | Pattern | Count | Tasks |`);
    lines.push(`|---:|---|---:|---|`);
    report.topFailingToolPatterns.forEach((pattern, index) => {
      lines.push(
        `| ${index + 1} | \`${pattern.pattern}\` | ${pattern.count} | ${pattern.taskIds.slice(0, 5).map((id) => `\`${id}\``).join(", ")} |`,
      );
    });
  }
  lines.push("");
  lines.push(`## Milestone planning notes`);
  lines.push("");
  if (report.invalidDueToQuotaCount > 0) {
    lines.push(
      `- **${INVALID_DUE_TO_QUOTA}**: ${report.invalidDueToQuotaCount} failure(s) are \`provider_quota_error\` (HTTP 402 / Insufficient Balance / 401) — excluded from capability Pass@1 regression scoring. Task ids: ${report.invalidDueToQuotaTaskIds
        .slice(0, 8)
        .map((id) => `\`${id}\``)
        .join(", ")}${report.invalidDueToQuotaTaskIds.length > 8 ? ", …" : ""}.`,
    );
  }
  if (report.failedCount === 0) {
    lines.push(`- No failures to mine — keep collecting trajectories.`);
  } else {
    if (report.deadEndBreakerRate > 0) {
      lines.push(
        `- Dead-end breaker engaged on ${(report.deadEndBreakerRate * 100).toFixed(1)}% of failures — review pivot / hard-block thresholds.`,
      );
    }
    if (report.deadEndRollbackRate > 0) {
      lines.push(
        `- Dead-end rollback used on ${(report.deadEndRollbackRate * 100).toFixed(1)}% of failures — confirm rollback backend + resume quality.`,
      );
    }
    if (report.v30.testHangKills > 0) {
      lines.push(
        `- V30 test-hang kills observed (sum=${report.v30.testHangKills}) — confirm Smart Test-Hang Watchdog coverage.`,
      );
    }
    if (report.v30.bashMutationEdits > 0) {
      lines.push(
        `- V30 bash mutation edits observed (sum=${report.v30.bashMutationEdits}) — confirm Bash Mutation Accounting.`,
      );
    }
    if (report.v30.zeroEditRuns > 0) {
      lines.push(
        `- V30 zero-edit runs=${report.v30.zeroEditRuns} — prioritize Zero-Edit Guard / Pre-Finish Gate coverage.`,
      );
    }
    if (report.x6Live.oscillationBlocks > 0) {
      lines.push(
        `- X6 oscillation blocks observed (sum=${report.x6Live.oscillationBlocks}) — confirm A→B→A breaker coverage.`,
      );
    }
    if (report.x6Live.runtimeVerifyTriggers > 0) {
      lines.push(
        `- X6 runtimeVerifyTriggers=${report.x6Live.runtimeVerifyTriggers} — X5-C RuntimeVerifier fired.`,
      );
    }
    if (report.x6Live.symbolGraphPivots > 0) {
      lines.push(
        `- X6 symbolGraphPivots=${report.x6Live.symbolGraphPivots} — X5-C SymbolGraph pivots fired.`,
      );
    }
    if (report.x6Live.protectedFileReverts > 0) {
      lines.push(
        `- X6 protectedFileReverts=${report.x6Live.protectedFileReverts} — X5-A protected bash restore fired.`,
      );
    }
    if (report.x6Live.adaptiveComped > 0) {
      lines.push(
        `- X6 adaptiveComped=${report.x6Live.adaptiveComped} (charsSaved=${report.x6Live.adaptiveCharsSaved}) — X5-D adaptive compaction fired.`,
      );
    }
    for (const cluster of report.clusters.slice(0, 5)) {
      if (cluster.failureClass === PROVIDER_QUOTA_TAXONOMY) {
        lines.push(
          `- Cluster \`provider_quota_error×${cluster.stopReason}\` (n=${cluster.count}): **${INVALID_DUE_TO_QUOTA}** — top up provider balance / fix auth; do not open capability regressions for ${cluster.taskIds
            .slice(0, 5)
            .map((id) => `\`${id}\``)
            .join(", ")}.`,
        );
        continue;
      }
      lines.push(
        `- Cluster \`${cluster.failureClass}×${cluster.stopReason}\` (breaker=${cluster.deadEndBreakerTriggers}, rollback=${cluster.deadEndRollbacks}, n=${cluster.count}): prioritize regression coverage for taskIds ${cluster.taskIds
          .slice(0, 5)
          .map((id) => `\`${id}\``)
          .join(", ")}.`,
      );
    }
  }
  lines.push("");
  return `${lines.join("\n").trimEnd()}\n`;
}

/**
 * Mine failure patterns from all `trajectories.jsonl` files under `rootDir`.
 */
export function mineFailurePatterns(
  rootDir: string,
  options: MineFailurePatternsOptions = {},
): FailureMinerReport {
  const maxClusters = options.maxClusters ?? 25;
  const maxToolPatterns = options.maxToolPatterns ?? 5;
  const maxToolsInPattern = options.maxToolsInPattern ?? 6;

  const { records, jsonlFiles } = loadTrajectoriesFromDirectory(rootDir);
  const failed = records.filter((r) => !r.passed);
  const failedCount = failed.length;
  const passedCount = records.length - failedCount;

  const clusterMap = new Map<string, ClusterAcc>();
  const globalTools = new Map<string, FailureMinerToolPattern>();

  let breakerHits = 0;
  let rollbackHits = 0;
  let testHangKills = 0;
  let bashMutationEdits = 0;
  let cleanContextCriticTriggers = 0;
  let zeroEditRuns = 0;
  let failedWithTestHangKills = 0;
  let failedWithBashMutationEdits = 0;
  const zeroEditTaskIds = new Set<string>();
  const x2Totals = emptyX2AdoptionTotals();
  let x3Adoption: EvalX3AdoptionTelemetry | undefined;
  let x6Totals = emptyX6LiveTelemetry();
  let failedWithOscillationBlocks = 0;
  let failedWithProtectedFileReverts = 0;

  for (const record of records) {
    const v30 = extractV30SignalsFromTrajectory(record);
    testHangKills += v30.testHangKills;
    bashMutationEdits += v30.bashMutationEdits;
    cleanContextCriticTriggers += v30.cleanContextCriticTriggers ?? 0;
    if (v30.zeroEdit) {
      zeroEditRuns += 1;
      zeroEditTaskIds.add(record.taskId);
    }
    accumulateX2AdoptionTotals(
      x2Totals,
      extractX2AdoptionFromTrajectory(record),
    );
    x3Adoption = mergeX3AdoptionTelemetry(
      x3Adoption,
      extractX3AdoptionFromTrajectory(record),
    );
    x6Totals = sumX6LiveTelemetry(
      x6Totals,
      extractX6LiveFromTrajectory(
        record as unknown as Record<string, unknown>,
      ),
    );
  }

  const invalidDueToQuotaTaskIds = new Set<string>();
  let invalidDueToQuotaCount = 0;

  for (const record of failed) {
    // X10-D: reclassify HTTP 402 / Insufficient Balance / 401 even when an
    // older run persisted incomplete_plan / test_regression.
    const failureClass = resolveMinedFailureClass(record);
    if (failureClass === PROVIDER_QUOTA_TAXONOMY) {
      invalidDueToQuotaCount += 1;
      invalidDueToQuotaTaskIds.add(record.taskId);
    }
    const stopReason = record.stopReason || "unknown";
    const deadEndBreakerTriggers = Math.max(
      0,
      Number(record.deadEndBreakerTriggers) || 0,
    );
    const deadEndRollbacks = Math.max(
      0,
      Number(record.deadEndRollbacks) || 0,
    );
    if (deadEndBreakerTriggers > 0) breakerHits += 1;
    if (deadEndRollbacks > 0) rollbackHits += 1;

    const v30 = extractV30SignalsFromTrajectory(record);
    if (v30.testHangKills > 0) failedWithTestHangKills += 1;
    if (v30.bashMutationEdits > 0) failedWithBashMutationEdits += 1;
    const x6 = extractX6LiveFromTrajectory(
      record as unknown as Record<string, unknown>,
    );
    if (x6.oscillationBlocks > 0) failedWithOscillationBlocks += 1;
    if (x6.protectedFileReverts > 0) failedWithProtectedFileReverts += 1;

    const key = clusterKey(
      failureClass,
      stopReason,
      deadEndBreakerTriggers,
      deadEndRollbacks,
    );
    let acc = clusterMap.get(key);
    if (!acc) {
      acc = {
        failureClass,
        stopReason,
        deadEndBreakerTriggers,
        deadEndRollbacks,
        count: 0,
        taskIds: [],
        trajectoryIds: [],
        toolPatterns: new Map(),
      };
      clusterMap.set(key, acc);
    }
    acc.count += 1;
    if (!acc.taskIds.includes(record.taskId)) acc.taskIds.push(record.taskId);
    acc.trajectoryIds.push(record.trajectoryId);

    const pattern = failingToolPattern(record, maxToolsInPattern);
    bumpToolPattern(acc.toolPatterns, pattern, record.taskId);
    bumpToolPattern(globalTools, pattern, record.taskId);
  }

  const clusters: FailureMinerCluster[] = [...clusterMap.values()]
    .map((acc) => ({
      failureClass: acc.failureClass,
      stopReason: acc.stopReason,
      deadEndBreakerTriggers: acc.deadEndBreakerTriggers,
      deadEndRollbacks: acc.deadEndRollbacks,
      count: acc.count,
      taskIds: [...acc.taskIds].sort((a, b) => a.localeCompare(b)),
      trajectoryIds: [...acc.trajectoryIds].sort((a, b) => a.localeCompare(b)),
      topFailingToolPatterns: rankToolPatterns(acc.toolPatterns, maxToolPatterns),
    }))
    .sort(
      (a, b) =>
        b.count - a.count ||
        a.failureClass.localeCompare(b.failureClass) ||
        a.stopReason.localeCompare(b.stopReason) ||
        a.deadEndBreakerTriggers - b.deadEndBreakerTriggers ||
        a.deadEndRollbacks - b.deadEndRollbacks,
    )
    .slice(0, maxClusters);

  const topFailingToolPatterns = rankToolPatterns(globalTools, maxToolPatterns);
  const deadEndBreakerRate = failedCount > 0 ? breakerHits / failedCount : 0;
  const deadEndRollbackRate = failedCount > 0 ? rollbackHits / failedCount : 0;

  const partial: Omit<FailureMinerReport, "markdown"> = {
    schemaVersion: 1,
    sourceDir: rootDir,
    jsonlFiles,
    totalRecords: records.length,
    failedCount,
    passedCount,
    clusters,
    topFailingToolPatterns,
    deadEndBreakerRate,
    deadEndRollbackRate,
    invalidDueToQuotaCount,
    invalidDueToQuotaTaskIds: [...invalidDueToQuotaTaskIds].sort((a, b) =>
      a.localeCompare(b),
    ),
    v30: {
      testHangKills,
      bashMutationEdits,
      cleanContextCriticTriggers: cleanContextCriticTriggers ?? 0,
      zeroEditRuns,
      zeroEditTaskIds: [...zeroEditTaskIds].sort((a, b) => a.localeCompare(b)),
      failedWithTestHangKills,
      failedWithBashMutationEdits,
    },
    x2Adoption: {
      ...x2Totals,
      cachePrefixStableRate: x2CachePrefixStableRate(x2Totals),
      repoBootstrapInjectedRate: x2RepoBootstrapInjectedRate(x2Totals),
      repoBootstrapTokensAvg: x2RepoBootstrapTokensAvg(x2Totals),
    },
    ...(x3Adoption ? { x3Adoption } : {}),
    x6Live: {
      ...x6Totals,
      failedWithOscillationBlocks,
      failedWithProtectedFileReverts,
    },
  };

  return {
    ...partial,
    markdown: buildMarkdown(partial),
  };
}

/** JSON diagnostic summary (pretty-printed). */
export function formatFailureMinerJson(report: FailureMinerReport): string {
  const { markdown: _markdown, ...rest } = report;
  return `${JSON.stringify({ ...rest, markdown: report.markdown }, null, 2)}\n`;
}

/** Markdown diagnostic summary (alias of report.markdown). */
export function formatFailureMinerMarkdown(report: FailureMinerReport): string {
  return report.markdown;
}
