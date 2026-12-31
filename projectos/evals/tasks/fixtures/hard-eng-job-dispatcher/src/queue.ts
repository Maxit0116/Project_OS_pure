export interface QueueItem<T> {
  priority: number;
  fn: (signal: AbortSignal) => Promise<T>;
  resolve: (v: T) => void;
  reject: (e: unknown) => void;
  signal?: AbortSignal;
  key?: string;
}

export function createPriorityQueue<T>() {
  const items: QueueItem<T>[] = [];
  return {
    enqueue(item: QueueItem<T>): void { items.push(item); },
    dequeue(): QueueItem<T> | undefined { return items.shift(); },
    pendingCount(): number { return items.length; },
  };
}
