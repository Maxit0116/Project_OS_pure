#!/usr/bin/env node
/**
 * CLI: run the eval suite with the built-in mock-reference runner (or a future engine).
 *
 *   npx tsx evals/cli.ts
 *   npx tsx evals/cli.ts --out /tmp/eval-out
 *   npx tsx evals/cli.ts --task bugfix-typo-constant
 */
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

import { EVAL_TASKS, getEvalTask } from "./tasks/index.js";
import { writeReports } from "./report.js";
import { createMockReferenceRunner, runEvalSuite } from "./runner.js";

function parseArgs(argv: string[]): {
  outDir: string;
  taskIds: string[] | null;
  runner: "mock-reference";
} {
  let outDir = resolve("eval-output");
  let runner: "mock-reference" = "mock-reference";
  const taskIds: string[] = [];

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
      if (next !== "mock-reference") {
        throw new Error(`Unsupported runner '${next}' (only mock-reference is built-in)`);
      }
      runner = "mock-reference";
    } else if (arg === "--help" || arg === "-h") {
      printHelp();
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return {
    outDir,
    taskIds: taskIds.length > 0 ? taskIds : null,
    runner,
  };
}

function printHelp(): void {
  console.log(`Usage: npx tsx evals/cli.ts [--out DIR] [--task ID]... [--runner mock-reference]

Runs the Project OS Agent Eval suite in isolated temp workspaces.
Built-in runner: mock-reference (applies expected/ overlays for harness CI).
`);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const tasks =
    args.taskIds === null
      ? [...EVAL_TASKS]
      : args.taskIds.map((id) => getEvalTask(id));

  const runner = createMockReferenceRunner({ id: args.runner });
  const { report } = await runEvalSuite({ runner, tasks });

  mkdirSync(args.outDir, { recursive: true });
  const { jsonPath, mdPath } = writeReports(args.outDir, report);

  console.log(
    `Pass@1 ${(report.passAt1 * 100).toFixed(1)}% (${report.passed}/${report.total})`,
  );
  console.log(`Wrote ${jsonPath}`);
  console.log(`Wrote ${mdPath}`);
  if (report.failed > 0) process.exitCode = 1;
}

main().catch((err: unknown) => {
  console.error(err);
  process.exitCode = 1;
});
