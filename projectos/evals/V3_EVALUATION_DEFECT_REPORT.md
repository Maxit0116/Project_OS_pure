# V3 Core Coding Agent — Evaluation & Defect Report

**Branch:** `cursor/v3-core-agent-consolidation-a898`  
**Base:** `agent` @ `7cb7ddc` (+ latest `origin/graph` @ `4605068`, already contained)  
**Generated:** 2026-12-30  
**Purpose:** Exact V3 Pass@1 baseline + prioritized coding-agent gaps for **V4** iteration.

## Consolidation contents

| Path | PR / ref | Deliverable |
|------|----------|-------------|
| Latest graph | `origin/graph` @ `4605068` | Already ancestor of `agent`; no new frontend commits beyond consolidation base |
| AG-07 | #71 `ag-07-durable-checkpoint-1ef1` | Durable checkpoint store, JSONL step journal, `nativeResume` helpers, exponential backoff/retry |
| AG-08 | #72 `ag-08-stuck-loop-watchdog-082b` | Stuck-loop breaker + hung subprocess watchdog (POSIX process-group kill) |
| AG-09 + AG-11 | #73 `v3-sandbox-worktree-snapshot-c2ea` | Parallel git-worktree isolation + per-run git snapshot rollback + tiered command permission sandbox |
| AG-10 + live loop | #74 `v3-t4-semantic-context-loop-118e` | Repo Map + Code Graph semantic tools + live `AgentToolLoop` wiring for planning, compaction, repoMap, codeGraphTools |

Integration glue on this branch:

- `projectos/services/agent-tool-loop/index.ts` re-exports `checkpoint/`, `watchdog/`, `sandbox/`, and `context/` with zero name collisions.
- Sandbox type fixes (`lstatSync` + unused-param underscores) so workbench typecheck stays clean under `node-compat` stubs / `noUnusedLocals`.

---

## Local CI verification (Graph CI + Features parity)

All jobs from `.github/workflows/graph-ci.yml` + `features.yml` passed locally after consolidation:

| Job | Result |
|-----|--------|
| Security / containment / SSRF | **5 files / 32 tests passed** |
| Features story-map + `features:check` | **9 tests** + check ok (2 fixtures) |
| Unit tests (projectos core; exclude sample/workbench/e2e) | **438 files / 2862 tests passed** (3 skipped) |
| Workbench typecheck | clean (zero errors) |
| Workbench vitest | **414 files / 2052 tests passed** |
| Desktop typecheck | clean |
| Desktop unit tests | **32 files / 122 tests passed** |

V3 component spot-check (`services/agent-tool-loop` full suite — checkpoint, watchdog, sandbox, context, planning, compaction, tools, loop-engine): **16 files / 127 tests passed**.

Path B golden CLI streams: **12/12 passed** (`golden-cli-streams.test.ts`). Runtime-adapters package: **7 files / 41 tests passed**.

---

## V3 Agent Eval results (22-task suite)

### Unit harness (`npm run test:evals`)

**21/21 passed** — includes full 22-task mock suite, Path A oracle tool-loop suite, sabotage / taxonomy / compare gates.

### Mock / deterministic runner (`npm run eval:mock`)

```
Pass@1 100.0% (22/22)
Runner: mock-reference
Avg turns: 1.18
Avg duration: 1 ms
Total turns: 26 | Total duration: 30 ms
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
Avg duration: 30 ms
Total turns: 48 | Total duration: 651 ms
Telemetry: 736 in / 1472 out tokens across 22 tasks
Failure taxonomy: all zeros
```

| Category | Tasks | Pass | Avg turns | Avg duration |
|----------|------:|-----:|----------:|-------------:|
| bugfix | 4 | 4/4 | 2.00 | 28.8 ms |
| feature | 5 | 5/5 | 2.00 | 35.0 ms |
| refactor | 4 | 4/4 | 2.00 | 37.5 ms |
| self_heal | 2 | 2/2 | 2.00 | 20.0 ms |
| multi_turn | 4 | 4/4 | 3.00 | 30.3 ms |
| tool_use | 3 | 3/3 | 2.00 | 16.7 ms |

### Compare gate (`--compare mock,tool-loop`)

```
Baseline mock-reference Pass@1 100.0%
Candidate tool-loop     Pass@1 100.0%
Pass@1 Δ: 0.0 pp | Turn Δ: +1.00 | Duration Δ: +18 ms
Gate: PASS | Regressions: none
```

### Path B live CLI runners

**Not executed on this host.** Neither `claude` nor `codex` binaries were on `PATH`. Live `--runner claude-code` / `--runner codex` remains blocked until a machine with those CLIs (and auth) is available.

### Interpretation

22/22 Pass@1 on **mock-reference** and **tool-loop (oracle model)** proves fixtures, grader, Path A engine wiring, V3 module unit coverage, and compare-gate. The tool-loop runner uses a deterministic oracle model that drives real `edit_patch` / workspace writes — it measures engine+tool mediation, **not** live LLM judgment. Treat V3 scores as **harness + module readiness**, not Grok Build–parity agent quality.

