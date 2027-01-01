#!/usr/bin/env node
/**
 * CLI: run the eval suite with mock / Path A / Path B / DeepSeek runners.
 *
 *   npx tsx evals/cli.ts
 *   npx tsx evals/cli.ts --runner tool-loop
 *   npx tsx evals/cli.ts --suite endurance
 *   npx tsx evals/cli.ts --suite stress
 *   npx tsx evals/cli.ts --suite all --runner mock
 *   npx tsx evals/cli.ts --runner claude-code --task bugfix-typo-constant
 *   npx tsx evals/cli.ts --runner deepseek --suite core --concurrency 2
 *   npx tsx evals/cli.ts --runner deepseek-baseline --suite core
 *   npx tsx evals/cli.ts --ab-compare --suite core
 *   npx tsx evals/cli.ts --ab-compare --ab-baseline a.json --ab-candidate b.json
 *   npx tsx evals/cli.ts --compare mock,tool-loop --out /tmp/eval-out
 *   npx tsx evals/cli.ts --compare mock,tool-loop --gate --report-md --report-json
 *   npx tsx evals/cli.ts --offline-verify
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import {
  compareAbReports,
  renderAbCompareMarkdown,
} from "./ab-compare.js";
import {
  formatOfflineVerifyJson,
  formatOfflineVerifyMarkdown,
  runOfflineVerify,
} from "./offline-verify.js";
import { EVAL_TASKS, getEvalTask } from "./tasks/index.js";
import {
  compareReports,
  renderComparisonMarkdown,
  renderGateReportMarkdown,
  renderMarkdownReport,
  writeMarkdownReport,
  writeReports,
  writeJsonReport,
} from "./report.js";
import { runEvalSuite } from "./runner.js";
import {
  EVAL_RUNNER_ALIASES,
  createEvalRunnerByAlias,
  isExternalRuntimeRunnerAlias,
  normalizeRunnerAlias,
  preflightEvalRunnerAlias,
  type CreateEvalRunnerByAliasOptions,
  type EvalRunnerAlias,
} from "./runners/index.js";
import {
  formatLiveProviderSummary,
  liveProviderKindForAlias,
  resolveLiveProviderConfig,
} from "./runners/live-provider-config.js";
import {
  DEFAULT_EVAL_SUITE,
  EVAL_SUITE_IDS,
  filterCodingTasksBySuite,
  normalizeSuiteId,
  suiteIncludesCodingTasks,
  suiteIncludesMultiLangCommitReplay,
  suiteIncludesStress,
  type EvalSuiteId,
} from "./suites.js";
import { runStressSuite } from "./stress/index.js";
import {
  commitReplayGradesToEvalTraces,
  runMultiLangCommitReplayEval,
} from "./multi-lang-commit-replay/index.js";
import { saveEvalReportTrajectories } from "./trajectory-persist.js";
import type {
  EvalReport,
  FailureTaxonomy,
  RegressionGateThresholds,
  ReportComparison,
} from "./types.js";

/** Load KEY=VALUE pairs from an optional env file into process.env (no overwrite). */
function loadEnvFile(path: string): void {
  const raw = readFileSync(path, "utf8");
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = value;
    }
  }
}

