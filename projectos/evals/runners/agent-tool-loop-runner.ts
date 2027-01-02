/**
 * Path A eval runner: wires live `runAgentToolLoop` into `EvalAgentRunner`.
 *
 * Default model mode is `oracle` (deterministic expected/ overlay via real
 * edit_patch tools) so CI can exercise the engine without an LLM API key.
 * Pass `model` / `modelFactory` or set `PROJECTOS_EVAL_TOOL_LOOP_MODEL=live`
 * once a live model factory is injected.
 */
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { writeCapabilityContext } from "../../services/harness/tool-policy.js";
import {
  runAgentToolLoop,
  resolveHostProjectOsBinDir,
  resolveVerificationTsc,
  type AgentLoopMessage,
  type AgentToolLoopEvent,
  type AgentToolLoopModel,
  type AgentToolLoopResult,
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

function hostTscBinPath(binDirs: readonly string[]): string | undefined {
  const here = dirname(fileURLToPath(import.meta.url));
  const packageRoot = join(here, "../..");
  const resolved = resolveVerificationTsc(packageRoot, {
    extraReadOnlyBinDirs: binDirs,
  });
  return resolved?.prefixArgs?.[0];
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
import { createOracleToolLoopModel } from "./oracle-model.js";

export type ToolLoopEvalModelMode = "oracle" | "injected";

export interface AgentToolLoopEvalRunnerOptions {
  id?: string;
  /** Injected model used for every task (tests / live gateways). */
  model?: AgentToolLoopModel;
  /** Per-task model factory; wins over `model` when both are set. */
  modelFactory?: (ctx: EvalTaskContext) => AgentToolLoopModel;
  /**
   * `oracle` (default) scripts edit_patch writes from expected/.
   * `injected` requires `model` or `modelFactory`.
   */
  modelMode?: ToolLoopEvalModelMode;
  /** Directory-prefix ACL for read/write (default: workspace root `.`). */
  allowedPaths?: readonly string[];
}

function fixtureIdOf(ctx: EvalTaskContext): string {
  return ctx.task.fixtureId ?? ctx.task.id;
}

/**
 * Directory-prefix ACL entries for the coding loop. Discovers top-level
 * workspace entries and unions grading touch/assertion roots so new oracle
 * files (e.g. output.json) remain writable.
 */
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
    // Fall through to grading-derived roots.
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

function resolveModel(
  ctx: EvalTaskContext,
  options: AgentToolLoopEvalRunnerOptions,
): AgentToolLoopModel {
  if (options.modelFactory) return options.modelFactory(ctx);
  if (options.model) return options.model;
  const mode = options.modelMode ?? "oracle";
  if (mode === "oracle") {
    return createOracleToolLoopModel(ctx.task, ctx.workspaceDir);
  }
  throw new Error(
    "AgentToolLoopEvalRunner requires model/modelFactory when modelMode=injected",
  );
}

function mapToolCalls(result: AgentToolLoopResult): EvalToolCallTrace[] {
  const out: EvalToolCallTrace[] = [];
  for (const turn of result.turns) {
    for (const call of turn.toolCalls) {
      const pathArg =
        typeof call.data?.path === "string"
          ? call.data.path
          : undefined;
      const durationMs = Math.max(0, Number(call.durationMs) || 0);
      const outputPreview = String(call.content ?? "").slice(0, 800);
      out.push({
        name: call.toolName,
        ok: call.ok && call.isError !== true,
        ...(call.isError || !call.ok
          ? { error: call.content.slice(0, 400) }
          : {}),
        ...(pathArg ? { path: pathArg } : {}),
        durationMs,
        ...(outputPreview ? { outputPreview } : {}),
      });
      // Outcome-first compatibility: any file-mutation tool satisfies write_file
      // (covers golden edit_file/write_file plus legacy edit_patch / apply_patch).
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
            ...(pathArg ? { path: pathArg } : {}),
            durationMs,
            ...(outputPreview ? { outputPreview } : {}),
          });
        }
      }
    }
  }
  return out;
}

function extractPathFromEditPatchArgs(
  event: Extract<AgentToolLoopEvent, { kind: "tool_call" }>,
): string | undefined {
  const path = event.arguments.path;
  return typeof path === "string" ? path : undefined;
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
      const path = extractPathFromEditPatchArgs(event);
      if (path) fromEvents.push(path);
    }
    if (event.kind === "file_diff") fromEvents.push(event.path);
  }
  const changed = diffChangedPaths(workspaceDir, fixtureId);
  return [...new Set([...fromDiffs, ...fromEvents, ...changed])].sort();
}

