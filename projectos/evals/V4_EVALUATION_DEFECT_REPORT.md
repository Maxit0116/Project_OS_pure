# V4 Core Coding Agent — Evaluation & Defect Report

**Branch:** `cursor/v4-core-coding-agent-consolidation-77a7`  
**Base:** `agent` @ `a736b0f` (`origin/graph` @ `4605068` already contained — no extra frontend commits)  
**Generated:** 2026-12-30  
**Purpose:** Exact V4 consolidated Pass@1 / gate / stress baseline + prioritized coding-agent gaps for **V5**.

## Consolidation contents

| Path | PR / ref | Deliverable |
|------|----------|-------------|
| Latest graph | `origin/graph` @ `4605068` | Already ancestor of `agent`; radial-dial / frontend work preserved |
| V4-1 | #79 `v4-1-live-durability-wiring-f5fb` | Live checkpoint/resume, stuck-loop & subprocess watchdog, command sandbox & git snapshot guard wired into `AgentToolLoop` + `agent-orchestrator` |
| AG-12 | #78 `ag-12-model-tiering-cache-8266` | `ModelTierRouter`, prompt-cache-stable prefixes, token/cost budget guardrails |
| AG-14 | #76 `ag-14-failure-taxonomy-gate-ae1d` | 8-bucket trajectory failure-taxonomy classifier + `--gate` / `--report-md` / `--report-json` CLI regression gate |
| AG-13 | #77 `v4-ag13-stress-benchmarks-4843` | Long-horizon 30+ step endurance, fault-injection checkpoint resume, adversarial stuck-loop/watchdog, parallel worktree stress |

Integration glue on this branch:

- `AgentToolLoop` simultaneously arms V4-1 durability hooks **and** AG-12 model tiering / cache / run-budget (union of options, events, trajectory meta, and exports).
- Eval CLI preserves AG-14 gate flags **and** AG-13 `--suite core|endurance|stress|all`.
- Stress scenarios emit AG-14 taxonomy buckets (`unknown`, `timeout_or_hang`, `stuck_loop`, `context_overflow`, `permission_denied`).

Diff vs `origin/agent`: **79 files**, +8920 / −175.

---

## Local CI verification (Graph CI + Features parity)

All jobs from `.github/workflows/graph-ci.yml` + `features.yml` passed locally after consolidation:

| Job | Result |
|-----|--------|
| Security / containment / SSRF | **5 files / 32 tests passed** |
| Features story-map + `features:check` | **9 tests** + check ok (2 fixtures) |
| Unit tests (projectos core; exclude sample/workbench/e2e) | **446 files / 2929 tests passed** (3 skipped) |
| Workbench typecheck | clean (zero errors) |
| Workbench vitest | **414 files / 2052 tests passed** |
| Desktop typecheck | clean |
| Desktop unit tests | **32 files / 122 tests passed** |

V4 component spot-check (`services/agent-tool-loop` full suite — durability, model-tiering, checkpoint, watchdog, sandbox, context, planning, compaction, tools, loop-engine): **22 files / 162 tests passed**.

- AG-12 model-tiering suite: **5 files / 26 tests** (prefix hash byte-stable across tool insertion order; volatile timestamp/run-id markers rejected).
- V4-1 live durability suite: **9 tests** (checkpoint resume, stuck-loop halt, sandbox, git snapshot).

---

## V4 Agent Eval results

### Unit harness (`npm run test:evals`)

**51/51 passed** — classifier (15) + gate (11) + suite (25: core mock/Path A, sabotage/taxonomy/compare, AG-13 stress harness).

### Mock / deterministic runner (`--suite core --runner mock`)

```
Pass@1 100.0% (22/22)
Pass@k (k=1): 100.0%
Runner: mock-reference
Avg turns: 1.18
Avg duration: 1 ms
Failure taxonomy: all zeros
```

### Path A live runner (`--suite core --runner tool-loop`)

```
Pass@1 100.0% (22/22)
Pass@k (k=1): 100.0%
Runner: tool-loop
Avg turns: 2.18
Avg duration: 7 ms
Telemetry: 736 in / 1472 out
Failure taxonomy: all zeros
```

### Compare + AG-14 regression gate (`--compare mock,tool-loop --gate --report-md --report-json`)

```
Baseline mock-reference Pass@1 100.0%
Candidate tool-loop     Pass@1 100.0%
Pass@1 Δ: 0.0 pp | Pass@k Δ: 0.0 pp | Turn Δ: +1.00
Gate: PASS | Regressions: none | Taxonomy Δ: all zeros
```

### AG-13 endurance (`--suite endurance`)

| Runner | Pass@1 | Tasks | Avg turns | Notes |
|--------|-------:|------:|----------:|-------|
| mock-reference | **100% (3/3)** | 3 | 1.33 | Oracle overlay |
| tool-loop | **100% (3/3)** | 3 | 2.33 | 104 in / 208 out tokens |

Tasks: `endurance-api-extend`, `endurance-pipeline-heal`, `endurance-service-rename`.

### AG-13 stress harness (`--suite stress`)

```
Pass@1 100.0% (5/5)
Runner: stress-harness
Avg turns: 9.40
Total turns: 47 | Total duration: 966 ms
Failure taxonomy: all zeros (AG-14 8-bucket vocabulary)
```

