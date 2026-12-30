export type RunMode = "fail-fast" | "continue";

export type NodeOutcome = { ok: true } | { ok: false; error: string };

export type RunDAGOptions = {
  mode: RunMode;
  runners: Record<string, () => Promise<NodeOutcome>>;
};

export type RunDAGResult =
  | { ok: true; order: string[] }
  | { ok: false; order: string[]; failedNodes: string[] };
