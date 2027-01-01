/**
 * Seed the Sample · Team Board wireframe pack into one or more workspaces.
 *
 * Usage:
 *   npx tsx scripts/seed-wireframe-sample.ts [workspaceRoot ...]
 *
 * Defaults to Project_OS_pure + sample-graph-saas + sample-ui-workbench
 * under this monorepo.
 */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { seedSampleWireframePack } from "../services/ui-wireframe-pack/seed-sample-pack.js";

const here = fileURLToPath(new URL(".", import.meta.url));
const repoRoot = resolve(here, "../..");

const defaults = [
  resolve(repoRoot),
  resolve(repoRoot, "sample-graph-saas"),
  resolve(repoRoot, "sample-ui-workbench"),
];

const targets = (process.argv.slice(2).length > 0
  ? process.argv.slice(2)
  : defaults
).map((path) => resolve(path));

for (const root of targets) {
  try {
    const result = seedSampleWireframePack(root);
    const tag = result.skipped
      ? "skipped"
      : result.created
        ? "created"
        : "updated";
    console.log(
      `[wireframe-sample] ${tag} ${result.pack.id} @ ${root}` +
        (result.reason ? ` (${result.reason})` : "") +
        (result.gapsSeeded ? " + sample gap" : ""),
    );
  } catch (error) {
    console.error(
      `[wireframe-sample] failed @ ${root}:`,
      error instanceof Error ? error.message : error,
    );
    process.exitCode = 1;
  }
}