| Scenario | Category | Turns | Result |
|----------|----------|------:|--------|
| `stress-long-horizon-30step` | endurance | 30 | PASS |
| `stress-checkpoint-midrun-abort` | fault_injection | 7 | PASS |
| `stress-stuck-loop-breaker` | adversarial | 6 | PASS |
| `stress-hung-subprocess-watchdog` | adversarial | 1 | PASS |
| `stress-parallel-worktree-isolation` | worktree_stress | 3 | PASS |

### Prompt-cache prefix stability (AG-12)

Canonical tool serialization is order-independent; identical system+tools prefixes hash identically across turns; volatile `run_*` / ISO timestamps / `evt_*` markers fail `assertPrefixCacheSafe`. Soft/hard run-budget guardrails covered in unit tests.

### Path B live CLI runners

**Not executed on this host.** Neither `claude` nor `codex` binaries were on `PATH`. Live `--runner claude-code` / `--runner codex` remains blocked until a machine with those CLIs (and auth) is available.

### Interpretation

100% Pass@1 on mock, Path A oracle tool-loop, endurance, and stress proves fixtures, grader, V4-1 live durability wiring, AG-12 tiering/cache hooks, AG-14 classifier/gate, and AG-13 harnesses. The tool-loop runner still uses a **deterministic oracle model** — it measures engine+tool mediation and opt-in durability/tiering, **not** live LLM judgment. Treat V4 scores as **harness + module readiness**, not Grok Build–parity agent quality.

Durability / modelTiering remain **opt-in** on `AgentToolLoopOptions` (off by default for back-compat). Production Agent mode still needs a default-on policy + real `resolveModel` before everyday runs inherit V4 behavior.

---

## Remaining coding-agent gaps vs Grok Build (V5 scope)

Strictly scoped to real software-engineering / coding-agent capability. Product UX polish is out of scope unless it blocks capability.

### P0 — Editing correctness & language intelligence

1. **Atomic multi-file transactional editing + AST symbol refactoring**  
   Today edits are per-tool `edit_patch` / file writes with best-effort backups. Missing: multi-file transaction commit/rollback as one unit, rename/move/symbol rewrite that updates all call sites via AST (not regex), and conflict detection before apply.

2. **Real TypeScript / LSP diagnostic & symbol bridge**  
   `lsp_diagnostics` / `run_diagnostics` are thin wrappers. Need a durable language-server session (tsserver or equivalent) with go-to-def, find-refs, rename, workspace symbols, and diagnostic streaming fed back into the tool loop for self-heal under live models.

### P1 — Parallelism & live coding workflow

3. **Sub-agent task delegation & parallel worktree coordinator in `AgentToolLoop`**  
   Worktree + snapshot libraries exist, but the live loop does not spawn scoped sub-agents, partition a coding plan across worktrees, or merge/reconcile results. Need a coordinator that fans out read-only explore + mutating implementers with ownership fences.

4. **Targeted test-impact selector / live git-PR coding workflow**  
   No impact-based test selection after edits; verification often re-runs whole suites or nothing. Missing: change→symbol→test mapping, PR branch create/push/status/review-comment loop wired as first-class tools, and CI failure → agent resume.

### P2 — Live-model truth & default-on V4

5. **Live-model Pass@1 gate**  
   Non-oracle Path A (`PROJECTOS_EVAL_TOOL_LOOP_MODEL=live`) with checked-in baseline JSON; fail PRs on Pass@1 / taxonomy regressions once stable.

6. **Default-arm durability + tiering in production Agent mode**  
   Flip orchestrator defaults so checkpoint/resume, stuck-loop, sandbox, git snapshot, and model tiering are on for real runs (keep evals opt-in for speed). Set `nativeResume: true` end-to-end.

7. **Path B live contract drift**  
   Scheduled capture from current Claude Code / Codex versions; auth / missing-binary / multi-window `cwd` probes in eval taxonomy.

---

## Recommended 4 non-overlapping parallel threads for V5

| Thread | Scope | Why isolated |
|--------|-------|--------------|
| **V5-1 — Atomic multi-file edit + AST refactor** | Transactional multi-file apply/rollback; AST-backed rename/move/import rewrite; patch preview + conflict detection | Owns edit/apply surface + AST tooling; no LSP session or sub-agent coordinator |
| **V5-2 — TypeScript/LSP diagnostic & symbol bridge** | Durable tsserver (or LSP) session; diagnostics stream; go-to-def / find-refs / rename / workspace symbols as AgentToolLoop tools | Owns language-server lifecycle only; consumes V5-1 apply APIs without owning them |
| **V5-3 — Sub-agent delegation & parallel worktree coordinator** | Plan fan-out into scoped sub-agents; parallel worktree ownership fences; merge/reconcile into parent loop; cancel/lease | Owns coordinator + worktree orchestration inside `AgentToolLoop`; no AST rewrite ownership |
| **V5-4 — Test-impact selector & live git-PR workflow** | Change→impact→test selection; PR create/push/checks/review tools; CI-failure resume hook | Owns verification selection + git/PR tool surface; consumes diagnostics from V5-2 |

Suggested merge order into `agent`: **V5-1** first (safe apply foundation), then **V5-2** ∥ **V5-3**, then **V5-4** once diagnostics + coordinator exist to drive targeted verify and PR loops.

Until a **live** (non-oracle) Path A Pass@1 and at least one Path B live CLI score exist, treat **V4 100% Pass@1 as integration + module readiness**, not Grok Build parity.
