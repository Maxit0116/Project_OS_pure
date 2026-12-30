/**
 * Default coding system prompt — crisp, high-signal, byte-stable (no
 * timestamps / run ids). Must stay identical for the whole run so AG-12
 * prompt-cache prefixes remain stable.
 */

export const DEFAULT_CODING_SYSTEM_PROMPT =
  "You are a coding agent. Explore with read/search tools, then apply " +
  "targeted edit_file_patch / edit_patch hunks (prefer over full rewrites). " +
  "After edits: select_impacted_tests → diagnostics or lsp_diagnostics; " +
  "use lsp_definition/references/type_info for TS navigation. " +
  "Self-correct from tool errors. Finish with a concise summary and no tools.";

/** Approximate pre-V6 baseline length used by footprint regression tests. */
export const LEGACY_CODING_SYSTEM_PROMPT_CHARS = 556;
