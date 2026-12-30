#!/usr/bin/env node
/**
 * CLI: run the eval suite with mock / Path A / Path B runners.
 *
 *   npx tsx evals/cli.ts
 *   npx tsx evals/cli.ts --runner tool-loop
 *   npx tsx evals/cli.ts --suite endurance
 *   npx tsx evals/cli.ts --suite stress
 *   npx tsx evals/cli.ts --suite all --runner mock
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
import {
  DEFAULT_EVAL_SUITE,
  EVAL_SUITE_IDS,
  filterCodingTasksBySuite,
  normalizeSuiteId,
  suiteIncludesCodingTasks,
  suiteIncludesStress,
  type EvalSuiteId,
} from "./suites.js";
import { runStressSuite } from "./stress/index.js";
import type { EvalReport, ReportComparison } from "./types.js";

function parseArgs(argv: string[]): {
  outDir: string;
  taskIds: string[] | null;
  runners: EvalRunnerAlias[];
  compare: boolean;
  suite: EvalSuiteId;
} {
  let outDir = resolve("eval-output");
  const taskIds: string[] = [];
  const runners: EvalRunnerAlias[] = [];
  let compare = false;
  let suite: EvalSuiteId = DEFAULT_EVAL_SUITE;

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
    } else if (arg === "--suite") {
      const next = argv[++i];
      if (!next) throw new Error("--suite requires an id");
      suite = normalizeSuiteId(next);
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
    suite,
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
  --task ID              Run a single coding task (repeatable)
  --suite NAME           core|endurance|stress|all
                         (default: core — keeps CI fast)
  --runner NAME          mock|tool-loop|claude-code|codex
                         (also: mock-reference, path-a-tool-loop,
                          path-b-claude-code, path-b-codex)
  --compare [LIST]       Run multiple runners and write scorecard diffs.
                         LIST is optional comma-separated runner ids;
                         default compare set is mock,tool-loop,claude-code,codex.
  -h, --help             Show this help

Examples:
  npx tsx evals/cli.ts --runner mock
  npx tsx evals/cli.ts --suite endurance --runner tool-loop
  npx tsx evals/cli.ts --suite stress
  npx tsx evals/cli.ts --suite all --out /tmp/eval-all
  npx tsx evals/cli.ts --compare mock,tool-loop --out /tmp/eval-cmp

Available suites: ${EVAL_SUITE_IDS.join(", ")}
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

function resolveCodingTasks(args: {
  suite: EvalSuiteId;
  taskIds: string[] | null;
}): ReturnType<typeof filterCodingTasksBySuite> {
  if (args.taskIds !== null) {
    return args.taskIds.map((id) => getEvalTask(id));
  }
  if (!suiteIncludesCodingTasks(args.suite)) {
    return [];
  }
  return filterCodingTasksBySuite(args.suite, EVAL_TASKS);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const codingTasks = resolveCodingTasks(args);

  mkdirSync(args.outDir, { recursive: true });
  const reports: EvalReport[] = [];

  // Stress harness is runner-agnostic (deterministic V3 module scenarios).
  if (suiteIncludesStress(args.suite) && args.taskIds === null) {
    const stressOut = join(
      args.outDir,
      args.runners.length > 1 || suiteIncludesCodingTasks(args.suite)
        ? "stress-harness"
        : ".",
    );
    mkdirSync(stressOut, { recursive: true });
    const { report } = await runStressSuite({ runnerId: "stress-harness" });
    reports.push(report);
    const { jsonPath, mdPath } = writeReports(stressOut, report);
    console.log(`\n=== ${report.runnerId} (suite=${args.suite}) ===`);
    printScorecard(report);
    console.log(`Wrote ${jsonPath}`);
    console.log(`Wrote ${mdPath}`);
    if (report.failed > 0 && !args.compare) process.exitCode = 1;
  }

  if (codingTasks.length > 0) {
    for (const alias of args.runners) {
      const runner = createEvalRunnerByAlias(alias);
      const runnerOut = join(
        args.outDir,
        args.runners.length > 1 || suiteIncludesStress(args.suite)
          ? runner.id
          : ".",
      );
      mkdirSync(runnerOut, { recursive: true });
      const { report } = await runEvalSuite({ runner, tasks: codingTasks });
      reports.push(report);
      const { jsonPath, mdPath } = writeReports(runnerOut, report);
      console.log(
        `\n=== ${report.runnerId} (suite=${args.suite}, tasks=${codingTasks.length}) ===`,
      );
      printScorecard(report);
      console.log(`Wrote ${jsonPath}`);
      console.log(`Wrote ${mdPath}`);
      if (report.failed > 0 && !args.compare) process.exitCode = 1;
    }
  } else if (!suiteIncludesStress(args.suite)) {
    throw new Error(
      `No coding tasks selected for suite "${args.suite}". ` +
        `Use --suite core|endurance|all or --task <id>.`,
    );
  }

  const codingReports = reports.filter((r) => r.runnerId !== "stress-harness");
  if (args.compare && codingReports.length >= 2) {
    const baseline = codingReports[0]!;
    const comparisons = codingReports
      .slice(1)
      .map((candidate) => compareReports(baseline, candidate));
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
