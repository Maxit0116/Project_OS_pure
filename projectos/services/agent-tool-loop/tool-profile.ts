/**
 * V7-1 / V19 tool profiles for AgentToolLoop.
 *
 * - `golden` (default for coding runs / evals): 6 orthogonal Claude-Code/Codex-style
 *   primitives — read_file, edit_file, write_file, glob, grep, bash.
 *   `code_intel` is opt-in via `enableCodeIntel: true` (V19: default off so we
 *   do not pay schema tokens every turn for a 0-call tool; inline TS diagnostics
 *   on edit_file/write_file remain always-on).
 * - `full` (opt-in / legacy): the historical ~17-tool builtin surface for advanced
 *   callers and unit tests that exercise LSP / diagnostics / multi-file packs.
 */

export const AGENT_TOOL_PROFILES = ["golden", "full"] as const;
export type AgentToolProfile = (typeof AGENT_TOOL_PROFILES)[number];

/** Default for AgentToolLoop coding sessions and eval runners. */
export const DEFAULT_AGENT_TOOL_PROFILE: AgentToolProfile = "golden";

/**
 * The 6 orthogonal golden primitives (LLM-visible by default).
 * V19: `code_intel` removed from the default surface (opt-in).
 */
export const GOLDEN_TOOL_NAMES = [
  "read_file",
  "edit_file",
  "write_file",
  "glob",
  "grep",
  "bash",
] as const;

export type GoldenToolName = (typeof GOLDEN_TOOL_NAMES)[number];

/** Opt-in Path C V18 symbol/diagnostics tool (not part of the default 6). */
export const OPTIONAL_CODE_INTEL_TOOL_NAME = "code_intel" as const;

/** Optional opt-in when delegation is enabled (not part of the default 6). */
export const OPTIONAL_DELEGATION_TOOL_NAME = "delegate_subtask" as const;

/** Optional opt-in Path C V13-3 isolated explore subagent (not part of the default 6). */
export const OPTIONAL_EXPLORE_TOOL_NAME = "explore_codebase" as const;

/**
 * Historical `AGENT_TOOL_LOOP_BUILTIN_NAMES` (16 first-class tools; mcp_dispatch
 * is registered by createBuiltinTools but was never in this const).
 */
export const FULL_BUILTIN_TOOL_NAMES = [
  "read_file",
  "list_dir",
  "glob_files",
  "grep_search",
  "edit_patch",
  "edit_file_patch",
  "apply_multi_file_patch",
  "refactor_symbol",
  "run_shell",
  "codegraph_query",
  "lsp_definition",
  "lsp_references",
  "lsp_type_info",
  "lsp_diagnostics",
  "run_diagnostics",
  "select_impacted_tests",
] as const;

export type FullBuiltinToolName = (typeof FULL_BUILTIN_TOOL_NAMES)[number];
export function isAgentToolProfile(value: unknown): value is AgentToolProfile {
  return value === "golden" || value === "full";
}

export function resolveAgentToolProfile(
  value: AgentToolProfile | undefined,
): AgentToolProfile {
  return value ?? DEFAULT_AGENT_TOOL_PROFILE;
}

export interface CreateGoldenToolsOptions {
  /**
   * V19: include `code_intel` in the golden surface. Default false — schema
   * overhead with zero live calls burned Path C tokens on V18.
   */
  enableCodeIntel?: boolean;
}
