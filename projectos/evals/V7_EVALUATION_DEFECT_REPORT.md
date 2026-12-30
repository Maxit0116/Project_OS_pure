# V7 Path C (Dual-Engine Convergence) — Evaluation & Defect Report

**Branch:** `cursor/v7-path-c-dual-engine-convergence-e59c`  
**Base:** `agent` @ `ed1ec0ad` (`origin/graph` @ `4605068b` already contained — no extra frontend/radial-dial commits)  
**Generated:** 2026-12-30  
**Purpose:** Exact V7 Path C consolidated Pass@1 / gate / stress / realworld baseline + transition plan for **live DeepSeek Pass@1 → V8**.

## Consolidation contents

| Path | PR / ref | Deliverable |
|------|----------|-------------|
| Latest graph | `origin/graph` @ `4605068b` | Already ancestor of `agent`; radial-dial / frontend work preserved |
| V7-1 | #93 `cursor/v7-1-golden-primitives-dbee` | Default `golden` profile: 6 primitives `read_file` / `edit_file` / `write_file` / `glob` / `grep` / `bash`; deduplicated `durability/` → `sandbox/` / `watchdog/` single mediation plane; multi-turn `sessionMessages` continuity |
| V7-3 | #91 `cursor/v7-3-os-native-sandbox-0c53` | `OsSandboxWrapper` — macOS Seatbelt + Linux `bwrap` + soft-policy (fixed `ls -la` allow); wired into `runShellWithDurability` + `SubprocessWatchdog` |
| V7-2 | #94 `cursor/v7-2-native-cli-runtime-adapters-aa3e` | Unified ACP-style `CodingRuntimeSession`; hardened `ClaudeCodeAdapter` / `CodexCliAdapter`; `AcpJsonRpcAdapter`; `CodingEngineSelector` |
| V7-4 | #92 `cursor/v7-4-realworld-eval-suite-1fcb` | 10-task `--suite realworld` multi-file TypeScript commit-replay + outcome-first grading + aligned multi-turn turn accounting |

### Merge conflict resolutions (100% of features preserved)

