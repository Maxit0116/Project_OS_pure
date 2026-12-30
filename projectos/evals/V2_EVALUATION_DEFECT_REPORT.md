# V2 Core Coding Agent — Evaluation & Defect Report

**Branch:** `cursor/v2-core-agent-consolidation-cb55`  
**Base:** `agent` @ `9f9d6dd` (+ latest `origin/graph` @ `4605068`)  
**Generated:** 2026-12-30  
**Purpose:** Exact V2 Pass@1 baseline + prioritized coding-agent gaps for **V3** iteration.

## Consolidation contents

| Path | PR / ref | Deliverable |
|------|----------|-------------|
| Latest graph | `origin/graph` (PRs #60, #62, #67, #68) | Workbench stage-radial polish + tokens/icon updates |
| AG-02 | #69 `ag-02-tool-loop-streaming-ipc-e540` | `AgentToolLoop` wired into LocalApi / orchestrator / desktop + streaming IPC |
| AG-03 | #63 `ag03-patch-edit-diagnostics-f755` | Precision `edit_file_patch` + incremental `run_diagnostics` (tsc/vitest) |
| AG-04 + AG-05 | #64 `v2-plan-execute-compaction-8ddf` | Plan-Execute-Replan machine + 70% context compaction |
| AG-06 + AG-13 | #65 `v2-eval-runners-fixtures-db5b` | Path A/B `EvalAgentRunner`s, CLI `--runner`/`--compare`, golden CLI fixtures, **22** eval tasks |

Integration fix on this branch: removed dead `countOccurrences` in `patch-editor.ts` (AG-03 leftover) so workbench typecheck stays clean under `noUnusedLocals`.

## Local CI verification (Graph CI + Features parity)

All jobs from `.github/workflows/graph-ci.yml` + `features.yml` passed locally after consolidation:

| Job | Result |
|-----|--------|
| Security / containment / SSRF | **5 files / 32 tests passed** |
| Features story-map + `features:check` | **9 tests** + check ok (2 fixtures) |
| Unit tests (projectos core; exclude sample/workbench/e2e) | **429 files / 2786 tests passed** (3 skipped) |
| Workbench typecheck | clean (zero errors) |
| Workbench vitest | **414 files / 2052 tests passed** |
| Desktop typecheck | clean |
| Desktop unit tests | **32 files / 122 tests passed** |

V2 component spot-check (tool-loop + planning + compaction + AG-02 wiring + runtime-adapters): **17 files / 102 tests passed**.

---

## V2 Agent Eval results (22-task suite)

### Unit harness (`npm run test:evals`)

**21/21 passed** — includes full 22-task mock suite, Path A oracle tool-loop suite, sabotage / taxonomy / compare gates.

### Mock / deterministic runner (`npm run eval:mock`)

```
Pass@1 100.0% (22/22)
Runner: mock-reference
Avg turns: 1.18
Avg duration: 1 ms
Total turns: 26 | Total duration: 22 ms
Failure taxonomy: all zeros
```

| Category | Tasks | Pass | Avg turns |
|----------|------:|-----:|----------:|
| bugfix | 4 | 4/4 | 1.00 |
| feature | 5 | 5/5 | 1.00 |
| refactor | 4 | 4/4 | 1.00 |
| self_heal | 2 | 2/2 | 1.00 |
| multi_turn | 4 | 4/4 | 2.00 |
| tool_use | 3 | 3/3 | 1.00 |

### Path A live runner (`npx tsx evals/cli.ts --runner tool-loop`)

```
Pass@1 100.0% (22/22)
Runner: tool-loop
Avg turns: 2.18
Avg duration: 8 ms
Total turns: 48 | Total duration: 180 ms
Telemetry: 736 in / 1472 out tokens across 22 tasks
Failure taxonomy: all zeros
```

| Category | Tasks | Pass | Avg turns | Avg duration |
|----------|------:|-----:|----------:|-------------:|
| bugfix | 4 | 4/4 | 2.00 | 8.5 ms |
| feature | 5 | 5/5 | 2.00 | 8.2 ms |
| refactor | 4 | 4/4 | 2.00 | 9.8 ms |
| self_heal | 2 | 2/2 | 2.00 | 5.0 ms |
| multi_turn | 4 | 4/4 | 3.00 | 10.5 ms |
| tool_use | 3 | 3/3 | 2.00 | 4.7 ms |

### Compare gate (`--compare mock,tool-loop`)

```
Baseline mock-reference Pass@1 100.0%
Candidate tool-loop     Pass@1 100.0%
Pass@1 Δ: 0.0 pp | Turn Δ: +1.00 | Duration Δ: +6 ms
Gate: PASS | Regressions: none
```

### Path B golden CLI fixtures (`runtime-adapters` golden streams)

**12/12 passed** (`golden-cli-streams.test.ts`) — Claude Code + Codex NDJSON fixtures covering tool-use success, malformed/partial lines, rate-limit error, nonzero exit, reconnect.

### Path B live CLI runners

**Not executed on this host.** Neither `claude` nor `codex` binaries were on `PATH`. Live `--runner claude-code` / `--runner codex` remains blocked until a machine with those CLIs (and auth) is available.

### Interpretation

22/22 Pass@1 on **mock-reference** and **tool-loop (oracle model)** proves fixtures, grader, Path A engine wiring, and compare-gate. The tool-loop runner uses a deterministic oracle model that drives real `edit_patch` / workspace writes — it measures engine+tool mediation, **not** live LLM judgment. Treat V2 scores as **harness + Path A integration readiness**, not Grok Build–parity agent quality.

---

## Remaining coding-agent gaps vs Grok Build (V3 scope)

Strictly scoped to real software-engineering / coding-agent capability. Product UX polish (prompt-cache badges, executor chooser chrome) is out of scope here unless it blocks capability.

### P0 — Durability, safety, and live intelligence

1. **AG-07 — Durable checkpointing & crash / rate-limit resume**  
   `AgentToolLoopExecutorAdapter.describe()` still reports `nativeResume: false`. Orchestrator has decision-wait checkpoints, but Path A tool-loop runs do not persist turn/tool state for crash restart or provider 429/5xx resume mid-trajectory. V3 needs serializable loop checkpoints (messages, plan, pending tool calls, file-diff ledger) + idempotent resume.

2. **AG-08 — Stuck-loop breaker & hung subprocess watchdog**  
   No repeated-tool / identical-failure breaker on the coding loop; shell/diagnostics subprocesses lack a hard hung-process watchdog that kills, surfaces taxonomy, and forces replan. Long-horizon evals will hang or thrash without this.

3. **AG-09 — Parallel sub-agent git worktree isolation**  
   Read-only tools can run in parallel inside one turn, but there is no git-worktree–isolated sub-agent fan-out for parallel file-owning workstreams. Shared-workspace races remain a Grok Build gap for multi-file features.

4. **AG-10 — Repo Map / Code Graph semantic context injection**  
   `codegraph_query` exists as an opt-in tool with an injectable provider, but the loop does not auto-inject a Repo Map / symbol neighborhood into system/context on each turn. Without semantic context, live models over-read and under-localize on large repos.

5. **AG-11 — Git snapshot rollback & command permission sandbox**  
   Soft/Seatbelt hooks and path ACL exist, but there is no first-class per-run git snapshot + one-click / auto rollback after bad agent edits, and no hardened command allowlist/deny taxonomy that matches Grok Build’s permission sandbox. Eval task `edge-sandbox-path-escape` only covers path escape, not command policy.

6. **Live LLM / CLI integration wiring**  
   Path A eval defaults to oracle; Path B live runners need real `claude`/`codex` on PATH. Desktop/LocalApi still need a production path that binds a real model gateway (with streaming + cache telemetry) into `resolveModel` for everyday Agent mode — not only scripted tests.

### P1 — Correctness under adversarial long runs

7. **Plan-Execute-Replan auto-wiring into the live loop**  
   AG-04 exports `createPlanningTools` / `PlanExecuteReplanMachine` as standalone hooks; the default `createBuiltinTools()` + executor path does not register them or drive replan on verification failure. V3 should opt-in plan mode for multi-file / long-horizon tasks and feed `run_diagnostics` failures into replan triggers.

8. **Context compaction between live turns**  
   AG-05 compaction is exported but not invoked by `AgentToolLoopEngine` / executor between turns when token budget crosses 70%. Wire `compactSession` into the turn loop with trajectory-compatible summary injection.

9. **Path B live contract drift**  
   Golden fixtures cover captured shapes; still need scheduled capture from current Claude Code / Codex versions, plus auth / missing-binary / multi-window `cwd` probes in eval taxonomy.

### P2 — Eval & gate maturity

10. **Live-model Pass@1 gate**  
    Add a non-oracle Path A runner mode gated on `PROJECTOS_EVAL_TOOL_LOOP_MODEL=live` with a checked-in baseline JSON; fail PRs on Pass@1 / taxonomy regressions once stable.

11. **Expand long-horizon & sandbox taxonomy**  
    Add tasks for: hung subprocess kill, repeated-tool breaker, git rollback after sabotage, worktree isolation merge conflicts, Repo Map–assisted localization on a larger fixture.

---

## Recommended 4 non-overlapping parallel threads for V3

| Thread | Scope | Primary AG IDs | Why isolated |
|--------|-------|----------------|--------------|
| **V3-T1 — Durability & resume** | Serializable Path A checkpoints; crash/rate-limit resume; nativeResume=true on executor; mid-run cancel/reconnect | **AG-07** (+ live gateway resume hooks) | Owns loop persistence schema + executor resume; no sandbox/worktree overlap |
| **V3-T2 — Loop health & process control** | Stuck-loop / identical-failure breaker; hung subprocess watchdog; diagnostics/shell timeout taxonomy | **AG-08** | Touches tool execution wrappers + failure taxonomy only |
| **V3-T3 — Isolation, rollback & sandbox** | Git worktree sub-agent fan-out; per-run git snapshot + rollback; hardened command permission sandbox | **AG-09 + AG-11** | Filesystem/git/policy surface; keep off T1 persistence and T4 context |
| **V3-T4 — Semantic context + live models** | Auto Repo Map / Code Graph context injection; wire compaction + planning into the live turn loop; real LLM + Path B CLI eval gates | **AG-10** (+ AG-04/05 live wiring, live LLM/CLI) | Prompt/context + model/CLI bindings; no git worktree ownership |

Suggested merge order into `agent`: T2 (safety brakes) → T1 (resume) → T3 (isolation/sandbox) → T4 (intelligence), or land T2∥T4 early while T1/T3 harden durability.

Until a **live** (non-oracle) Path A Pass@1 and at least one Path B live CLI score exist, treat **22/22 V2 Pass@1 as integration readiness**, not Grok Build parity.
