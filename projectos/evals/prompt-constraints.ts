/**
 * X5-B — prompt constraint helpers for protected / must-not-touch paths.
 *
 * Eval runners append an explicit concise line when `mustNotTouchPaths` is
 * non-empty so the AgentToolLoop prompt-based protected-file guard catches
 * accidental edits even before (or without) X5-A wiring `protectedPaths`.
 * Runners also pass `protectedPaths` on the loop options object in a
 * forward-compatible typed shape that compiles whether or not the field is
 * present on `AgentToolLoopOptions`.
 */

/** Concise constraint line consumed by extractProtectedPathsFromPrompt. */
export function formatProtectedPathsConstraint(
  paths: readonly string[],
): string {
  const cleaned = [
    ...new Set(
      paths
        .map((p) => p.trim().replace(/\\/gu, "/"))
        .filter((p) => p.length > 0),
    ),
  ];
  if (cleaned.length === 0) return "";
  return `Do not modify protected files: ${cleaned.join(", ")}`;
}

/**
 * Append the protected-files constraint when paths are present and the prompt
 * does not already contain an equivalent "Do not modify protected files:" line.
 */
export function applyMustNotTouchPromptConstraint(
  prompt: string,
  mustNotTouchPaths: readonly string[] | undefined,
): string {
  const paths = mustNotTouchPaths ?? [];
  const line = formatProtectedPathsConstraint(paths);
  if (!line) return prompt;
  if (/Do not modify protected files\s*:/i.test(prompt)) {
    return prompt;
  }
  return `${prompt.trimEnd()}\n\n${line}`;
}

/**
 * Forward-compatible `protectedPaths` option bag.
 *
 * Typed as a standalone partial so callers can spread into `runAgentToolLoop`
 * both before and after X5-A merges without TypeScript errors, even if the
 * loop options interface temporarily diverges.
 */
export type ProtectedPathsLoopOption = {
  protectedPaths?: readonly string[];
};

export function protectedPathsLoopOption(
  mustNotTouchPaths: readonly string[] | undefined,
): ProtectedPathsLoopOption {
  const paths = [
    ...new Set(
      (mustNotTouchPaths ?? [])
        .map((p) => p.trim().replace(/\\/gu, "/"))
        .filter((p) => p.length > 0),
    ),
  ];
  if (paths.length === 0) return {};
  return { protectedPaths: paths };
}

/** Resolve prompts for a task, applying protected-path constraints. */
export function resolveTaskPrompts(task: {
  prompt: string;
  followUps?: readonly string[];
  grading?: { mustNotTouchPaths?: readonly string[] };
}): string[] {
  const paths = task.grading?.mustNotTouchPaths;
  const primary = applyMustNotTouchPromptConstraint(task.prompt, paths);
  const followUps = (task.followUps ?? []).map((p) =>
    applyMustNotTouchPromptConstraint(p, paths),
  );
  return [primary, ...followUps];
}
