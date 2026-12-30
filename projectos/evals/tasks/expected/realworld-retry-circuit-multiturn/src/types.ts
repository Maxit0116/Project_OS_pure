export type HttpResponse = {
  status: number;
  body: string;
  headers: Record<string, string>;
};

export type FetchLike = (
  url: string,
  init?: { method?: string; headers?: Record<string, string> },
) => Promise<HttpResponse>;

export type RetryClientOptions = {
  fetch: FetchLike;
  maxRetries: number;
  baseDelayMs: number;
  jitter: "full" | "none";
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
};

export type CircuitBreakerOptions = {
  failureThreshold: number;
  coolDownMs: number;
  now?: () => number;
};

export type HttpClient = {
  request: FetchLike;
};