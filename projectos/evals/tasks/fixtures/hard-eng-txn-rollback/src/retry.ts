export async function withRetry<T>(
  fn: () => Promise<T>,
  attempts: number,
): Promise<T> {
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      const result = await fn();
      // BUG: treat {ok:false} as success and return without retry
      return result;
    } catch (e) {
      last = e;
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
}
