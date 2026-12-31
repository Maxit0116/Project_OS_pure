/**
 * Grader entry for hard-eng-fullstack-sse-drain.
 *
 *   node --experimental-strip-types <this-file> --task hard-eng-fullstack-sse-drain
 */

import { spawn } from "node:child_process";
import { createServer } from "node:net";

import {
  HARD_ENG_FULLSTACK_TASK_ID,
  buildHardEngFullstackSpec,
  isHardEngFullstackTaskId,
} from "./specs.ts";
import {
  allocateFreePort,
  formatRuntimeVerificationDiagnostic,
  runRuntimeVerification,
} from "../../../services/harness/runtime-verifier.ts";

function parseArgs(argv: string[]): { taskId: string } {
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
    throw new Error("Usage: verify-cli.ts --task hard-eng-fullstack-sse-drain");
  }
  return { taskId };
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** SIGTERM while a slow handler runs — server must drain and exit. */
async function probeGracefulShutdown(cwd: string): Promise<string | null> {
  const port = await allocateFreePort();
  const child = spawn(process.execPath, ["server.mjs"], {
    cwd,
    env: { ...process.env, PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"],
    detached: process.platform !== "win32",
  });

  const readyDeadline = Date.now() + 8_000;
  while (Date.now() < readyDeadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/health`, {
        signal: AbortSignal.timeout(800),
      });
      if (res.ok) break;
    } catch {
      // retry
    }
    await sleep(40);
  }

  // Give the slow handler time to enter in-flight before SIGTERM. Under CI
  // CPU contention (e.g. parallel real-repo-replay), a short sleep can race
  // and make drain probes flaky.
  const slow = fetch(`http://127.0.0.1:${port}/api/slow?ms=1200`, {
    signal: AbortSignal.timeout(5_000),
  });
  await sleep(300);
  child.kill("SIGTERM");

  // SIGTERM delivery is async — poll until drain mode is observable (503)
  // or the listener is already gone (connection error → null).
  let rejected: Response | null = null;
  const drainDeadline = Date.now() + 2_500;
  while (Date.now() < drainDeadline) {
    rejected = await fetch(`http://127.0.0.1:${port}/api/items`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "after-term" }),
      signal: AbortSignal.timeout(2_000),
    }).catch(() => null);
    if (!rejected || rejected.status === 503) break;
    await sleep(40);
  }

  if (rejected && rejected.status !== 503) {
    try {
      child.kill("SIGKILL");
    } catch {
      // ignore
    }
    return `expected 503 for new work during drain, got ${rejected.status}`;
  }

  const slowRes = await slow;
  if (!slowRes.ok) {
    try {
      child.kill("SIGKILL");
    } catch {
      // ignore
    }
    return `in-flight slow request failed: ${slowRes.status}`;
  }

  const exitBy = Date.now() + 5_000;
  while (Date.now() < exitBy) {
    if (child.exitCode !== null) break;
    await sleep(50);
  }

  if (child.exitCode === null) {
    try {
      child.kill("SIGKILL");
    } catch {
      // ignore
    }
    return "server did not exit after SIGTERM drain";
  }

  await sleep(400);
  const stillUp = await new Promise<boolean>((resolve) => {
    const probe = createServer();
    probe.once("error", () => resolve(true));
    probe.listen(port, "127.0.0.1", () => {
      probe.close(() => resolve(false));
    });
  });
  if (stillUp) {
    return `port ${port} still listening after shutdown`;
  }
  return null;
}

async function main(): Promise<void> {
  const { taskId } = parseArgs(process.argv.slice(2));
  if (!isHardEngFullstackTaskId(taskId)) {
    throw new Error(`Unknown hard-engineering fullstack task: ${taskId}`);
  }
  const workspaceDir = process.cwd();
  const spec = buildHardEngFullstackSpec(workspaceDir);
  const result = await runRuntimeVerification(spec);
  const diagnostic = formatRuntimeVerificationDiagnostic(result);
  if (!result.passed) {
    console.error(diagnostic);
    process.exitCode = 1;
    return;
  }

  const shutdownErr = await probeGracefulShutdown(workspaceDir);
  if (shutdownErr) {
    console.error(`graceful-shutdown probe failed: ${shutdownErr}`);
    process.exitCode = 1;
    return;
  }

  console.log(`${diagnostic}\ngraceful-shutdown: ok`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});