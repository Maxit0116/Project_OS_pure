import type { Clock } from "../core/clock.ts";
import type { JobId, Priority } from "../core/types.ts";
import { DEFAULT_AGING, type AgingConfig } from "./aging.ts";
import { createDispatchMetrics } from "./fairness.ts";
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
      const next = queue.dequeue();
      if (!next) return undefined;
      // BUG: metrics.dispatched only — no aging / starvation accounting
      metrics.dispatched += 1;
      return next;
    },
    metrics: () => ({ ...metrics }),
    pending: () => queue.size(),
  };
}
