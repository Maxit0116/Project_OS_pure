/**
 * Path B eval runner: Claude Code / Codex CLI adapters as `EvalAgentRunner`.
 *
 * Spawns the selected runtime inside `ctx.workspaceDir`, maps normalized stream
 * events into `EvalRunTrace` (tools, file changes, usage/cost telemetry).
 */
import {
  ClaudeCodeAdapter,
  CodexCliAdapter,
  type RuntimeAdapter,
  type RuntimeRunResult,
  type RuntimeStreamEvent,
  type RuntimeUsage,
} from "../../services/harness/runtime-adapters/index.js";
import { diffChangedPaths } from "../fixtures.js";
import { resolveTaskPrompts } from "../prompt-constraints.js";
import type {
  EvalAgentRunner,
  EvalRunTelemetry,
  EvalRunTrace,
  EvalTaskContext,
  EvalToolCallTrace,
} from "../types.js";

export type CliRuntimeProfile = "claude-code" | "codex";

export interface CliRuntimeEvalRunnerOptions {
  id?: string;
  profile: CliRuntimeProfile;
  /** Inject a prebuilt adapter (unit tests / fake binaries). */
  adapter?: RuntimeAdapter;
  /** Override default wall-clock timeout per prompt turn. */
  timeoutMs?: number;
}

function fixtureIdOf(ctx: EvalTaskContext): string {
  return ctx.task.fixtureId ?? ctx.task.id;
}

function createAdapter(profile: CliRuntimeProfile): RuntimeAdapter {
  if (profile === "claude-code") return new ClaudeCodeAdapter();
  return new CodexCliAdapter();
}

function usageToTelemetry(usage: RuntimeUsage | undefined): EvalRunTelemetry {
  if (!usage) return {};
  return {
    ...(usage.inputTokens !== undefined
      ? { inputTokens: usage.inputTokens }
      : {}),
    ...(usage.outputTokens !== undefined
      ? { outputTokens: usage.outputTokens }
      : {}),
    ...(usage.totalCostUsd !== undefined
      ? { totalCostUsd: usage.totalCostUsd }
      : {}),
  };
}

function mergeTelemetry(
  a: EvalRunTelemetry,
  b: EvalRunTelemetry,
): EvalRunTelemetry {
  const inputTokens = (a.inputTokens ?? 0) + (b.inputTokens ?? 0);
  const outputTokens = (a.outputTokens ?? 0) + (b.outputTokens ?? 0);
  const totalCostUsd = (a.totalCostUsd ?? 0) + (b.totalCostUsd ?? 0);
  const toolCalls = (a.toolCalls ?? 0) + (b.toolCalls ?? 0);
  return {
    ...(inputTokens > 0 ? { inputTokens } : {}),
    ...(outputTokens > 0 ? { outputTokens } : {}),
    ...(totalCostUsd > 0 ? { totalCostUsd } : {}),
    ...(toolCalls > 0 ? { toolCalls } : {}),
  };
}

function mapEventsToToolCalls(
  events: readonly RuntimeStreamEvent[],
): EvalToolCallTrace[] {
  const pending = new Map<string, { name: string; path?: string }>();
  const out: EvalToolCallTrace[] = [];

  for (const event of events) {
    if (event.type === "tool_start") {
      const path =
        event.input &&
        typeof event.input === "object" &&
        !Array.isArray(event.input) &&
        typeof (event.input as { path?: unknown }).path === "string"
          ? (event.input as { path: string }).path
          : undefined;
      pending.set(event.toolCallId, {
        name: event.name,
        ...(path ? { path } : {}),
      });
      out.push({
        name: event.name,
        ok: true,
        ...(path ? { path } : {}),
      });
      // Compatibility for graders requiring read_file / write_file aliases.
      const lower = event.name.toLowerCase();
      if (lower.includes("read")) {
        out.push({ name: "read_file", ok: true, ...(path ? { path } : {}) });
      }
      if (
        lower.includes("write") ||
        lower.includes("edit") ||
        lower.includes("apply")
      ) {
        out.push({ name: "write_file", ok: true, ...(path ? { path } : {}) });
      }
    } else if (event.type === "tool_result") {
      const prior = pending.get(event.toolCallId);
      if (event.isError) {
        out.push({
          name: prior?.name ?? event.name ?? "tool",
          ok: false,
          error: event.output?.slice(0, 400) ?? "tool error",
          ...(prior?.path ? { path: prior.path } : {}),
        });
      }
    } else if (event.type === "file_change") {
      out.push({
        name: "write_file",
        ok: true,
        path: event.path,
      });
    }
  }
  return out;
}

