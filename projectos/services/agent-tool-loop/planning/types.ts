/**
 * Plan-Execute-Replan models for complex multi-step AgentToolLoop sessions (AG-04).
 *
 * Standalone from the loop engine / tools registry so parallel V2 threads can
 * plug these hooks in without merge conflicts.
 */

export type SubtaskStatus =
  | "pending"
  | "in_progress"
  | "completed"
  | "failed"
  | "skipped";

export interface PlanSubtask {
  id: string;
  title: string;
  /** Subtask ids that must be completed (or skipped) before this can run. */
  dependsOn: string[];
  acceptanceCriteria: string[];
  status: SubtaskStatus;
  attempts: number;
  notes: string[];
}

export interface TaskPlan {
  id: string;
  goal: string;
  constraints: string[];
  /** Ordered list; dependency edges live in `dependsOn` (DAG). */
  subtasks: PlanSubtask[];
  version: number;
  createdAt: string;
  updatedAt: string;
}

export type PlanEvent =
  | {
      kind: "plan_created";
      planId: string;
      goal: string;
      subtaskCount: number;
      timestamp: string;
    }
  | {
      kind: "plan_step_updated";
      planId: string;
      subtaskId: string;
      status: SubtaskStatus;
      attempts: number;
      timestamp: string;
    }
  | {
      kind: "plan_progress";
      planId: string;
      completed: number;
      failed: number;
      pending: number;
      inProgress: number;
      skipped: number;
      total: number;
      percentComplete: number;
      timestamp: string;
    }
  | {
      kind: "replan_triggered";
      planId: string;
      reason: string;
      consecutiveFailures: number;
      subtaskId?: string;
      timestamp: string;
    }
  | {
      kind: "replan_applied";
      planId: string;
      previousVersion: number;
      newVersion: number;
      preservedCompletedIds: string[];
      addedIds: string[];
      removedIds: string[];
      timestamp: string;
    };

export type ReplanTriggerReason =
  | "consecutive_failures"
  | "explicit_request"
  | "blocked_dag";

export interface ReplanPolicy {
  /** Failures on the same subtask before auto-replan (default 2). */
  maxConsecutiveFailures: number;
}

export const DEFAULT_REPLAN_POLICY: ReplanPolicy = {
  maxConsecutiveFailures: 2,
};

export interface PlanProgress {
  completed: number;
  failed: number;
  pending: number;
  inProgress: number;
  skipped: number;
  total: number;
  percentComplete: number;
  isComplete: boolean;
  isBlocked: boolean;
}

export type ReplanOp =
  | {
      op: "add";
      subtask: Omit<PlanSubtask, "status" | "attempts" | "notes"> &
        Partial<Pick<PlanSubtask, "status" | "attempts" | "notes">>;
      /** Insert after this id; omit to append. */
      afterId?: string;
    }
  | {
      op: "remove";
      subtaskId: string;
      /** When true, mark skipped instead of deleting (default). */
      soft?: boolean;
    }
  | {
      op: "update";
      subtaskId: string;
      title?: string;
      dependsOn?: string[];
      acceptanceCriteria?: string[];
      notes?: string[];
      /** Reset a failed/skipped step back to pending for a new approach. */
      resetStatus?: boolean;
    }
  | {
      op: "reorder";
      orderedIds: string[];
    }
  | {
      op: "split";
      subtaskId: string;
      parts: Array<{
        id: string;
        title: string;
        acceptanceCriteria: string[];
        dependsOn?: string[];
      }>;
    }
  | {
      op: "fallback";
      subtaskId: string;
      fallback: {
        id: string;
        title: string;
        acceptanceCriteria: string[];
        dependsOn?: string[];
        notes?: string[];
      };
    };

export interface ReplanPatch {
  reason: string;
  ops: ReplanOp[];
  /** Optional refreshed goal / constraints (completed work is never dropped). */
  goal?: string;
  constraints?: string[];
}

export interface ReplanPrompt {
  planId: string;
  goal: string;
  reason: ReplanTriggerReason;
  detail: string;
  consecutiveFailures: number;
  failedSubtask?: PlanSubtask;
  completedSubtasks: PlanSubtask[];
  remainingSubtasks: PlanSubtask[];
  instructions: string;
  suggestedOps: ReplanOp[];
  timestamp: string;
}

export interface CreatePlanInput {
  goal: string;
  constraints?: string[];
  subtasks: Array<{
    id: string;
    title: string;
    dependsOn?: string[];
    acceptanceCriteria?: string[];
    notes?: string[];
  }>;
  planId?: string;
  now?: string;
}

export interface UpdatePlanStepInput {
  subtaskId: string;
  status?: SubtaskStatus;
  note?: string;
  /** Increment attempts (default true when status is failed or in_progress). */
  incrementAttempt?: boolean;
  acceptanceCriteria?: string[];
  now?: string;
}
