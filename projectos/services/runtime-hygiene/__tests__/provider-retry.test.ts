import { describe, expect, it, vi } from "vitest";

import {
  ProviderHttpError,
  ProviderRetryAbortedError,
  isTransientProviderError,
  parseRetryAfterMs,
  withProviderRetry,
} from "../provider-retry.js";

describe("ProviderRetry", () => {
  it("parses Retry-After delta-seconds and HTTP-date", () => {
    expect(parseRetryAfterMs("2")).toBe(2000);
    expect(parseRetryAfterMs("1.5", { maxMs: 10_000 })).toBe(1500);

    const now = Date.parse("Wed, 21 Oct 2015 07:28:00 GMT");
    const header = "Wed, 21 Oct 2015 07:28:05 GMT";
    expect(parseRetryAfterMs(header, { now })).toBe(5000);
    expect(parseRetryAfterMs(header, { now, maxMs: 1000 })).toBe(1000);
    expect(parseRetryAfterMs("not-a-date")).toBeNull();
  });

  it("retries transient statuses and system codes with backoff + jitter", async () => {
    const sleeps: number[] = [];
    let attempts = 0;
    const result = await withProviderRetry(
      async () => {
        attempts += 1;
        if (attempts < 3) {
          throw Object.assign(new Error("reset"), { code: "ECONNRESET" });
        }
        return "ok";
      },
      {
        maxAttempts: 4,
        baseDelayMs: 100,
        maxDelayMs: 10_000,
        jitterRatio: 0,
        random: () => 0.5,
        sleep: async (ms) => {
          sleeps.push(ms);
        },
      },
    );

    expect(result).toBe("ok");
    expect(attempts).toBe(3);
    expect(sleeps).toEqual([100, 200]);
  });

  it("honors Retry-After on 429 before exponential backoff", async () => {
    const sleeps: number[] = [];
    let attempts = 0;
    await withProviderRetry(
      async () => {
        attempts += 1;
        if (attempts === 1) {
          throw new ProviderHttpError(429, "slow down", {
            "Retry-After": "3",
          });
        }
        return true;
      },
      {
        maxAttempts: 3,
        baseDelayMs: 100,
        jitterRatio: 0,
        now: () => 0,
        sleep: async (ms) => {
          sleeps.push(ms);
        },
      },
    );
    expect(sleeps).toEqual([3000]);
  });

  it("fails fast on 400/401/402/403/404 without retrying", async () => {
    for (const status of [400, 401, 402, 403, 404]) {
      let attempts = 0;
      await expect(
        withProviderRetry(
          async () => {
            attempts += 1;
            throw new ProviderHttpError(status);
          },
          {
            maxAttempts: 5,
            sleep: async () => {
              throw new Error("should not sleep");
            },
          },
        ),
      ).rejects.toMatchObject({ status });
      expect(attempts).toBe(1);
    }
  });

  it("classifies retryable vs non-retryable errors", () => {
    expect(isTransientProviderError(new ProviderHttpError(503))).toBe(true);
    expect(isTransientProviderError(new ProviderHttpError(529))).toBe(true);
    expect(isTransientProviderError(new ProviderHttpError(401))).toBe(false);
    expect(
      isTransientProviderError(Object.assign(new Error("x"), { code: "ETIMEDOUT" })),
    ).toBe(true);
    expect(
      isTransientProviderError(Object.assign(new Error("x"), { code: "EPIPE" })),
    ).toBe(true);
  });

  it("aborts while waiting when signal fires", async () => {
    const controller = new AbortController();
    const promise = withProviderRetry(
      async () => {
        throw new ProviderHttpError(503);
      },
      {
        maxAttempts: 5,
        baseDelayMs: 50,
        jitterRatio: 0,
        signal: controller.signal,
        sleep: async (_ms, signal) => {
          controller.abort();
          if (signal?.aborted) throw new ProviderRetryAbortedError();
        },
      },
    );
    await expect(promise).rejects.toBeInstanceOf(ProviderRetryAbortedError);
  });

  it("stops after maxAttempts for persistent transients", async () => {
    const sleep = vi.fn(async () => undefined);
    let attempts = 0;
    await expect(
      withProviderRetry(
        async () => {
          attempts += 1;
          throw new ProviderHttpError(502);
        },
        { maxAttempts: 3, baseDelayMs: 1, jitterRatio: 0, sleep },
      ),
    ).rejects.toMatchObject({ status: 502 });
    expect(attempts).toBe(3);
    expect(sleep).toHaveBeenCalledTimes(2);
  });
});
