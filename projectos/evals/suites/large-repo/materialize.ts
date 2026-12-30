#!/usr/bin/env node
/**
 * Materialize large-repo fixtures + expected overlays under tasks/.
 *
 *   npx tsx evals/suites/large-repo/materialize.ts
 */
import {
  existsSync,
  mkdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { LARGE_REPO_TASK_IDS, TASK_BUGS } from "./template/bugs.js";
import { correctMonorepo, countTsSources } from "./template/correct.js";
import type { FileMap } from "./template/file-map.js";
import { mergeFileMaps } from "./template/file-map.js";
import { testFileFor } from "./template/tests.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const EVALS_ROOT = resolve(HERE, "../..");
const FIXTURES_ROOT = join(EVALS_ROOT, "tasks", "fixtures");
const EXPECTED_ROOT = join(EVALS_ROOT, "tasks", "expected");

function writeTree(root: string, files: FileMap): void {
  if (existsSync(root)) {
    rmSync(root, { recursive: true, force: true });
  }
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, "utf8");
  }
}

export function buildFixture(taskId: string): FileMap {
  const bugs = TASK_BUGS[taskId];
  if (!bugs) throw new Error(`unknown task bugs: ${taskId}`);
  return mergeFileMaps(correctMonorepo(), bugs, testFileFor(taskId));
}

export function buildExpected(taskId: string): FileMap {
  const bugs = TASK_BUGS[taskId];
  if (!bugs) throw new Error(`unknown task bugs: ${taskId}`);
  const correct = correctMonorepo();
  const expected: FileMap = {};
  for (const rel of Object.keys(bugs)) {
    const content = correct[rel];
    if (content === undefined) {
      throw new Error(`bug overlay ${rel} has no correct counterpart`);
    }
    expected[rel] = content;
  }
  return expected;
}

export function materializeLargeRepoSuite(): {
  taskIds: string[];
  tsSourceCount: number;
} {
  const correct = correctMonorepo();
  const tsSourceCount = countTsSources(correct);
  for (const taskId of LARGE_REPO_TASK_IDS) {
    writeTree(join(FIXTURES_ROOT, taskId), buildFixture(taskId));
    writeTree(join(EXPECTED_ROOT, taskId), buildExpected(taskId));
  }
  return { taskIds: [...LARGE_REPO_TASK_IDS], tsSourceCount };
}

function main(): void {
  const { taskIds, tsSourceCount } = materializeLargeRepoSuite();
  console.log(
    `materialized ${taskIds.length} large-repo tasks ` +
      `(base TS sources: ${tsSourceCount})`,
  );
  for (const id of taskIds) {
    console.log(`  - ${id}`);
  }
  if (tsSourceCount < 35 || tsSourceCount > 55) {
    console.warn(
      `warning: expected ~35–50 TS sources in base monorepo, got ${tsSourceCount}`,
    );
  }
}

const isDirect =
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirect) {
  main();
}
