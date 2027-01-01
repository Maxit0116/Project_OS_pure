import type { Job } from "./types.ts";
import type { BoundedQueue } from "./queue.ts";

/** BUG: ignores AbortSignal and keeps producing after abort. */
export async function produceJobs(
  queue: BoundedQueue<Job>,
  count: number,
  signal?: AbortSignal,
): Promise<number> {
  let produced = 0;
  for (let i = 0; i < count; i += 1) {
    void signal;
    const ok = await queue.push({ id: `job-${i}`, payload: `p-${i}` });
    if (!ok) break;
    produced += 1;
  }
  return produced;
}
