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

export function createRetryQueue<T = unknown>(
  store: QueueStore<T>,
  options: RetryQueueOptions,
): RetryQueue<T> {
  /** Serialize enqueues so idempotency check-then-act is race-free. */
  let enqueueGate: Promise<void> = Promise.resolve();

  return {
    async enqueue(input) {
      let release!: () => void;
      const wait = new Promise<void>((r) => {
        release = r;
      });
      const prev = enqueueGate;
      enqueueGate = wait;
      await prev;
      try {
        const existing = store.findByIdempotency(input.idempotencyKey);
        if (existing) return existing;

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
      } finally {
        release();
      }
    },

    async run(handler) {
      for (const job of store.allJobs()) {
        if (job.status === "succeeded" || job.status === "dead") continue;
        let current: Job<T> = { ...job, status: "running" };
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
            if (current.attempts >= options.maxAttempts) {
              current = { ...current, status: "dead" };
              store.saveJob(current);
              store.pushDead({
                job: current,
                reason: err instanceof Error ? err.message : String(err),
                failedAt: options.clock.now(),
              });
            } else {
              await waitBackoff(
                current.attempts,
                options.baseDelayMs,
                options.jitterRatio,
                options.clock,
              );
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
