/**
 * Path C V10-3 — Unified external runtime eval runner.
 *
 * Wraps Claude Code / Codex / ACP adapters as an `EvalAgentRunner` so the same
 * core / realworld / self-repo suites can benchmark flagship native CLIs.
 * Supports injected adapters / mock CLI binaries so CI never needs paid auth.
 */
import {
  AcpJsonRpcAdapter,
  ClaudeCodeAdapter,
  CodexCliAdapter,
  GrokBuildAdapter,
  acpAsLegacyRuntimeFacade,
  grokBuildAsLegacyRuntimeFacade,
  type GrokBuildAdapterOptions,
  type GrokBuildFetchImpl,
  type RuntimeAdapter,
  type RuntimeProbeResult,
  type RuntimeRunResult,
  type RuntimeStreamEvent,
  type RuntimeUsage,
  type WhichImpl,
  type SpawnImpl,
} from "../../services/harness/runtime-adapters/index.js";
import { diffChangedPaths } from "../fixtures.js";
import { resolveTaskPrompts } from "../prompt-constraints.js";
import type {
  EvalAgentRunner,
  EvalGradeResult,
  EvalRunTelemetry,
  EvalRunTrace,
  EvalTaskContext,
  EvalToolCallTrace,
} from "../types.js";
import { gradeTask } from "../grader.js";

export type RuntimeAdapterEvalProfile =
  | "claude-code"
  | "codex"
  | "acp"
  | "grok-build";

export interface RuntimeAdapterEvalRunnerOptions {
  id?: string;
  profile: RuntimeAdapterEvalProfile;
  /** Inject a prebuilt adapter (unit tests / fake binaries). */
  adapter?: RuntimeAdapter;
  /** Override default wall-clock timeout per prompt turn. */
  timeoutMs?: number;
  /** Override CLI command (absolute mock script path for CI). */
  command?: string;
  /** Inject which(1) for deterministic PATH lookups in tests. */
  which?: WhichImpl;
  /** Inject spawn for fake subprocesses in unit tests. */
  spawnImpl?: SpawnImpl;
  /**
   * Persist / auto-resume external session ids across turns via
   * `.projectos/runtime-sessions.json`. Default true.
   */
  persistSessions?: boolean;
  /**
   * When true (default for CLI), throw on unavailable binary before any task.
   * Soft-fail mode records an unavailable trace instead (suite still runs).
   */
  requireAvailable?: boolean;
  /**
   * Grok Build Cloud Agents options (mock `fetchImpl` for CI; never pass a
   * live API key into source control).
   */
  grokBuild?: GrokBuildAdapterOptions;
  /** Convenience: inject fetch for `--runner grok-build` unit tests. */
  fetchImpl?: GrokBuildFetchImpl;
}

/** Graded task result produced by {@link runRuntimeAdapterEvalTask}. */
export interface EvalTaskResult {
  trace: EvalRunTrace;
  grade: EvalGradeResult;
}

export interface RuntimeAdapterPreflightResult {
  ok: boolean;
  profile: RuntimeAdapterEvalProfile;
  probe: RuntimeProbeResult;
  /** Actionable install / auth hint when unavailable. */
  hint?: string;
}

const INSTALL_HINTS: Record<RuntimeAdapterEvalProfile, string> = {
  "claude-code":
    "Install Claude Code CLI (`claude`) and authenticate (`claude login`), then retry. " +
    "Docs: https://docs.anthropic.com/en/docs/claude-code",
  codex:
    "Install Codex CLI (`codex`) and authenticate (`codex login`), then retry. " +
    "Docs: https://github.com/openai/codex",
  acp:
    "Install an ACP-compliant coding agent on PATH (default command `acp-agent`) " +
    "or pass a mock binary via tests. See Agent Client Protocol docs for session/load support.",
  "grok-build":
    "Set GROK_BUILD_API_KEY (Grok Dashboard → API Keys / Integrations) and optionally " +
    "GROK_BUILD_API_URL (default https://api.cursor.com) plus GROK_BUILD_REPOSITORY_URL. " +
    "Docs: https://cursor.com/docs/cloud-agent/api/endpoints",
};

