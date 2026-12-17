import type { ProjectGraph } from "../../contracts/graph.js";
import type { NodeContextBundle } from "../../contracts/local-context.js";
import {
  discoveryObservationsMarkdown,
  runBoundedGraphDiscovery,
  type BoundedGraphDiscoveryResult,
  type GraphDiscoveryAction,
  type GraphDiscoveryHost,
  type GraphDiscoveryObservation,
} from "./bounded-graph-discovery.js";

/**
 * Deterministic Ask/Plan reuse of the bounded inspect/list/read/consult loop.
 * Walks the known neighborhood breadth-first without a model so offline tests
 * and the composer path share the same discovery host ops as Agent intent.
 */

export interface AskPlanGraphDiscoveryInput {
  graph: ProjectGraph;
  seedNodeIds: readonly string[];
  host: GraphDiscoveryHost;
  maxActions?: number;
  /** Optional focused question used for one consult on the last inspected node. */
  question?: string;
}

export async function runAskPlanGraphDiscovery(
  input: AskPlanGraphDiscoveryInput,
): Promise<BoundedGraphDiscoveryResult> {
  const inspected = new Set<string>();
  const listed = new Set<string>();
  const readPaths = new Set<string>();
  let consulted = false;

  return runBoundedGraphDiscovery({
    graph: input.graph,
    seedNodeIds: input.seedNodeIds,
    host: input.host,
    maxActions: input.maxActions ?? 24,
    chooseAction: async ({ observations, knownNodeIds, exhausted }) => {
      if (exhausted) return { action: "final" };

      const contexts = contextsFromObservations(observations);

      for (const nodeId of knownNodeIds) {
        if (!inspected.has(nodeId)) {
          inspected.add(nodeId);
          return { action: "inspect_node", nodeId, reason: "ask_plan_discovery" };
        }
        if (!listed.has(nodeId)) {
          listed.add(nodeId);
          return { action: "list_children", nodeId, reason: "ask_plan_discovery" };
        }
      }

      for (const nodeId of inspected) {
        const context = contexts.get(nodeId);
        const readable = context?.fileManifest.find((file) => file.content !== undefined);
        if (readable && !readPaths.has(readable.path)) {
          readPaths.add(readable.path);
          return {
            action: "read_source",
            nodeId,
            path: readable.path,
            question: input.question?.trim() || "What does this file contribute?",
          };
        }
      }

      if (!consulted && input.question?.trim() && inspected.size > 0) {
        consulted = true;
        const nodeId = [...inspected].at(-1)!;
        return {
          action: "consult_node",
          nodeId,
          question: input.question.trim(),
        };
      }

      return { action: "final" };
    },
  });
}

function contextsFromObservations(
  observations: readonly GraphDiscoveryObservation[],
): Map<string, NodeContextBundle> {
  const contexts = new Map<string, NodeContextBundle>();
  for (const observation of observations) {
    if (observation.action === "inspect_node" && observation.nodeId && observation.context) {
      contexts.set(observation.nodeId, observation.context);
    }
  }
  return contexts;
}

export function askPlanDiscoveryMarkdown(result: BoundedGraphDiscoveryResult): string {
  return discoveryObservationsMarkdown(result);
}

/** Build a host from a node-context assembler (LocalApi assembleNodeLocalContext). */
export function graphDiscoveryHostFromAssembler(
  assemble: (nodeId: string) => Promise<NodeContextBundle> | NodeContextBundle,
): GraphDiscoveryHost {
  const cache = new Map<string, NodeContextBundle>();
  return {
    inspectNode: async (nodeId) => {
      const cached = cache.get(nodeId);
      if (cached) return cached;
      const assembled = await assemble(nodeId);
      cache.set(nodeId, assembled);
      return assembled;
    },
  };
}

/** Narrow helper kept for tests that drive a single scripted action sequence. */
export type { GraphDiscoveryAction };
