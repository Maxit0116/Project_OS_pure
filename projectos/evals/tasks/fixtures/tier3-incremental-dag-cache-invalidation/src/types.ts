export type NodeId = string;
export type ContentHash = string;

export type DagNode = {
  id: NodeId;
  /** Direct upstream dependencies. */
  deps: readonly NodeId[];
  /** Source content used for hashing / build. */
  content: string;
};

export type Artifact = {
  nodeId: NodeId;
  hash: ContentHash;
  output: string;
};

export type BuildResult = {
  built: NodeId[];
  cacheHits: NodeId[];
  artifacts: ReadonlyMap<NodeId, Artifact>;
};
