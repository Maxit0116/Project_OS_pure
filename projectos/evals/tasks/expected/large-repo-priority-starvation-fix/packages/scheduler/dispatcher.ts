import type { Clock } from "../core/clock.ts";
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