AG-10 planning / compaction / repoMap / codeGraphTools are now opt-in-wired inside `AgentToolLoopEngine` via `resolveLoopHooks`. AG-07/08/09/11 remain **library-complete but not auto-armed** on the default executor path (`nativeResume: false` still reported by `AgentToolLoopExecutorAdapter.describe()`).

---

## Remaining coding-agent gaps vs Grok Build (V4 scope)

Strictly scoped to real software-engineering / coding-agent capability. Product UX polish is out of scope unless it blocks capability.

### P0 — Make V3 durability/safety real on live runs

1. **Wire checkpoint + watchdog + sandbox into live `AgentToolLoop` & orchestrator**  
   Modules exist and are barrel-exported, but default Path A runs do not: persist JSONL step journals, resume after crash/429, break stuck tool loops, kill hung process groups, capture per-run git snapshots, enforce tiered command policy, or fan out to isolated worktrees. Until this lands, production Agent mode cannot claim V3 durability/safety.

2. **Flip `nativeResume` and mid-run cancel/reconnect contracts**  
   Executor still advertises `nativeResume: false`. Orchestrator decision-wait checkpoints are separate from Path A tool-loop resume. Need one resume path that restores messages, plan, pending tool calls, and file-diff ledger.

3. **Live LLM / CLI integration wiring**  
   Path A eval defaults to oracle; Path B live runners need real `claude`/`codex` on PATH. Desktop/LocalApi still need a production `resolveModel` that binds a real model gateway (streaming + cache telemetry) for everyday Agent mode.

### P1 — Cost, endurance, and eval maturity

4. **Intelligent model tiering + prompt-cache stability**  
   No planner/coder/summarizer/verifier router. System/tool prompt prefixes are not locked for Anthropic/OpenAI prompt-cache hit rate. Long runs will overspend and thrash caches without stable prefixes + role-routed models.

5. **Long-horizon endurance & adversarial stress**  
   Suite tops out at short multi-turn fixtures. Missing: 30+ step endurance, fault-injection recovery (kill mid-tool, inject 429), stuck-loop adversarial, parallel worktree merge-conflict stress.

6. **Automated failure-taxonomy trajectory classifier + regression gate**  
   Taxonomy counts exist on reports, but there is no automated trajectory classifier that turns failing runs into Markdown/JSON regression-gate artifacts integrated into the eval CLI for PR blocking.

### P2 — Correctness under live models

7. **Live-model Pass@1 gate**  
   Add non-oracle Path A mode gated on `PROJECTOS_EVAL_TOOL_LOOP_MODEL=live` with checked-in baseline JSON; fail PRs on Pass@1 / taxonomy regressions once stable.

8. **Command-policy + rollback eval coverage**  
   `edge-sandbox-path-escape` covers path ACL only. Need tasks for deny/ask tiers, git snapshot rollback after sabotage, and worktree ownership conflicts.

9. **Path B live contract drift**  
   Golden fixtures cover captured shapes; still need scheduled capture from current Claude Code / Codex versions, plus auth / missing-binary / multi-window `cwd` probes in eval taxonomy.

---

## Recommended 4 non-overlapping parallel threads for V4

| Thread | Scope | Primary AG IDs | Why isolated |
|--------|-------|----------------|--------------|
| **V4-1 — Live durability & safety wiring** | Wire `checkpoint`, `watchdog`, and `sandbox` directly into live `AgentToolLoop` & `agent-orchestrator` so real runs automatically snapshot, guard commands, break stuck loops, and resume on crash/429; set `nativeResume: true` | **AG-07 + AG-08 + AG-09/11 live wiring** | Owns executor/loop integration surface; no model-router or eval-CLI ownership |
| **V4-2 — Model tiering & cache stability** | Intelligent model tiering router (`planner` / `coder` / `summarizer` / `verifier`) + strict prompt-prefix stability for max Anthropic/OpenAI Prompt Cache hit rate | **AG-12** | Owns model gateway / prompt assembly only; keep off loop persistence and sandbox FS |
| **V4-3 — Long-horizon endurance stress** | 30+ step endurance, fault-injection recovery, stuck-loop adversarial, parallel worktree coding stress benchmarks | **AG-13** | Owns new eval tasks + adversarial harness; consumes V4-1 APIs without owning them |
| **V4-4 — Trajectory classifier & regression gate** | Automated failure-taxonomy trajectory classifier + Markdown/JSON regression-gate report generator integrated into eval CLI | **AG-14** | Owns eval CLI reporting / gate artifacts only; no loop-engine or sandbox changes |

Suggested merge order into `agent`: **V4-1** first (makes V3 modules real), then **V4-2** ∥ **V4-4**, then **V4-3** once durability hooks exist to stress.

Until a **live** (non-oracle) Path A Pass@1 and at least one Path B live CLI score exist, treat **22/22 V3 Pass@1 as integration + module readiness**, not Grok Build parity.
