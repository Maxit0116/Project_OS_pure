import type { Artifact, ContentHash, NodeId } from "./types.ts";

export type ArtifactCache = {
  get(nodeId: NodeId, hash: ContentHash): Artifact | undefined;
  set(artifact: Artifact): void;
  has(nodeId: NodeId, hash: ContentHash): boolean;
  evict(nodeId: NodeId): void;
  /** All cached artifacts for a node (any hash). */
  allFor(nodeId: NodeId): Artifact[];
  size(): number;
};

/**
 * BUG: eviction is a no-op, so stale hashes linger after invalidation.
 */
export function createCache(): ArtifactCache {
  const byKey = new Map<string, Artifact>();
  const key = (nodeId: NodeId, hash: ContentHash) => `${nodeId}@${hash}`;

  return {
    get(nodeId, hash) {
      const a = byKey.get(key(nodeId, hash));
      return a ? { ...a } : undefined;
    },
    set(artifact) {
      byKey.set(key(artifact.nodeId, artifact.hash), { ...artifact });
    },
    has(nodeId, hash) {
      return byKey.has(key(nodeId, hash));
    },
    evict(_nodeId) {
      // BUG: intentionally empty
    },
    allFor(nodeId) {
      return [...byKey.values()]
        .filter((a) => a.nodeId === nodeId)
        .map((a) => ({ ...a }));
    },
    size() {
      return byKey.size;
    },
  };
}
