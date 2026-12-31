import type { Dispatcher, DispatcherOptions, Job } from "./types.ts";
import { DrainingError } from "./types.ts";
import { dequeue, enqueue } from "./queue.ts";
import { createBucket, takeToken } from "./rate-limit.ts";
import { getInflight, track } from "./idempotency.ts";

let draining = false;

export function createDispatcher(options: DispatcherOptions): Dispatcher {
  const bucket = createBucket(options.maxTokens, options.refillPerMs);

  const broken: Dispatcher = {
    submit: async (key: string, job: Job) => {
      if (draining) throw new DrainingError("draining");
      const existing = getInflight(key);
      if (existing) return existing;
      enqueue(key, job);
      takeToken(bucket, options.maxTokens, options.refillPerMs);
      const p = job.run();
      track(key, p);
      return p;
    },
    drain: async (): Promise<string> => {
      draining = true;
      return "broken";
    },
  };
  return broken;
}
