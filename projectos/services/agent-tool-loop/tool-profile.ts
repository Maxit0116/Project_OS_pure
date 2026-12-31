/**
 * V7-1 / V18 tool profiles for AgentToolLoop.
 *
 * - `golden` (default for coding runs / evals): ≤7 orthogonal Claude-Code/Codex-style
 *   primitives — read_file, edit_file, write_file, glob, grep, bash, code_intel.
 * - `full` (opt-in / legacy): the historical ~17-tool builtin surface for advanced
 *   callers and unit tests that exercise LSP / diagnostics / multi-file packs.
 */

export const AGENT_TOOL_PROFILES = ["golden", "full"] as const;
export type AgentToolProfile = (typeof AGENT_TOOL_PROFILES)[number];

/** Default for AgentToolLoop coding sessions and eval runners. */
export const DEFAULT_AGENT_TOOL_PROFILE: AgentToolProfile = "golden";

/** The ≤7 orthogonal golden primitives (LLM-visible by default). */
export const GOLDEN_TOOL_NAMES = [
  "read_file",
  "edit_file",
  "write_file",
  "glob",
  "grep",
  "bash",
  "code_intel",
] as const;

export type GoldenToolName = (typeof GOLDEN_TOOL_NAMES)[number];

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
