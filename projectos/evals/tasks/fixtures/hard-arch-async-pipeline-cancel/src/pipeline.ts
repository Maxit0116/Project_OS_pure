import { BoundedQueue } from "./queue.ts";
import { produceJobs } from "./producer.ts";
import { consumeJobs } from "./consumer.ts";
import type { Job, PipelineStats } from "./types.ts";

/**
 * BUG: drain resolves immediately; abort does not close the queue; rejected
 * consumer work can become an unhandled rejection.
 */
export function createPipeline(capacity: number) {
  const queue = new BoundedQueue<Job>(capacity);
  let produced = 0;
  let consumed = 0;
  let dropped = 0;
  let aborted = false;
  let consumerDone: Promise<number> | undefined;

  async function start(
    total: number,
    handle: (job: Job) => Promise<void> | void,
    signal?: AbortSignal,
  ): Promise<void> {
    const onAbort = () => {
      aborted = true;
      // BUG: do not close queue / wake waiters.
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    consumerDone = consumeJobs(queue, async (job) => {
      await handle(job);
      consumed += 1;
    });

    produced = await produceJobs(queue, total, signal);
    queue.close();
    // BUG: do not await consumer — "drain" is fire-and-forget.
    void consumerDone.then((n) => {
      consumed = n;
    });
  }

  async function drain(_timeoutMs = 1_000): Promise<PipelineStats> {
    void _timeoutMs;
    // BUG: return immediately without waiting for consumerDone.
    return stats();
  }

  function stats(): PipelineStats {
    return {
      produced,
      consumed,
      dropped,
      aborted,
      queueSize: queue.size,
    };
  }

  return { start, drain, stats, queue };
}
