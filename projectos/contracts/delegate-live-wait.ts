/**
 * In-run live waiting for planner `delegate` children: name, status, and
 * elapsed time the workbench can poll while the parent waits.
 */

export type DelegateLiveWaitStatus =
  | "queued"
  | "running"
  | "waiting"
  | "completed"
  | "failed"
  | "cancelled"
  | "blocked";

export interface DelegateLiveWaitChild {
  taskId: string;
  runId: string;
  /** Human-facing label: node name, file path, or task objective. */
  name: string;
  status: DelegateLiveWaitStatus;
  startedAt: string;
  /** Updated on each snapshot; wall clock since startedAt. */
  elapsedMs: number;
  /** Set when the child is parked on requestDecision. */
  decisionId?: string;
  updatedAt: string;
}

export interface DelegateLiveWaitSnapshot {
  parentRunId: string;
  rootRunId: string;
  children: DelegateLiveWaitChild[];
  waitingCount: number;
  updatedAt: string;
}
