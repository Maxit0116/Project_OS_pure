import type { GeneratedDiff } from "../../contracts/diff.js";
import {
  calleeDefinitions,
  type DefinitionExcerpt,
} from "./callee-signatures.js";

/**
 * Attach called-function definitions to batch-validation evidence so the
 * multi-file reviewer has the same callee visibility as single-file validation.
 */

export type CalledDefinitions = {
  callees: DefinitionExcerpt[];
  types: DefinitionExcerpt[];
};

export function calledDefinitionsForDiff(input: {
  workspaceRoot: string;
  projectId: string;
  diff: GeneratedDiff;
}): CalledDefinitions | undefined {
  try {
    const found = calleeDefinitions(input);
    return found.callees.length > 0 ? found : undefined;
  } catch {
    return undefined;
  }
}

export function attachCalledDefinitionsToBatchEvidence<T extends object>(
  evidence: readonly T[],
  input: {
    workspaceRoot: string;
    projectId: string;
    /** Prefer the authoritative GeneratedDiff, not the model-shaped proposal view. */
    diffFor: (entry: T) => GeneratedDiff | undefined;
  },
): Array<T & { calledDefinitions?: CalledDefinitions }> {
  return evidence.map((entry) => {
    const diff = input.diffFor(entry);
    if (!diff) return { ...entry };
    const calledDefinitions = calledDefinitionsForDiff({
      workspaceRoot: input.workspaceRoot,
      projectId: input.projectId,
      diff,
    });
    return calledDefinitions
      ? { ...entry, calledDefinitions }
      : { ...entry };
  });
}

/** Prompt fragment when any child evidence carries callee definitions. */
export function batchValidationCalleePromptSuffix(
  evidence: ReadonlyArray<{ calledDefinitions?: CalledDefinitions }>,
): string {
  if (!evidence.some((entry) => entry.calledDefinitions)) return "";
  return `When a childEvidence entry includes calledDefinitions, it holds this project's definitions of functions that child's proposal calls (callees) and of the types their signatures take (types). Check every such call against its definition: number, order and types of arguments, type parameters, and what it returns. A call that cannot compile or run against its definition makes that task inconsistent; say which call and why in the criterion's explanation.\n`;
}