/**
 * Path A — standalone AgentToolLoop coding engine as an eval runner.
 */
export function createAgentToolLoopEvalRunner(
  options: AgentToolLoopEvalRunnerOptions = {},
): EvalAgentRunner {
  const id = options.id ?? "tool-loop";

  return {
    id,
    async runTask(ctx: EvalTaskContext): Promise<EvalRunTrace> {
      const started = Date.now();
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
        const model = resolveModel(ctx, options);
        const allowedPaths = resolveAllowedPaths(ctx, options.allowedPaths);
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
          const prompt = prompts[i]!;
          const result = await runAgentToolLoop({
            workspaceRoot: ctx.workspaceDir,
            projectId: `eval_${ctx.task.id}`,
            runId: `eval_${ctx.task.id}_turn_${i + 1}`,
            nodeId: `eval_node_${ctx.task.id}`,
            userPrompt: prompt,
            model,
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
            // V8-2: independent post-edit DiffVerifier (tsc + tests, 1–2 repairs).
            // V9-1 glue: pass extraReadOnlyBinDirs + resolved tscBinPath.
            postEditVerifier: {
              enabled: true,
              maxRepairRounds: 2,
              typecheck: true,
              runTests: true,
              extraReadOnlyBinDirs: hostBins,
              ...(tscBinPath ? { tscBinPath } : {}),
            },
            budget: {
              // Fresh per-prompt allocation so follow-ups are not starved.
              maxTurns: ctx.task.grading.maxTurns ?? 12,
              maxWallClockMs: ctx.task.timeoutMs ?? 60_000,
            },
            // X5-B: forward mustNotTouchPaths as protectedPaths (compat spread).
            ...protectedPathsOpt,
            ...(sessionMessages ? { sessionMessages } : {}),
            ...(ctx.signal ? { signal: ctx.signal } : {}),
            onEvent: (event) => events.push(event),
          });

          totalTurns += Math.max(1, result.turns.length);
          // Preserve conversation across multi-turn follow-ups.
          if (result.messages && result.messages.length > 0) {
            sessionMessages = result.messages;
          }
          allToolCalls.push(...mapToolCalls(result));
          for (const path of collectFilesWritten(
            result,
            events,
            ctx.workspaceDir,
            fixtureIdOf(ctx),
          )) {
            allFilesWritten.add(path);
          }
          const tel = telemetryFromToolLoopResult(
            result,
            events.length > 0 ? events : result.events,
          );
          telemetry = mergeRunTelemetry(telemetry, tel);
          events.length = 0;
          stopReason = result.stopReason;

          if (result.status === "aborted") {
            error = result.error ?? result.stopReason ?? "aborted";
            break;
          }
          if (result.status === "budget_exhausted") {
            if (/wall.?clock|timeout/i.test(result.stopReason)) {
              timedOut = true;
              error = result.error ?? result.stopReason;
              break;
            }
            // Soft stops: keep grading + continue multi-turn follow-ups.
            if (isNonFatalEvalStopReason(result.stopReason)) {
              continue;
            }
            error = result.error ?? result.stopReason;
            break;
          }
          if (result.status === "failed") {
            error = result.error ?? result.stopReason ?? "failed";
            break;
          }
        }
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
      }

      return {
        taskId: ctx.task.id,
        turns: Math.max(1, totalTurns || prompts.length),
        durationMs: Math.max(1, Date.now() - started),
        toolCalls: allToolCalls,
        filesWritten: [...allFilesWritten].sort(),
        ...(timedOut ? { timedOut: true } : {}),
        ...(error ? { error } : {}),
        ...(stopReason ? { stopReason } : {}),
        telemetry,
        notes: `path-a AgentToolLoop (${options.modelMode ?? "oracle"})`,
      };
    },
  };
}

/** Alias matching defect-report naming. */
export function createPathAToolLoopEvalRunner(
  options: AgentToolLoopEvalRunnerOptions = {},
): EvalAgentRunner {
  return createAgentToolLoopEvalRunner({
    ...options,
    id: options.id ?? "path-a-tool-loop",
  });
}
