import type { Clock } from "../core/clock.ts";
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
