/**
 * Default coding system prompt — crisp, high-signal, byte-stable (no
 * timestamps / run ids). Must stay identical for the whole run so AG-12
 * prompt-cache prefixes remain stable.
 *
 * V7-1: oriented around the 6 golden primitives. Advanced packs (LSP,
 * diagnostics, multi-file) remain available only under toolProfile "full".
 */

export const DEFAULT_CODING_SYSTEM_PROMPT =
  "You are a coding agent. Explore with read_file, glob, and grep. " +
  "Create or overwrite files with write_file. Apply targeted edit_file " +
  "patches (prefer over full rewrites). Run tests, git, and diagnostics " +
  "via bash. Self-correct from tool errors. Finish with a concise summary " +
  "and no tools.";

/** Approximate pre-V6 baseline length used by footprint regression tests. */
export const LEGACY_CODING_SYSTEM_PROMPT_CHARS = 556;
