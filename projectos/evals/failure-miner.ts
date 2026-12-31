/**
 * V28 Track D — Eval Trajectory Failure-Pattern Miner.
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
  markdown: string;
};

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
    `| Dead-end breaker rate (failed) | ${(report.deadEndBreakerRate * 100).toFixed(1)}% |`,
  );
  lines.push(
    `| Dead-end rollback rate (failed) | ${(report.deadEndRollbackRate * 100).toFixed(1)}% |`,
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
    for (const cluster of report.clusters.slice(0, 5)) {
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

  for (const record of failed) {
    const failureClass = record.failureClass ?? "unknown";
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
