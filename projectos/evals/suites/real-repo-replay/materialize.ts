/**
 * Materialize real-repo-replay fixture markers + gold expected overlays.
 *
 *   npx tsx evals/suites/real-repo-replay/materialize.ts
 *
 * Fixtures are tiny markers (full repo is snapshotted at runtime).
 * Expected overlays are the clean Project OS source bytes for each bug target.
 *
 * V21: import-time / eval-run materialization is create-if-missing only so
 * committed `tasks/expected/real-repo-replay-*` gold files are NOT rewritten
 * (and dirtied in git) on every suite import. Pass `{ force: true }` (CLI
 * default) to refresh gold overlays from live `projectos/` sources.
 */

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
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

export function materializeRealRepoReplaySuite(options?: {
  /** When true, overwrite existing expected gold overlays. Default false. */
  force?: boolean;
}): {
  taskIds: string[];
} {
  const force = options?.force === true;
  for (const taskId of REAL_REPO_REPLAY_TASK_IDS) {
    const fixtureDir = join(FIXTURES_ROOT, taskId);
    mkdirSync(fixtureDir, { recursive: true });
    const markerPath = join(fixtureDir, REAL_REPO_REPLAY_MARKER);
    if (force || !existsSync(markerPath)) {
      writeFileSync(
        markerPath,
        `${JSON.stringify({ taskId, engine: "real-repo-replay" }, null, 2)}\n`,
        "utf8",
      );
    }
    const readmePath = join(fixtureDir, "README.md");
    if (force || !existsSync(readmePath)) {
      writeFileSync(
        readmePath,
        `# ${taskId}\n\n` +
          `Runtime snapshot fixture marker for V13-1 real-repo-replay.\n` +
          `The isolated workspace is materialized from the live projectos/ tree ` +
          `by \`snapshot-engine.ts\` (bug injection applied; evals/ excluded).\n`,
        "utf8",
      );
    }

    const expectedDir = join(EXPECTED_ROOT, taskId);
    mkdirSync(expectedDir, { recursive: true });
    for (const rel of goldPathsForTask(taskId)) {
      const abs = join(expectedDir, rel);
      if (!force && existsSync(abs)) {
        // Preserve committed gold — do not dirty expected/ during eval imports.
        continue;
      }
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, readCleanGoldContent(rel), "utf8");
    }
  }

  return { taskIds: [...REAL_REPO_REPLAY_TASK_IDS] };
}

function main(): void {
  // CLI refresh intentionally overwrites gold from live sources.
  const { taskIds } = materializeRealRepoReplaySuite({ force: true });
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