function filesFromEvents(events: readonly RuntimeStreamEvent[]): string[] {
  const paths: string[] = [];
  for (const event of events) {
    if (event.type === "file_change") paths.push(event.path);
    if (event.type === "tool_start") {
      const path =
        event.input &&
        typeof event.input === "object" &&
        !Array.isArray(event.input) &&
        typeof (event.input as { path?: unknown }).path === "string"
          ? (event.input as { path: string }).path
          : undefined;
      if (path) paths.push(path);
    }
  }
  return paths;
}

function summarizeResultError(result: RuntimeRunResult): string | undefined {
  if (result.errorMessage) return result.errorMessage;
  const fatal = result.events.find(
    (e) => e.type === "error" && e.fatal !== false,
  );
  if (fatal && fatal.type === "error") return fatal.message;
  if (!result.ok && result.exitCode !== 0 && result.exitCode !== null) {
    return `CLI exited with code ${result.exitCode}`;
  }
  return undefined;
}

/**
 * Path B — Claude Code or Codex CLI runtime as an eval runner.
 */
export function createCliRuntimeEvalRunner(
  options: CliRuntimeEvalRunnerOptions,
): EvalAgentRunner {
  const profile = options.profile;
  const id =
    options.id ??
    (profile === "claude-code" ? "claude-code" : "codex");
  const adapter = options.adapter ?? createAdapter(profile);

  return {
    id,
    async runTask(ctx: EvalTaskContext): Promise<EvalRunTrace> {
      const started = Date.now();
      const prompts = resolveTaskPrompts(ctx.task);
      const allToolCalls: EvalToolCallTrace[] = [];
      const allFiles = new Set<string>();
      let telemetry: EvalRunTelemetry = {};
      let timedOut = false;
      let error: string | undefined;
      let turns = 0;

      const probe = await adapter.probe();
      if (!probe.available) {
        return {
          taskId: ctx.task.id,
          turns: 0,
          durationMs: Math.max(1, Date.now() - started),
          toolCalls: [],
          filesWritten: [],
          error:
            probe.detail ??
            `${adapter.label} ('${adapter.command}') is unavailable on PATH`,
          notes: `path-b ${profile} unavailable`,
        };
      }

      for (const prompt of prompts) {
        if (ctx.signal?.aborted) {
          error = "Aborted";
          break;
        }
        turns += 1;
        const result = await adapter.run({
          cwd: ctx.workspaceDir,
          prompt,
          ...(ctx.signal ? { signal: ctx.signal } : {}),
          timeoutMs: options.timeoutMs ?? ctx.task.timeoutMs ?? 120_000,
        });

        allToolCalls.push(...mapEventsToToolCalls(result.events));
        for (const path of filesFromEvents(result.events)) {
          allFiles.add(path);
        }
        for (const path of diffChangedPaths(ctx.workspaceDir, fixtureIdOf(ctx))) {
          allFiles.add(path);
        }
        telemetry = mergeTelemetry(telemetry, usageToTelemetry(result.usage));
        telemetry = mergeTelemetry(telemetry, {
          toolCalls: result.events.filter((e) => e.type === "tool_start").length,
        });

        if (result.timedOut) {
          timedOut = true;
          error = result.errorMessage ?? "CLI timed out";
          break;
        }
        if (result.cancelled) {
          error = result.errorMessage ?? "CLI cancelled";
          break;
        }
        const runError = summarizeResultError(result);
        if (runError && !result.ok) {
          error = runError;
          break;
        }
      }

      return {
        taskId: ctx.task.id,
        turns: Math.max(1, turns),
        durationMs: Math.max(1, Date.now() - started),
        toolCalls: allToolCalls,
        filesWritten: [...allFiles].sort(),
        ...(timedOut ? { timedOut: true } : {}),
        ...(error ? { error } : {}),
        ...(Object.keys(telemetry).length > 0 ? { telemetry } : {}),
        notes: `path-b ${profile} via ${adapter.command}`,
      };
    },
  };
}

export function createClaudeCodeEvalRunner(
  options: Omit<CliRuntimeEvalRunnerOptions, "profile"> = {},
): EvalAgentRunner {
  return createCliRuntimeEvalRunner({
    ...options,
    profile: "claude-code",
    id: options.id ?? "claude-code",
  });
}

export function createCodexEvalRunner(
  options: Omit<CliRuntimeEvalRunnerOptions, "profile"> = {},
): EvalAgentRunner {
  return createCliRuntimeEvalRunner({
    ...options,
    profile: "codex",
    id: options.id ?? "codex",
  });
}
