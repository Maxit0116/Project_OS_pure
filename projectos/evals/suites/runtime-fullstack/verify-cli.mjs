/**
 * Grader entry for runtime-fullstack tasks.
 *
 * Invoked as:
 *   node --experimental-strip-types <this-file> --task <taskId>
 *
 * cwd must be the materialised workspace containing server.mjs.
 * Uses live runRuntimeVerification (ephemeral PORT, process-group cleanup).
 *
 * Written as .mjs so package `tsc` does not require allowImportingTsExtensions
 * for the strip-types `.ts` imports used at runtime.
 */

import {
  buildRuntimeFullstackSpec,
  isRuntimeFullstackTaskId,
} from "./specs.ts";
import {
  formatRuntimeVerificationDiagnostic,
  runRuntimeVerification,
} from "../../../services/harness/runtime-verifier.ts";

function parseArgs(argv) {
  let taskId = "";
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--task") {
      taskId = argv[i + 1] ?? "";
      i++;
    } else if (arg?.startsWith("--task=")) {
      taskId = arg.slice("--task=".length);
    }
  }
  if (!taskId) {
    throw new Error("Usage: verify-cli.mjs --task <runtime-fullstack-…>");
  }
  return { taskId };
}

async function main() {
  const { taskId } = parseArgs(process.argv.slice(2));
  if (!isRuntimeFullstackTaskId(taskId)) {
    throw new Error(`Unknown runtime-fullstack task: ${taskId}`);
  }
  const workspaceDir = process.cwd();
  const spec = buildRuntimeFullstackSpec(taskId, workspaceDir);
  const result = await runRuntimeVerification(spec);
  const diagnostic = formatRuntimeVerificationDiagnostic(result);
  if (!result.passed) {
    console.error(diagnostic);
    process.exitCode = 1;
    return;
  }
  console.log(diagnostic);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
