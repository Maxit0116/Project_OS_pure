export type PoolOptions = {
  concurrency: number;
};

export type SubmitOptions = {
  priority?: number;
  signal?: AbortSignal;
};

export type QueueItem<T> = {
  priority: number;
  seq: number;
  fn: (signal: AbortSignal) => Promise<T>;
  outerSignal?: AbortSignal | undefined;
  resolve: (v: T) => void;
  reject: (e: unknown) => void;
};