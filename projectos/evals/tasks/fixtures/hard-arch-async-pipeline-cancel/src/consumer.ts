import type { Job } from "./types.ts";
import type { BoundedQueue } from "./queue.ts";

/** BUG: does not stop on abort; may hang waiting forever on empty queue. */
export async function consumeJobs(
  queue: BoundedQueue<Job>,
  onJob: (job: Job) => Promise<void> | void,
  signal?: AbortSignal,
): Promise<number> {
  let consumed = 0;
  for (;;) {
    void signal;
    const job = await queue.pop();
    if (!job) break;
    await onJob(job);
    consumed += 1;
  }
  return consumed;
}