- **`sandbox/index.ts` (#93 × #91):** Exported both V7-1 `CommandSandbox` / `GitSnapshotGuard` and V7-3 `OsSandboxWrapper` APIs from the canonical sandbox package (`durability/` re-exports remain thin facades).
- **`evals/runners/*` + `classifier.ts` (#93 × #92):** Kept V7-1 `toolProfile: "golden"` + multi-turn `sessionMessages` continuity; layered V7-4 outcome-first `write_file` aliasing across `edit_file` / `edit_patch` / `apply_patch` mutation tools (and `edit_file` in `MUTATING_TOOLS_RE`).

Diff vs `origin/agent`: **216 files**, +9817 / −744.

---

## Schema reduction — 17 tools → 6 golden primitives

| Profile | LLM-visible tools | Notes |
|---------|-------------------|-------|
| **`golden` (default)** | 6 — `read_file`, `edit_file`, `write_file`, `glob`, `grep`, `bash` | Coding sessions + eval runners (`toolProfile: "golden"`) |
| **`full` (opt-in / legacy)** | 16 named builtins (+ `mcp_dispatch` via `createBuiltinToolsWithMcp`) | LSP / diagnostics / multi-file / CodeGraph / test-impact packs |
| Optional | `delegate_subtask` | Opt-in when delegation enabled; not part of the default 6 |

Historical surface (`FULL_BUILTIN_TOOL_NAMES`, 16 first-class names; ~17 including MCP dispatch) collapses to 6 orthogonal Claude-Code/Codex-style primitives. Advanced tools remain explicit opt-in packs so Prompt Cache schemas stay slim.

---

## OS-native sandbox modes (V7-3)

| Mode | Platform | Behavior |
|------|----------|----------|
| `macos-seatbelt` | Darwin | Seatbelt profile confinement via harness `seatbelt-profile` |
| `linux-bwrap` | Linux | bubblewrap RO root + RW workspace/tmp + optional netns |
| `soft-policy` | Fallback | Argv allowlist (includes fixed soft allow for `ls -la`); always reported in result metadata |

Flow: ToolPolicy → optional `CommandSandbox` → `OsSandboxWrapper` → `SubprocessWatchdog`.

---

## ACP / CLI runtime readiness (V7-2)

| Component | Status |
|-----------|--------|
| `CodingRuntimeSession` | Unified ACP-style session contract |
| `ClaudeCodeAdapter` / `CodexCliAdapter` | Hardened streaming + resume helpers |
| `AcpJsonRpcAdapter` | JSON-RPC ACP transport |
| `CodingEngineSelector` | Engine selection / probe |
| `AgentToolLoopAdapter` | Path A bridge into the same session surface |

Path B live CLI (`claude` / `codex` on PATH + auth) remains **environment-gated** — adapters + unit/session tests are green; live binary runs still require a machine with those CLIs.

---

## Local CI verification (Graph CI + Features parity)

All jobs from `.github/workflows/graph-ci.yml` + `features.yml` passed locally after consolidation:

| Job | Result |
|-----|--------|
| Security / containment / SSRF | **5 files / 32 tests passed** |
| Features story-map + `features:check` | **9 tests** + check ok (2 fixtures) |
| Unit tests (projectos core; exclude sample/workbench/e2e) | **458 files / 3104 tests passed** (3 skipped) |
| Workbench typecheck | clean (zero errors) |
| Workbench vitest | **414 files / 2052 tests passed** |
| Desktop typecheck | clean |
| Desktop unit tests | **32 files / 122 tests passed** |

### Component spot-checks

| Scope | Result |
|-------|--------|
| `services/agent-tool-loop` (golden primitives, durability, sandbox, OS wrapper, watchdog, …) | **32 files / 285 tests passed** |
| `services/harness` runtime-adapters + shell-sandbox + seatbelt | **10 files / 111 tests passed** |

---

## V7 Agent Eval results

### Unit harness (`npm run test:evals`)

**83/83 passed** — classifier (21) + gate (11) + DeepSeek/OpenAI-compatible runner (17) + suite (34: core mock/Path A, sabotage/taxonomy/compare, soft-stop grading, AG-13 stress, V7-4 realworld mock + Path A oracle + fixture-fail-until-overlay).

### Eval suite inventory

| Suite | Tasks | Purpose |
|-------|------:|---------|
| `core` | 22 | Original Pass@1 coding suite (default CI) |
| `endurance` | 3 | AG-13 long-horizon multi-file |
| `stress` | 5 | AG-13 adversarial stress harness |
| `realworld` | 10 | V7-4 multi-file TypeScript commit-replay |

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
Avg duration: 7 ms
Telemetry: 888 in / 1776 out
Failure taxonomy: (none)
```

### Compare + AG-14 regression gate (`--compare mock,tool-loop --gate`)

```
Baseline mock-reference Pass@1 100.0%
Candidate tool-loop     Pass@1 100.0%
Pass@1 Δ: 0.0 pp | Pass@k Δ: 0.0 pp
Gate: PASS | Regressions: none | Taxonomy Δ: none
```

### AG-13 endurance

| Runner | Result |
|--------|--------|
| `mock` | Pass@1 **100.0% (3/3)** — avg turns 1.33 |
| `tool-loop` | Pass@1 **100.0% (3/3)** — avg turns 3.33; telemetry 128 / 256 |

### AG-13 stress harness (`--suite stress`)

```
Pass@1 100.0% (5/5)
Runner: stress-harness
Avg turns: 9.40
Avg duration: 225 ms
Failure taxonomy: (none)
```

### V7-4 realworld suite (`--suite realworld`)

| Runner | Result |
|--------|--------|
| `mock` | Pass@1 **100.0% (10/10)** — avg turns 1.10 |
| `tool-loop` | Pass@1 **100.0% (10/10)** — avg turns 3.10; telemetry 408 / 816 |

Tasks: `realworld-generic-narrowing`, `realworld-async-dedupe`, `realworld-event-sourcing`, `realworld-topo-scheduler`, `realworld-ndjson-stream`, `realworld-config-migrate`, `realworld-lru-ttl-cache`, `realworld-cli-parser`, `realworld-import-cycle`, `realworld-pagination-multiturn`.

### Live DeepSeek runner (missing key — CI-safe)

```
env -u DEEPSEEK_API_KEY npx tsx evals/cli.ts --runner deepseek --suite core --task bugfix-typo-constant
→ "[deepseek] DEEPSEEK_API_KEY is unset — tasks will be reported as skipped/errors (CI-safe)."
→ exit 0; no secret leakage in stdout/report
```

### Exact commands for live DeepSeek real-LLM evals (post-merge → V8)

**Immediately after V7 merges, run live `deepseek-chat` across both `core` (22) and `realworld` (10)** to measure the real-LLM Pass@1 & token impact of the 6-primitive core and drive V8:

```bash
cd projectos
export DEEPSEEK_API_KEY=…   # never commit; or --env-file ./path/to/.env.local

# Core (22) — Pass@1 + token impact of golden 6-primitive surface
npx --yes tsx@4.19.2 evals/cli.ts \
  --runner deepseek \
  --suite core \
  --concurrency 2 \
  --max-tokens 2048 \
  --max-run-tokens 150000 \
  --out ./eval-output-deepseek-core

# Realworld (10) — multi-file TS commit-replay under the same golden profile
npx --yes tsx@4.19.2 evals/cli.ts \
  --runner deepseek \
  --suite realworld \
  --concurrency 2 \
  --max-tokens 2048 \
  --max-run-tokens 150000 \
  --out ./eval-output-deepseek-realworld
```

### Path B live CLI runners

**Not executed on this host.** Neither `claude` nor `codex` binaries were on `PATH`. Live `--runner claude-code` / `--runner codex` remains blocked until a machine with those CLIs (and auth) is available. ACP/session unit coverage is green (see spot-check above).

### Interpretation

100% Pass@1 on mock, Path A oracle tool-loop, endurance, stress, and **realworld** proves fixtures, grader, V7-1..V7-4 integration, golden 6-primitive mediation, OS sandbox soft-policy fallback, outcome-first grading, and multi-turn turn accounting. The tool-loop runner still uses a **deterministic oracle model** — it measures engine+tool mediation, **not** live LLM judgment. Treat V7 scores as **harness + dual-engine readiness**. True coding quality for V8 must be driven by live `deepseek-chat` Pass@1 on **both `core` (22) and `realworld` (10)**.

---

## V8 transition — Live Pass@1 as the quality bar

V7 closed Path C dual-engine convergence: golden 6-primitive Path A surface, OS-native sandbox, production ACP/CLI adapters, and a realistic multi-file TS realworld suite. **V8 does not open four more feature threads.** It measures and climbs real-LLM Pass@1 under the converged surface.

### Immediate post-merge measurements

1. Live `deepseek-chat` Pass@1 + token totals on **`core` (22)** with `toolProfile: "golden"`.
2. Live `deepseek-chat` Pass@1 + token totals on **`realworld` (10)** with the same profile.
3. AG-14 taxonomy distribution on failures (no `unknown` over-classification).
4. Optional Path B live CLI score when `claude` / `codex` are available.

### Recommended V8 levers (data-driven)

| Lever | Trigger |
|-------|---------|
| Prompt / nudge / schema trim | Token inflation vs V6 full-surface baseline without Pass@1 gain |
| Edit/bash soft-policy / sandbox false denies | Permission taxonomy spikes on live runs |
| Realworld fixture / grader honesty | Oracle 100% but live Pass@1 << expected on specific tasks |
| ACP/CLI parity | Path A live ≫ Path B live on identical tasks |

Until live DeepSeek Pass@1 exists for **core + realworld**, treat **V7 100% oracle Pass@1 as dual-engine + harness readiness**, not Grok Build parity.
