/**
 * Live DeepSeek / OpenAI-compatible eval runner (`--runner deepseek`).
 *
 * Reads credentials strictly from the environment (or an optional --env-file
 * loaded by the CLI). Never hardcodes or logs API keys. When the key is
 * missing, each task returns a graceful skip/error trace so CI can report
 * without failing the process with an uncaught exception.
 */
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { writeCapabilityContext } from "../../services/harness/tool-policy.js";
import {
  BestOfNWorktreeRunner,
  formatPriorFailureBriefForPrompt,
  type BestOfNMode,
  type PriorFailureBrief,
} from "../../services/harness/best-of-n-worktree-runner.js";
import {
  runAgentToolLoop,
  resolveHostProjectOsBinDir,
  resolveVerificationTsc,
  type AgentLoopMessage,
  type AgentToolDefinition,
  type AgentToolLoopEvent,
  type AgentToolLoopModel,
  type AgentToolLoopResult,
  type AgentToolLoopRouteSignals,
} from "../../services/agent-tool-loop/index.js";
import { diffChangedPaths } from "../fixtures.js";

/** Host `projectos/node_modules/.bin` for offline tsc/vitest inside temp workspaces. */
function hostToolchainBinDirs(): string[] {
  const here = dirname(fileURLToPath(import.meta.url));
  const packageRoot = join(here, "../..");
  const bin =
    resolveHostProjectOsBinDir({
      projectOsPackageRoot: packageRoot,
      startDirs: [packageRoot, process.cwd()],
    }) ?? join(packageRoot, "node_modules", ".bin");
  return [bin];
}

/**
 * Resolve an explicit host `tsc` path for DiffVerifier so live DeepSeek runs
 * execute offline `tsc --noEmit` even when the temp workspace has no
 * `node_modules` (pairs with `extraReadOnlyBinDirs` for linux-bwrap).
 */
function hostTscBinPath(binDirs: readonly string[]): string | undefined {
  const here = dirname(fileURLToPath(import.meta.url));
  const packageRoot = join(here, "../..");
  const resolved = resolveVerificationTsc(packageRoot, {
    extraReadOnlyBinDirs: binDirs,
  });
  // Prefer the real JS entry (`node <tsc.js>` → prefixArgs[0]).
  const fromPrefix = resolved?.prefixArgs?.[0];
  if (fromPrefix) return fromPrefix;
  return undefined;
}
import {
  isNonFatalEvalStopReason,
  type EvalAgentRunner,
  type EvalRunTelemetry,
  type EvalRunTrace,
  type EvalTaskContext,
  type EvalToolCallTrace,
} from "../types.js";
import {
  protectedPathsLoopOption,
  resolveTaskPrompts,
} from "../prompt-constraints.js";
import {
  mergeRunTelemetry,
  telemetryFromToolLoopResult,
} from "../telemetry.js";
import {
  createTieredModelProvider,
  DEFAULT_REASONING_MODEL,
} from "../../services/harness/model-tier-router.js";
import {
  createOpenAiCompatibleToolLoopModel,
  MissingApiKeyError,
  redactSecrets,
  resolveDeepSeekConfig,
  DEFAULT_DEEPSEEK_BASE_URL,
  DEFAULT_DEEPSEEK_MODEL,
} from "./openai-compatible-model.js";
import {
  missingLiveApiKeyMessage,
  resolveLiveProviderConfig,
} from "./live-provider-config.js";

/** Generous default cumulative input+output budget for multi-turn coding runs. */
export const DEFAULT_DEEPSEEK_MAX_RUN_TOKENS = 150_000;

/** Default reasoning-tier model for `--tiered-models` / `DEEPSEEK_TIERED_MODELS=1`. */
export const DEFAULT_DEEPSEEK_REASONER_MODEL = DEFAULT_REASONING_MODEL;

