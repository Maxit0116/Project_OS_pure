import type { Dispatcher, DispatcherOptions, Job } from "./types.ts";
import { DrainingError } from "./types.ts";
import { dequeue, enqueue, queueSize } from "./queue.ts";
import { acquireToken, createBucket } from "./rate-limit.ts";
import { getCoalesced, track } from "./idempotency.ts";

export function createDispatcher(options: DispatcherOptions): Dispatcher {
  const bucket = createBucket(options.maxTokens, options.refillPerMs);
  let draining = false;
  let inFlight = 0;
  let pumping = false;
  let pumpScheduled = false;
  let drainResolve: (() => void) | undefined;

  const schedulePump = (): void => {
    if (pumpScheduled) return;
    pumpScheduled = true;
    queueMicrotask(() => {
      pumpScheduled = false;
      pump();
    });
  };

  const finishDrainIfIdle = (): void => {
    if (draining && inFlight === 0 && queueSize() === 0) {
      drainResolve?.();
      drainResolve = undefined;
    }
  };

  const pump = (): void => {
    if (pumping) return;
    pumping = true;
    void (async () => {
      try {
        while (queueSize() > 0 || inFlight > 0) {
          const entry = dequeue();
          if (!entry) {
            if (inFlight === 0) {
              await new Promise((r) => setTimeout(r, 1));
              if (queueSize() === 0 && inFlight === 0) break;
            } else {
              await new Promise((r) => setTimeout(r, 1));
            }
            continue;
          }
          await acquireToken(bucket, options.maxTokens, options.refillPerMs);
          inFlight += 1;
          try {
            await entry.job.run();
            entry.resolve();
          } catch (err) {
            entry.reject(err);
          } finally {
            inFlight -= 1;
            finishDrainIfIdle();
          }
        }
      } finally {
        pumping = false;
        finishDrainIfIdle();
        if (queueSize() > 0 && !options.signal?.aborted) pump();
      }
    })();
  };

  return {
    submit(key: string, job: Job): Promise<void> {
      if (draining) return Promise.reject(new DrainingError("draining"));
      if (options.signal?.aborted) {
        return Promise.reject(
          options.signal.reason ?? new DOMException("Aborted", "AbortError"),
        );
      }
      const coalesced = getCoalesced(key, options.idempotencyTtlMs);
      if (coalesced) return coalesced;

      const p = new Promise<void>((resolve, reject) => {
        enqueue({ key, job, resolve, reject });
      });
      track(key, p, options.idempotencyTtlMs);
      schedulePump();
      return p;
    },
    drain(): Promise<void> {
      draining = true;
      if (inFlight === 0 && queueSize() === 0) return Promise.resolve();
      return new Promise((resolve) => {
        drainResolve = resolve;
        schedulePump();
      });
    },
  };
}