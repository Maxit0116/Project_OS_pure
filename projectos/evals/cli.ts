#!/usr/bin/env node
/**
 * CLI: run the eval suite with mock / Path A / Path B runners.
 *
 *   npx tsx evals/cli.ts
 *   npx tsx evals/cli.ts --runner tool-loop
 *   npx tsx evals/cli.ts --runner claude-code --task bugfix-typo-constant
 *   npx tsx evals/cli.ts --compare mock,tool-loop --out /tmp/eval-out
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { EVAL_TASKS, getEvalTask } from "./tasks/index.js";
import {
  compareReports,
  renderComparisonMarkdown,
  writeReports,
} from "./report.js";
import { runEvalSuite } from "./runner.js";
import {
  EVAL_RUNNER_ALIASES,
  createEvalRunnerByAlias,
  normalizeRunnerAlias,
  type EvalRunnerAlias,
} from "./runners/index.js";
import type { EvalReport, ReportComparison } from "./types.js";

function parseArgs(argv: string[]): {
  outDir: string;
  taskIds: string[] | null;
  runners: EvalRunnerAlias[];
  compare: boolean;
} {
  let outDir = resolve("eval-output");
  const taskIds: string[] = [];
  const runners: EvalRunnerAlias[] = [];
  let compare = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--out") {
      const next = argv[++i];
      if (!next) throw new Error("--out requires a path");
      outDir = resolve(next);
    } else if (arg === "--task") {
      const next = argv[++i];
      if (!next) throw new Error("--task requires an id");
      taskIds.push(next);
    } else if (arg === "--runner") {
      const next = argv[++i];
      if (!next) throw new Error("--runner requires an id");
      runners.push(normalizeRunnerAlias(next));
    } else if (arg === "--compare") {
      compare = true;
      const next = argv[i + 1];
      // Optional comma-separated list right after --compare
      if (next && !next.startsWith("--")) {
        i += 1;
        for (const part of next.split(",")) {
          const trimmed = part.trim();
          if (trimmed) runners.push(normalizeRunnerAlias(trimmed));
        }
      }
    } else if (arg === "--help" || arg === "-h") {
      printHelp();
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (runners.length === 0) {
    runners.push("mock");
  }
  if (compare && runners.length < 2) {
    // Default comparison set: mock vs Path A vs Path B profiles.
    runners.length = 0;
    runners.push("mock", "tool-loop", "claude-code", "codex");
  }

  return {
    outDir,
    taskIds: taskIds.length > 0 ? taskIds : null,
    runners: dedupeRunners(runners),
    compare: compare || runners.length > 1,
  };
}

function dedupeRunners(runners: EvalRunnerAlias[]): EvalRunnerAlias[] {
  const seen = new Set<string>();
  const out: EvalRunnerAlias[] = [];
  for (const r of runners) {
    const key = normalizeRunnerAlias(r);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  return out;
}

function printHelp(): void {
  console.log(`Usage: npx tsx evals/cli.ts [options]

Options:
  --out DIR              Output directory (default: ./eval-output)
  --task ID              Run a single task (repeatable)
  --runner NAME          mock|tool-loop|claude-code|codex
                         (also: mock-reference, path-a-tool-loop,
                          path-b-claude-code, path-b-codex)
  --compare [LIST]       Run multiple runners and write scorecard diffs.
                         LIST is optional comma-separated runner ids;
                         default compare set is mock,tool-loop,claude-code,codex.
  -h, --help             Show this help

Examples:
  npx tsx evals/cli.ts --runner mock
  npx tsx evals/cli.ts --runner tool-loop --out /tmp/eval-a
  npx tsx evals/cli.ts --compare mock,tool-loop --out /tmp/eval-cmp

Available runners: ${EVAL_RUNNER_ALIASES.join(", ")}
`);
}

function writeComparisonArtifacts(
  outDir: string,
  comparisons: readonly ReportComparison[],
): { jsonPath: string; mdPath: string } {
  const jsonPath = join(outDir, "eval-compare.json");
  const mdPath = join(outDir, "eval-compare.md");
  writeFileSync(jsonPath, `${JSON.stringify(comparisons, null, 2)}\n`, "utf8");
  const md = comparisons
    .map((c) => renderComparisonMarkdown(c))
    .join("\n---\n\n");
  writeFileSync(mdPath, md.endsWith("\n") ? md : `${md}\n`, "utf8");
  return { jsonPath, mdPath };
}

function printScorecard(report: EvalReport): void {
  console.log(
    `Pass@1 ${(report.passAt1 * 100).toFixed(1)}% (${report.passed}/${report.total})`,
  );
  console.log(`Runner: ${report.runnerId}`);
  console.log(`Avg turns: ${report.avgTurns.toFixed(2)}`);
  console.log(`Avg duration: ${report.avgDurationMs.toFixed(0)} ms`);
  if (report.telemetryTotals) {
    const t = report.telemetryTotals;
    console.log(
      `Telemetry: ${t.inputTokens} in / ${t.outputTokens} out` +
        (t.totalCostUsd > 0 ? ` / $${t.totalCostUsd.toFixed(4)}` : ""),
    );
  }
  const taxonomy = Object.entries(report.failureTaxonomyCounts)
    .filter(([, n]) => n > 0)
    .map(([k, n]) => `${k}=${n}`)
    .join(", ");
  console.log(`Failure taxonomy: ${taxonomy || "(none)"}`);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const tasks =
    args.taskIds === null
      ? [...EVAL_TASKS]
      : args.taskIds.map((id) => getEvalTask(id));

  mkdirSync(args.outDir, { recursive: true });
  const reports: EvalReport[] = [];

  for (const alias of args.runners) {
    const runner = createEvalRunnerByAlias(alias);
    const runnerOut = join(
      args.outDir,
      args.runners.length > 1 ? runner.id : ".",
    );
    mkdirSync(runnerOut, { recursive: true });
    const { report } = await runEvalSuite({ runner, tasks });
    reports.push(report);
    const { jsonPath, mdPath } = writeReports(
      args.runners.length > 1 ? runnerOut : args.outDir,
      report,
    );
    console.log(`\n=== ${report.runnerId} ===`);
    printScorecard(report);
    console.log(`Wrote ${jsonPath}`);
    console.log(`Wrote ${mdPath}`);
    if (report.failed > 0 && !args.compare) process.exitCode = 1;
  }

  if (args.compare && reports.length >= 2) {
    const baseline = reports[0]!;
    const comparisons = reports.slice(1).map((candidate) =>
      compareReports(baseline, candidate),
    );
    const { jsonPath, mdPath } = writeComparisonArtifacts(
      args.outDir,
      comparisons,
    );
    console.log(`\n=== compare (baseline: ${baseline.runnerId}) ===`);
    for (const c of comparisons) {
      console.log(
        `${c.candidateRunnerId}: Pass@1 Δ ${(c.passAt1Delta * 100).toFixed(1)} pp` +
          ` | gate ${c.gatePass ? "PASS" : "FAIL"}` +
          (c.regressions.length
            ? ` | regressions: ${c.regressions.join(", ")}`
            : ""),
      );
      if (!c.gatePass) process.exitCode = 1;
    }
    console.log(`Wrote ${jsonPath}`);
    console.log(`Wrote ${mdPath}`);
  } else if (reports.some((r) => r.failed > 0)) {
    process.exitCode = 1;
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exitCode = 1;
});