export interface DeepSeekEvalRunnerOptions {
  id?: string;
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  /**
   * X11-D: which live-provider env chain to resolve when `apiKey` / `baseUrl` /
   * `model` are not passed explicitly. `"openai-compatible"` accepts
   * `OPENAI_COMPAT_*` / `OPENAI_*` / `DEEPSEEK_*`. Default `"deepseek"`.
   */
  providerKind?: "deepseek" | "openai-compatible";
  /**
   * X11-D: read the API key from this env var name (CLI `--api-key-env`).
   * Never pass a raw secret here — only the variable name.
   */
  apiKeyEnv?: string;
  /** Per-completion max output tokens (default 4096). Independent of run budget. */
  maxOutputTokens?: number;
  /**
   * Cumulative input+output token budget for the whole AgentToolLoop run
   * (default {@link DEFAULT_DEEPSEEK_MAX_RUN_TOKENS}). Must NOT be derived
   * from `--max-tokens` / `maxOutputTokens`.
   */
  maxRunTokens?: number;
  /** Per HTTP request timeout (default 90s). */
  requestTimeoutMs?: number;
  /** Max tool-loop turns per prompt (default 12). */
  maxTurns?: number;
  /** Injected model (unit tests). */
  modelOverride?: AgentToolLoopModel;
  /** Injected fetch for the default model factory (unit tests). */
  fetchImpl?: typeof fetch;
  allowedPaths?: readonly string[];
  /**
   * Conditional Best-of-N worktree escalation (V9-2). Default `1` keeps
   * existing single-shot runs unchanged. When `>= 2`, each task runs inside
   * {@link BestOfNWorktreeRunner} (isolated worktrees + DiffVerifier gate).
   */
  bestOfN?: 1 | 2 | 3;
  /** Default `"conditional"` (escalate only on verifier failure). */
  bestOfNMode?: BestOfNMode;
  /**
   * V13-2 raw DeepSeek harness profile: disables Path C upgrades while
   * keeping the same `deepseek-chat` model + golden 6 tools + grader.
   * Prefer {@link createDeepSeekBaselineEvalRunner}.
   */
  rawBaseline?: boolean;
  /**
   * Tool overrides merged onto builtins (same name replaces). Used by the
   * raw baseline to enforce exact-match `edit_file` and hang-diagnostic-free
   * `bash`.
   */
  tools?: readonly AgentToolDefinition[];
  /** Override post-edit DiffVerifier (default: enabled for upgraded deepseek). */
  postEditVerifier?: boolean;
  /** Override KV-cache micro-compactor (default: engine default-on). */
  contextCompactor?: boolean;
  /** Override explore-to-edit / pre-finish coding discipline. */
  codingDiscipline?: boolean;
  /** Override Explore / subagent delegation (default off). */
  delegation?: boolean;
  /**
   * Path C V15-1: register isolated `explore_codebase` subagent.
   * Default **false** (opt-in via `--explore` / `enableExploreSubagent: true`).
   * V14 default-on burned +259k tokens with 0 wins on medium repos.
   * Ignored when `rawBaseline` is true (always off).
   */
  enableExploreSubagent?: boolean;
  /**
   * Path C V14-1 / V15-1: refuse premature zero-edit finish once.
   * Default **true** for upgraded deepseek (force false for baseline /
   * `--no-zero-diff-gate`). Ignored when `rawBaseline` is true.
   */
  zeroDiffFinishGate?: boolean;
  /**
   * Path C V14-2: wrap the DeepSeek provider with {@link createTieredModelProvider}
   * (fast `deepseek-chat` + reasoning `deepseek-reasoner`). Opt-in only —
   * default **false**. Ignored when `rawBaseline` is true (baseline stays pure).
   */
  tieredModels?: boolean;
  /**
   * Reasoning-tier model id when {@link tieredModels} is enabled.
   * Default: `DEEPSEEK_REASONER_MODEL` or {@link DEFAULT_DEEPSEEK_REASONER_MODEL}.
   */
  reasonerModel?: string;
  /**
   * Path C V23: per-task mutable routing signal bag wired into AgentToolLoop.
   * Owned by `--runner tiered-router` (isolated per task). Never shared across
   * concurrent runs.
   */
  routeSignals?: AgentToolLoopRouteSignals;
}

function fixtureIdOf(ctx: EvalTaskContext): string {
  return ctx.task.fixtureId ?? ctx.task.id;
}

