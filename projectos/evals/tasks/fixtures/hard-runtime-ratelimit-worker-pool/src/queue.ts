export type QueueItem<T> = {
  priority: number;
  fn: (signal: AbortSignal) => Promise<T>;
  outerSignal?: AbortSignal;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
};

export function createPriorityQueue<T>() {
  const items: QueueItem<T>[] = [];

  function enqueue(item: QueueItem<T>): void {
    items.push(item);
    items.sort((a, b) => b.priority - a.priority);
  }

  function dequeue(): QueueItem<T> | undefined {
    return items.shift();
  }

  function pendingCount(): number {
    return items.length;
  }

  function remove(pred: (item: QueueItem<T>) => boolean): QueueItem<T>[] {
    const kept: QueueItem<T>[] = [];
    const removed: QueueItem<T>[] = [];
    for (const item of items) {
      if (pred(item)) removed.push(item);
      else kept.push(item);
    }
    items.length = 0;
    items.push(...kept);
    return removed;
  }

  return { enqueue, dequeue, pendingCount, remove };
}
