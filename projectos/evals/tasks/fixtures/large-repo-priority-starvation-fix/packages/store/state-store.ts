import { migrateToV2, parseSerializedState } from "../core/schema.ts";
import type { Clock } from "../core/clock.ts";
import type { JobRecord, SerializedStateV2 } from "../core/types.ts";

export type StateStore = {
  load(raw: unknown): SerializedStateV2;
  save(jobs: readonly JobRecord[]): SerializedStateV2;
  list(): readonly JobRecord[];
  upsert(job: JobRecord): void;
  clear(): void;
};

export function createStateStore(clock: Clock): StateStore {
  let jobs: JobRecord[] = [];

  return {
    load(raw: unknown): SerializedStateV2 {
      const parsed = parseSerializedState(raw);
      const v2 = migrateToV2(parsed, clock.now());
      jobs = v2.jobs.map((j) => ({ ...j, payload: { ...j.payload } }));
      return { version: 2, exportedAt: v2.exportedAt, jobs: [...jobs] };
    },
    save(next: readonly JobRecord[]): SerializedStateV2 {
      jobs = next.map((j) => ({ ...j, payload: { ...j.payload } }));
      return { version: 2, exportedAt: clock.now(), jobs: [...jobs] };
    },
    list: () => jobs.map((j) => ({ ...j, payload: { ...j.payload } })),
    upsert(job: JobRecord) {
      const idx = jobs.findIndex((j) => j.id === job.id);
      if (idx >= 0) jobs[idx] = { ...job, payload: { ...job.payload } };
      else jobs.push({ ...job, payload: { ...job.payload } });
    },
    clear() {
      jobs = [];
    },
  };
}