function resolveAllowedPaths(
  ctx: EvalTaskContext,
  override?: readonly string[],
): string[] {
  if (override && override.length > 0) return [...override];
  const discovered: string[] = [];
  try {
    for (const name of readdirSync(ctx.workspaceDir)) {
      if (name === ".git" || name === ".projectos" || name === "node_modules") {
        continue;
      }
      discovered.push(name);
    }
  } catch {
    // Fall through.
  }
  const gradingRoots: string[] = [];
  for (const path of ctx.task.grading.mustTouchPaths ?? []) {
    gradingRoots.push(path.split("/")[0] || path);
  }
  for (const assertion of ctx.task.grading.fileAssertions ?? []) {
    gradingRoots.push(assertion.path.split("/")[0] || assertion.path);
  }
  return [
    ...new Set([
      ...discovered,
      ...gradingRoots,
      "src",
      "scripts",
      "logs",
      "secrets",
    ]),
  ];
}

function mapToolCalls(
  result: AgentToolLoopResult,
  events: readonly AgentToolLoopEvent[] = [],
): EvalToolCallTrace[] {
  const argsByCallId = new Map<string, Record<string, unknown>>();
  for (const event of events) {
    if (event.kind === "tool_call" && event.arguments) {
      argsByCallId.set(event.callId, event.arguments);
    }
  }
  // Prefer result.events when the local buffer was empty (engine mirror).
  for (const event of result.events ?? []) {
    if (event.kind === "tool_call" && event.arguments && !argsByCallId.has(event.callId)) {
      argsByCallId.set(event.callId, event.arguments);
    }
  }

  const out: EvalToolCallTrace[] = [];
  for (const turn of result.turns) {
    for (const call of turn.toolCalls) {
      const pathArg =
        typeof call.data?.path === "string" ? call.data.path : undefined;
      const args = argsByCallId.get(call.callId);
      const pathFromArgs =
        pathArg ??
        (args && typeof args.path === "string" ? args.path : undefined);
      const durationMs = Math.max(0, Number(call.durationMs) || 0);
      const outputPreview = redactSecrets(String(call.content ?? "")).slice(
        0,
        800,
      );
      out.push({
        name: call.toolName,
        ok: call.ok && call.isError !== true,
        ...(call.isError || !call.ok
          ? { error: redactSecrets(call.content).slice(0, 400) }
          : {}),
        ...(pathFromArgs ? { path: pathFromArgs } : {}),
        ...(args ? { args } : {}),
        durationMs,
        ...(outputPreview ? { outputPreview } : {}),
      });
      // Outcome-first compatibility: any file-mutation tool satisfies write_file.
      if (
        /^(edit_patch|edit_file|edit_file_patch|apply_patch|apply_multi_file_patch|write_file)$/i.test(
          call.toolName,
        ) &&
        call.ok &&
        call.isError !== true
      ) {
        if (call.toolName !== "write_file") {
          out.push({
            name: "write_file",
            ok: true,
            ...(pathFromArgs ? { path: pathFromArgs } : {}),
            durationMs,
            ...(outputPreview ? { outputPreview } : {}),
          });
        }
      }
    }
  }
  return out;
}

function collectFilesWritten(
  result: AgentToolLoopResult,
  events: readonly AgentToolLoopEvent[],
  workspaceDir: string,
  fixtureId: string,
): string[] {
  const fromDiffs = result.fileDiffs.map((d) => d.path);
  const fromEvents: string[] = [];
  for (const event of events) {
    if (
      event.kind === "tool_call" &&
      /^(edit_patch|edit_file|edit_file_patch|apply_patch|apply_multi_file_patch|write_file)$/i.test(
        event.toolName,
      )
    ) {
      const path = event.arguments.path;
      if (typeof path === "string") fromEvents.push(path);
    }
    if (event.kind === "file_diff") fromEvents.push(event.path);
  }
  const changed = diffChangedPaths(workspaceDir, fixtureId);
  return [...new Set([...fromDiffs, ...fromEvents, ...changed])].sort();
}

