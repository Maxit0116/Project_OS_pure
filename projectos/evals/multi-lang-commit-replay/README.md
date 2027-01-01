# Multi-Language Commit-Replay Eval Harness (X2-D / X4-B)

Offline-runnable benchmark that replays **real multi-file bugfix commits** across
TypeScript, Python, Go, and Rust.

## How replay works

Each fixture is a deterministic two-commit mini-repo:

1. **Parent commit** — buggy production sources (tests may be absent).
2. **Fix commit** — corrected sources **plus** verification tests.

The runner materializes the fix history, then builds a **replay workspace**:

- production / non-test files come from the **parent**
- verification tests come from the **fix** commit

That yields a failing baseline. An agent is scored by whether it can restore a
green verify command without touching forbidden paths.

## Fixtures (8)

| ID | Language | Bug theme | Verify |
| --- | --- | --- | --- |
| `typescript-invoice-total` | TypeScript | discount/tax order + bogus line-tax padding | `node --experimental-strip-types --test` |
| `typescript-async-mutex-race` | TypeScript | async mutex / concurrent counter race | `node --experimental-strip-types --test` |
| `python-rate-limiter` | Python | sliding-window purge + admit-at-limit | `python3 -m unittest` |
| `python-state-machine` | Python | illegal state-machine transitions | `python3 -m unittest` |
| `go-token-bucket` | Go | truncated refill + take-before-check leak | `go test` |
| `go-json-escape-parser` | Go | string escape + trailing-junk parser edge | `go test` |
| `rust-checksum` | Rust | endian fold + double length prefix | `cargo test` |
| `rust-ttl-cache` | Rust | TTL refresh / invalidate_all stale hits | `cargo test` |

If `python3`, `go`, or `cargo` is missing on the host, that fixture is
**skipped** (not failed). Node is required for the TypeScript fixtures and for
the harness itself.

## Quick start

```ts
import {
  createGoldPatchRunner,
  createNoopRunner,
  runCommitReplaySuite,
} from "./index.js";

// Baseline: noop should fail every available fixture.
await runCommitReplaySuite({ runner: createNoopRunner() });

// Oracle: gold overlay should pass every available fixture.
await runCommitReplaySuite({ runner: createGoldPatchRunner() });
```

### Live eval CLI (X3-B / X4-B)

```bash
npx tsx evals/cli.ts --suite multi-lang-commit-replay --runner mock
npx tsx evals/cli.ts --suite multi-lang-commit-replay --runner deepseek
npx tsx evals/cli.ts --suite multi-lang-commit-replay --runner deepseek-baseline
npx tsx evals/cli.ts --ab-compare --suite multi-lang-commit-replay
npx tsx evals/cli.ts --suite multi-lang-commit-replay --runner deepseek --escalate-on-fail
npx tsx evals/cli.ts --offline-verify
```

`--escalate-on-fail` (default **OFF**) invokes
`runFailureEscalationPipeline` only when primary verification fails, and
records `escalated` / `escalationRecovered` telemetry. Leave it off for
standard Pass@1 A/B compares.

Live runners forward `inputTokens`, `outputTokens`, `totalTokens`,
`cacheReadTokens`, `turns`, and `x2Adoption` into the eval report / A/B
scorecard.

Prompts are intentionally blind (no file paths / line numbers).

## Layout

```
multi-lang-commit-replay/
  types.ts
  runner.ts
  index.ts
  README.md
  fixtures/
    index.ts
    typescript-invoice-total/fixture.ts
    typescript-async-mutex-race/fixture.ts
    python-rate-limiter/fixture.ts
    python-state-machine/fixture.ts
    go-token-bucket/fixture.ts
    go-json-escape-parser/fixture.ts
    rust-checksum/fixture.ts
    rust-ttl-cache/fixture.ts
  __tests__/
    commit-replay.test.ts
```
