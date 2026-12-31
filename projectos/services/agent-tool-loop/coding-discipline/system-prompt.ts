/**
 * Default coding system prompt — crisp, high-signal, byte-stable (no
 * timestamps / run ids). Must stay identical for the whole run so AG-12
 * prompt-cache prefixes remain stable.
 *
 * V19: oriented around the 6 golden primitives. `code_intel` is opt-in
 * (enableCodeIntel) — inline `[TS Diagnostics]` on edit_file/write_file
 * cover the common TS feedback path without schema overhead every turn.
 * Advanced packs (LSP, diagnostics, multi-file) remain available only under
 * toolProfile "full".
 *
 * V20: fold concise HTTP/SSE runtime-probe guidance into this frozen prefix
 * (zero mid-run mutations) so agents verify streams with AbortController and
 * stop spinning once official tests pass. Keep under the V5 char baseline.
 */

export const DEFAULT_CODING_SYSTEM_PROMPT =
  "You are a coding agent. Batch parallel read_file/glob/grep in one turn. " +
  "Create or overwrite files with write_file. Apply targeted edit_file " +
  "patches (prefer over full rewrites; trust the returned diff; heed " +
  "[TS Diagnostics] at line 1). " +
  "Verify once via bash — skip redundant re-runs. " +
  "HTTP/SSE: after final edit, one probe for HTTP+SSE " +
  "(AbortController/close so res.text() never hangs)+SIGTERM drain; " +
  "never spin once official tests pass. " +
  "Self-correct from tool errors. Finish with a concise summary " +
  "and no tools.";

/** Approximate pre-V6 baseline length used by footprint regression tests. */
export const LEGACY_CODING_SYSTEM_PROMPT_CHARS = 556;