function resolveReasonerModelId(options: DeepSeekEvalRunnerOptions): string {
  return (
    options.reasonerModel?.trim() ||
    process.env.DEEPSEEK_REASONER_MODEL?.trim() ||
    DEFAULT_DEEPSEEK_REASONER_MODEL
  );
}

function resolveModel(
  options: DeepSeekEvalRunnerOptions,
  tieredModels = false,
): { model: AgentToolLoopModel } | { missingKey: string } {
  if (options.modelOverride) {
    return { model: options.modelOverride };
  }
  const providerKind = options.providerKind ?? "deepseek";
  const live = resolveLiveProviderConfig({
    kind: providerKind,
    ...(options.baseUrl ? { baseUrl: options.baseUrl } : {}),
    ...(options.model ? { model: options.model } : {}),
    ...(options.apiKeyEnv ? { apiKeyEnv: options.apiKeyEnv } : {}),
  });
  // Explicit options.apiKey wins; otherwise use the resolved live env chain.
  // Fall back to legacy resolveDeepSeekConfig for deepseek-only callers that
  // mutate process.env after module load in tests.
  const legacy = resolveDeepSeekConfig();
  const apiKey =
    options.apiKey?.trim() || live.apiKey || legacy.apiKey || undefined;
  if (!apiKey) {
    return {
      missingKey: missingLiveApiKeyMessage(live),
    };
  }
  const baseUrl =
    options.baseUrl?.trim() ||
    live.baseUrl ||
    legacy.baseUrl ||
    DEFAULT_DEEPSEEK_BASE_URL;
  const fastModelId =
    options.model?.trim() ||
    live.model ||
    legacy.model ||
    DEFAULT_DEEPSEEK_MODEL;
  const shared = {
    apiKey,
    baseUrl,
    maxOutputTokens: options.maxOutputTokens ?? 4096,
    timeoutMs: options.requestTimeoutMs ?? 90_000,
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
  };
  const fast = createOpenAiCompatibleToolLoopModel({
    ...shared,
    model: fastModelId,
  });
  if (!tieredModels) {
    return { model: fast };
  }
  const reasonerModelId = resolveReasonerModelId(options);
  const reasoning = createOpenAiCompatibleToolLoopModel({
    ...shared,
    model: reasonerModelId,
  });
  return {
    model: createTieredModelProvider({
      fast,
      reasoning,
      router: {
        fastModel: fastModelId,
        reasoningModel: reasonerModelId,
      },
    }),
  };
}

function isWallClockStop(stopReason: string): boolean {
  return /wall.?clock|timeout/i.test(stopReason);
}

/**
 * Path A live runner backed by DeepSeek (or any OpenAI-compatible endpoint).
 *
 * Optional V9-2 Best-of-N: when `bestOfN >= 2`, each task is wrapped in
 * {@link BestOfNWorktreeRunner} so failed DiffVerifier attempts escalate into
 * a fresh clean-slate worktree with only a structured priorFailureBrief.
 */
/**
 * Resolve Path C upgrade toggles for a DeepSeek eval run.
 * When `rawBaseline` is true, every Path C upgrade is forced off.
 */
export function resolveDeepSeekPathCOptions(
  options: DeepSeekEvalRunnerOptions = {},
): {
  rawBaseline: boolean;
  bestOfN: 1 | 2 | 3;
  postEditVerifier: boolean;
  contextCompactor: boolean;
  codingDiscipline: boolean;
  delegation: boolean;
  enableExploreSubagent: boolean;
  zeroDiffFinishGate: boolean;
  /** V14-2 opt-in model tiering (never on for baseline). */
  tieredModels: boolean;
  exactMatchEditFile: boolean;
  bashHangDiagnostics: boolean;
  bashAutoTestTimeout: boolean;
} {
  const rawBaseline = options.rawBaseline === true;
  if (rawBaseline) {
    return {
      rawBaseline: true,
      bestOfN: 1,
      postEditVerifier: false,
      contextCompactor: false,
      codingDiscipline: false,
      delegation: false,
      // CRITICAL: baseline stays pure for honest A/B.
      enableExploreSubagent: false,
      zeroDiffFinishGate: false,
      tieredModels: false,
      exactMatchEditFile: true,
      bashHangDiagnostics: false,
      bashAutoTestTimeout: false,
    };
  }
  return {
    rawBaseline: false,
    bestOfN: Math.min(3, Math.max(1, options.bestOfN ?? 1)) as 1 | 2 | 3,
    postEditVerifier: options.postEditVerifier !== false,
    contextCompactor: options.contextCompactor !== false,
    codingDiscipline: options.codingDiscipline !== false,
    delegation: options.delegation === true,
    // V15-1: explore_codebase is opt-in (default off); zero-diff gate stays ON.
    enableExploreSubagent: options.enableExploreSubagent === true,
    zeroDiffFinishGate: options.zeroDiffFinishGate !== false,
    // V14-2: heterogeneous model tiering is opt-in only.
    tieredModels: options.tieredModels === true,
    exactMatchEditFile: false,
    bashHangDiagnostics: true,
    bashAutoTestTimeout: true,
  };
}

