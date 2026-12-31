/**
 * Materialize real-repo-replay fixture markers + gold expected overlays.
 *
 *   npx tsx evals/suites/real-repo-replay/materialize.ts
 *
 * Fixtures are tiny markers (full repo is snapshotted at runtime).
 * Expected overlays are the clean Project OS source bytes for each bug target.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { REAL_REPO_REPLAY_TASK_IDS } from "./bugs.js";
import {
  REAL_REPO_REPLAY_MARKER,
  goldPathsForTask,
  readCleanGoldContent,
} from "./snapshot-engine.js";

const EVALS_ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const FIXTURES_ROOT = join(EVALS_ROOT, "tasks", "fixtures");
const EXPECTED_ROOT = join(EVALS_ROOT, "tasks", "expected");

export function materializeRealRepoReplaySuite(): {
  taskIds: string[];
} {
  for (const taskId of REAL_REPO_REPLAY_TASK_IDS) {
    const fixtureDir = join(FIXTURES_ROOT, taskId);
    mkdirSync(fixtureDir, { recursive: true });
    writeFileSync(
      join(fixtureDir, REAL_REPO_REPLAY_MARKER),
      `${JSON.stringify({ taskId, engine: "real-repo-replay" }, null, 2)}\n`,
      "utf8",
    );
    writeFileSync(
      join(fixtureDir, "README.md"),
      `# ${taskId}\n\n` +
        `Runtime snapshot fixture marker for V13-1 real-repo-replay.\n` +
        `The isolated workspace is materialized from the live projectos/ tree ` +
        `by \`snapshot-engine.ts\` (bug injection applied; evals/ excluded).\n`,
      "utf8",
    );

    const expectedDir = join(EXPECTED_ROOT, taskId);
    mkdirSync(expectedDir, { recursive: true });
    for (const rel of goldPathsForTask(taskId)) {
      const abs = join(expectedDir, rel);
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, readCleanGoldContent(rel), "utf8");
    }
  }

  return { taskIds: [...REAL_REPO_REPLAY_TASK_IDS] };
}

function main(): void {
  const { taskIds } = materializeRealRepoReplaySuite();
  console.log(
    `materialized ${taskIds.length} real-repo-replay markers + gold overlays`,
  );
  for (const id of taskIds) console.log(`  - ${id}`);
}

const isDirect =
  Boolean(process.argv[1]) &&
  resolve(process.argv[1]!) === fileURLToPath(import.meta.url);

if (isDirect) {
  main();
}
