import type { Job } from "./types.ts";
import type { BoundedQueue } from "./queue.ts";

export async function produceJobs(
  queue: BoundedQueue<Job>,
  count: number,
  signal?: AbortSignal,
): Promise<number> {
  let produced = 0;
  for (let i = 0; i < count; i += 1) {
    if (signal?.aborted) break;
    const ok = await queue.push(
      { id: `job-${i}`, payload: `p-${i}` },
      signal,
    );
    if (!ok) break;
    produced += 1;
  }
  return produced;
}
