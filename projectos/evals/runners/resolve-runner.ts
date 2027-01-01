/**
 * Map CLI `--runner` aliases onto concrete {@link EvalAgentRunner} factories.
 */
import {
  AcpJsonRpcAdapter,
  ClaudeCodeAdapter,
  CodexCliAdapter,
  GrokBuildAdapter,
  acpAsLegacyRuntimeFacade,
  grokBuildAsLegacyRuntimeFacade,
  type RuntimeAdapter,
} from "../../services/harness/runtime-adapters/index.js";
import { createMockReferenceRunner } from "../runner.js";
import type { EvalAgentRunner } from "../types.js";
import { createAgentToolLoopEvalRunner } from "./agent-tool-loop-runner.js";
import {
  createDeepSeekBaselineEvalRunner,
  type DeepSeekBaselineEvalRunnerOptions,
} from "./deepseek-baseline-runner.js";
import {
  createDeepSeekEvalRunner,
  type DeepSeekEvalRunnerOptions,
} from "./deepseek-runner.js";
import {
  createAcpRuntimeEvalRunner,
  createClaudeCodeRuntimeEvalRunner,
  createCodexRuntimeEvalRunner,
  createGrokBuildRuntimeEvalRunner,
  preflightRuntimeAdapter,
  type RuntimeAdapterEvalProfile,
  type RuntimeAdapterEvalRunnerOptions,
} from "./runtime-adapter-runner.js";
import {
  createTieredRouterEvalRunner,
  type TieredRouterEvalRunnerOptions,
} from "./tiered-router-runner.js";

export type EvalRunnerAlias =
  | "mock"
  | "mock-reference"
  | "tool-loop"
  | "path-a-tool-loop"
  | "claude-code"
  | "path-b-claude-code"
  | "codex"
  | "path-b-codex"
  | "acp"
  | "path-c-acp"
  | "grok-build"
  | "path-c-grok-build"
  | "deepseek"
  | "openai-compatible"
  | "deepseek-baseline"
  | "tiered-router";

export const EVAL_RUNNER_ALIASES: readonly EvalRunnerAlias[] = [
  "mock",
  "mock-reference",
  "tool-loop",
  "path-a-tool-loop",
  "claude-code",
  "path-b-claude-code",
  "codex",
  "path-b-codex",
  "acp",
  "path-c-acp",
  "grok-build",
  "path-c-grok-build",
  "deepseek",
  "openai-compatible",
  "deepseek-baseline",
  "tiered-router",
] as const;

export const EXTERNAL_RUNTIME_EVAL_PROFILES: readonly RuntimeAdapterEvalProfile[] =
  ["claude-code", "codex", "acp", "grok-build"] as const;

export function normalizeRunnerAlias(raw: string): EvalRunnerAlias {
  const value = raw.trim().toLowerCase();
  if ((EVAL_RUNNER_ALIASES as readonly string[]).includes(value)) {
    return value as EvalRunnerAlias;
  }
  throw new Error(
    `Unsupported runner '${raw}'. Expected one of: ${EVAL_RUNNER_ALIASES.join(", ")}`,
  );
}

export function canonicalRunnerId(alias: EvalRunnerAlias): string {
  switch (alias) {
    case "mock":
    case "mock-reference":
      return "mock-reference";
    case "tool-loop":
    case "path-a-tool-loop":
      return "tool-loop";
    case "claude-code":
    case "path-b-claude-code":
      return "claude-code";
    case "codex":
    case "path-b-codex":
      return "codex";
    case "acp":
    case "path-c-acp":
      return "acp";
    case "grok-build":
    case "path-c-grok-build":
      return "grok-build";
    case "deepseek":
      return "deepseek";
    case "openai-compatible":
      // X11-D: keep openai-compatible distinct in reports / A/B so provider
      // switching does not collapse into runnerId "deepseek".
      return "openai-compatible";
    case "deepseek-baseline":
      return "deepseek-baseline";
    case "tiered-router":
      return "tiered-router";
  }
}

