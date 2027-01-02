export type NodeId = string;

export type GraphNode = {
  id: NodeId;
  deps: NodeId[];
  version: number;
  valid: boolean;
};
