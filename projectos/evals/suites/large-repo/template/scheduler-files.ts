import type { FileMap } from "./file-map.js";

/** packages/scheduler — priority queue, aging, DAG cancel propagation. */
export function schedulerFiles(): FileMap {
  return {
    "packages/scheduler/types.ts": `import type { JobId, Priority } from "../core/types.ts";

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
`,

    "packages/scheduler/weights.ts": `import type { Priority } from "../core/types.ts";

/** Distractor: static weight table. */
export function priorityWeight(p: Priority): number {
  return p + 1;
}
`,

    "packages/scheduler/aging.ts": `import type { Clock } from "../core/clock.ts";
import type { Priority } from "../core/types.ts";

export type AgingConfig = {
  /** Milliseconds of wait that grant +1 effective priority. */
  boostEveryMs: number;
  /** Max boost that may be added on top of base priority. */
  maxBoost: number;
};

export const DEFAULT_AGING: AgingConfig = {
  boostEveryMs: 100,
  maxBoost: 8,
};

/** Compute effective priority = base + aging boost (capped). */
export function effectivePriority(
  base: Priority,
  enqueuedAt: number,
  clock: Clock,
  config: AgingConfig = DEFAULT_AGING,
): number {
  const waited = Math.max(0, clock.now() - enqueuedAt);
  const boost = Math.min(
    config.maxBoost,
    Math.floor(waited / config.boostEveryMs),
  );
  return base + boost;
}
`,

    "packages/scheduler/fairness.ts": `import type { DispatchMetrics } from "./types.ts";

export function createDispatchMetrics(): DispatchMetrics {
  return { dispatched: 0, agedBoosts: 0, starvedPrevented: 0 };
}

export function noteDispatch(
  metrics: DispatchMetrics,
  opts: { aged: boolean; wasStarving: boolean },
): void {
  metrics.dispatched += 1;
  if (opts.aged) metrics.agedBoosts += 1;
  if (opts.wasStarving) metrics.starvedPrevented += 1;
}
`,

    "packages/scheduler/priority-queue.ts": `import type { Clock } from "../core/clock.ts";
import type { JobId, Priority } from "../core/types.ts";
import { effectivePriority, type AgingConfig, DEFAULT_AGING } from "./aging.ts";
import type { QueueItem } from "./types.ts";

export type PriorityQueue = {
  enqueue(id: JobId, priority: Priority): void;
  /** Pop the highest effective-priority item (aging applied). */
  dequeue(): QueueItem | undefined;
  size(): number;
  snapshot(): QueueItem[];
};

export function createPriorityQueue(
  clock: Clock,
  aging: AgingConfig = DEFAULT_AGING,
): PriorityQueue {
  const items: QueueItem[] = [];

  function refresh(): void {
    for (const item of items) {
      item.effectivePriority = effectivePriority(
        item.priority,
        item.enqueuedAt,
        clock,
        aging,
      );
    }
  }

  return {
    enqueue(id, priority) {
      items.push({
        id,
        priority,
        enqueuedAt: clock.now(),
        effectivePriority: priority,
      });
    },
    dequeue() {
      if (items.length === 0) return undefined;
      refresh();
      items.sort((a, b) => {
        if (b.effectivePriority !== a.effectivePriority) {
          return b.effectivePriority - a.effectivePriority;
        }
        return a.enqueuedAt - b.enqueuedAt;
      });
      return items.shift();
    },
    size: () => items.length,
    snapshot() {
      refresh();
      return items.map((i) => ({ ...i }));
    },
  };
}
`,

    "packages/scheduler/dispatcher.ts": `import type { Clock } from "../core/clock.ts";
import type { JobId, Priority } from "../core/types.ts";
import { DEFAULT_AGING, type AgingConfig } from "./aging.ts";
import { createDispatchMetrics, noteDispatch } from "./fairness.ts";
import { createPriorityQueue } from "./priority-queue.ts";
import type { DispatchMetrics, QueueItem } from "./types.ts";

export type Dispatcher = {
  submit(id: JobId, priority: Priority): void;
  takeNext(): QueueItem | undefined;
  metrics(): DispatchMetrics;
  pending(): number;
};

export function createDispatcher(
  clock: Clock,
  aging: AgingConfig = DEFAULT_AGING,
): Dispatcher {
  const queue = createPriorityQueue(clock, aging);
  const metrics = createDispatchMetrics();

  return {
    submit(id, priority) {
      queue.enqueue(id, priority);
    },
    takeNext() {
      const before = queue.snapshot();
      const next = queue.dequeue();
      if (!next) return undefined;
      const aged = next.effectivePriority > next.priority;
      const wasStarving =
        before.some(
          (i) =>
            i.id !== next.id &&
            i.priority > next.priority &&
            next.effectivePriority >= i.priority,
        ) && aged;
      noteDispatch(metrics, { aged, wasStarving });
      return next;
    },
    metrics: () => ({ ...metrics }),
    pending: () => queue.size(),
  };
}
`,

    "packages/scheduler/dag.ts": `import type { JobId } from "../core/types.ts";
import type { DagNode } from "./types.ts";

export type Dag = {
  add(id: JobId, deps?: JobId[]): DagNode;
  get(id: JobId): DagNode | undefined;
  children(id: JobId): JobId[];
  nodes(): DagNode[];
};

export function createDag(): Dag {
  const map = new Map<JobId, DagNode>();

  return {
    add(id, deps = []) {
      const node: DagNode = {
        id,
        deps: [...deps],
        status: "pending",
        controller: new AbortController(),
      };
      map.set(id, node);
      return node;
    },
    get: (id) => map.get(id),
    children(id) {
      const out: JobId[] = [];
      for (const n of map.values()) {
        if (n.deps.includes(id)) out.push(n.id);
      }
      return out;
    },
    nodes: () => [...map.values()],
  };
}
`,

    "packages/scheduler/cancel.ts": `import { linkAbortSignal } from "../core/abort.ts";
import type { JobId } from "../core/types.ts";
import type { Dag } from "./dag.ts";

export type CancelResult = {
  cancelled: JobId[];
};

/**
 * Cancel a node and cascade to all transitive children.
 * Links AbortSignals parent→child and runs cleanup hooks.
 */
export function cancelSubtree(dag: Dag, rootId: JobId): CancelResult {
  const root = dag.get(rootId);
  if (!root) return { cancelled: [] };

  const cancelled: JobId[] = [];
  const stack: JobId[] = [rootId];
  const seen = new Set<JobId>();

  while (stack.length > 0) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const node = dag.get(id);
    if (!node) continue;

    // Enqueue children first so re-entrant abort listeners cannot hide them
    // from this invocation's result set.
    for (const childId of dag.children(id)) {
      const child = dag.get(childId);
      if (child) {
        linkAbortSignal(node.controller.signal, child.controller);
        stack.push(childId);
      }
    }

    if (node.status === "done") continue;

    if (node.status !== "cancelled") {
      // Mark cancelled before abort() so nested listeners see a stable status.
      node.status = "cancelled";
      try {
        node.cleanup?.();
      } catch {
        // cleanup must not throw out of cancel
      }
      if (!node.controller.signal.aborted) {
        node.controller.abort();
      }
    }
    cancelled.push(id);
  }

  return { cancelled };
}

/** Wire parent abort to automatically cascade when parent signal fires. */
export function wireParentCancel(dag: Dag, parentId: JobId): () => void {
  const parent = dag.get(parentId);
  if (!parent) return () => undefined;
  const onAbort = (): void => {
    cancelSubtree(dag, parentId);
  };
  if (parent.controller.signal.aborted) {
    onAbort();
    return () => undefined;
  }
  parent.controller.signal.addEventListener("abort", onAbort, { once: true });
  return () =>
    parent.controller.signal.removeEventListener("abort", onAbort);
}
`,

    "packages/scheduler/index.ts": `export type {
  QueueItem,
  DispatchMetrics,
  DagNode,
} from "./types.ts";
export { priorityWeight } from "./weights.ts";
export {
  effectivePriority,
  DEFAULT_AGING,
  type AgingConfig,
} from "./aging.ts";
export { createDispatchMetrics, noteDispatch } from "./fairness.ts";
export { createPriorityQueue, type PriorityQueue } from "./priority-queue.ts";
export { createDispatcher, type Dispatcher } from "./dispatcher.ts";
export { createDag, type Dag } from "./dag.ts";
export {
  cancelSubtree,
  wireParentCancel,
  type CancelResult,
} from "./cancel.ts";
`,
  };
}
