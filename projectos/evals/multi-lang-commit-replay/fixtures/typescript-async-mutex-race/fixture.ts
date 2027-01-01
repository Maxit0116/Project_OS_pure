import type { CommitReplayFixtureDefinition } from "../../types.js";

/**
 * Multi-file TS bug: async mutex releases before the critical section finishes
 * (fire-and-forget unlock) and the shared counter increments without awaiting
 * the lock — classic concurrency race under interleaved awaits.
 */
const TSCONFIG = `${JSON.stringify(
  {
    compilerOptions: {
      target: "ES2022",
      module: "ESNext",
      moduleResolution: "bundler",
      strict: true,
      noEmit: true,
      skipLibCheck: true,
      allowImportingTsExtensions: true,
      lib: ["ES2022"],
    },
    include: ["src/**/*.ts"],
  },
  null,
  2,
)}\n`;

const parentFiles: Record<string, string> = {
  "package.json": `${JSON.stringify(
    {
      name: "async-mutex-race",
      private: true,
      type: "module",
    },
    null,
    2,
  )}\n`,
  // Present for both Baseline + Candidate DiffVerifier fairness — do not edit.
  "tsconfig.json": TSCONFIG,
  "src/mutex.ts": `export type Unlock = () => void;

/**
 * Tiny async mutex. Only one holder may enter the critical section at a time.
 */
export class AsyncMutex {
  #locked = false;
  #waiters: Array<() => void> = [];

  async lock(): Promise<Unlock> {
    if (!this.#locked) {
      this.#locked = true;
      // BUG: unlocks immediately via microtask instead of returning a held unlock.
      queueMicrotask(() => {
        this.#locked = false;
        const next = this.#waiters.shift();
        if (next) next();
      });
      return () => {
        /* no-op — lock already released */
      };
    }
    await new Promise<void>((resolve) => {
      this.#waiters.push(resolve);
    });
    this.#locked = true;
    return () => {
      this.#locked = false;
      const next = this.#waiters.shift();
      if (next) next();
    };
  }
}
`,
  "src/counter.ts": `import { AsyncMutex } from "./mutex.ts";

export class SafeCounter {
  #value = 0;
  readonly #mutex = new AsyncMutex();

  get value(): number {
    return this.#value;
  }

  async increment(): Promise<number> {
    // BUG: does not await the lock / unlock bracketing the mutate.
    void this.#mutex.lock();
    const next = this.#value + 1;
    await Promise.resolve();
    this.#value = next;
    return this.#value;
  }
}
`,
  "src/index.ts": `export { AsyncMutex, type Unlock } from "./mutex.ts";
export { SafeCounter } from "./counter.ts";
`,
};

const fixFiles: Record<string, string> = {
  ...parentFiles,
  "src/mutex.ts": `export type Unlock = () => void;

/**
 * Tiny async mutex. Only one holder may enter the critical section at a time.
 */
export class AsyncMutex {
  #locked = false;
  #waiters: Array<() => void> = [];

  async lock(): Promise<Unlock> {
    if (this.#locked) {
      await new Promise<void>((resolve) => {
        this.#waiters.push(resolve);
      });
    }
    this.#locked = true;
    return () => {
      this.#locked = false;
      const next = this.#waiters.shift();
      if (next) next();
    };
  }
}
`,
  "src/counter.ts": `import { AsyncMutex } from "./mutex.ts";

export class SafeCounter {
  #value = 0;
  readonly #mutex = new AsyncMutex();

  get value(): number {
    return this.#value;
  }

  async increment(): Promise<number> {
    const unlock = await this.#mutex.lock();
    try {
      const next = this.#value + 1;
      await Promise.resolve();
      this.#value = next;
      return this.#value;
    } finally {
      unlock();
    }
  }
}
`,
  "test/verify.ts": `import assert from "node:assert/strict";
import test from "node:test";
import { SafeCounter } from "../src/counter.ts";

test("concurrent increments do not lose updates", async () => {
  const counter = new SafeCounter();
  const n = 40;
  await Promise.all(Array.from({ length: n }, () => counter.increment()));
  assert.equal(counter.value, n);
});

test("serialized increments remain monotonic", async () => {
  const counter = new SafeCounter();
  const seen: number[] = [];
  for (let i = 0; i < 8; i += 1) {
    seen.push(await counter.increment());
  }
  assert.deepEqual(seen, [1, 2, 3, 4, 5, 6, 7, 8]);
});
`,
};

export const typescriptAsyncMutexRaceFixture: CommitReplayFixtureDefinition = {
  id: "typescript-async-mutex-race",
  name: "TypeScript async mutex / counter race",
  language: "typescript",
  prompt:
    "A shared counter loses updates under concurrent async increments. The mutex must actually hold exclusion until unlock, and increments must await the lock around the read-modify-write. Fix the concurrency in src/ so verification passes. The workspace already has a valid package.json and tsconfig.json — leave both untouched; verification uses node --experimental-strip-types (no npm install / package edits).",
  requiredBinaries: ["node"],
  verify: {
    command: "node",
    args: ["--experimental-strip-types", "--test", "test/verify.ts"],
    timeoutMs: 30_000,
  },
  testPathGlobs: ["test/**"],
  mustNotTouchPaths: ["package.json", "tsconfig.json"],
  parentFiles,
  fixFiles,
};
