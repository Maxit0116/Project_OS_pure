import {
  NodeContextBundleSchema,
  type LocalContextFile,
  type NodeContextBundle,
} from "../../contracts/local-context.js";
import { computeLocalContextBundleHash } from "../local-context-assembler.js";

/**
 * Read-scoped projection of a node context for a harness host task.
 *
 * A full node context may include file contents beyond the task's
 * `allowedReadPaths`. The host must never hand those bytes to an executor.
 * Structure (neighborhood) is always safe; unauthorized files are dropped
 * from the manifest so the projected bundle's `allowedReadPaths` matches
 * the task intersection. The bundle hash is recomputed.
 */
export function projectNodeContextForTask(
  bundle: NodeContextBundle,
  allowedReadPaths: readonly string[],
): NodeContextBundle {
  const allowed = new Set(allowedReadPaths);
  const fileManifest: LocalContextFile[] = bundle.fileManifest
    .filter((file) => allowed.has(file.path))
    .map((file) => ({ ...file }));
  const projectedPaths = fileManifest
    .filter((file) => file.disposition !== "omitted")
    .map((file) => file.path);
  const hashInput = {
    ...bundle,
    fileManifest,
    allowedReadPaths: projectedPaths,
    allowedWritePaths: [] as string[],
  };
  const { bundleHash: _ignored, ...withoutHash } = hashInput;
  return NodeContextBundleSchema.parse({
    ...withoutHash,
    bundleHash: computeLocalContextBundleHash(withoutHash),
  });
}

/**
 * Deterministic, read-only consultation answer from a projected node context.
 * Used when no model profile is bound to the run (runtime-only leaves). Never
 * invents file contents that were not in the projection.
 */
export function summarizeProjectedNodeConsultation(
  projected: NodeContextBundle,
  question: string,
): { answer: string; sourcePaths: string[] } {
  const node = projected.neighborhood.selected;
  const sourcePaths = projected.allowedReadPaths.slice();
  const children = projected.neighborhood.children
    .map((child) => child.name)
    .slice(0, 12);
  const lines = [
    `Node '${node.name}' (${node.id}): ${node.summary || "no summary"}.`,
    sourcePaths.length > 0
      ? `Readable source paths in this task's scope: ${sourcePaths.join(", ")}.`
      : "No source file contents are visible to this task for this node.",
    children.length > 0
      ? `Immediate children: ${children.join(", ")}.`
      : "No children are listed in the projected neighborhood.",
    `Question: ${question.trim()}`,
    "Answer is limited to the projected node context above; repository facts outside this scope were not inspected.",
  ];
  return {
    answer: lines.join(" ").slice(0, 6000),
    sourcePaths,
  };
}
