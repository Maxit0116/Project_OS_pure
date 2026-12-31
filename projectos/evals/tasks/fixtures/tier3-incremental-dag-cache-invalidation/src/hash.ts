import type { ContentHash, DagNode, NodeId } from "./types.ts";
import type { Graph } from "./graph.ts";

/**
 * Content-addressable hash over a node and its resolved dependency hashes.
 * BUG: ignores dependency hashes — only hashes local content.
 */
export function hashNode(
  graph: Graph,
  id: NodeId,
  depHashes: ReadonlyMap<NodeId, ContentHash>,
): ContentHash {
  void depHashes;
  const node = graph.get(id);
  if (!node) throw new Error(`unknown node ${id}`);
  return `h:${node.content}`;
}

export function hashOf(node: DagNode): ContentHash {
  return `h:${node.content}`;
}
