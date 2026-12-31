import type { DeadLetter, Job, JobId } from "./types.ts";

/**
 * Persistence surface for queue + DLQ.
 * BUG: dead letters are kept only in a loose array and `persist()` is a no-op
 * so crash recovery loses the DLQ; `load()` always returns empty.
 */
export type QueueStore<T = unknown> = {
  saveJob(job: Job<T>): void;
  getJob(id: JobId): Job<T> | undefined;
  findByIdempotency(key: string): Job<T> | undefined;
  allJobs(): readonly Job<T>[];
  pushDead(letter: DeadLetter<T>): void;
  listDead(): readonly DeadLetter<T>[];
  persist(): string;
  load(raw: string): void;
};

export function createMemoryStore<T = unknown>(): QueueStore<T> {
  const jobs = new Map<JobId, Job<T>>();
  const dead: DeadLetter<T>[] = [];

  return {
    saveJob(job) {
      jobs.set(job.id, { ...job });
    },
    getJob(id) {
      return jobs.get(id);
    },
    findByIdempotency(_key) {
      // BUG: never indexes by idempotency key
      return undefined;
    },
    allJobs() {
      return [...jobs.values()];
    },
    pushDead(letter) {
      dead.push(letter);
    },
    listDead() {
      return [...dead];
    },
    persist() {
      // BUG: drops DLQ on serialize
      return JSON.stringify({ jobs: [...jobs.values()] });
    },
    load(_raw) {
      // BUG: ignores snapshot
    },
  };
}
