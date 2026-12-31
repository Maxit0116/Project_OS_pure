export function createTokenBucket(rate: number, perMs: number) {
  let tokens = rate;
  let windowStart = Date.now();
  return {
    async take(): Promise<void> {
      for (;;) {
        const now = Date.now();
        if (now - windowStart >= perMs) {
          tokens = rate;
          windowStart = now;
        }
        if (tokens > 0) {
          tokens -= 1;
          return;
        }
        await new Promise<void>((r) => setTimeout(r, Math.max(1, perMs - (now - windowStart))));
      }
    },
  };
}
