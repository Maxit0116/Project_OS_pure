# V6 Core Coding Agent — Evaluation & Defect Report

**Branch:** `cursor/v6-core-consolidation-47d6`  
**Base:** `agent` @ `1b13e6eb` (`origin/graph` @ `4605068b` already contained — no extra frontend/radial-dial commits)  
**Generated:** 2026-12-30  
**Purpose:** Exact V6 consolidated Pass@1 / gate / stress baseline + transition plan for **V7 Path C (Dual-Engine Convergence)**.

## Consolidation contents

| Path | PR / ref | Deliverable |
|------|----------|-------------|
| Latest graph | `origin/graph` @ `4605068b` | Already ancestor of `agent`; radial-dial / frontend work preserved |
| V6-1 | #89 `v6-1-deepseek-live-bugs-ebcd` | Deduplicate system prompt; decouple `--max-tokens` vs `--max-run-tokens` (150k); non-fatal `max_turns` / `token_budget` stopReason + workspace grading; multi-turn follow-up continuity; `AbortController` timeout + partial trace preservation |
| V6-2 | #87 `v6-patch-diagnostics-fixes-9040` | Multi-tier exact / trimmed / diagnostic fuzzy patch matching in `edit_file_patch` & `apply_multi_file_patch`; `run_diagnostics` plain-JS `node --check` + strict timeout + `AbortSignal` |
| V6-3 | #88 `v6-coding-efficiency-nudges-fb3a` | Slimmed coding system prompt & tool schemas (Prompt Cache byte-stability); explore-to-edit & pre-finish verification nudges |
| V6-4 | #86 `v6-4-eval-classifier-maxturns-de47` | `feature-multifile-api` spec/grader alignment; realistic real-LLM `maxTurns`; sharpened AG-14 classifier eliminating `unknown` over-classification |

### Merge conflict resolutions (100% of fixes preserved)

- **`tools/patch-edit.ts` / `multi-file-patch.ts` / `diagnostics.ts`**: Kept V6-2 multi-tier match + `node --check` implementation; applied V6-3 slim top-level descriptions with compact capability signals (`exact→trimmed→indent`, `tsc / node --check`).
- **`evals/grader.ts`**: Kept V6-1 `isNonFatalEvalStopReason` Pass@1 soft-stop gate; layered V6-4 AG-14 taxonomy classification for hard runner errors (no more blanket `unknown`).

Diff vs `origin/agent`: **46 files**, +3803 / −373.

---

## Local CI verification (Graph CI + Features parity)

All jobs from `.github/workflows/graph-ci.yml` + `features.yml` passed locally after consolidation:

| Job | Result |
|-----|--------|
| Security / containment / SSRF | **5 files / 32 tests passed** |
| Features story-map + `features:check` | **9 tests** + check ok (2 fixtures) |
| Unit tests (projectos core; exclude sample/workbench/e2e) | **455 files / 3049 tests passed** (3 skipped) |
| Workbench typecheck | clean (zero errors) |
| Workbench vitest | **414 files / 2052 tests passed** |
| Desktop typecheck | clean |
| Desktop unit tests | **32 files / 122 tests passed** |

V6 component spot-check (`services/agent-tool-loop` full suite — coding-discipline, multi-tier patch, diagnostics hang fixes, multi-file transaction, AST refactor, LSP, delegation, test-impact, durability, model-tiering, checkpoint, watchdog, sandbox): **30 files / 256 tests passed**.

---

## V6 Agent Eval results

### Unit harness (`npm run test:evals`)

**77/77 passed** — classifier (21) + gate (11) + DeepSeek/OpenAI-compatible runner (17) + suite (28: core mock/Path A, sabotage/taxonomy/compare, soft-stop grading, AG-13 stress, V6-4 maxTurns / prompt-alignment).

### Mock / deterministic runner (`--suite core --runner mock`)

```
Pass@1 100.0% (22/22)
Pass@k (k=1): 100.0%
Runner: mock-reference
Avg turns: 1.18
Avg duration: 1 ms
Failure taxonomy: (none)
```

### Path A live runner (`--suite core --runner tool-loop`)

```
Pass@1 100.0% (22/22)
Pass@k (k=1): 100.0%
Runner: tool-loop
Avg turns: 3.05
Avg duration: 8 ms
Telemetry: 888 in / 1776 out
Failure taxonomy: (none)
```

### Compare + AG-14 regression gate (`--compare mock,tool-loop --gate --report-md --report-json`)

```
Baseline mock-reference Pass@1 100.0%
Candidate tool-loop     Pass@1 100.0%
Pass@1 Δ: 0.0 pp | Pass@k Δ: 0.0 pp
Gate: PASS | Regressions: none | Taxonomy Δ: none
```

### AG-13 endurance (`--suite endurance --runner mock`)

```
Pass@1 100.0% (3/3)
Runner: mock-reference
Avg turns: 1.33
```

Tasks: `endurance-api-extend`, `endurance-pipeline-heal`, `endurance-service-rename`.

### AG-13 stress harness (`--suite stress`)

```
Pass@1 100.0% (5/5)
Runner: stress-harness
Avg turns: 9.40
Avg duration: 252 ms
Failure taxonomy: (none)
```

