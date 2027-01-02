# V5 Core Coding Agent — Evaluation & Defect Report

**Branch:** `cursor/v5-core-coding-agent-consolidation-88a1`  
**Base:** `agent` @ `7bac68d2` (`origin/graph` @ `4605068b` already contained — no extra frontend/radial-dial commits)  
**Generated:** 2026-12-30  
**Purpose:** Exact V5 consolidated Pass@1 / gate / stress baseline + prioritized coding-agent gaps for **V6**.

## Consolidation contents

| Path | PR / ref | Deliverable |
|------|----------|-------------|
| Latest graph | `origin/graph` @ `4605068b` | Already ancestor of `agent`; radial-dial / frontend work preserved |
| V5-1 | #81 `v5-1-atomic-multifile-ast-refactor-27a6` | `apply_multi_file_patch` atomic transactional multi-file editing + `refactor_symbol` AST rename/import updates |
| V5-2 | #83 `v5-2-typescript-lsp-bridge-ea65` | In-process `TypeScriptSymbolBridge` + `lsp_definition` / `lsp_references` / `lsp_type_info` / `lsp_diagnostics` |
| V5-3 | #84 `v5-3-subagent-delegation-a053` | Opt-in `delegate_subtask` + `SubagentWorktreeCoordinator` with depth/budget/ownership guards |
| V5-4 | #82 `v5-4-test-impact-deepseek-eval-2873` | `select_impacted_tests` + live `--runner deepseek` / OpenAI-compatible eval runner |

Integration glue on this branch:

- All V5 tools preserved in `createBuiltinTools()` / `AGENT_TOOL_LOOP_BUILTIN_NAMES` / public `index.ts` exports (union of V5-1..V5-4).
- `delegate_subtask` remains opt-in via `AgentToolLoopOptions.delegation` (registered by the loop engine when depth allows).
- Default system prompt mentions `select_impacted_tests`, diagnostics self-heal, and LSP navigation tools.
- `phase-infer` routes `select_impacted_tests` + LSP navigation → verifier; `delegate_subtask` → planner; multi-file/AST edits stay coder.
- Workbench `node-compat.d.ts` `statSync` stub gained `mtimeMs` so V5-2 LanguageService host typechecks cleanly.

Diff vs `origin/agent`: **41+ files**, +8577 / −53 (plus consolidation type/test glue).

### Built-in coding tools after consolidation

`read_file`, `list_dir`, `glob_files`, `grep_search`, `edit_patch`, `edit_file_patch`, **`apply_multi_file_patch`**, **`refactor_symbol`**, `run_shell`, `codegraph_query`, **`lsp_definition`**, **`lsp_references`**, **`lsp_type_info`**, `lsp_diagnostics`, `run_diagnostics`, **`select_impacted_tests`**, `mcp_tools`  
(+ opt-in **`delegate_subtask`** when `delegation` is enabled).

---

## Local CI verification (Graph CI + Features parity)

All jobs from `.github/workflows/graph-ci.yml` + `features.yml` passed locally after consolidation:

| Job | Result |
|-----|--------|
| Security / containment / SSRF | **5 files / 32 tests passed** |
| Features story-map + `features:check` | **9 tests** + check ok (2 fixtures) |
| Unit tests (projectos core; exclude sample/workbench/e2e) | **454 files / 3000 tests passed** (3 skipped) |
| Workbench typecheck | clean (zero errors) |
| Workbench vitest | **414 files / 2052 tests passed** |
| Desktop typecheck | clean |
| Desktop unit tests | **32 files / 122 tests passed** |

V5 component spot-check (`services/agent-tool-loop` full suite — multi-file transaction, AST refactor, LSP bridge, delegation, test-impact, durability, model-tiering, checkpoint, watchdog, sandbox, context, planning, compaction, tools, loop-engine): **29 files / 223 tests passed**.

---

## V5 Agent Eval results

### Unit harness (`npm run test:evals`)

**61/61 passed** — classifier (15) + gate (11) + DeepSeek/OpenAI-compatible runner (10) + suite (25: core mock/Path A, sabotage/taxonomy/compare, AG-13 stress harness).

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
Avg turns: 2.18
Avg duration: 7 ms
Telemetry: 736 in / 1472 out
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
Avg duration: 226 ms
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
# optional overrides:
# export DEEPSEEK_BASE_URL=https://api.deepseek.com
# export DEEPSEEK_MODEL=deepseek-chat

npx --yes tsx@4.19.2 evals/cli.ts \
  --runner deepseek \
  --suite core \
  --concurrency 2 \
  --max-tokens 2048 \
  --out ./eval-output-deepseek

# or npm script:
npm run eval:deepseek
```

Single-task smoke:

```bash
npx --yes tsx@4.19.2 evals/cli.ts \
  --runner deepseek \
  --model deepseek-chat \
  --task bugfix-typo-constant \
  --out ./eval-output-deepseek-smoke
