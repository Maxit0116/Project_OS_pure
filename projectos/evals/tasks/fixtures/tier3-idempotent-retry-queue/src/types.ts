export type JobId = string;
export type IdempotencyKey = string;

export type JobStatus = "pending" | "running" | "succeeded" | "dead";

export type Job<T = unknown> = {
  id: JobId;
  idempotencyKey: IdempotencyKey;
  payload: T;
  attempts: number;
  status: JobStatus;
};

export type DeadLetter<T = unknown> = {
  job: Job<T>;
  reason: string;
  failedAt: number;
};

export type BackoffClock = {
  /** Deterministic "now" in ms. */
  now(): number;
  /** Schedule a timer; tests inject a fake. */
  sleep(ms: number): Promise<void>;
  /** Deterministic unit jitter in [0, 1). */
  random(): number;
};

export type RetryQueueOptions = {
  maxAttempts: number;
  baseDelayMs: number;
  jitterRatio: number;
  clock: BackoffClock;
};