export function isExternalRuntimeRunnerAlias(alias: EvalRunnerAlias): boolean {
  const id = canonicalRunnerId(alias);
  return (
    id === "claude-code" ||
    id === "codex" ||
    id === "acp" ||
    id === "grok-build"
  );
}

export function externalRuntimeProfileForAlias(
  alias: EvalRunnerAlias,
): RuntimeAdapterEvalProfile | undefined {
  const id = canonicalRunnerId(alias);
  if (
    id === "claude-code" ||
    id === "codex" ||
    id === "acp" ||
    id === "grok-build"
  ) {
    return id;
  }
  return undefined;
}

export interface CreateEvalRunnerByAliasOptions {
  deepseek?: DeepSeekEvalRunnerOptions;
  deepseekBaseline?: DeepSeekBaselineEvalRunnerOptions;
  tieredRouter?: TieredRouterEvalRunnerOptions;
  /**
   * X11-D: options for `--runner grok-build` (baseUrl / model / apiKey via
   * env-resolved values — never hardcode secrets in source).
   */
  grokBuild?: Omit<RuntimeAdapterEvalRunnerOptions, "profile">;
}

export function createEvalRunnerByAlias(
  alias: EvalRunnerAlias,
  options: CreateEvalRunnerByAliasOptions = {},
): EvalAgentRunner {
  switch (canonicalRunnerId(alias)) {
    case "mock-reference":
      return createMockReferenceRunner({ id: "mock-reference" });
    case "tool-loop":
      return createAgentToolLoopEvalRunner({ id: "tool-loop" });
    case "claude-code":
      return createClaudeCodeRuntimeEvalRunner({
        id: "claude-code",
        requireAvailable: false,
      });
    case "codex":
      return createCodexRuntimeEvalRunner({
        id: "codex",
        requireAvailable: false,
      });
    case "acp":
      return createAcpRuntimeEvalRunner({
        id: "acp",
        requireAvailable: false,
      });
    case "grok-build":
      return createGrokBuildRuntimeEvalRunner({
        id: "grok-build",
        requireAvailable: false,
        ...(options.grokBuild ?? {}),
      });
    case "deepseek":
      return createDeepSeekEvalRunner({
        id: "deepseek",
        ...(options.deepseek ?? {}),
        // Alias wins over caller providerKind so report ids stay honest.
        providerKind: "deepseek",
      });
    case "openai-compatible":
      return createDeepSeekEvalRunner({
        id: "openai-compatible",
        ...(options.deepseek ?? {}),
        providerKind: "openai-compatible",
      });
    case "deepseek-baseline":
      return createDeepSeekBaselineEvalRunner({
        id: "deepseek-baseline",
        ...(options.deepseekBaseline ?? options.deepseek ?? {}),
      });
    case "tiered-router":
      return createTieredRouterEvalRunner({
        id: "tiered-router",
        ...(options.tieredRouter ?? options.deepseek ?? {}),
      });
    default: {
      const _exhaustive: never = canonicalRunnerId(alias) as never;
      throw new Error(`Unhandled runner: ${_exhaustive}`);
    }
  }
}

/**
 * Fail-fast preflight for `--runner claude-code|codex|acp|grok-build`.
 * Returns an actionable hint when the binary / API key is missing.
 */
export async function preflightEvalRunnerAlias(
  alias: EvalRunnerAlias,
): Promise<{ ok: true } | { ok: false; hint: string }> {
  const profile = externalRuntimeProfileForAlias(alias);
  if (!profile) return { ok: true };
  const adapter: RuntimeAdapter =
    profile === "claude-code"
      ? new ClaudeCodeAdapter()
      : profile === "codex"
        ? new CodexCliAdapter()
        : profile === "grok-build"
          ? grokBuildAsLegacyRuntimeFacade(new GrokBuildAdapter())
          : (acpAsLegacyRuntimeFacade(
              new AcpJsonRpcAdapter(),
            ) as unknown as RuntimeAdapter);
  const result = await preflightRuntimeAdapter(profile, adapter);
  if (result.ok) return { ok: true };
  return { ok: false, hint: result.hint ?? `Runtime '${profile}' unavailable` };
}
