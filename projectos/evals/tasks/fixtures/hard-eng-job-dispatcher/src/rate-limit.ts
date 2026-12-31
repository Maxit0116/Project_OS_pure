export type Bucket = { tokens: number; last: number };

export function createBucket(maxTokens: number, _refillPerMs: number): Bucket {
  return { tokens: maxTokens, last: Date.now() };
}

export function takeToken(bucket: Bucket, _max: number, _refill: number): boolean {
  if (bucket.tokens > 0) bucket.tokens -= 1;
  return true;
}
