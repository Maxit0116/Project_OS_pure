/**
 * Map CLI `--runner` aliases onto concrete {@link EvalAgentRunner} factories.
 */
import { createMockReferenceRunner } from "../runner.js";
import type { EvalAgentRunner } from "../types.js";
import { createAgentToolLoopEvalRunner } from "./agent-tool-loop-runner.js";
import {
  createClaudeCodeEvalRunner,
  createCodexEvalRunner,
} from "./cli-runtime-runner.js";
import {
  createDeepSeekEvalRunner,
  type DeepSeekEvalRunnerOptions,
} from "./deepseek-runner.js";

export type EvalRunnerAlias =
  | "mock"
  | "mock-reference"
  | "tool-loop"
  | "path-a-tool-loop"
  | "claude-code"
  | "path-b-claude-code"
  | "codex"
  | "path-b-codex"
  | "deepseek"
  | "openai-compatible";

export const EVAL_RUNNER_ALIASES: readonly EvalRunnerAlias[] = [
  "mock",
  "mock-reference",
  "tool-loop",
  "path-a-tool-loop",
  "claude-code",
  "path-b-claude-code",
  "codex",
  "path-b-codex",
  "deepseek",
  "openai-compatible",
] as const;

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
    case "deepseek":
    case "openai-compatible":
      return "deepseek";
  }
}

export interface CreateEvalRunnerByAliasOptions {
  deepseek?: DeepSeekEvalRunnerOptions;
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
      return createClaudeCodeEvalRunner({ id: "claude-code" });
    case "codex":
      return createCodexEvalRunner({ id: "codex" });
    case "deepseek":
      return createDeepSeekEvalRunner({
        id: "deepseek",
        ...(options.deepseek ?? {}),
      });
    default: {
      const _exhaustive: never = canonicalRunnerId(alias) as never;
      throw new Error(`Unhandled runner: ${_exhaustive}`);
    }
  }
}
