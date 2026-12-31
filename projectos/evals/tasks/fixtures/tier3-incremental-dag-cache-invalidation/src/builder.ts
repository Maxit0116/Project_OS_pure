import type { ArtifactCache } from "./cache.ts";
import type { Graph } from "./graph.ts";
import { hashNode } from "./hash.ts";
import { invalidate, topoDirty } from "./invalidate.ts";
import type { Artifact, BuildResult, ContentHash, NodeId } from "./types.ts";

function synthesize(graph: Graph, id: NodeId, depOut: string[]): string {
  const node = graph.get(id);
  if (!node) throw new Error(`unknown ${id}`);
  return `${node.content}|${depOut.join(",")}`;
}

/**
 * Incremental builder with content-hash memoization.
 * Relies on invalidate() for dirty sets and cache eviction.
 */
export function buildIncremental(
  graph: Graph,
  cache: ArtifactCache,
  changed: NodeId | null,
): BuildResult {
  const dirty =
    changed === null
      ? new Set(graph.nodes().map((n) => n.id))
      : invalidate(graph, cache, changed);

  const order = topoDirty(graph, dirty);
  const built: NodeId[] = [];
  const cacheHits: NodeId[] = [];
  const artifacts = new Map<NodeId, Artifact>();

  // Seed artifacts map from cache for clean nodes.
  for (const n of graph.nodes()) {
    if (dirty.has(n.id)) continue;
    const existing = cache.allFor(n.id)[0];
    if (existing) artifacts.set(n.id, existing);
  }

  const depHashMap = (): Map<NodeId, ContentHash> => {
    const m = new Map<NodeId, ContentHash>();
    for (const [id, art] of artifacts) m.set(id, art.hash);
    return m;
  };

  for (const id of order) {
    const node = graph.get(id)!;
    const hashes = depHashMap();
    const hash = hashNode(graph, id, hashes);
    const hit = cache.get(id, hash);
    if (hit) {
      artifacts.set(id, hit);
      cacheHits.push(id);
      continue;
    }
    const depOut = node.deps.map((d) => artifacts.get(d)?.output ?? "");
    const output = synthesize(graph, id, depOut);
    const art: Artifact = { nodeId: id, hash, output };
    cache.set(art);
    artifacts.set(id, art);
    built.push(id);
  }

  return { built, cacheHits, artifacts };
}
