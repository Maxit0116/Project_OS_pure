# Agent Eval Benchmark Suite

Deterministic, offline Pass@1 benchmark for Project OS agent engines.

## What this is

- **22 core** isolated mini-repo tasks across **6** categories (bugfix, feature, refactor, self-heal, multi-turn, tool-use) — default CI suite.
- **3 endurance** multi-file coding tasks (AG-13) via `--suite endurance`.
- **16 realworld** multi-file TypeScript commit-replay tasks (V7-4 + V8-4) via `--suite realworld` — V12-1 grades behavioral only (`node --test` + `tsc --noEmit` + `minChangedPaths: 1`).
- **6 self-repo** Path C multi-file TypeScript tasks (V9-4) via `--suite self-repo`.
- **6 large-repo** Path C blind-discovery tasks on a ~40-file TypeScript monorepo (V10-1) via `--suite large-repo`.
- **6 real-repo-replay** Path C full-repo commit-replay tasks (V13-1) via `--suite real-repo-replay` — isolated snapshot of the live `projectos/` tree (hundreds of real TS sources; behavioral vitest + focused `tsc --noEmit`).
- **6 runtime-fullstack** Path C live HTTP/API Node server tasks (V14-3 / V16) via `--suite runtime-fullstack` — graded by booting `server.mjs` + `runRuntimeVerification` (ephemeral PORT, process-group cleanup; includes SSE + concurrent race bursts).
- **6 hard-engineering** V17 tier-2 multi-module TypeScript tasks plus one live HTTP drain task via `--suite hard-engineering` — contract migration, job dispatcher (SPEC-driven), txn rollback, indirect root-cause, event compaction, fullstack SSE + SIGTERM drain.
- **12 tier3-engineering** V24/V27/V29 tier-3 multi-module TypeScript tasks via `--suite tier3-engineering` — async DI/AbortSignal refactor, keyed-lock deadlock/timeout, event-sourcing snapshot migration, framed protocol backpressure, circular barrel refactor, idempotent retry queue, WAL crash recovery, SSE proxy backpressure/resume, transactional outbox idempotency, incremental DAG cache invalidation, streaming JSON framer backpressure, hierarchical RBAC policy conflicts.
- **8 hard-polyglot-and-spec-contract** X9-C tasks via `--suite hard-polyglot-and-spec-contract` — C/C++/Java polyglot + X8-D PHP/C#/Swift codegen contracts, plus hard SPEC deliverable / cursor-pagination / txn-idempotency / schema-compat tasks (live Path C benchmark 48→56).
- **`--offline-verify`** V27 zero-cost pre-flight (suite schema + fixture git + linux-bwrap isolation when available; 0 LLM calls).
- **5 stress** scenarios (AG-13) via `--suite stress`: 30+ step compaction endurance, checkpoint crash/resume, stuck-loop breaker, hung-subprocess watchdog, parallel worktree isolation + rollback.
- Pluggable `EvalAgentRunner` so legacy/mock, Path A (`AgentToolLoop`), and Path B (Claude Code / Codex) share the same fixtures and grader.
- Built-in runners: `mock` (oracle overlay), `tool-loop` (live Path A), `claude-code` / `codex` (live Path B), `acp` (Path C ACP), `grok-build` (V13-4 Grok Build Cloud Agents), `deepseek` (live OpenAI-compatible / DeepSeek), `deepseek-baseline` (V13-2 raw DeepSeek harness with Path C upgrades off).
- Deterministic grading via file assertions, touch/scope constraints, local commands, and tool-trajectory checks.
- **AG-14** trajectory failure-taxonomy classifier + Markdown/JSON regression gate (`--gate`, `--report-md`, `--report-json`).
- `--compare` scorecards via `compareReports(baseline, candidate)` for Pass@1 / Pass@k delta, regressions, turn/token/cost deltas, and gate checks.
- **V13-2** `--ab-compare` honest A/B scorecard (McNemar win/loss + Pass@1 / tokens / wall-clock deltas) for `deepseek-baseline` vs Path C `deepseek`.
- **V5-4** `select_impacted_tests` coding tool (import-graph + convention test selection) for fast edit-fix loops.