```

### Path B live CLI runners

**Not executed on this host.** Neither `claude` nor `codex` binaries were on `PATH`. Live `--runner claude-code` / `--runner codex` remains blocked until a machine with those CLIs (and auth) is available.

### Interpretation

100% Pass@1 on mock, Path A oracle tool-loop, endurance, and stress proves fixtures, grader, V5-1..V5-4 module integration, AG-14 classifier/gate, and AG-13 harnesses. The tool-loop runner still uses a **deterministic oracle model** — it measures engine+tool mediation, **not** live LLM judgment. Treat V5 scores as **harness + module readiness**, not Grok Build–parity agent quality.

Live DeepSeek is wired and CI-safe when the key is absent; a real Pass@1 baseline requires `DEEPSEEK_API_KEY` on a machine with egress to DeepSeek (or another OpenAI-compatible endpoint via `DEEPSEEK_BASE_URL`).

`delegation` / durability / modelTiering remain **opt-in** on `AgentToolLoopOptions` (off by default for back-compat). Production Agent mode still needs a default-on policy + real `resolveModel` before everyday runs inherit V4/V5 behavior.

---

## Remaining coding-agent gaps vs Grok Build (V6 scope)

Strictly scoped to real software-engineering / coding-agent capability. Product UX polish is out of scope unless it blocks capability.

### P0 — Live-model truth & production defaults

1. **Live-model Pass@1 gate (DeepSeek / OpenAI-compatible)**  
   Run `--runner deepseek` against the 22-task core suite with a checked-in baseline JSON; fail PRs on Pass@1 / taxonomy regressions once stable. Secrets stay out of git (`DEEPSEEK_API_KEY` / Secret Store only).

2. **Default-arm durability + tiering + selective V5 tools in production Agent mode**  
   Flip orchestrator defaults so checkpoint/resume, stuck-loop, sandbox, git snapshot, model tiering, and (where safe) LSP bridge + test-impact selection are on for real runs. Keep evals opt-in for speed. Set `nativeResume: true` end-to-end.

### P1 — Durable language intelligence & git/PR coding workflow

3. **Durable LanguageService / LSP session lifecycle**  
   V5-2 is in-process TypeScript LanguageService with per-call host rebuild. Still missing: long-lived session cache across turns, incremental file watching, rename-via-LSP, workspace symbols, and non-TS languages (Python/Go/Rust) via real LSP clients.

4. **Live git-PR coding workflow tools**  
   V5-4 shipped test-impact selection but not the PR loop. Missing: branch create/push, checks status, review-comment ingest, and CI-failure → agent resume as first-class tools.

### P2 — Sub-agent productization & Path B contract

5. **Default-safe sub-agent fan-out policy**  
   `delegate_subtask` works behind an opt-in flag. Need production policy: when to fan out, ownership fence defaults, merge/reconcile UX in trajectory, and cancel/lease observability in the workbench.

6. **Path B live contract drift**  
   Scheduled capture from current Claude Code / Codex versions; auth / missing-binary / multi-window `cwd` probes in eval taxonomy.

---

## Recommended 4 non-overlapping parallel threads for V6

| Thread | Scope | Why isolated |
|--------|-------|--------------|
| **V6-1 — Live DeepSeek Pass@1 gate + secret-safe CI** | Checked-in DeepSeek/OpenAI-compatible baseline; CI job that skips without secret and gates with secret; taxonomy regression thresholds | Owns eval runner baselines + CI secret plumbing only |
| **V6-2 — Durable multi-language LSP sessions** | Long-lived TS LanguageService cache + watch; workspace symbols / LSP rename; pluggable LSP client for Python/Go | Owns language-server lifecycle; consumes V5-1 apply APIs without owning git/PR |
| **V6-3 — Git/PR coding workflow tools** | Branch create/push, checks status, review comments, CI-failure resume hooks wired into AgentToolLoop | Owns git/PR tool surface; consumes V5-4 test-impact + V5-2 diagnostics |
| **V6-4 — Production default-on policy + sub-agent UX** | Orchestrator defaults for durability/tiering/LSP/test-impact; safe `delegation` policy; trajectory/workbench visibility for child tasks | Owns product defaults + coordinator UX; does not own LSP protocol or git APIs |

Suggested merge order into `agent`: **V6-1** first (truth baseline), then **V6-2** ∥ **V6-3**, then **V6-4** once live Pass@1 + LSP/PR tools exist to justify default-on.

Until a **live** (non-oracle) Path A / DeepSeek Pass@1 and at least one Path B live CLI score exist, treat **V5 100% Pass@1 as integration + module readiness**, not Grok Build parity.
