import type { Job } from "./types.ts";

export type QueueEntry = {
  key: string;
  job: Job;
  resolve: () => void;
  reject: (err: unknown) => void;
};

const heap: QueueEntry[] = [];

export function enqueue(entry: QueueEntry): void {
  heap.push(entry);
  heap.sort((a, b) => b.job.priority - a.job.priority);
}

export function dequeue(): QueueEntry | undefined {
  return heap.shift();
}

export function queueSize(): number {
  return heap.length;
}