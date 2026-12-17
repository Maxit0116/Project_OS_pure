import { cloneJson } from "../../utils/json.js";

/**
 * In-run live waiting for planner `delegate` children: name, status, and
 * elapsed time the UI (and later overlay) can poll before common adapter
 * dispatch continues. Pure in-memory; keyed by parent run id.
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

type MutableChild = Omit<DelegateLiveWaitChild, "elapsedMs"> & { startedAtMs: number };

export class DelegateLiveWaitRegistry {
  private readonly byParent = new Map<string, {
    rootRunId: string;
    children: Map<string, MutableChild>;
  }>();

  begin(
    parentRunId: string,
    rootRunId: string,
    children: Array<{ taskId: string; runId: string; name: string }>,
  ): DelegateLiveWaitSnapshot {
    const now = Date.now();
    const iso = new Date(now).toISOString();
    const map = new Map<string, MutableChild>();
    for (const child of children) {
      map.set(child.taskId, {
        taskId: child.taskId,
        runId: child.runId,
        name: child.name,
        status: "queued",
        startedAt: iso,
        startedAtMs: now,
        updatedAt: iso,
      });
    }
    this.byParent.set(parentRunId, { rootRunId, children: map });
    return this.snapshot(parentRunId)!;
  }

  update(
    parentRunId: string,
    taskId: string,
    patch: {
      status: DelegateLiveWaitStatus;
      decisionId?: string | null;
      name?: string;
    },
  ): DelegateLiveWaitSnapshot | null {
    const entry = this.byParent.get(parentRunId);
    const child = entry?.children.get(taskId);
    if (!entry || !child) return null;
    const now = Date.now();
    child.status = patch.status;
    child.updatedAt = new Date(now).toISOString();
    if (patch.name !== undefined) child.name = patch.name;
    if (patch.decisionId === null) delete child.decisionId;
    else if (patch.decisionId !== undefined) child.decisionId = patch.decisionId;
    return this.snapshot(parentRunId);
  }

  snapshot(parentRunId: string, nowMs: number = Date.now()): DelegateLiveWaitSnapshot | null {
    const entry = this.byParent.get(parentRunId);
    if (!entry) return null;
    const children = [...entry.children.values()].map((child) => {
      const { startedAtMs, ...rest } = child;
      return {
        ...rest,
        elapsedMs: Math.max(0, nowMs - startedAtMs),
      } satisfies DelegateLiveWaitChild;
    });
    return {
      parentRunId,
      rootRunId: entry.rootRunId,
      children: cloneJson(children),
      waitingCount: children.filter((child) =>
        child.status === "waiting" || child.status === "running" || child.status === "queued"
      ).length,
      updatedAt: new Date(nowMs).toISOString(),
    };
  }

  clear(parentRunId: string): void {
    this.byParent.delete(parentRunId);
  }
}

/** Shared process registry for orchestrator host wiring. */
export const sharedDelegateLiveWaitRegistry = new DelegateLiveWaitRegistry();
