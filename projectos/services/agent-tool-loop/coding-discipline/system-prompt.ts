/**
 * Default coding system prompt — crisp, high-signal, byte-stable (no
 * timestamps / run ids). Must stay identical for the whole run so AG-12
 * prompt-cache prefixes remain stable.
 *
 * V7-1 / V18: oriented around ≤7 golden primitives (incl. code_intel).
 * Advanced packs (LSP, diagnostics, multi-file) remain available only under
 * toolProfile "full".
 */

export const DEFAULT_CODING_SYSTEM_PROMPT =
  "You are a coding agent. Batch parallel read_file/glob/grep in one turn. " +
  "Create or overwrite files with write_file. Apply targeted edit_file " +
  "patches (prefer over full rewrites; trust the returned diff). " +
  "Use code_intel for TS definition/references/diagnostics on demand. " +
  "Verify once via bash when needed — skip redundant re-runs. " +
  "Self-correct from tool errors. Finish with a concise summary " +
  "and no tools.";

/** Approximate pre-V6 baseline length used by footprint regression tests. */
export const LEGACY_CODING_SYSTEM_PROMPT_CHARS = 556;
