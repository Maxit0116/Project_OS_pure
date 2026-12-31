import type { ContentHash, DagNode, NodeId } from "./types.ts";
import type { Graph } from "./graph.ts";

/** Content-addressable hash over a node and its resolved dependency hashes. */
export function hashNode(
  graph: Graph,
  id: NodeId,
  depHashes: ReadonlyMap<NodeId, ContentHash>,
): ContentHash {
  const node = graph.get(id);
  if (!node) throw new Error(`unknown node ${id}`);
  const parts = node.deps.map((d) => depHashes.get(d) ?? "missing");
  return `h:${node.content}|${parts.join(",")}`;
}

export function hashOf(node: DagNode): ContentHash {
  return `h:${node.content}`;
}
