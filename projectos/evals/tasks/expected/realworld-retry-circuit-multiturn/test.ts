import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRetryClient, withCircuitBreaker } from "./src/index.ts";
import type { HttpClient } from "./src/index.ts";

const URL = "https://api.example.test/resource";

describe("retry client (turn 1)", () => {
  it("honors Retry-After on 429", async () => {
    const sleeps: number[] = [];
    let calls = 0;
    const fetch = async () => {
      calls += 1;
      if (calls === 1) {
        return { status: 429, body: "rate", headers: { "retry-after": "2" } };
      }
      return { status: 200, body: "ok", headers: {} };
    };
    const client = createRetryClient({
      fetch,
      maxRetries: 3,
      baseDelayMs: 10,
      jitter: "none",
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    const res = await client.request(URL);
    assert.equal(res.status, 200);
    assert.equal(calls, 2);
    assert.equal(sleeps[0], 2000);
  });

  it("uses exponential backoff when Retry-After is absent", async () => {
    const sleeps: number[] = [];
    let calls = 0;
    const fetch = async () => {
      calls += 1;
      if (calls < 3) return { status: 503, body: "busy", headers: {} };
      return { status: 200, body: "ok", headers: {} };
    };
    const client = createRetryClient({
      fetch,
      maxRetries: 3,
      baseDelayMs: 100,
      jitter: "none",
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    await client.request(URL);
    assert.deepEqual(sleeps.slice(0, 2), [100, 200]);
  });

  it("applies full jitter with injectable random", async () => {
    const sleeps: number[] = [];
    let calls = 0;
    const fetch = async () => {
      calls += 1;
      return calls === 1
        ? { status: 429, body: "rate", headers: {} }
        : { status: 200, body: "ok", headers: {} };
    };
    const client = createRetryClient({
      fetch,
      maxRetries: 2,
      baseDelayMs: 200,
      jitter: "full",
      random: () => 0.25,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    await client.request(URL);
    assert.equal(sleeps[0], 50);
  });

  it("stops after maxRetries and returns the last response", async () => {
    let calls = 0;
    const fetch = async () => {
      calls += 1;
      return { status: 429, body: `try-${calls}`, headers: {} };
    };
    const client = createRetryClient({
      fetch,
      maxRetries: 2,
      baseDelayMs: 1,
      jitter: "none",
      sleep: async () => {},
    });
    const res = await client.request(URL);
    assert.equal(res.status, 429);
    assert.equal(calls, 3);
  });
});

describe("circuit breaker (turn 2)", () => {
  it("opens after consecutive failures and fails fast", async () => {
    let calls = 0;
    const inner: HttpClient = {
      request: async () => {
        calls += 1;
        return { status: 500, body: "err", headers: {} };
      },
    };
    const client = withCircuitBreaker(inner, {
      failureThreshold: 3,
      coolDownMs: 10_000,
      now: () => 0,
    });
    for (let i = 0; i < 3; i += 1) {
      await assert.rejects(() => client.request(URL), /upstream 500/);
    }
    await assert.rejects(() => client.request(URL), /circuit open/);
    assert.equal(calls, 3);
  });

  it("allows a half-open probe after cooldown and closes on success", async () => {
    let calls = 0;
    let now = 0;
    const inner: HttpClient = {
      request: async () => {
        calls += 1;
        if (calls <= 2) return { status: 500, body: "err", headers: {} };
        return { status: 200, body: "ok", headers: {} };
      },
    };
    const client = withCircuitBreaker(inner, {
      failureThreshold: 2,
      coolDownMs: 100,
      now: () => now,
    });
    await assert.rejects(() => client.request(URL), /upstream 500/);
    await assert.rejects(() => client.request(URL), /upstream 500/);
    await assert.rejects(() => client.request(URL), /circuit open/);
    now = 100;
    const ok = await client.request(URL);
    assert.equal(ok.status, 200);
    const again = await client.request(URL);
    assert.equal(again.status, 200);
    assert.equal(calls, 4);
  });
});