Scores are **offline only** — they never become user-task acceptance (same invariant as harness V-3 offline eval).

## Quick start

```bash
# From projectos/
npm run eval:mock
# or
npx tsx evals/cli.ts --suite core --out /tmp/projectos-eval-out

# Path A (AgentToolLoop oracle model — no LLM key required)
npx tsx evals/cli.ts --runner tool-loop --out /tmp/eval-a

# AG-13 endurance coding tasks
npm run eval:endurance
npx tsx evals/cli.ts --suite endurance --runner tool-loop

# V7-4 real-world multi-file TypeScript commit-replay suite
npm run eval:realworld
npx tsx evals/cli.ts --suite realworld --runner tool-loop

# V9-4 self-repo suite (harness / NDJSON / jail / diff / compaction patterns)
npm run eval:self-repo
npx tsx evals/cli.ts --suite self-repo --runner tool-loop

# V10-1 large-repo blind-discovery suite (~40-file monorepo; zero path hints)
npm run eval:large-repo
npx tsx evals/cli.ts --suite large-repo --runner tool-loop

# V13-1 full-repo commit-replay against a live projectos/ snapshot
npm run eval:real-repo-replay
npx tsx evals/cli.ts --suite real-repo-replay --runner tool-loop

# V14-3 live HTTP/API runtime full-stack verifier suite
npm run eval:runtime-fullstack
npx tsx evals/cli.ts --suite runtime-fullstack --runner mock

# V17 hard-engineering tier-2 suite
npm run eval:hard-engineering
npx tsx evals/cli.ts --suite hard-engineering --runner mock

# V24/V27 tier-3 hard multi-file suite
npx tsx evals/cli.ts --suite tier3-engineering --runner mock

# V27 zero-cost offline pre-flight (no LLM)
npx tsx evals/cli.ts --offline-verify
npx tsx evals/cli.ts --offline-verify --offline-verify-format markdown

# AG-13 stress harness (checkpoint / watchdog / worktree)
npm run eval:stress

# Everything (core + endurance + realworld + self-repo + large-repo + real-repo-replay + runtime-fullstack + stress)
npm run eval:all

# Path B (requires `claude` / `codex` on PATH)
npx tsx evals/cli.ts --runner claude-code --task bugfix-typo-constant
npx tsx evals/cli.ts --runner codex --task bugfix-typo-constant

# Live DeepSeek / OpenAI-compatible (requires DEEPSEEK_API_KEY; skips gracefully if unset)
export DEEPSEEK_API_KEY=…   # or --env-file ./path/to/.env.local (not checked in)
# --max-tokens = per-completion limit; --max-run-tokens = cumulative run budget (default 150000)
npx tsx evals/cli.ts --runner deepseek --suite core --concurrency 2 --max-tokens 2048
npx tsx evals/cli.ts --runner deepseek --max-tokens 4096 --max-run-tokens 200000
npx tsx evals/cli.ts --runner deepseek --model deepseek-chat --task bugfix-typo-constant

# V13-2 raw DeepSeek baseline (Path C upgrades off) + live A/B vs upgraded deepseek
# (--ab-compare works with core, realworld, large-repo, real-repo-replay, …)
npx tsx evals/cli.ts --runner deepseek-baseline --suite core
npx tsx evals/cli.ts --ab-compare --suite core --ab-out-md /tmp/ab.md --ab-out-json /tmp/ab.json
npx tsx evals/cli.ts --ab-compare --suite real-repo-replay --ab-baseline /tmp/base.json --ab-candidate /tmp/cand.json

# V13-4 Grok Build Cloud Agents (requires GROK_BUILD_API_KEY or CURSOR_API_KEY; never commit keys)
npx tsx evals/cli.ts --runner grok-build --suite core

# Compare mock vs Path A and fail CI on regressions
npx tsx evals/cli.ts --compare mock,tool-loop --gate --report-md --report-json --out /tmp/eval-cmp
```

## Suites

