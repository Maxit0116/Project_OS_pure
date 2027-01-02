import { waitBackoff } from "./backoff.ts";
import type { QueueStore } from "./store.ts";
import type {
  IdempotencyKey,
  Job,
  JobId,
  RetryQueueOptions,
} from "./types.ts";

export type EnqueueInput<T> = {
  idempotencyKey: IdempotencyKey;
  payload: T;
};

export type RetryQueue<T = unknown> = {
  enqueue(input: EnqueueInput<T>): Promise<Job<T>>;
  run(handler: (job: Job<T>) => Promise<void>): Promise<void>;
  snapshot(): string;
  restore(raw: string): void;
  listDead(): ReturnType<QueueStore<T>["listDead"]>;
};

let seq = 0;

/**
 * BUGS:
 * - concurrent enqueue with the same idempotency key both create jobs (race)
 * - no dedupe via store.findByIdempotency
 * - DLQ persistence lost across snapshot/restore
 */
export function createRetryQueue<T = unknown>(
  store: QueueStore<T>,
  options: RetryQueueOptions,
): RetryQueue<T> {
  return {
    async enqueue(input) {
      // BUG: check-then-act without mutual exclusion
      const existing = store.findByIdempotency(input.idempotencyKey);
      if (existing) return existing;

      await Promise.resolve(); // yield — widens the race window

      seq += 1;
      const id: JobId = `job-${seq}`;
      const job: Job<T> = {
        id,
        idempotencyKey: input.idempotencyKey,
        payload: input.payload,
        attempts: 0,
        status: "pending",
      };
      store.saveJob(job);
      return job;
    },

    async run(handler) {
      for (const job of store.allJobs()) {
        if (job.status === "succeeded" || job.status === "dead") continue;
        let current = { ...job, status: "running" as const };
        store.saveJob(current);

        while (current.attempts < options.maxAttempts) {
          current = { ...current, attempts: current.attempts + 1 };
          store.saveJob(current);
          try {
            await handler(current);
            current = { ...current, status: "succeeded" };
            store.saveJob(current);
            break;
          } catch (err) {
            await waitBackoff(
              current.attempts,
              options.baseDelayMs,
              options.jitterRatio,
              options.clock,
            );
            if (current.attempts >= options.maxAttempts) {
              current = { ...current, status: "dead" };
              store.saveJob(current);
              store.pushDead({
                job: current,
                reason: err instanceof Error ? err.message : String(err),
                failedAt: options.clock.now(),
              });
            }
          }
        }
      }
    },

    snapshot() {
      return store.persist();
    },
    restore(raw) {
      store.load(raw);
    },
    listDead() {
      return store.listDead();
    },
  };
}
