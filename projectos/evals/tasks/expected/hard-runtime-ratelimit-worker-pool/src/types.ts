export type PoolOptions = {
  concurrency: number;
  /** Max starts per rolling windowMs. */
  rateLimit: number;
  windowMs: number;
};

export type SubmitOptions = {
  signal?: AbortSignal;
  priority?: number;
};
