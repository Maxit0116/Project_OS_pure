# V1 Core Agent — Evaluation & Defect Report

**Branch:** `cursor/v1-core-agent-consolidation-9948`  
**Generated:** 2026-12-30  
**Purpose:** Concrete Pass@1 baseline + prioritized gaps for V2 iteration.

## Consolidation contents

| Path | PR | Deliverable |
|------|-----|-------------|
| Streaming / cache / queue | #59 | Token streaming parsers + provider adapters, Anthropic prompt-cache telemetry, mid-run prompt queue in workbench |
| Path A | #58 | Standalone `AgentToolLoop` coding engine (builtins, patch editor, trajectory, policy) |
| Path B | #57 | Claude Code + Codex CLI runtime adapters (probe, NDJSON normalize, `ExternalCliExecutorAdapter`) |
| Evals | #56 | 16-task deterministic Agent Eval suite + compare/gate helpers |

Also landed on this branch: Graph-baseline CI fixes (electron mock, SH-2 LocalApi mock routing, reminder accept authoring clock).

## Local CI verification (Graph CI parity)

All jobs from `.github/workflows/graph-ci.yml` + `features.yml` passed locally:

| Job | Result |
|-----|--------|
| Security / containment / SSRF | 5 files / 32 tests passed |
| Features story-map + `features:check` | 9 tests + check ok |
| Unit tests (projectos core; exclude sample/workbench/e2e) | **421 files / 2726 tests passed** (3 skipped) |
| Workbench typecheck | clean (zero errors) |
| Workbench vitest | **413 files / 2030 tests passed** |
| Desktop typecheck | clean |
| Desktop unit tests | **32 files / 121 tests passed** |

V1 component suites (extra spot-check): agent-tool-loop + runtime-adapters + streaming + mid-run queue → **14 files / 70 tests passed**.

## V1 Agent Eval results

### Mock / deterministic runner (`npm run eval:mock`)

```
Pass@1 100.0% (16/16)
Runner: mock-reference
Avg turns: 1.13
Avg duration: ~2 ms
Failure taxonomy: all zeros
```

| Category | Tasks | Pass |
|----------|------:|-----:|
| bugfix | 4 | 4/4 |
| feature | 3 | 3/3 |
| refactor | 3 | 3/3 |
| self_heal | 2 | 2/2 |
| multi_turn | 2 | 2/2 |
| tool_use | 2 | 2/2 |

Unit harness: `npm run test:evals` → **16/16 passed** (includes sabotage / taxonomy / compare gates).

### Path A / Path B live runners

**Not available in V1 CLI.** `evals/cli.ts` only accepts `--runner mock-reference`.  
No `EvalAgentRunner` implementation exists yet for:

- Path A `AgentToolLoop` / `runAgentToolLoop`
- Path B Claude Code / Codex adapters

Environment note: neither `claude` nor `codex` binaries were present on the eval host, so live Path B probing would have registered zero runtimes even if a runner existed.

**Interpretation:** 16/16 Pass@1 proves the *fixtures, grader, and report pipeline*, not real agent capability. Mock-reference applies `expected/` overlays — it is an oracle harness, not a model/engine score.

---

## Prioritized V2 defects & optimization opportunities

### P0 — Must land for a real V1→V2 capability signal

1. **Wire Path A into the live orchestrator / LocalApi**  
   `AgentToolLoop` is explicitly standalone (`do not wire through … local-api`). It is only exercised by its own unit tests. V2 should expose a first-class executor/run path (Ask/Plan/Agent modes) that constructs `AgentToolLoopOptions` from workspace + model gateway + policy/sandbox hooks already used by desktop `projectOsService`.

2. **Add `EvalAgentRunner` for Path A and Path B; extend CLI**  
   Without `path-a-tool-loop` and `path-b-claude-code` / `path-b-codex` runners, Pass@1 cannot measure engines. V2 should:
   - Implement runners that operate only inside `ctx.workspaceDir`
   - Map tool trajectory + file diffs into `EvalRunTrace`
   - Allow `npx tsx evals/cli.ts --runner path-a-tool-loop`
   - Optionally gate CI on mock-reference only; run Path A/B offline in scheduled jobs

3. **Bridge provider streaming into the live ask/agent IPC event stream**  
   Gateway/providers support `onDelta` + cache telemetry; workbench applies `applyStreamingDeltaToMessages`. End-to-end token streaming from LocalApi/orchestrator runs through desktop IPC still needs a single authoritative event shape (text / reasoning / usage / finish) so mid-run UI and cancel stay consistent under real providers.

### P1 — Integration correctness

4. **Mid-run prompt queue ↔ agent turn lifecycle**  
   Queue enqueue/flush is covered in workbench unit tests. V2 should verify flush semantics against real multi-turn AgentToolLoop / CLI runs (interrupt, cancel, decision-wait, tool-approval pause) so queued Enter never double-submits or drops after Stop.

5. **Path B real-CLI edge cases**  
   Adapters are unit-tested with mocks. Remaining live risks:
   - Claude Code / Codex schema drift in NDJSON / SSE event shapes
   - Partial line / multi-chunk NDJSON under slow pipes
   - Auth / missing binary / non-zero exit without usage payload
   - `cwd` / workspace root resolution when multiple windows are open
   - Preference `auto` vs explicit runtime when both CLIs are installed  
   Add contract fixtures captured from real CLI versions + adapter golden tests.

6. **Prompt-cache effectiveness telemetry in product UX**  
   Cache read/write tokens are parsed and threaded through gateway results. V2 should surface hit-rate / token savings on long agent runs and verify Anthropic cache breakpoints are actually set on multi-turn tool loops (not only one-shot completes).

### P2 — Coverage & product polish

7. **Eval coverage gaps**  
   Suite is strong on isolated mini-repos but thin on:
   - Permission / sandbox denial → recovery
   - MCP tool bridge failures
   - Large-patch / multi-hunk edits vs full-file rewrite policy
   - Streaming cancel mid-tool
   - Cross-encoding / CRLF / binary refuse paths  
   Add 4–8 tasks before treating Pass@1 as a release gate for Path A.

8. **Executor selection UX for Path A vs Path B**  
   Desktop registers CLI adapters via `createExecutorRegistry` when binaries exist. Path A has no registry slot yet. V2 should present a clear chooser: Model / AgentToolLoop / Claude Code / Codex, with probe status and fallback.

9. **Trajectory → session graph / run-state**  
   AgentToolLoop records rich trajectory events; workbench run-state gained streaming fields. V2 should persist tool turns into the same run transcript the ChatPanel already streams, so replay/diff-review works for Path A the same way as model chats.

10. **Compare-gate in CI for regressions**  
    `compareReports` / `gateCandidateAgainstBaseline` exist but are unused outside unit tests. V2 should store a checked-in baseline JSON for mock-reference (and later Path A) and fail PRs on Pass@1 or taxonomy regressions.

---

## Recommended V2 sequence

1. Path A LocalApi/orchestrator wiring + desktop executor slot  
2. `EvalAgentRunner` for Path A → first *real* Pass@1 number  
3. Streaming IPC end-to-end under one provider (Anthropic or OpenAI-compatible)  
4. Path B eval runner + golden CLI fixtures  
5. Expand eval taxonomy tasks; enable compare-gate in CI  

Until step 2 lands, treat **16/16 mock Pass@1 as harness readiness only**, not agent quality.
