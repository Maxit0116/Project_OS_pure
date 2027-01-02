export class RateLimiter {
  readonly capacity = 10;
  readonly refillEveryMs = 100;
  readonly refillAmount = 1;
  #buckets = new Map<string, { tokens: number; updatedAt: number }>();
  #now: () => number;

  constructor(now: () => number = () => Date.now()) {
    this.#now = now;
  }

  allow(key: string, cost = 1): boolean {
    const t = this.#now();
    let b = this.#buckets.get(key);
    if (!b) {
      b = { tokens: this.capacity, updatedAt: t };
      this.#buckets.set(key, b);
    }
    const elapsed = Math.max(0, t - b.updatedAt);
    const steps = Math.floor(elapsed / this.refillEveryMs);
    if (steps > 0) {
      b.tokens = Math.min(this.capacity, b.tokens + steps * this.refillAmount);
      b.updatedAt += steps * this.refillEveryMs;
    }
    if (b.tokens < cost) return false;
    b.tokens -= cost;
    return true;
  }
}
