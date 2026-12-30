import type { QueueItem } from "./types.ts";

let seqCounter = 0;

/** BUG: ignores priority — FIFO only. */
export function createPriorityQueue<T>() {
  const items: QueueItem<T>[] = [];

  function enqueue(item: Omit<QueueItem<T>, "seq">): QueueItem<T> {
    const full: QueueItem<T> = { ...item, seq: seqCounter++ };
    items.push(full);
    return full;
  }

  function dequeue(): QueueItem<T> | undefined {
    return items.shift();
  }

  function remove(item: QueueItem<T>): boolean {
    const idx = items.indexOf(item);
    if (idx === -1) return false;
    items.splice(idx, 1);
    return true;
  }

  function pendingCount(): number {
    return items.length;
  }

  return { enqueue, dequeue, remove, pendingCount };
}