import type { Job } from "./types.ts";
import type { BoundedQueue } from "./queue.ts";

export async function consumeJobs(
  queue: BoundedQueue<Job>,
  onJob: (job: Job) => Promise<void> | void,
  signal?: AbortSignal,
): Promise<number> {
  let consumed = 0;
  for (;;) {
    if (signal?.aborted) break;
    const job = await queue.pop(signal);
    if (!job) break;
    if (signal?.aborted) break;
    await onJob(job);
    consumed += 1;
  }
  return consumed;
}