### Live DeepSeek runner (missing key — CI-safe)

```
env -u DEEPSEEK_API_KEY npx tsx evals/cli.ts --runner deepseek --suite core --task bugfix-typo-constant
→ "[deepseek] DEEPSEEK_API_KEY is unset — tasks will be reported as skipped/errors (CI-safe)."
→ exit 0; no secret leakage in stdout/report
```

### Exact command for live DeepSeek real-LLM evals

```bash
cd projectos
export DEEPSEEK_API_KEY=…   # never commit; or --env-file ./path/to/.env.local

# --max-tokens = per-completion; --max-run-tokens = cumulative run budget (default 150000)
npx --yes tsx@4.19.2 evals/cli.ts \
  --runner deepseek \
  --suite core \
  --concurrency 2 \
  --max-tokens 2048 \
  --max-run-tokens 150000 \
  --out ./eval-output-deepseek
```

### Path B live CLI runners

**Not executed on this host.** Neither `claude` nor `codex` binaries were on `PATH`. Live `--runner claude-code` / `--runner codex` remains blocked until a machine with those CLIs (and auth) is available — this is a primary V7 Path C workstream.

### Interpretation

100% Pass@1 on mock, Path A oracle tool-loop, endurance, and stress proves fixtures, grader, V6-1..V6-4 integration, soft-stop Pass@1 honesty, multi-tier patch / diagnostics hang fixes, slim prompt-cache discipline, and AG-14 classifier sharpening. The tool-loop runner still uses a **deterministic oracle model** — it measures engine+tool mediation, **not** live LLM judgment. Treat V6 scores as **harness + defect-repair readiness**. True coding quality for V7 must be driven by live `deepseek-chat` Pass@1.

---

## V7 transition — Path C (Dual-Engine Convergence)

V6 closed live-run false failures, patch/diagnostics reliability, prompt-cache efficiency, and AG-14 taxonomy honesty. **V7 does not open four more feature threads.** It converges the dual engines (Path A tool-loop ↔ Path B native CLIs) around a minimal tool surface and realistic multi-file coding truth.

### 1. Deduplicate `services/agent-tool-loop/` → 6 golden primitives

Today Path A exposes ~17 builtins with overlapping durability vs sandbox/watchdog paths and redundant patch/diagnostics entry points. V7 must:

- Collapse overlapping `durability/` vs `sandbox/` / `watchdog/` runners into one mediated execution plane.
- Converge default LLM-visible tools to **6 orthogonal golden primitives**:
  - `read_file`
  - `edit_file` (absorbs `edit_patch` / `edit_file_patch` / multi-file transaction internals)
  - `write_file`
  - `glob`
  - `grep`
  - `bash` (sandboxed / watched)
  - optional `delegate_subtask` (kept opt-in; not part of the default 6)
- Keep advanced tools (`refactor_symbol`, LSP, `select_impacted_tests`, MCP, CodeGraph) as **explicit opt-in packs**, not default prompt-cache weight.
- Preserve V6-3 Prompt Cache byte-stability: slim schemas + trailing discipline nudges only.

### 2. Productionize native CLI runtime adapters

`services/harness/runtime-adapters/` must become a first-class Path B production surface for Claude Code / Codex CLI / ACP:

- Streaming event parity with Path A trajectory
- Native session resume (`nativeResume: true` end-to-end)
- Worktree isolation + ownership fences shared with Path A delegation
- Approval callbacks (tool / network / write) with workbench UX hooks
- Honest eval taxonomy when CLI binary / auth is missing (no silent `unknown`)

### 3. Expand realistic multi-file TypeScript / Node benchmarks

Drive the suite strictly by **live real-LLM (`deepseek-chat`) Pass@1**, not oracle tool-loop scores:

- Grow multi-file TS/Node fixtures (package boundaries, ESM/`node --check`, vitest self-heal, incremental tsc).
- Gate PRs on live Pass@1 + AG-14 taxonomy regressions once a checked-in DeepSeek baseline exists (secret-safe skip without key).
- Retire oracle 100% as a quality signal; keep it only as a harness smoke.

### Recommended V7 thread split (non-overlapping)

| Thread | Scope | Why isolated |
|--------|-------|--------------|
| **V7-1 — Golden primitives + durability unify** | Deduplicate tools to 6 (+ optional delegate); merge durability/sandbox/watchdog mediation | Owns Path A tool surface + execution plane |
| **V7-2 — Native CLI adapters productionization** | Streaming, resume, worktree, approval callbacks for Claude Code / Codex / ACP | Owns Path B harness adapters only |
| **V7-3 — Live DeepSeek multi-file TS/Node benchmarks** | Expand fixtures; checked-in live Pass@1 baseline + CI gate | Owns eval truth; consumes V7-1 tool surface |

Suggested merge order into `agent`: **V7-1** first (tool surface), then **V7-2** ∥ **V7-3**, with live Pass@1 as the only quality bar that advances Path C.

Until a **live** (non-oracle) Path A / DeepSeek Pass@1 and at least one Path B live CLI score exist, treat **V6 100% Pass@1 as defect-repair + harness readiness**, not Grok Build parity.
