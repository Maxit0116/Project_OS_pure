#!/usr/bin/env node
/**
 * Milestone X13-D — backend CLI for Doctor, SpendLedger, and GitEtiquette.
 *
 *   npx tsx scripts/devtool-dx.ts doctor --workspace <path>
 *   npx tsx scripts/devtool-dx.ts spend [--session <id>]
 *   npx tsx scripts/devtool-dx.ts spend record --session <id> --model <id> --input <n> --output <n> [--cached <n>]
 *   npx tsx scripts/devtool-dx.ts git-boundary
 *   npx tsx scripts/devtool-dx.ts git-guard --cwd <path> --paths a.ts,b.ts [--mode warn|block]
 *
 * Prints JSON on stdout. Usage errors exit 2. Budget gates never change the
 * exit code, so eval runs are not aborted.
 */

import { pathToFileURL } from "node:url";

import {
  GitEtiquette,
  GIT_ETIQUETTE_LIVE_COMMIT_BOUNDARY,
  guardStagedPaths,
  type GitRunner,
  type StagedGuardMode,
} from "../services/devtool-dx/git-etiquette.js";
import {
  runDoctorPreflight,
  type DoctorPreflightOptions,
  type DoctorReport,
} from "../services/devtool-dx/doctor-preflight.js";
import {
  getProcessSpendLedger,
  readSpendLedger,
  recordLiveModelUsage,
} from "../services/devtool-dx/spend-accounting.js";
import type { SpendLedger } from "../services/devtool-dx/spend-ledger.js";

export interface DevtoolDxCliResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface DevtoolDxCliDeps {
  runDoctor?: (options: DoctorPreflightOptions) => DoctorReport;
  ledger?: SpendLedger;
  env?: NodeJS.ProcessEnv;
  gitRunner?: GitRunner;
  now?: () => number;
}

function flag(argv: readonly string[], name: string): string | undefined {
  const index = argv.indexOf(name);
  if (index < 0) return undefined;
  const value = argv[index + 1];
  if (!value || value.startsWith("--")) return undefined;
  return value;
}

function json(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function usageError(message: string): DevtoolDxCliResult {
  return { exitCode: 2, stdout: "", stderr: `${message}\n` };
}

function numberFlag(argv: readonly string[], name: string): number | null {
  const raw = flag(argv, name);
  if (raw === undefined) return null;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) return null;
  return value;
}

export function runDevtoolDxCli(
  argv: readonly string[],
  deps: DevtoolDxCliDeps = {},
): DevtoolDxCliResult {
  const command = argv[0];
  const sub = argv[1];
  if (!command || command === "--help" || command === "-h") {
    return usageError(
      "Usage: devtool-dx.ts <doctor|spend|git-boundary|git-guard> ...",
    );
  }

  if (command === "doctor") {
    const workspaceRoot = flag(argv, "--workspace");
    if (!workspaceRoot) return usageError("doctor requires --workspace <path>");
    const run = deps.runDoctor ?? runDoctorPreflight;
    const report = run({
      workspaceRoot,
      ...(deps.env ? { env: deps.env } : {}),
      ...(deps.now ? { now: deps.now } : {}),
    });
    return { exitCode: 0, stdout: json(report), stderr: "" };
  }

  if (command === "spend" && sub === "record") {
    const sessionId = flag(argv, "--session");
    const modelId = flag(argv, "--model");
    const inputTokens = numberFlag(argv, "--input");
    const outputTokens = numberFlag(argv, "--output");
    if (!sessionId || !modelId || inputTokens === null || outputTokens === null) {
      return usageError(
        "spend record requires --session, --model, --input, and --output",
      );
    }
    const cached = numberFlag(argv, "--cached");
    const recorded = recordLiveModelUsage(
      {
        sessionId,
        modelId,
        inputTokens,
        outputTokens,
        ...(cached !== null ? { cachedInputTokens: cached } : {}),
        ...(deps.now ? { atMs: deps.now() } : {}),
      },
      {
        ledger: deps.ledger ?? getProcessSpendLedger(),
        env: deps.env ?? process.env,
      },
    );
    return { exitCode: 0, stdout: json(recorded), stderr: "" };
  }

  if (command === "spend") {
    const sessionId = flag(argv, "--session");
    const body = readSpendLedger(
      deps.ledger ?? getProcessSpendLedger(),
      sessionId,
      deps.env ?? process.env,
    );
    return { exitCode: 0, stdout: json(body), stderr: "" };
  }

  if (command === "git-boundary") {
    return {
      exitCode: 0,
      stdout: json(GIT_ETIQUETTE_LIVE_COMMIT_BOUNDARY),
      stderr: "",
    };
  }

  if (command === "git-guard") {
    const cwd = flag(argv, "--cwd");
    const pathsRaw = flag(argv, "--paths");
    if (!cwd || !pathsRaw) {
      return usageError("git-guard requires --cwd <path> and --paths a,b");
    }
    const modeRaw = flag(argv, "--mode");
    if (modeRaw !== undefined && modeRaw !== "warn" && modeRaw !== "block") {
      return usageError("--mode must be warn or block");
    }
    const mode: StagedGuardMode | undefined =
      modeRaw === "warn" || modeRaw === "block" ? modeRaw : undefined;
    const etiquette = new GitEtiquette({
      ...(deps.gitRunner ? { gitRunner: deps.gitRunner } : {}),
      ...(deps.now ? { now: deps.now } : {}),
    });
    const paths = pathsRaw
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean);
    const guard = guardStagedPaths(etiquette, cwd, paths, mode);
    return {
      exitCode: 0,
      stdout: json({ guard, liveCommit: GIT_ETIQUETTE_LIVE_COMMIT_BOUNDARY }),
      stderr: "",
    };
  }

  return usageError(`Unknown command: ${command}`);
}

function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return import.meta.url === pathToFileURL(entry).href;
}

if (isDirectRun()) {
  const result = runDevtoolDxCli(process.argv.slice(2));
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  process.exitCode = result.exitCode;
}
