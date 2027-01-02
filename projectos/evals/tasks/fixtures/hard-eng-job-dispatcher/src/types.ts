export interface DispatcherOptions {
  concurrency: number;
  rate: number;
  perMs: number;
  ttlMs: number;
}

export interface SubmitOptions {
  priority?: number;
  key?: string;
  signal?: AbortSignal;
}

export type JobFn<T> = (signal: AbortSignal) => Promise<T>;
