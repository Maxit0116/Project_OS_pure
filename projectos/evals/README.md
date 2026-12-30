# Agent Eval Benchmark Suite

Deterministic, offline Pass@1 benchmark for Project OS agent engines.

## What this is

- **16** isolated mini-repo tasks across **6** categories (bugfix, feature, refactor, self-heal, multi-turn, tool-use).
- Pluggable `EvalAgentRunner` so legacy pipeline, Path A (`AgentToolLoop`), and Path B (Claude Code / Codex) can share the same fixtures and grader.
- Deterministic grading via file assertions, touch/scope constraints, local commands, and tool-trajectory checks.
- Failure taxonomy + `eval-report.json` / `eval-report.md` for V1→V2→V3 loops.
- `compareReports(baseline, candidate)` for Pass@1 delta, regressions, turn/duration deltas, and gate checks.

Scores are **offline only** — they never become user-task acceptance (same invariant as harness V-3 offline eval).

## Quick start

```bash
# From projectos/
npm run eval:mock
# or
npx tsx evals/cli.ts --out /tmp/projectos-eval-out
```

## Plug in an engine

```ts
import type { EvalAgentRunner } from "./evals/index.js";
import { EVAL_TASKS, runEvalSuite, writeReports } from "./evals/index.js";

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

const { report } = await runEvalSuite({ runner: myRunner, tasks: EVAL_TASKS });
```

## Layout

```
evals/
  types.ts / runner.ts / grader.ts / report.ts / fixtures.ts / cli.ts
  tasks/
    index.ts          # catalog (16 tasks)
    fixtures/<id>/    # starting mini-repos (no network)
    expected/<id>/    # oracle overlays for mock-reference + equals checks
```

## Failure taxonomy

`patch_mismatch` · `context_missing` · `typecheck_failed` · `test_failed` · `tool_error_loop` · `timeout` · `scope_violation` · `other`
