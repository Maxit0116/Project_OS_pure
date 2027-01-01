import { BoundedQueue } from "./queue.ts";
import { produceJobs } from "./producer.ts";
import { consumeJobs } from "./consumer.ts";
import type { Job, PipelineStats } from "./types.ts";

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
      queue.close();
    };
    if (signal?.aborted) onAbort();
    else signal?.addEventListener("abort", onAbort, { once: true });

    consumerDone = consumeJobs(
      queue,
      async (job) => {
        await handle(job);
      },
      signal,
    ).then((n) => {
      consumed = n;
      return n;
    });

    try {
      produced = await produceJobs(queue, total, signal);
    } finally {
      queue.close();
    }
  }

  async function drain(timeoutMs = 1_000): Promise<PipelineStats> {
    if (!consumerDone) return stats();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        consumerDone,
        new Promise<void>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error("drain timeout")),
            timeoutMs,
          );
        }),
      ]);
    } catch {
      queue.close();
    } finally {
      if (timer) clearTimeout(timer);
      // Drop anything left after abort/timeout so shutdown is clean.
      dropped += queue.clear();
    }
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