function fixtureIdOf(ctx: EvalTaskContext): string {
  return ctx.task.fixtureId ?? ctx.task.id;
}

export function runtimeAdapterInstallHint(
  profile: RuntimeAdapterEvalProfile,
): string {
  return INSTALL_HINTS[profile];
}

export function preflightRuntimeAdapter(
  profile: RuntimeAdapterEvalProfile,
  adapter: RuntimeAdapter,
): Promise<RuntimeAdapterPreflightResult> {
  return adapter.probe().then((probe) => {
    if (probe.available) {
      return { ok: true, profile, probe };
    }
    const detail = probe.detail ?? `'${adapter.command}' was not found on PATH`;
    return {
      ok: false,
      profile,
      probe,
      hint:
        `[${profile}] ${adapter.label} unavailable: ${detail}.\n` +
        runtimeAdapterInstallHint(profile),
    };
  });
}

function createDefaultAdapter(
  options: RuntimeAdapterEvalRunnerOptions,
): RuntimeAdapter {
  const persistSessions = options.persistSessions !== false;
  if (options.profile === "claude-code") {
    return new ClaudeCodeAdapter({
      persistSessions,
      ...(options.command ? { command: options.command } : {}),
      ...(options.which ? { which: options.which } : {}),
      ...(options.spawnImpl ? { spawnImpl: options.spawnImpl } : {}),
      ...(options.timeoutMs ? { defaultTimeoutMs: options.timeoutMs } : {}),
    });
  }
  if (options.profile === "codex") {
    return new CodexCliAdapter({
      persistSessions,
      ...(options.command ? { command: options.command } : {}),
      ...(options.which ? { which: options.which } : {}),
      ...(options.spawnImpl ? { spawnImpl: options.spawnImpl } : {}),
      ...(options.timeoutMs ? { defaultTimeoutMs: options.timeoutMs } : {}),
    });
  }
  if (options.profile === "grok-build") {
    const grok = new GrokBuildAdapter({
      persistSessions,
      ...(options.timeoutMs ? { defaultTimeoutMs: options.timeoutMs } : {}),
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      ...(options.grokBuild ?? {}),
      // Explicit fetchImpl on options wins over grokBuild.fetchImpl for tests.
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    });
    return grokBuildAsLegacyRuntimeFacade(grok);
  }
  const acp = new AcpJsonRpcAdapter({
    persistSessions,
    ...(options.command ? { command: options.command } : {}),
    ...(options.which ? { which: options.which } : {}),
    ...(options.spawnImpl ? { spawnImpl: options.spawnImpl } : {}),
    ...(options.timeoutMs ? { defaultTimeoutMs: options.timeoutMs } : {}),
  });
  return acpAsLegacyRuntimeFacade(acp) as unknown as RuntimeAdapter;
}

