import type { JobRecord } from "../core/types.ts";

/** Distractor: shallow snapshot helper unused by grading paths. */
export function snapshotJobs(jobs: readonly JobRecord[]): JobRecord[] {
  return jobs.map((j) => ({ ...j, payload: { ...j.payload } }));
}