function parseArgs(argv: string[]): {
  outDir: string;
  taskIds: string[] | null;
  runners: EvalRunnerAlias[];
  compare: boolean;
  suite: EvalSuiteId;
  gate: boolean;
  gateBaselinePath: string | null;
  thresholds: RegressionGateThresholds;
  reportMd: string | null | true;
  reportJson: string | null | true;
  model: string | null;
  /** X11-D: `--base-url` override for live OpenAI-compatible / Grok providers. */
  baseUrl: string | null;
  /**
   * X11-D: `--api-key-env NAME` — read the bearer token from this env var
   * (name only; never pass a raw secret on the CLI).
   */
  apiKeyEnv: string | null;
  envFile: string | null;
  concurrency: number | null;
  maxTokens: number | null;
  maxRunTokens: number | null;
  bestOfN: 1 | 2 | 3;
  abCompare: boolean;
  abBaselinePath: string | null;
  abCandidatePath: string | null;
  abOutMd: string | null;
  abOutJson: string | null;
  /** Path C V15-1: force-enable explore_codebase on deepseek (default off / opt-in). */
  explore: boolean | null;
  /** Path C V14-1: force-disable zero-diff finish gate on deepseek. */
  noZeroDiffGate: boolean;
  /**
   * Path C V14-2: wrap deepseek with createTieredModelProvider.
   * Default false; also enabled by DEEPSEEK_TIERED_MODELS=1.
   */
  tieredModels: boolean;
  /**
   * Path C V15-3: when set, persist sanitized CodingTrajectoryRecord entries
   * via TrajectoryStore under this directory. Default null = no-op (CI-safe).
   */
  saveTrajectoriesDir: string | null;
  /** V27: zero-cost offline pre-flight gate (no LLM calls). */
  offlineVerify: boolean;
  /** offline-verify output format: json (default) or markdown. */
  offlineVerifyFormat: "json" | "markdown";
  /**
   * X4-B: opt-in failure escalation via worktree-orchestrator
   * `runFailureEscalationPipeline` when a multi-lang (or coding) candidate
   * fails primary verification. Default OFF so Pass@1 A/B stays comparable.
   */
  escalateOnFail: boolean;
} {
  let outDir = resolve("eval-output");
  const taskIds: string[] = [];
  const runners: EvalRunnerAlias[] = [];
  let compare = false;
  let suite: EvalSuiteId = DEFAULT_EVAL_SUITE;
  let gate = false;
  let gateBaselinePath: string | null = null;
  const thresholds: RegressionGateThresholds = {};
  let reportMd: string | null | true = null;
  let reportJson: string | null | true = null;
  let model: string | null = null;
  let baseUrl: string | null = null;
  let apiKeyEnv: string | null = null;
  let envFile: string | null = null;
  let concurrency: number | null = null;
  let maxTokens: number | null = null;
  let maxRunTokens: number | null = null;
  let bestOfN: 1 | 2 | 3 = 1;
  let abCompare = false;
  let abBaselinePath: string | null = null;
  let abCandidatePath: string | null = null;
  let abOutMd: string | null = null;
  let abOutJson: string | null = null;
  let explore: boolean | null = null;
  let noZeroDiffGate = false;
  let tieredModels = false;
  let saveTrajectoriesDir: string | null = null;
  let offlineVerify = false;
  let offlineVerifyFormat: "json" | "markdown" = "json";
  let escalateOnFail = false;

  const readFloat = (flag: string, raw: string | undefined): number => {
    if (raw === undefined) throw new Error(`${flag} requires a number`);
    const n = Number(raw);
    if (!Number.isFinite(n)) throw new Error(`${flag} requires a finite number`);
    return n;
  };

  const readInt = (flag: string, raw: string | undefined): number => {
    const n = readFloat(flag, raw);
    if (!Number.isInteger(n) || n <= 0) {
      throw new Error(`${flag} requires a positive integer`);
    }
    return n;
  };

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
    } else if (arg === "--model") {
      const next = argv[++i];
      if (!next) throw new Error("--model requires a model id");
      model = next;
    } else if (arg === "--base-url") {
      const next = argv[++i];
      if (!next) throw new Error("--base-url requires a URL");
      baseUrl = next;
    } else if (arg === "--api-key-env") {
      const next = argv[++i];
      if (!next) throw new Error("--api-key-env requires an environment variable name");
      if (/=/.test(next) || next.length > 128) {
        throw new Error(
          "--api-key-env expects an env var NAME (e.g. DEEPSEEK_API_KEY), not a secret value",
        );
      }
      apiKeyEnv = next;
    } else if (arg === "--env-file") {
      const next = argv[++i];
      if (!next) throw new Error("--env-file requires a path");
      envFile = resolve(next);
    } else if (arg === "--concurrency") {
      concurrency = readInt("--concurrency", argv[++i]);
    } else if (arg === "--max-tokens") {
      maxTokens = readInt("--max-tokens", argv[++i]);
    } else if (arg === "--max-run-tokens") {
      maxRunTokens = readInt("--max-run-tokens", argv[++i]);
    } else if (arg === "--best-of-n") {
      const n = readInt("--best-of-n", argv[++i]);
      if (n !== 1 && n !== 2 && n !== 3) {
        throw new Error("--best-of-n requires 1, 2, or 3");
      }
      bestOfN = n;
    } else if (arg === "--ab-compare") {
      abCompare = true;
    } else if (arg === "--ab-baseline") {
      const next = argv[++i];
      if (!next) throw new Error("--ab-baseline requires a JSON path");
      abBaselinePath = resolve(next);
      abCompare = true;
    } else if (arg === "--ab-candidate") {
      const next = argv[++i];
      if (!next) throw new Error("--ab-candidate requires a JSON path");
      abCandidatePath = resolve(next);
      abCompare = true;
    } else if (arg === "--ab-out-md") {
      const next = argv[++i];
      if (!next) throw new Error("--ab-out-md requires a path");
      abOutMd = resolve(next);
      abCompare = true;
    } else if (arg === "--ab-out-json") {
      const next = argv[++i];
      if (!next) throw new Error("--ab-out-json requires a path");
      abOutJson = resolve(next);
      abCompare = true;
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
    } else if (arg === "--gate") {
      gate = true;
      compare = true;
    } else if (arg === "--gate-baseline") {
      const next = argv[++i];
      if (!next) throw new Error("--gate-baseline requires a JSON path");
      gateBaselinePath = resolve(next);
      gate = true;
    } else if (arg === "--max-pass-at-1-drop") {
      // Accept percentage points (5 = 5pp) or fraction (0.05).
      const raw = readFloat("--max-pass-at-1-drop", argv[++i]);
      thresholds.maxPassAt1Drop = raw > 1 ? raw / 100 : raw;
      gate = true;
    } else if (arg === "--max-pass-at-k-drop") {
      const raw = readFloat("--max-pass-at-k-drop", argv[++i]);
      thresholds.maxPassAtKDrop = raw > 1 ? raw / 100 : raw;
      gate = true;
    } else if (arg === "--max-turn-regression") {
      thresholds.maxAvgTurnsIncrease = readFloat("--max-turn-regression", argv[++i]);
      gate = true;
    } else if (arg === "--max-token-regression-ratio") {
      thresholds.maxTokenIncreaseRatio = readFloat(
        "--max-token-regression-ratio",
        argv[++i],
      );
      gate = true;
    } else if (arg === "--max-cost-regression-ratio") {
      thresholds.maxCostIncreaseRatio = readFloat(
        "--max-cost-regression-ratio",
        argv[++i],
      );
      gate = true;
    } else if (arg === "--critical-buckets") {
      const next = argv[++i];
      if (!next) throw new Error("--critical-buckets requires a comma-separated list");
      thresholds.criticalBuckets = next
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean) as FailureTaxonomy[];
      gate = true;
    } else if (arg === "--report-md") {
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) {
        i += 1;
        reportMd = resolve(next);
      } else {
        reportMd = true;
      }
    } else if (arg === "--report-json") {
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) {
        i += 1;
        reportJson = resolve(next);
      } else {
        reportJson = true;
      }
    } else if (arg === "--explore") {
      explore = true;
    } else if (arg === "--no-explore") {
      explore = false;
    } else if (arg === "--no-zero-diff-gate") {
      noZeroDiffGate = true;
    } else if (arg === "--tiered-models") {
      tieredModels = true;
    } else if (arg === "--save-trajectories") {
      const next = argv[++i];
      if (!next) throw new Error("--save-trajectories requires a directory path");
      saveTrajectoriesDir = resolve(next);
    } else if (arg === "--offline-verify") {
      offlineVerify = true;
    } else if (arg === "--offline-verify-format") {
      const next = argv[++i];
      if (next !== "json" && next !== "markdown" && next !== "md") {
        throw new Error("--offline-verify-format requires json|markdown");
      }
      offlineVerifyFormat = next === "md" ? "markdown" : next;
      offlineVerify = true;
    } else if (arg === "--escalate-on-fail") {
      escalateOnFail = true;
    } else if (arg === "--help" || arg === "-h") {
      printHelp();
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  const explicitRunners = runners.length > 0;
  // Live A/B: default pair is raw DeepSeek baseline vs upgraded deepseek.
  if (abCompare && !abBaselinePath && !abCandidatePath && !explicitRunners) {
    runners.length = 0;
    runners.push("deepseek-baseline", "deepseek");
  } else if (runners.length === 0 && !(abCompare && abBaselinePath && abCandidatePath)) {
    runners.push("mock");
  }
  // Expand the default multi-runner compare set only when the user asked for
  // --compare/--gate without naming runners and without a JSON baseline.
  if (compare && !explicitRunners && !gateBaselinePath && !abCompare) {
    runners.length = 0;
    runners.push("mock", "tool-loop", "claude-code", "codex");
  }

  return {
    outDir,
    taskIds: taskIds.length > 0 ? taskIds : null,
    runners: dedupeRunners(runners),
    compare: compare || runners.length > 1 || Boolean(gateBaselinePath),
    suite,
    gate: gate || Boolean(gateBaselinePath),
    gateBaselinePath,
    thresholds,
    reportMd,
    reportJson,
    model,
    baseUrl,
    apiKeyEnv,
    envFile,
    concurrency,
    maxTokens,
    maxRunTokens,
    bestOfN,
    abCompare,
    abBaselinePath,
    abCandidatePath,
    abOutMd,
    abOutJson,
    explore,
    noZeroDiffGate,
    tieredModels,
    saveTrajectoriesDir,
    offlineVerify,
    offlineVerifyFormat,
    escalateOnFail,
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
  --suite NAME           core|endurance|realworld|self-repo|large-repo|
                         real-repo-replay|runtime-fullstack|hard-engineering|
                         tier3-engineering|x5b-hard-regressions|
                         hard-runtime-regressions|hard-architecture-refactor|
                         hard-polyglot-and-spec-contract|
                         multi-lang-commit-replay|stress|all
                         (default: core — keeps CI fast)
  --offline-verify       V27 zero-cost pre-flight (suites/schema, fixture git,
                         linux-bwrap isolation when available). Exit 0 only if
                         all checks pass. No LLM calls.
  --offline-verify-format json|markdown
                         Summary format for --offline-verify (default: json)
  --runner NAME          mock|tool-loop|claude-code|codex|acp|grok-build|
                         deepseek|deepseek-baseline|tiered-router
                         (also: mock-reference, path-a-tool-loop,
                          path-b-claude-code, path-b-codex, path-c-acp,
                          path-c-grok-build, openai-compatible)
  --model NAME           Override model id for live providers (deepseek /
                         deepseek-baseline / openai-compatible / tiered-router /
                         grok-build). Defaults: DEEPSEEK_MODEL|OPENAI_COMPAT_MODEL
                         / grok-build. For tiered-router flagship uses
                         FLAGSHIP_MODEL|GROK_BUILD_MODEL when set.
  --base-url URL         X11-D: override OpenAI-compatible / Grok API base URL
                         (DEEPSEEK_BASE_URL / OPENAI_COMPAT_BASE_URL /
                         GROK_BUILD_API_URL).
  --api-key-env NAME     X11-D: read the bearer token from env var NAME
                         (e.g. DEEPSEEK_API_KEY, OPENAI_COMPAT_API_KEY,
                         GROK_BUILD_API_KEY). Pass the variable name only —
                         never a raw secret on the CLI.
  --env-file PATH        Load KEY=VALUE env (e.g. DEEPSEEK_API_KEY) from a
                         local file not checked into git; does not overwrite
                         existing process.env entries
  --concurrency N        Max parallel coding tasks (default 1; deepseek
                         defaults to 2 when unset)
  --max-tokens N         Per-response max completion tokens for live LLM
                         runners (does NOT cap the cumulative run budget)
  --max-run-tokens N     Cumulative input+output token budget for a whole
                         AgentToolLoop run (default 150000 for deepseek)
  --best-of-n <1|2|3>    V9-2 conditional Best-of-N worktree escalation for
                         --runner deepseek (default 1 = single-shot / fast).
                         When >=2, Attempt 1 runs in an isolated worktree;
                         only on DiffVerifier failure does Attempt 2+ spawn
                         in a fresh clean-slate worktree with a priorFailureBrief.
                         Ignored for --runner deepseek-baseline (always 1).
  --explore              V15-1: opt-in explore_codebase on --runner deepseek
                         (default off after V14 +259k token tax / 0 wins).
  --no-explore           V15-1: explicitly keep explore_codebase off (default).
                         Ignored for deepseek-baseline (always off).
  --no-zero-diff-gate    V14-1: disable the zero-diff finish gate on --runner
                         deepseek (default-on for Path C). Ignored for
                         deepseek-baseline (always off).
  --tiered-models        V14-2: wrap --runner deepseek with ModelTierRouter
                         (fast: DEEPSEEK_MODEL||deepseek-chat, reasoning:
                         DEEPSEEK_REASONER_MODEL||deepseek-reasoner). Also
                         enabled by DEEPSEEK_TIERED_MODELS=1. Default off.
                         Ignored for deepseek-baseline (always off).
                         Prefer --runner tiered-router for V22 heterogeneous
                         fast/flagship routing (FLAGSHIP_API_KEY|GROK_BUILD_API_KEY
                         + FLAGSHIP_BASE_URL; falls back to fast alone).
  --save-trajectories DIR
                         V15-3: persist sanitized CodingTrajectoryRecord
                         entries via TrajectoryStore under DIR (JSONL +
                         per-run JSON + self-improvement report + failed
                         regression fixtures). Opt-in; omitted by default
                         so CI stays fast and clean.
  --escalate-on-fail     X4-B/X6-B: after a task fails primary verification
                         (multi-lang commit-replay, tier3-engineering,
                         hard-engineering, large-repo, …), invoke
                         worktree-orchestrator runFailureEscalationPipeline
                         with N=2 + token budget and record escalated /
                         escalationRecovered / escalationsAttempted
                         telemetry. Default OFF (Pass@1 A/B stays
                         apples-to-apples).
  --ab-compare           V13-2 honest A/B scorecard. Without JSON paths, runs
                         deepseek-baseline then deepseek on --suite and diffs.
  --ab-baseline PATH     Baseline eval-report.json for offline A/B compare.
  --ab-candidate PATH    Candidate eval-report.json for offline A/B compare.
  --ab-out-md PATH       Write A/B Markdown scorecard (default:
                         <out>/ab-compare.md).
  --ab-out-json PATH     Write A/B JSON scorecard (default:
                         <out>/ab-compare.json).
  --compare [LIST]       Run multiple runners and write scorecard diffs.
                         LIST is optional comma-separated runner ids;
                         default compare set is mock,tool-loop,claude-code,codex.
  --gate                 Enable regression gate (non-zero exit on violations).
                         Implies compare when multiple runners are present.
  --gate-baseline PATH   Load a baseline eval-report.json for gating.
  --max-pass-at-1-drop N Max Pass@1 drop (pp if >1, else fraction). Default 0.
  --max-pass-at-k-drop N Max Pass@k drop. Default 0.
  --max-turn-regression N  Max avg-turns increase before gate fails.
  --max-token-regression-ratio N  Max candidate/baseline token ratio.
  --max-cost-regression-ratio N   Max candidate/baseline cost ratio.
  --critical-buckets LIST  Comma-separated buckets that fail when newly non-zero.
  --report-md [PATH]     Write Markdown summary (default: <out>/eval-gate.md
                         when --gate, else <out>/eval-report.md).
  --report-json [PATH]   Write JSON summary (default: <out>/eval-gate.json
                         when --gate, else <out>/eval-report.json).
  -h, --help             Show this help

Examples:
  npx tsx evals/cli.ts --runner mock
  npx tsx evals/cli.ts --suite endurance --runner tool-loop
  npx tsx evals/cli.ts --suite realworld --runner mock
  npx tsx evals/cli.ts --suite self-repo --runner mock
  npx tsx evals/cli.ts --suite large-repo --runner mock
  npx tsx evals/cli.ts --suite real-repo-replay --runner mock
  npx tsx evals/cli.ts --suite runtime-fullstack --runner mock
  npx tsx evals/cli.ts --suite hard-engineering --runner mock
  npx tsx evals/cli.ts --suite tier3-engineering --runner mock
  npx tsx evals/cli.ts --suite multi-lang-commit-replay --runner mock
  npx tsx evals/cli.ts --suite multi-lang-commit-replay --runner deepseek
  npx tsx evals/cli.ts --suite multi-lang-commit-replay --runner deepseek --escalate-on-fail
  npx tsx evals/cli.ts --ab-compare --suite multi-lang-commit-replay
  npx tsx evals/cli.ts --offline-verify
  npx tsx evals/cli.ts --suite stress
  npx tsx evals/cli.ts --suite all --out /tmp/eval-all
  npx tsx evals/cli.ts --compare mock,tool-loop --out /tmp/eval-cmp
  npx tsx evals/cli.ts --compare mock,tool-loop --gate --report-md --report-json
  npx tsx evals/cli.ts --runner tool-loop --gate-baseline ./baselines/mock.json --gate
  npx tsx evals/cli.ts --runner deepseek --suite core --concurrency 2 --max-tokens 2048
  npx tsx evals/cli.ts --runner deepseek --max-tokens 4096 --max-run-tokens 200000
  npx tsx evals/cli.ts --runner deepseek-baseline --suite core
  npx tsx evals/cli.ts --runner grok-build --suite core
  npx tsx evals/cli.ts --ab-compare --suite core --ab-out-md /tmp/ab.md --ab-out-json /tmp/ab.json
  npx tsx evals/cli.ts --ab-compare --suite real-repo-replay --ab-baseline base.json --ab-candidate cand.json
  DEEPSEEK_API_KEY=… npx tsx evals/cli.ts --runner deepseek --task bugfix-typo-constant

Available suites: ${EVAL_SUITE_IDS.join(", ")}
Available runners: ${EVAL_RUNNER_ALIASES.join(", ")}
`);
}

function writeComparisonArtifacts(
  outDir: string,
  comparisons: readonly ReportComparison[],
  baselinesAndCandidates?: readonly { baseline: EvalReport; candidate: EvalReport }[],
): { jsonPath: string; mdPath: string } {
  const jsonPath = join(outDir, "eval-compare.json");
  const mdPath = join(outDir, "eval-compare.md");
  writeFileSync(jsonPath, `${JSON.stringify(comparisons, null, 2)}\n`, "utf8");
  const md = comparisons
    .map((c, i) => {
      const pair = baselinesAndCandidates?.[i];
      if (pair && c.gate) {
        return renderGateReportMarkdown({
          baseline: pair.baseline,
          candidate: pair.candidate,
          comparison: c,
        });
      }
      return renderComparisonMarkdown(c);
    })
    .join("\n---\n\n");
  writeFileSync(mdPath, md.endsWith("\n") ? md : `${md}\n`, "utf8");
  return { jsonPath, mdPath };
}

function printScorecard(report: EvalReport): void {
  console.log(
    `Pass@1 ${(report.passAt1 * 100).toFixed(1)}% (${report.passed}/${report.total})`,
  );
  console.log(
    `Pass@k (k=${report.passAtKValue ?? 1}): ${((report.passAtK ?? report.passAt1) * 100).toFixed(1)}%`,
  );
  console.log(`Runner: ${report.runnerId}`);
  console.log(`Avg turns: ${report.avgTurns.toFixed(2)}`);
  console.log(`Avg duration: ${report.avgDurationMs.toFixed(0)} ms`);
  if (report.telemetryTotals) {
    const t = report.telemetryTotals;
    console.log(
      `Telemetry: ${t.inputTokens} in / ${t.outputTokens} out` +
        (t.totalCostUsd > 0 ? ` / $${t.totalCostUsd.toFixed(4)}` : "") +
        ` | cache hits ${t.promptCacheHitTokens ?? 0}` +
        ` (${(((t.cacheHitRate ?? 0) as number) * 100).toFixed(1)}%)`,
    );
    const vm = t.verifierMetrics;
    if (vm && (vm.checksRun > 0 || vm.repaired > 0 || vm.tscSkippedCount > 0)) {
      console.log(
        `Verifier: checks=${vm.checksRun} failures=${vm.failuresCaught}` +
          ` repairsOk=${vm.repairsSucceeded} tscSkipped=${vm.tscSkippedCount}`,
      );
    }
    if (
      t.exploreCalls !== undefined ||
      t.subagentTokens !== undefined ||
      t.zeroDiffNudgesTriggered !== undefined
    ) {
      console.log(
        `Path C V14-1: exploreCalls=${t.exploreCalls ?? 0}` +
          ` subagentTokens=${t.subagentTokens ?? 0}` +
          ` zeroDiffNudges=${t.zeroDiffNudgesTriggered ?? 0}`,
      );
    }
    if (
      t.deadEndBreakerTriggers !== undefined ||
      t.deadEndRollbacks !== undefined ||
      t.rollbackBackend !== undefined ||
      t.behavioralNudges !== undefined ||
      t.specVerifier !== undefined
    ) {
      const sv = t.specVerifier;
      console.log(
        `Path C V21/V24/V26: deadEndBreakerTriggers=${t.deadEndBreakerTriggers ?? 0}` +
          ` deadEndRollbacks=${t.deadEndRollbacks ?? 0}` +
          ` rollbackBackend=${t.rollbackBackend ?? "n/a"}` +
          ` behavioralNudges=${t.behavioralNudges ?? 0}` +
          ` specVerifier checks=${sv?.checks ?? 0} catches=${sv?.catches ?? 0} repairs=${sv?.repairs ?? 0}`,
      );
    }
    if (t.x2Adoption && t.x2Adoption.tasksWithX2Adoption > 0) {
      const x2 = t.x2Adoption;
      const n = x2.tasksWithX2Adoption;
      console.log(
        `X2 adoption: surgicalExact=${x2.surgicalExactEdits}` +
          ` surgicalFuzzy=${x2.surgicalFuzzyEdits}` +
          ` surgicalAnchor=${x2.surgicalAnchorEdits}` +
          ` syntaxRej=${x2.syntaxCheckRejections}` +
          ` compress=${x2.outputCompressions}` +
          ` cacheStable=${((x2.cachePrefixStableCount / n) * 100).toFixed(1)}%` +
          ` bootstrap=${((x2.repoBootstrapInjectedCount / n) * 100).toFixed(1)}%` +
          ` bootstrapTokAvg=${(x2.repoBootstrapTokensSum / n).toFixed(1)}`,
      );
    }
  }
  const taxonomy = Object.entries(report.failureTaxonomyCounts)
    .filter(([, n]) => n > 0)
    .map(([k, n]) => `${k}=${n}`)
    .join(", ");
  console.log(`Failure taxonomy: ${taxonomy || "(none)"}`);
}

function loadBaselineReport(path: string): EvalReport {
  const raw = JSON.parse(readFileSync(path, "utf8")) as EvalReport;
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.tasks)) {
    throw new Error(`Invalid baseline report at ${path}`);
  }
  // Back-compat for schemaVersion 1 reports missing passAtK.
  if (raw.passAtK === undefined) raw.passAtK = raw.passAt1;
  if (raw.passAtKValue === undefined) raw.passAtKValue = 1;
  return raw;
}

function isDeepSeekAlias(alias: EvalRunnerAlias): boolean {
  return (
    alias === "deepseek" ||
    alias === "openai-compatible" ||
    alias === "deepseek-baseline" ||
    alias === "tiered-router"
  );
}

function isOpenAiCompatibleFamily(alias: EvalRunnerAlias): boolean {
  return isDeepSeekAlias(alias);
}

/**
 * X11-D: build uniform live-provider options for DeepSeek-family and Grok
 * runners. Never embeds or logs raw API key values.
 */
function buildLiveRunnerFactoryOptions(args: {
  alias: EvalRunnerAlias;
  model: string | null;
  baseUrl: string | null;
  apiKeyEnv: string | null;
  maxTokens: number | null;
  maxRunTokens: number | null;
  bestOfN: 1 | 2 | 3;
  explore: boolean | null;
  noZeroDiffGate: boolean;
  tieredModels: boolean;
}): {
  deepseek?: CreateEvalRunnerByAliasOptions["deepseek"];
  deepseekBaseline?: CreateEvalRunnerByAliasOptions["deepseekBaseline"];
  tieredRouter?: CreateEvalRunnerByAliasOptions["tieredRouter"];
  grokBuild?: CreateEvalRunnerByAliasOptions["grokBuild"];
  providerSummary: string | null;
} {
  const kind = liveProviderKindForAlias(args.alias);
  if (!kind) {
    return { providerSummary: null };
  }
  const live = resolveLiveProviderConfig({
    kind,
    ...(args.baseUrl ? { baseUrl: args.baseUrl } : {}),
    ...(args.model ? { model: args.model } : {}),
    ...(args.apiKeyEnv ? { apiKeyEnv: args.apiKeyEnv } : {}),
  });
  const providerSummary = formatLiveProviderSummary(live);

  if (kind === "grok-build") {
    return {
      providerSummary,
      grokBuild: {
        grokBuild: {
          ...(live.apiKey ? { apiKey: live.apiKey } : {}),
          baseUrl: live.baseUrl,
          model: { id: live.model },
        },
      },
    };
  }

  const deepseekOpts = {
    providerKind: kind === "openai-compatible" ? ("openai-compatible" as const) : ("deepseek" as const),
    ...(live.apiKey ? { apiKey: live.apiKey } : {}),
    baseUrl: live.baseUrl,
    model: live.model,
    ...(args.apiKeyEnv ? { apiKeyEnv: args.apiKeyEnv } : {}),
    ...(args.maxTokens ? { maxOutputTokens: args.maxTokens } : {}),
    ...(args.maxRunTokens ? { maxRunTokens: args.maxRunTokens } : {}),
    ...(args.alias !== "deepseek-baseline" && args.bestOfN > 1
      ? { bestOfN: args.bestOfN }
      : {}),
    ...(args.alias !== "deepseek-baseline" && args.explore !== null
      ? { enableExploreSubagent: args.explore }
      : {}),
    ...(args.alias !== "deepseek-baseline" && args.noZeroDiffGate
      ? { zeroDiffFinishGate: false }
      : {}),
    ...(args.alias !== "deepseek-baseline" && args.tieredModels
      ? { tieredModels: true }
      : {}),
  };

  if (args.alias === "deepseek-baseline") {
    return { providerSummary, deepseekBaseline: deepseekOpts };
  }
  if (args.alias === "tiered-router") {
    return { providerSummary, tieredRouter: deepseekOpts };
  }
  return { providerSummary, deepseek: deepseekOpts };
}

function writeAbCompareArtifacts(input: {
  outDir: string;
  baseline: EvalReport;
  candidate: EvalReport;
  abOutMd: string | null;
  abOutJson: string | null;
}): { jsonPath: string; mdPath: string } {
  const ab = compareAbReports(input.baseline, input.candidate);
  const jsonPath =
    input.abOutJson ?? join(input.outDir, "ab-compare.json");
  const mdPath = input.abOutMd ?? join(input.outDir, "ab-compare.md");
  ensureParentDir(jsonPath);
  ensureParentDir(mdPath);
  writeJsonReport(jsonPath, ab);
  writeMarkdownReport(mdPath, renderAbCompareMarkdown(ab));
  console.log(`\n=== A/B compare (${ab.baselineRunnerId} vs ${ab.candidateRunnerId}) ===`);
  console.log(
    `Pass@1 ${(ab.headline.passAt1.baseline * 100).toFixed(1)}% → ${(ab.headline.passAt1.candidate * 100).toFixed(1)}%` +
      ` (${(ab.headline.passAt1.deltaPp ?? 0) >= 0 ? "+" : ""}${(ab.headline.passAt1.deltaPp ?? 0).toFixed(1)} pp)`,
  );
  console.log(
    `McNemar net wins: ${ab.mcnemar.netWins} ` +
      `(candidate_won=${ab.mcnemar.candidateOnlyPass}, baseline_won=${ab.mcnemar.baselineOnlyPass}, ` +
      `both_pass=${ab.mcnemar.bothPass}, both_fail=${ab.mcnemar.bothFail})`,
  );
  console.log(`Wrote ${jsonPath}`);
  console.log(`Wrote ${mdPath}`);
  return { jsonPath, mdPath };
}

function ensureParentDir(path: string): void {
  mkdirSync(dirname(path), { recursive: true });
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

function envEnablesTieredModels(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const raw = env.DEEPSEEK_TIERED_MODELS?.trim();
  return raw === "1" || raw?.toLowerCase() === "true";
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.envFile) {
    try {
      loadEnvFile(args.envFile);
      console.log(`Loaded env file: ${args.envFile}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`Failed to load --env-file ${args.envFile}: ${message}`);
    }
  }
  // Honor DEEPSEEK_TIERED_MODELS after --env-file may have set it.
  if (!args.tieredModels && envEnablesTieredModels()) {
    args.tieredModels = true;
  }

  // V27: zero-cost offline pre-flight (no LLM, exit early).
  if (args.offlineVerify) {
    const report = runOfflineVerify();
    const body =
      args.offlineVerifyFormat === "markdown"
        ? formatOfflineVerifyMarkdown(report)
        : formatOfflineVerifyJson(report);
    process.stdout.write(body.endsWith("\n") ? body : `${body}\n`);
    if (!report.ok) process.exitCode = 1;
    return;
  }

  mkdirSync(args.outDir, { recursive: true });

  // Offline A/B: compare two existing eval-report.json files without re-running.
  if (args.abCompare && args.abBaselinePath && args.abCandidatePath) {
    const baseline = loadBaselineReport(args.abBaselinePath);
    const candidate = loadBaselineReport(args.abCandidatePath);
    writeAbCompareArtifacts({
      outDir: args.outDir,
      baseline,
      candidate,
      abOutMd: args.abOutMd,
      abOutJson: args.abOutJson,
    });
    return;
  }
  if (args.abCompare && (args.abBaselinePath || args.abCandidatePath)) {
    throw new Error(
      "--ab-compare with a report file requires both --ab-baseline and --ab-candidate " +
        "(or omit both to run live deepseek-baseline vs deepseek).",
    );
  }

  const codingTasks = resolveCodingTasks(args);
  const reports: EvalReport[] = [];
  const thresholdOpts =
    Object.keys(args.thresholds).length > 0 ? args.thresholds : undefined;

  // Stress harness is runner-agnostic (deterministic V3/V4 module scenarios).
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
    if (report.failed > 0 && !args.compare && !args.gate) process.exitCode = 1;
  }

  // X3-B: multi-language commit-replay harness (TS/Python/Go/Rust fixtures).
  if (suiteIncludesMultiLangCommitReplay(args.suite) && args.taskIds === null) {
    for (const alias of args.runners) {
      const liveOpts = buildLiveRunnerFactoryOptions({
        alias,
        model: args.model,
        baseUrl: args.baseUrl,
        apiKeyEnv: args.apiKeyEnv,
        maxTokens: args.maxTokens,
        maxRunTokens: args.maxRunTokens,
        bestOfN: args.bestOfN,
        explore: args.explore,
        noZeroDiffGate: args.noZeroDiffGate,
        tieredModels: args.tieredModels,
      });
      if (liveOpts.providerSummary) {
        console.log(`[${alias}] ${liveOpts.providerSummary}`);
      }
      if (
        isOpenAiCompatibleFamily(alias) &&
        liveOpts.providerSummary?.includes("apiKeySet=no")
      ) {
        console.warn(
          `[${alias}] live API key unset — multi-lang tasks will error/skip (CI-safe).`,
        );
      }
      if (isExternalRuntimeRunnerAlias(alias)) {
        const preflight = await preflightEvalRunnerAlias(alias);
        if (!preflight.ok) {
          console.error(preflight.hint);
          process.exitCode = 1;
          return;
        }
      }
      const runner = createEvalRunnerByAlias(alias, {
        ...(liveOpts.deepseek ? { deepseek: liveOpts.deepseek } : {}),
        ...(liveOpts.deepseekBaseline
          ? { deepseekBaseline: liveOpts.deepseekBaseline }
          : {}),
        ...(liveOpts.tieredRouter ? { tieredRouter: liveOpts.tieredRouter } : {}),
        ...(liveOpts.grokBuild ? { grokBuild: liveOpts.grokBuild } : {}),
      });
      const runnerOut = join(
        args.outDir,
        args.runners.length > 1 ||
          suiteIncludesStress(args.suite) ||
          suiteIncludesCodingTasks(args.suite) ||
          args.abCompare
          ? join("multi-lang-commit-replay", runner.id)
          : ".",
      );
      mkdirSync(runnerOut, { recursive: true });
      const { report, suite } = await runMultiLangCommitReplayEval({
        runner,
        ...(args.escalateOnFail ? { escalateOnFail: true } : {}),
      });
      reports.push(report);
      const { jsonPath, mdPath } = writeReports(runnerOut, report);
      console.log(
        `\n=== ${report.runnerId} (suite=multi-lang-commit-replay, fixtures=${suite.grades.length}, skipped=${suite.skipped}) ===`,
      );
      printScorecard(report);
      console.log(`Wrote ${jsonPath}`);
      console.log(`Wrote ${mdPath}`);
      if (args.saveTrajectoriesDir) {
        const trajOut =
          args.runners.length > 1 || args.abCompare
            ? join(args.saveTrajectoriesDir, "multi-lang-commit-replay", runner.id)
            : args.saveTrajectoriesDir;
        const traces = commitReplayGradesToEvalTraces(suite.grades);
        const saved = saveEvalReportTrajectories({
          dir: trajOut,
          report,
          traces,
          suite: "multi-lang-commit-replay",
          model: args.model,
        });
        console.log(
          `Trajectories: saved ${saved.saved} → ${saved.dir}` +
            (saved.analysisPath ? ` | report ${saved.analysisPath}` : "") +
            ` | fixtures ${saved.fixturesExported}`,
        );
      }
      if (report.failed > 0 && !args.compare && !args.gate && !args.abCompare) {
        process.exitCode = 1;
      }
    }
  }

  if (codingTasks.length > 0) {
    for (const alias of args.runners) {
      const isDeepSeek = isDeepSeekAlias(alias);
      const liveOpts = buildLiveRunnerFactoryOptions({
        alias,
        model: args.model,
        baseUrl: args.baseUrl,
        apiKeyEnv: args.apiKeyEnv,
        maxTokens: args.maxTokens,
        maxRunTokens: args.maxRunTokens,
        bestOfN: args.bestOfN,
        explore: args.explore,
        noZeroDiffGate: args.noZeroDiffGate,
        tieredModels: args.tieredModels,
      });
      if (liveOpts.providerSummary) {
        console.log(`[${alias}] ${liveOpts.providerSummary}`);
      }
      if (
        isOpenAiCompatibleFamily(alias) &&
        liveOpts.providerSummary?.includes("apiKeySet=no")
      ) {
        console.warn(
          `[${alias}] live API key unset — tasks will be reported as skipped/errors (CI-safe).`,
        );
      }
      if (isExternalRuntimeRunnerAlias(alias)) {
        const preflight = await preflightEvalRunnerAlias(alias);
        if (!preflight.ok) {
          console.error(preflight.hint);
          process.exitCode = 1;
          return;
        }
      }
      const runner = createEvalRunnerByAlias(alias, {
        ...(liveOpts.deepseek ? { deepseek: liveOpts.deepseek } : {}),
        ...(liveOpts.deepseekBaseline
          ? { deepseekBaseline: liveOpts.deepseekBaseline }
          : {}),
        ...(liveOpts.tieredRouter ? { tieredRouter: liveOpts.tieredRouter } : {}),
        ...(liveOpts.grokBuild ? { grokBuild: liveOpts.grokBuild } : {}),
      });
      const runnerOut = join(
        args.outDir,
        args.runners.length > 1 ||
          suiteIncludesStress(args.suite) ||
          args.abCompare
          ? runner.id
          : ".",
      );
      mkdirSync(runnerOut, { recursive: true });
      const concurrency =
        args.concurrency ??
        (isDeepSeek ? 2 : 1);
      const { report, traces } = await runEvalSuite({
        runner,
        tasks: codingTasks,
        concurrency,
        ...(args.escalateOnFail ? { escalateOnFail: true } : {}),
      });
      reports.push(report);
      const { jsonPath, mdPath } = writeReports(runnerOut, report);
      console.log(
        `\n=== ${report.runnerId} (suite=${args.suite}, tasks=${codingTasks.length}, concurrency=${concurrency}) ===`,
      );
      printScorecard(report);
      console.log(`Wrote ${jsonPath}`);
      console.log(`Wrote ${mdPath}`);
      if (args.saveTrajectoriesDir) {
        const trajOut =
          args.runners.length > 1 || args.abCompare
            ? join(args.saveTrajectoriesDir, runner.id)
            : args.saveTrajectoriesDir;
        const saved = saveEvalReportTrajectories({
          dir: trajOut,
          report,
          traces,
          suite: args.suite,
          model: args.model,
        });
        console.log(
          `Trajectories: saved ${saved.saved} → ${saved.dir}` +
            (saved.analysisPath ? ` | report ${saved.analysisPath}` : "") +
            ` | fixtures ${saved.fixturesExported}`,
        );
      }
      if (report.failed > 0 && !args.compare && !args.gate && !args.abCompare) {
        process.exitCode = 1;
      }
    }
  } else if (
    !suiteIncludesStress(args.suite) &&
    !suiteIncludesMultiLangCommitReplay(args.suite)
  ) {
    throw new Error(
      `No coding tasks selected for suite "${args.suite}". ` +
        `Use --suite core|endurance|multi-lang-commit-replay|all or --task <id>.`,
    );
  }

  const codingReports = reports.filter((r) => r.runnerId !== "stress-harness");

  if (args.abCompare && codingReports.length >= 2) {
    writeAbCompareArtifacts({
      outDir: args.outDir,
      baseline: codingReports[0]!,
      candidate: codingReports[1]!,
      abOutMd: args.abOutMd,
      abOutJson: args.abOutJson,
    });
  } else if (args.abCompare && codingReports.length < 2) {
    throw new Error(
      "--ab-compare live mode needs at least two runners " +
        "(default: deepseek-baseline,deepseek). Pass --ab-baseline/--ab-candidate for offline JSON compare.",
    );
  }

  let comparisons: ReportComparison[] = [];
  let pairs: Array<{ baseline: EvalReport; candidate: EvalReport }> = [];

  if (args.gateBaselinePath) {
    const baseline = loadBaselineReport(args.gateBaselinePath);
    for (const candidate of codingReports) {
      const comparison = compareReports(baseline, candidate, thresholdOpts);
      comparisons.push(comparison);
      pairs.push({ baseline, candidate });
    }
  } else if (args.compare && codingReports.length >= 2) {
    const baseline = codingReports[0]!;
    comparisons = codingReports.slice(1).map((candidate) =>
      compareReports(baseline, candidate, thresholdOpts),
    );
    pairs = codingReports.slice(1).map((candidate) => ({ baseline, candidate }));
  }

  if (comparisons.length > 0) {
    const { jsonPath, mdPath } = writeComparisonArtifacts(
      args.outDir,
      comparisons,
      pairs,
    );
    console.log(
      `\n=== compare (baseline: ${comparisons[0]?.baselineRunnerId}) ===`,
    );
    for (const c of comparisons) {
      console.log(
        `${c.candidateRunnerId}: Pass@1 Δ ${(c.passAt1Delta * 100).toFixed(1)} pp` +
          ` | Pass@k Δ ${(c.passAtKDelta * 100).toFixed(1)} pp` +
          ` | gate ${c.gatePass ? "PASS" : "FAIL"}` +
          (c.regressions.length
            ? ` | regressions: ${c.regressions.join(", ")}`
            : ""),
      );
      if (args.gate || !c.gatePass) {
        if (!c.gatePass) process.exitCode = 1;
      }
    }
    console.log(`Wrote ${jsonPath}`);
    console.log(`Wrote ${mdPath}`);

    // Explicit --report-md / --report-json for gate/CI summaries.
    if (args.reportMd !== null || args.gate) {
      const mdTarget =
        args.reportMd === true || args.reportMd === null
          ? join(args.outDir, args.gate ? "eval-gate.md" : "eval-compare.md")
          : args.reportMd;
      ensureParentDir(mdTarget);
      const md = pairs
        .map((pair, i) =>
          renderGateReportMarkdown({
            baseline: pair.baseline,
            candidate: pair.candidate,
            comparison: comparisons[i]!,
          }),
        )
        .join("\n---\n\n");
      writeMarkdownReport(mdTarget, md);
      console.log(`Wrote ${mdTarget}`);
    }
    if (args.reportJson !== null || args.gate) {
      const jsonTarget =
        args.reportJson === true || args.reportJson === null
          ? join(args.outDir, args.gate ? "eval-gate.json" : "eval-compare.json")
          : args.reportJson;
      ensureParentDir(jsonTarget);
      writeJsonReport(jsonTarget, {
        schemaVersion: 2,
        generatedAt: new Date().toISOString(),
        comparisons,
        gates: comparisons.map((c) => c.gate ?? null),
      });
      console.log(`Wrote ${jsonTarget}`);
    }
  } else {
    // Single-runner explicit report paths.
    const report = codingReports[0] ?? reports[0];
    if (report && args.reportMd !== null) {
      const mdTarget =
        args.reportMd === true
          ? join(args.outDir, "eval-report.md")
          : args.reportMd;
      ensureParentDir(mdTarget);
      writeMarkdownReport(mdTarget, renderMarkdownReport(report));
      console.log(`Wrote ${mdTarget}`);
    }
    if (report && args.reportJson !== null) {
      const jsonTarget =
        args.reportJson === true
          ? join(args.outDir, "eval-report.json")
          : args.reportJson;
      ensureParentDir(jsonTarget);
      writeJsonReport(jsonTarget, report);
      console.log(`Wrote ${jsonTarget}`);
    }
    if (reports.some((r) => r.failed > 0)) {
      process.exitCode = 1;
    }
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exitCode = 1;
});