function usageToTelemetry(usage: RuntimeUsage | undefined): EvalRunTelemetry {
  if (!usage) return {};
  const inputTokens = usage.inputTokens;
  const promptCacheHitTokens = usage.promptCacheHitTokens;
  const cacheHitRate =
    inputTokens !== undefined &&
    inputTokens > 0 &&
    promptCacheHitTokens !== undefined
      ? promptCacheHitTokens / inputTokens
      : undefined;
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
    ...(promptCacheHitTokens !== undefined ? { promptCacheHitTokens } : {}),
    ...(cacheHitRate !== undefined ? { cacheHitRate } : {}),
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
  const promptCacheHitTokens =
    (a.promptCacheHitTokens ?? 0) + (b.promptCacheHitTokens ?? 0);
  const cacheHitRate =
    inputTokens > 0 &&
    (a.promptCacheHitTokens !== undefined ||
      b.promptCacheHitTokens !== undefined)
      ? promptCacheHitTokens / inputTokens
      : undefined;
  return {
    ...(inputTokens > 0 ? { inputTokens } : {}),
    ...(outputTokens > 0 ? { outputTokens } : {}),
    ...(totalCostUsd > 0 ? { totalCostUsd } : {}),
    ...(toolCalls > 0 ? { toolCalls } : {}),
    ...(promptCacheHitTokens > 0 ||
    a.promptCacheHitTokens !== undefined ||
    b.promptCacheHitTokens !== undefined
      ? { promptCacheHitTokens }
      : {}),
    ...(cacheHitRate !== undefined ? { cacheHitRate } : {}),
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
    } else if (event.type === "tool_result" || event.type === "tool_end") {
      const prior = pending.get(event.toolCallId);
      if (event.isError) {
        out.push({
          name: prior?.name ?? event.name ?? "tool",
          ok: false,
          error: event.output?.slice(0, 400) ?? "tool error",
          ...(prior?.path ? { path: prior.path } : {}),
        });
      }
    } else if (
      event.type === "file_change" ||
      event.type === "file_diff" ||
      event.type === "diff_preview"
    ) {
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
    if (
      event.type === "file_change" ||
      event.type === "file_diff" ||
      event.type === "diff_preview"
    ) {
      paths.push(event.path);
    }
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
 * Unified Path C V10-3 eval runner for Claude Code / Codex / ACP.
 */
export function createRuntimeAdapterEvalRunner(
  options: RuntimeAdapterEvalRunnerOptions,
): EvalAgentRunner {
  const profile = options.profile;
  const id = options.id ?? profile;
  const adapter = options.adapter ?? createDefaultAdapter(options);
  const requireAvailable = options.requireAvailable === true;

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
      let hangNote: string | undefined;

      const probe = await adapter.probe();
      if (!probe.available) {
        const hint =
          (await preflightRuntimeAdapter(profile, adapter)).hint ??
          `${adapter.label} ('${adapter.command}') is unavailable on PATH`;
        if (requireAvailable) {
          throw new Error(hint);
        }
        return {
          taskId: ctx.task.id,
          turns: 0,
          durationMs: Math.max(1, Date.now() - started),
          toolCalls: [],
          filesWritten: [],
          error: hint,
          notes: `path-c ${profile} unavailable`,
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
          worktree: { cwd: ctx.workspaceDir, isolated: true },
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
          toolCalls: result.events.filter((e) => e.type === "tool_start")
            .length,
        });

        if (result.hangDiagnostics) {
          hangNote = result.hangDiagnostics.diagnosticBlock;
        }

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
        notes: [
          `path-c ${profile} via ${adapter.command}`,
          hangNote ? `hang-diagnostics:\n${hangNote}` : undefined,
        ]
          .filter(Boolean)
          .join("\n"),
      };
    },
  };
}

/** Run one task through the runner and grade it (full {@link EvalTaskResult}). */
export async function runRuntimeAdapterEvalTask(input: {
  runner: EvalAgentRunner;
  ctx: EvalTaskContext;
}): Promise<EvalTaskResult> {
  const trace = await input.runner.runTask(input.ctx);
  const grade = gradeTask({
    task: input.ctx.task,
    workspaceDir: input.ctx.workspaceDir,
    trace,
  });
  return { trace, grade };
}

export function createClaudeCodeRuntimeEvalRunner(
  options: Omit<RuntimeAdapterEvalRunnerOptions, "profile"> = {},
): EvalAgentRunner {
  return createRuntimeAdapterEvalRunner({
    ...options,
    profile: "claude-code",
    id: options.id ?? "claude-code",
  });
}

export function createCodexRuntimeEvalRunner(
  options: Omit<RuntimeAdapterEvalRunnerOptions, "profile"> = {},
): EvalAgentRunner {
  return createRuntimeAdapterEvalRunner({
    ...options,
    profile: "codex",
    id: options.id ?? "codex",
  });
}

export function createAcpRuntimeEvalRunner(
  options: Omit<RuntimeAdapterEvalRunnerOptions, "profile"> = {},
): EvalAgentRunner {
  return createRuntimeAdapterEvalRunner({
    ...options,
    profile: "acp",
    id: options.id ?? "acp",
  });
}

export function createGrokBuildRuntimeEvalRunner(
  options: Omit<RuntimeAdapterEvalRunnerOptions, "profile"> = {},
): EvalAgentRunner {
  return createRuntimeAdapterEvalRunner({
    ...options,
    profile: "grok-build",
    id: options.id ?? "grok-build",
  });
}
