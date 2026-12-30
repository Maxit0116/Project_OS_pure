import type { JobId, Priority } from "../core/types.ts";

export type QueueItem = {
  id: JobId;
  priority: Priority;
  enqueuedAt: number;
  /** Effective priority after aging boost. */
  effectivePriority: number;
};

export type DispatchMetrics = {
  dispatched: number;
  agedBoosts: number;
  starvedPrevented: number;
};

export type DagNode = {
  id: JobId;
  deps: JobId[];
  status: "pending" | "running" | "done" | "cancelled" | "failed";
  controller: AbortController;
  cleanup?: () => void;
};
