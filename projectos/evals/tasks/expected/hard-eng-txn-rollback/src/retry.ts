export async function withRetry<T extends { ok: boolean }>(
  fn: () => Promise<T>,
  attempts: number,
): Promise<T> {
  let last: T | undefined;
  for (let i = 0; i < attempts; i++) {
    const result = await fn();
    last = result;
    if (result.ok) return result;
  }
  return last!;
}