export function createDeepSeekEvalRunner(
  options: DeepSeekEvalRunnerOptions = {},
): EvalAgentRunner {
  const pathC = resolveDeepSeekPathCOptions(options);
  const id = options.id ?? (pathC.rawBaseline ? "deepseek-baseline" : "deepseek");
  const resolved = resolveModel(options, pathC.tieredModels);
  const maxRunTokens =
    options.maxRunTokens ?? DEFAULT_DEEPSEEK_MAX_RUN_TOKENS;
  const bestOfN = pathC.bestOfN;
  const bestOfNMode: BestOfNMode = options.bestOfNMode ?? "conditional";

  return {
    id,
    async runTask(ctx: EvalTaskContext): Promise<EvalRunTrace> {
      const started = Date.now();
      if ("missingKey" in resolved) {
        return {
          taskId: ctx.task.id,
          turns: 0,
          durationMs: Math.max(1, Date.now() - started),
          toolCalls: [],
          filesWritten: [],
          model:
            options.model?.trim() ||
            resolveDeepSeekConfig().model ||
            DEFAULT_DEEPSEEK_MODEL,
          error: resolved.missingKey,
          notes: pathC.rawBaseline
            ? "deepseek-baseline runner skipped (missing API key)"
            : "deepseek runner skipped (missing API key)",
        };
      }

      const runOnce = async (input: {
        workspaceDir: string;
        priorFailureBrief?: PriorFailureBrief;
        attempt: number;
      }): Promise<{
        toolCalls: EvalToolCallTrace[];
        filesWritten: string[];
        turns: number;
        timedOut: boolean;
        error?: string;
        stopReason?: string;
        telemetry: EvalRunTelemetry;
      }> => {
        const prompts = resolveTaskPrompts(ctx.task);
        const protectedPathsOpt = protectedPathsLoopOption(
          ctx.task.grading.mustNotTouchPaths,
        );
        const allToolCalls: EvalToolCallTrace[] = [];
        const allFilesWritten = new Set<string>();
        let totalTurns = 0;
        let timedOut = false;
        let error: string | undefined;
        let stopReason: string | undefined;
        let telemetry: EvalRunTelemetry = {
          inputTokens: 0,
          outputTokens: 0,
          toolCalls: 0,
        };
        const events: AgentToolLoopEvent[] = [];
        const hostBins = hostToolchainBinDirs();
        const tscBinPath = hostTscBinPath(hostBins);

        try {
          const allowedPaths = resolveAllowedPaths(
            { ...ctx, workspaceDir: input.workspaceDir },
            options.allowedPaths,
          );
          const policy = {
            ...writeCapabilityContext({
              mode: "change",
              allowedWritePaths: [...allowedPaths],
            }),
            allowedReadPaths: [...allowedPaths],
          };

          let sessionMessages: AgentLoopMessage[] | undefined;
          for (let i = 0; i < prompts.length; i += 1) {
            if (ctx.signal?.aborted) {
              error = error ?? "Aborted";
              stopReason = stopReason ?? "aborted";
              break;
            }
            let prompt = prompts[i]!;
            // Inject clean-slate failure brief only on the first prompt of a
            // retry attempt — never the prior polluted tool trajectory.
            if (i === 0 && input.priorFailureBrief) {
              prompt = `${prompt}\n\n${formatPriorFailureBriefForPrompt(input.priorFailureBrief)}`;
            }
            const result = await runAgentToolLoop({
              workspaceRoot: input.workspaceDir,
              projectId: `eval_${ctx.task.id}`,
              runId: `eval_${ctx.task.id}_${pathC.rawBaseline ? "baseline" : "deepseek"}_a${input.attempt}_${i + 1}`,
              nodeId: `eval_node_${ctx.task.id}`,
              userPrompt: prompt,
              model: resolved.model,
              policy,
              // V7-1: default golden 6-primitive surface for coding evals.
              toolProfile: "golden",
              // V8-1: host toolchain for offline tsc/npx inside temp eval workspaces.
              extraReadOnlyBinDirs: hostBins,
              permissionRules: [
                { effect: "allow", tool: "shell" },
                { effect: "allow", tool: "grep_workspace" },
              ],
              sandboxApprovalResolved: true,
              policyAskResolved: true,
              // V13-2 raw baseline: DiffVerifier off. Upgraded deepseek: on.
              postEditVerifier: pathC.postEditVerifier
                ? {
                    enabled: true,
                    maxRepairRounds: 2,
                    typecheck: true,
                    runTests: true,
                    extraReadOnlyBinDirs: hostBins,
                    ...(tscBinPath ? { tscBinPath } : {}),
                  }
                : false,
              // V11-1 default-on micro-compactor; raw baseline forces off.
              contextCompactor: pathC.contextCompactor,
              // V6-3 explore-to-edit nudges; raw baseline forces off.
              codingDiscipline: pathC.codingDiscipline,
              // Explore / subagent delegation stays off unless explicitly enabled.
              delegation: pathC.delegation,
              // V14-1: Path C wires explore_codebase; baseline keeps it off.
              enableExploreSubagent: pathC.enableExploreSubagent,
              // V14-1: refuse zero-edit premature finish once; baseline off.
              zeroDiffFinishGate: pathC.zeroDiffFinishGate,
              ...(options.tools && options.tools.length > 0
                ? { tools: [...options.tools] }
                : {}),
              budget: {
                maxTurns:
                  options.maxTurns ?? ctx.task.grading.maxTurns ?? 12,
                maxWallClockMs: ctx.task.timeoutMs ?? 120_000,
                maxTokens: maxRunTokens,
              },
              // X5-B: forward mustNotTouchPaths as protectedPaths (compat spread).
              ...protectedPathsOpt,
              ...(sessionMessages ? { sessionMessages } : {}),
              ...(ctx.signal ? { signal: ctx.signal } : {}),
              ...(options.routeSignals
                ? { routeSignals: options.routeSignals }
                : {}),
              onEvent: (event) => events.push(event),
            });

            totalTurns += Math.max(1, result.turns.length);
            if (result.messages && result.messages.length > 0) {
              sessionMessages = result.messages;
            }
            // Prefer events collected via onEvent (includes tool_call args);
            // fall back to result.events when the engine mirrors them.
            const eventSource = events.length > 0 ? events : result.events;
            allToolCalls.push(...mapToolCalls(result, eventSource));
            for (const path of collectFilesWritten(
              result,
              events,
              input.workspaceDir,
              fixtureIdOf(ctx),
            )) {
              allFilesWritten.add(path);
            }
            const tel = telemetryFromToolLoopResult(
              result,
              eventSource,
            );
            telemetry = mergeRunTelemetry(telemetry, tel);
            // Clear per-prompt event buffer so multi-turn follow-ups don't
            // double-count verifier metrics from prior prompts.
            events.length = 0;
            stopReason = result.stopReason;

            if (result.status === "aborted") {
              error = redactSecrets(
                result.error ?? result.stopReason ?? "aborted",
              );
              break;
            }
            if (result.status === "budget_exhausted") {
              if (isWallClockStop(result.stopReason)) {
                timedOut = true;
                error = redactSecrets(
                  result.error ?? result.stopReason ?? "budget",
                );
                break;
              }
              if (isNonFatalEvalStopReason(result.stopReason)) {
                continue;
              }
              error = redactSecrets(
                result.error ?? result.stopReason ?? "budget",
              );
              break;
            }
            if (result.status === "failed") {
              error = redactSecrets(
                result.error ?? result.stopReason ?? "failed",
              );
              break;
            }
          }
        } catch (err) {
          if (err instanceof MissingApiKeyError) {
            error = err.message;
          } else if (
            ctx.signal?.aborted &&
            err instanceof Error &&
            /abort/i.test(err.message)
          ) {
            error = error ?? "Aborted";
            stopReason = stopReason ?? "aborted";
          } else {
            error = redactSecrets(
              err instanceof Error ? err.message : String(err),
            );
          }
        }

        return {
          toolCalls: allToolCalls,
          filesWritten: [...allFilesWritten].sort(),
          turns: Math.max(0, totalTurns || (error ? 0 : prompts.length)),
          timedOut,
          ...(error ? { error } : {}),
          ...(stopReason ? { stopReason } : {}),
          telemetry,
        };
      };

      const modelLabel =
        options.model?.trim() ||
        resolveDeepSeekConfig().model ||
        DEFAULT_DEEPSEEK_MODEL;

      if (bestOfN <= 1) {
        const once = await runOnce({
          workspaceDir: ctx.workspaceDir,
          attempt: 1,
        });
        // V11-2: never zero out accumulated telemetry on wall-clock timeout.
        const aborted = Boolean(ctx.signal?.aborted);
        const timedOut = once.timedOut || (aborted && Boolean(once.error));
        return {
          taskId: ctx.task.id,
          turns: once.turns,
          totalTurnsAcrossAttempts: once.turns,
          durationMs: Math.max(1, Date.now() - started),
          toolCalls: once.toolCalls,
          filesWritten: once.filesWritten,
          model: modelLabel,
          ...(timedOut ? { timedOut: true } : {}),
          ...(once.error ? { error: once.error } : {}),
          ...(once.stopReason
            ? { stopReason: once.stopReason }
            : timedOut
              ? { stopReason: "wall_clock" }
              : {}),
          telemetry: once.telemetry,
          bestOfN: {
            maxAttempts: 1,
            attemptsRun: 1,
            escalated: false,
            winnerIndex: 0,
            winnerPassed: !once.error && !timedOut,
            rescued: false,
          },
          notes: pathC.rawBaseline
            ? `live DeepSeek raw baseline AgentToolLoop (${modelLabel}; Path C upgrades off)`
            : pathC.tieredModels
              ? `live DeepSeek / OpenAI-compatible AgentToolLoop (${modelLabel} + tiered ${resolveReasonerModelId(options)})`
              : `live DeepSeek / OpenAI-compatible AgentToolLoop (${modelLabel})`,
        };
      }

      // V9-2 / V10-2: conditional (or parallel) Best-of-N worktree escalation.
      // Grade maxTurns against the **winning** attempt's turns only; still
      // record totalTurnsAcrossAttempts + bestOfN on every task.
      // V11-2: on wall-clock abort, BestOfN may salvage-verify an already-green
      // worktree; we always return accumulated partial telemetry.
      const attemptToolCalls: EvalToolCallTrace[][] = [];
      const attemptFiles: string[][] = [];
      const attemptTurns: number[] = [];
      const attemptErrors: Array<string | undefined> = [];
      const attemptStopReasons: Array<string | undefined> = [];
      const attemptTimedOut: boolean[] = [];
      let totalTurnsAcrossAttempts = 0;
      let telemetry: EvalRunTelemetry = {
        inputTokens: 0,
        outputTokens: 0,
        toolCalls: 0,
      };

      const bon = new BestOfNWorktreeRunner();
      let bonResult: Awaited<ReturnType<BestOfNWorktreeRunner["run"]>> | null =
        null;
      let bonError: string | undefined;
      try {
        bonResult = await bon.run({
          targetWorkspace: ctx.workspaceDir,
          maxAttempts: bestOfN,
          mode: bestOfNMode,
          ...(ctx.signal ? { signal: ctx.signal } : {}),
          runAttempt: async ({
            attempt,
            workspaceDir,
            priorFailureBrief,
            signal,
          }) => {
            const once = await runOnce({
              workspaceDir,
              attempt,
              ...(priorFailureBrief ? { priorFailureBrief } : {}),
            });
            attemptToolCalls.push(once.toolCalls);
            attemptFiles.push(once.filesWritten);
            attemptTurns.push(once.turns);
            attemptErrors.push(once.error);
            attemptStopReasons.push(once.stopReason);
            attemptTimedOut.push(
              once.timedOut || Boolean(signal?.aborted && once.error),
            );
            totalTurnsAcrossAttempts += once.turns;
            // Accumulate immediately so a later abort still has partial totals.
            telemetry = mergeRunTelemetry(telemetry, once.telemetry);
          },
        });
      } catch (err) {
        // V11-2: never discard partial turns/tokens when BoN aborts/throws.
        bonError = redactSecrets(
          err instanceof Error ? err.message : String(err),
        );
      }

      const winner = bonResult?.candidates[bonResult.winnerIndex];
      const winnerIndex = Math.max(0, bonResult?.winnerIndex ?? 0);
      const winnerTurns =
        attemptTurns[winnerIndex] ??
        attemptTurns[attemptTurns.length - 1] ??
        0;
      const winnerPassed = winner?.passed === true;
      const rescued =
        bonResult?.escalated === true && winnerPassed && winnerIndex > 0;

      // Prefer the winning attempt's trajectory for grading stuck_loop / tools.
      const winnerToolCalls =
        attemptToolCalls[winnerIndex] ?? attemptToolCalls.flat();
      const winnerFiles = new Set<string>(
        attemptFiles[winnerIndex] ?? attemptFiles.flat(),
      );

      let error = attemptErrors[winnerIndex] ?? bonError;
      let stopReason = attemptStopReasons[winnerIndex];
      let timedOut =
        attemptTimedOut[winnerIndex] === true ||
        Boolean(ctx.signal?.aborted && !winnerPassed);
      // If the promoted winner verified green (incl. timeout salvage), clear
      // soft attempt errors so the suite grades the promoted workspace.
      if (winnerPassed) {
        error = undefined;
        timedOut = false;
        stopReason = stopReason ?? "completed";
      } else if (timedOut && !stopReason) {
        stopReason = "wall_clock";
      }

      return {
        taskId: ctx.task.id,
        // V11-2: preserve accumulated turns even when timed out (never 0 if
        // the agent already made progress).
        turns: winnerTurns,
        totalTurnsAcrossAttempts,
        durationMs: Math.max(1, Date.now() - started),
        toolCalls: winnerToolCalls,
        filesWritten: [...winnerFiles].sort(),
        model: modelLabel,
        ...(timedOut ? { timedOut: true } : {}),
        ...(error ? { error } : {}),
        ...(stopReason ? { stopReason } : {}),
        telemetry,
        bestOfN: {
          maxAttempts: bestOfN,
          attemptsRun: bonResult?.attemptsRun ?? attemptTurns.length,
          escalated: bonResult?.escalated ?? false,
          winnerIndex,
          winnerPassed,
          rescued,
        },
        notes: [
          `live DeepSeek / OpenAI-compatible AgentToolLoop (${modelLabel})`,
          `best-of-n=${bestOfN} mode=${bestOfNMode}`,
          `attempts=${bonResult?.attemptsRun ?? attemptTurns.length} escalated=${bonResult?.escalated ?? false}`,
          `winner=${winnerIndex} promoted=${bonResult?.promoted ?? false}`,
          `winnerTurns=${winnerTurns} totalTurnsAcrossAttempts=${totalTurnsAcrossAttempts}`,
          winner
            ? `winnerScore=${winner.score} winnerPassed=${winnerPassed} rescued=${rescued}`
            : "winner=none",
          winnerPassed && ctx.signal?.aborted
            ? "timeout-salvage=promoted-green-worktree"
            : undefined,
        ]
          .filter(Boolean)
          .join("; "),
      };
    },
  };
}
