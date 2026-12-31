import type { DeadLetter, Job, JobId } from "./types.ts";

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

type Snapshot<T> = {
  jobs: Job<T>[];
  dead: DeadLetter<T>[];
};

export function createMemoryStore<T = unknown>(): QueueStore<T> {
  const jobs = new Map<JobId, Job<T>>();
  const byKey = new Map<string, JobId>();
  const dead: DeadLetter<T>[] = [];

  return {
    saveJob(job) {
      jobs.set(job.id, { ...job });
      byKey.set(job.idempotencyKey, job.id);
    },
    getJob(id) {
      const j = jobs.get(id);
      return j ? { ...j } : undefined;
    },
    findByIdempotency(key) {
      const id = byKey.get(key);
      if (!id) return undefined;
      const j = jobs.get(id);
      return j ? { ...j } : undefined;
    },
    allJobs() {
      return [...jobs.values()].map((j) => ({ ...j }));
    },
    pushDead(letter) {
      dead.push({
        ...letter,
        job: { ...letter.job },
      });
    },
    listDead() {
      return dead.map((d) => ({ ...d, job: { ...d.job } }));
    },
    persist() {
      const snap: Snapshot<T> = {
        jobs: [...jobs.values()],
        dead: [...dead],
      };
      return JSON.stringify(snap);
    },
    load(raw) {
      const snap = JSON.parse(raw) as Snapshot<T>;
      jobs.clear();
      byKey.clear();
      dead.length = 0;
      for (const job of snap.jobs ?? []) {
        jobs.set(job.id, { ...job });
        byKey.set(job.idempotencyKey, job.id);
      }
      for (const letter of snap.dead ?? []) {
        dead.push({ ...letter, job: { ...letter.job } });
      }
    },
  };
}