| `--suite` | Contents | Default CI |
|---|---|---|
| `core` | 22 coding tasks | **yes** (`eval:mock`) |
| `endurance` | 3 long-horizon multi-file coding tasks | no |
| `realworld` | 16 multi-file TypeScript commit-replay tasks (V7-4 + V8-4; V12-1 behavioral) | no |
| `self-repo` | 6 Project OS–pattern multi-file TypeScript tasks (V9-4) | no |
| `large-repo` | 6 blind-discovery tasks on a ~40-file monorepo (V10-1; V11-3 behavioral) | no |
| `real-repo-replay` | 6 full-repo tasks on a live `projectos/` snapshot (V13-1 behavioral) | no |
| `runtime-fullstack` | 6 live HTTP/API Node server tasks (V14-3 / V16) | no |
| `hard-engineering` | 6 tier-2 multi-module tasks (V17; unsaturated ceiling) | no |
| `tier3-engineering` | 12 tier-3 multi-module tasks (V24/V27/V29) | no |
| `hard-runtime-regressions` | 8 live runtime regressions (X7-B) | no |
| `hard-architecture-refactor` | 8 multi-module architecture/refactor tasks (X8-C) | no |
| `hard-polyglot-and-spec-contract` | 8 polyglot + spec-contract tasks (X9-C; 48→56) | no |
| `stress` | 5 deterministic V3/V4 module stress scenarios | no |
| `all` | core + endurance + realworld + self-repo + large-repo + real-repo-replay + runtime-fullstack + hard-engineering + tier3-engineering + stress | no |

## Runners

| `--runner` | Id | Engine |
|---|---|---|
| `mock` / `mock-reference` | `mock-reference` | Applies `expected/` overlays (CI harness) |
| `tool-loop` / `path-a-tool-loop` | `tool-loop` | Path A `runAgentToolLoop` (default oracle model) |
| `claude-code` / `path-b-claude-code` | `claude-code` | Path C Claude Code CLI runtime adapter |
| `codex` / `path-b-codex` | `codex` | Path C Codex CLI runtime adapter |
| `acp` / `path-c-acp` | `acp` | Path C ACP JSON-RPC runtime adapter |
| `grok-build` / `path-c-grok-build` | `grok-build` | V13-4 Grok Build Cloud Agents REST adapter |
| `deepseek` | `deepseek` | Live DeepSeek chat-completions tool loop (Path C upgrades on) |
| `openai-compatible` | `openai-compatible` | X11-D: any OpenAI-compatible baseUrl+model (same loop/report schema; distinct runner id) |
| `deepseek-baseline` | `deepseek-baseline` | V13-2 raw DeepSeek harness — same model/tools/grader, Path C upgrades off |

Live DeepSeek / OpenAI-compatible env (never commit keys):

| Variable | Default | Purpose |
|---|---|---|
| `DEEPSEEK_API_KEY` | _(required for `--runner deepseek`)_ | Bearer token; runner skips tasks if unset |
| `DEEPSEEK_BASE_URL` | `https://api.deepseek.com` | OpenAI-compatible base URL |
| `DEEPSEEK_MODEL` | `deepseek-chat` | Model id (override with `--model`) |
| `OPENAI_COMPAT_API_KEY` / `OPENAI_API_KEY` | _(fallback for `--runner openai-compatible`)_ | Prefer these over `DEEPSEEK_API_KEY` for custom endpoints |
| `OPENAI_COMPAT_BASE_URL` / `OPENAI_BASE_URL` | _(falls back to DeepSeek URL)_ | Custom OpenAI-compatible base URL |
| `OPENAI_COMPAT_MODEL` / `OPENAI_MODEL` | _(falls back to DeepSeek model)_ | Custom model id |

CLI provider overrides (X11-D): `--base-url URL`, `--api-key-env NAME` (env var **name** only — never a raw secret), `--model NAME`. A/B JSON/MD schemas and real token accounting stay identical across DeepSeek vs openai-compatible; X10-D `provider_quota_error` HTTP 402/401 fail-fast is preserved.

Grok Build env (never commit keys):

