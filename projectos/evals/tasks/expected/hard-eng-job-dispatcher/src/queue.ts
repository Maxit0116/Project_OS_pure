export interface QueueItem<T> {
  priority: number;
  seq: number;
  fn: (signal: AbortSignal) => Promise<T>;
  resolve: (v: T) => void;
  reject: (e: unknown) => void;
  signal?: AbortSignal;
  key?: string;
}

export function createPriorityQueue<T>() {
  const items: QueueItem<T>[] = [];
  let seq = 0;
  return {
    enqueue(item: Omit<QueueItem<T>, "seq">): void {
      items.push({ ...item, seq: seq++ });
      items.sort((a, b) => b.priority - a.priority || a.seq - b.seq);
    },
    dequeue(): QueueItem<T> | undefined { return items.shift(); },
    pendingCount(): number { return items.length; },
  };
}
