import type { Job } from "./types.ts";

type Entry = { key: string; job: Job };

const q: Entry[] = [];

export function enqueue(key: string, job: Job): void {
  q.push({ key, job });
}

export function dequeue(): Entry | undefined {
  return q.shift();
}

export function queueSize(): number {
  return q.length;
}