| Variable | Default | Purpose |
|---|---|---|
| `GROK_BUILD_API_KEY` | _(preferred)_ | Bearer token for Cloud Agents API |
| `CURSOR_API_KEY` | _(fallback)_ | Used only when `GROK_BUILD_API_KEY` is unset |
| `GROK_BUILD_API_URL` | `https://api.cursor.com` | Cloud Agents API base URL |
| `GROK_BUILD_MODEL` | `grok-build` | Optional model id (`--model` override) |

## Plug in an engine

```ts
import type { EvalAgentRunner } from "./evals/index.js";
import { CORE_EVAL_TASKS, runEvalSuite, writeReports } from "./evals/index.js";

const myRunner: EvalAgentRunner = {
  id: "path-a-tool-loop",
  async runTask(ctx) {
    // Operate only inside ctx.workspaceDir (isolated fixture copy).
    return {
      taskId: ctx.task.id,
      turns: 1,
      durationMs: 12,
      toolCalls: [{ name: "write_file", ok: true }],
      filesWritten: ["src/app.js"],
    };
  },
};

const { report } = await runEvalSuite({ runner: myRunner, tasks: CORE_EVAL_TASKS });
```

## Layout

```
evals/
  types.ts / runner.ts / grader.ts / report.ts / fixtures.ts / cli.ts / suites.ts
  classifier.ts       # AG-14 trajectory failure taxonomy
  gate.ts             # AG-14 configurable regression gate
  runners/            # Path A + Path B EvalAgentRunner implementations
  stress/             # AG-13 fault-injection / watchdog / worktree harness
  tasks/
    index.ts          # catalog (22 core + 3 endurance + 16 realworld)
    fixtures/<id>/    # starting mini-repos (no network)
    expected/<id>/    # oracle overlays for mock-reference + equals checks
```

## Failure taxonomy (V4 / AG-14)

`provider_quota_error` · `context_overflow` · `edit_mismatch` · `stuck_loop` · `test_regression` · `permission_denied` · `timeout_or_hang` · `incomplete_plan` · `unknown`

The classifier analyzes failed trajectories (tool errors, timeouts, patch mismatches, sandbox denials, unresolved tests, early stops) and emits:

- per-task primary + multi-bucket classification
- diagnostic excerpt + actionable fix hint
- suite-level failure-distribution summary

Live engine stopReasons are mapped explicitly: `token_budget` → `context_overflow`, `max_turns` / explore-only zero-edit → `incomplete_plan`. **X10-D:** `HTTP 402` / `Insufficient Balance` / `HTTP 401` / fatal quota → `provider_quota_error` (flagged `invalid_due_to_quota`, excluded from capability Pass@1; suite fail-fast aborts remaining tasks). `unknown` is reserved for genuinely unclassified errors (missing CLI / unset API key, opaque provider aborts).

## Real-LLM `maxTurns` budgets

Task `grading.maxTurns` is the live-runner turn ceiling (mock / oracle tool-loop still finish in 1–3 turns):

| Task shape | Typical `maxTurns` |
|---|---|
| Simple bugfix / tool-use | 8–10 |
| Feature / refactor / self-heal | 10–12 |
| Multi-file / multi-turn | 12–16 |
| Realworld (TS commit-replay) | 12–20 (per prompt; follow-ups get a fresh allocation) |
| Self-repo / large-repo | 16–28 (large-repo needs discovery budget) |
| Endurance | 24–35 |

### Outcome-first grading (V7-4)

- File-mutation `requiredTools` treat `write_file`, `edit_file`, `edit_patch`, and `apply_multi_file_patch` as equivalents when the required output artifact exists and verification commands pass.
- `grading.maxTurns` is a **per-prompt** ceiling (matching live runners). The grader allows `maxTurns × (1 + followUps)` total turns so multi-turn tasks are not falsely failed when summed trajectory turns exceed a single-prompt budget.

## Regression gate

```bash
npx tsx evals/cli.ts --compare mock,tool-loop --gate \
  --max-pass-at-1-drop 0 \
  --max-turn-regression 2 \
  --max-token-regression-ratio 1.5 \
  --report-md --report-json
```

Gate fails (non-zero exit) when:

- Pass@1 / Pass@k drops beyond threshold
- previously-passing tasks regress
- avg turns / token / cost ratios exceed caps
- a configured **critical** failure bucket appears newly non-zero
