# Agent Eval Benchmark Suite

Deterministic, offline Pass@1 benchmark for Project OS agent engines.

## What this is

- **22 core** isolated mini-repo tasks across **6** categories (bugfix, feature, refactor, self-heal, multi-turn, tool-use) — default CI suite.
- **3 endurance** multi-file coding tasks (AG-13) via `--suite endurance`.
- **5 stress** scenarios (AG-13) via `--suite stress`: 30+ step compaction endurance, checkpoint crash/resume, stuck-loop breaker, hung-subprocess watchdog, parallel worktree isolation + rollback.
- Pluggable `EvalAgentRunner` so legacy/mock, Path A (`AgentToolLoop`), and Path B (Claude Code / Codex) share the same fixtures and grader.
- Built-in runners: `mock` (oracle overlay), `tool-loop` (live Path A), `claude-code` / `codex` (live Path B).
- Deterministic grading via file assertions, touch/scope constraints, local commands, and tool-trajectory checks.
- Failure taxonomy + `eval-report.json` / `eval-report.md` with optional token/cost telemetry.
- `--compare` scorecards via `compareReports(baseline, candidate)` for Pass@1 delta, regressions, turn/duration deltas, and gate checks.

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

# AG-13 stress harness (checkpoint / watchdog / worktree)
npm run eval:stress

# Everything (core + endurance + stress)
npm run eval:all

# Path B (requires `claude` / `codex` on PATH)
npx tsx evals/cli.ts --runner claude-code --task bugfix-typo-constant
npx tsx evals/cli.ts --runner codex --task bugfix-typo-constant

# Compare mock vs Path A vs Path B on the same fixtures
npx tsx evals/cli.ts --compare mock,tool-loop --out /tmp/eval-cmp
```

## Suites

| `--suite` | Contents | Default CI |
|---|---|---|
| `core` | 22 coding tasks | **yes** (`eval:mock`) |
| `endurance` | 3 long-horizon multi-file coding tasks | no |
| `stress` | 5 deterministic V3 module stress scenarios | no |
| `all` | core + endurance + stress | no |

## Runners

| `--runner` | Id | Engine |
|---|---|---|
| `mock` / `mock-reference` | `mock-reference` | Applies `expected/` overlays (CI harness) |
| `tool-loop` / `path-a-tool-loop` | `tool-loop` | Path A `runAgentToolLoop` (default oracle model) |
| `claude-code` / `path-b-claude-code` | `claude-code` | Path B Claude Code CLI adapter |
| `codex` / `path-b-codex` | `codex` | Path B Codex CLI adapter |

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
  runners/            # Path A + Path B EvalAgentRunner implementations
  stress/             # AG-13 fault-injection / watchdog / worktree harness
  tasks/
    index.ts          # catalog (22 core + 3 endurance)
    fixtures/<id>/    # starting mini-repos (no network)
    expected/<id>/    # oracle overlays for mock-reference + equals checks
```

## Failure taxonomy

`patch_mismatch` · `context_missing` · `typecheck_failed` · `test_failed` · `tool_error_loop` · `timeout` · `scope_violation` · `other`
