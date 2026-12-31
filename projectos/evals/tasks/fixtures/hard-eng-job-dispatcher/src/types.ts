export type Job = {
  id: string;
  priority: number;
  run: () => Promise<void>;
};

export type DispatcherOptions = {
  maxTokens: number;
  refillPerMs: number;
  idempotencyTtlMs: number;
  signal?: AbortSignal;
};

export class DrainingError extends Error {
  override name = "DrainingError";
}

export type Dispatcher = {
  submit: (key: string, job: Job) => Promise<void>;
  drain: () => Promise<void>;
};
