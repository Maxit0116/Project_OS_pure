export type Bucket = { tokens: number; last: number };

export function createBucket(maxTokens: number, _refillPerMs: number): Bucket {
  return { tokens: maxTokens, last: Date.now() };
}

function refill(bucket: Bucket, maxTokens: number, refillPerMs: number): void {
  const now = Date.now();
  const delta = now - bucket.last;
  if (delta <= 0) return;
  bucket.tokens = Math.min(maxTokens, bucket.tokens + delta * refillPerMs);
  bucket.last = now;
}

export async function acquireToken(
  bucket: Bucket,
  maxTokens: number,
  refillPerMs: number,
): Promise<void> {
  for (;;) {
    refill(bucket, maxTokens, refillPerMs);
    if (bucket.tokens >= 1) {
      bucket.tokens -= 1;
      return;
    }
    const need = 1 - bucket.tokens;
    const waitMs = Math.ceil(need / refillPerMs);
    await new Promise((r) => setTimeout(r, Math.max(1, waitMs)));
  }
}
