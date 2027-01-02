# V8 Path C Consolidation — Evaluation & Defect Report

**Branch:** `cursor/v8-path-c-consolidation-1a13`  
**Base:** `agent` @ `598caab5` (`origin/graph` @ `4605068b` already ancestor — no extra frontend/radial-dial commits)  
**Generated:** 2026-12-30  
**Purpose:** Exact V8 Path C consolidated Pass@1 / gate / stress / realworld (16) baseline + transition plan for **live DeepSeek Pass@1 → V9**.

## Consolidation contents

| Path | PR / ref | Deliverable |
|------|----------|-------------|
| Latest graph | `origin/graph` @ `4605068b` | Already ancestor of `agent`; radial-dial / frontend work preserved |
| V8-1 | #98 `cursor/v8-offline-sandbox-toolchain-path-6c12` | Read-only local toolchain PATH injection + `npm_config_offline=true` in `OsSandboxWrapper` `bwrap` / Seatbelt; zero 60s `npx tsc` hangs in temp eval workspaces |
| V8-2 | #97 `cursor/v8-diff-verifier-ee28` | Git-native deterministic `tsc` / test verification gate + `CleanContextDiffVerifier` + 1-shot repair handoff in `AgentToolLoop` (`postEditVerifier`) |
| V8-3 | #99 `cursor/v8-3-wire-path-c-dual-engine-ae80` | `CodingEngineExecutorAdapter` + stream bridge + approval registry wired into `agent-orchestrator`, `local-api`, and desktop `projectOsService` |
| V8-4 | #96 `cursor/v8-4-realworld-harden-b2ac` | 100% behavioral `realworld` grading, fixed `event-sourcing` starter, AG-14 final-grader precedence, and **16** hard multi-file TypeScript tasks |

### Merge conflict resolutions (100% of features preserved)

- **`agent-tool-loop/types.ts` (#98 × #97):** Kept both `extraReadOnlyBinDirs` (V8-1 offline toolchain) **and** `postEditVerifier` (V8-2 DiffVerifier) on `AgentToolLoopOptions`. Imports, event union (`post_edit_verifier`), and re-exports from V8-2 retained.
- **Eval runners (auto-merge):** `deepseek-runner.ts` and `agent-tool-loop-runner.ts` both pass `extraReadOnlyBinDirs: hostToolchainBinDirs()` **and** `postEditVerifier: { enabled: true, maxRepairRounds: 2, typecheck: true, runTests: true }` — verified post-merge so live DeepSeek inherits offline `tsc` speed **and** the deterministic post-edit gate.

Diff vs `origin/agent`: **135 files**, +8451 / −77.

---

## Offline sandbox toolchain (V8-1)

| Piece | Behavior |
|-------|----------|
| `sandbox-toolchain.ts` | Discovers host `projectos/node_modules/.bin`; builds RO bind list |
| `OsSandboxWrapper` | Injects extra RO bin dirs onto PATH; sets `npm_config_offline=true` under `bwrap` / Seatbelt |
| Eval runners | `hostToolchainBinDirs()` → `extraReadOnlyBinDirs` for temp workspaces |

Eliminates the prior 60s `npx tsc` network hang when sandboxed shells run typecheck inside empty eval workspaces.

---

## DiffVerifier post-edit gate (V8-2)

| Piece | Behavior |
|-------|----------|
| `CleanContextDiffVerifier` | Independent critic over the coder's diff (optional) |
| `runWorkspaceVerification` | Deterministic `tsc` + tests in the workspace |
| Loop hook | When the coder attempts to stop after edits → verify → inject bounded repair prompt (max 1–2 rounds) |
| Default | **Off** in product options; coding eval runners enable explicitly |

Catches confirmation-bias misses (e.g. `node --test` green but `tsc` / barrel re-export failures).

---

## Dual-engine product wiring (V8-3)

| Component | Status |
|-----------|--------|
| `CodingEngineExecutorAdapter` | Path C executor for AgentToolLoop / CLI engines |
| `coding-engine-bridge` | Stream bridge into orchestrator event surface |
| `coding-approval-registry` | Approval handoff for sandboxed / policy-ask paths |
| `register-coding-engine-executors` | Registration into orchestrator |
| `project-os-local-api` + desktop IPC | `coding-runtime` contracts exposed end-to-end |

---

## Realworld suite expansion (V8-4)

| Metric | V7 | V8 |
|--------|---:|---:|
| Realworld tasks | 10 | **16** |
| Grading | outcome-first | 100% behavioral + AG-14 final-grader precedence |
| Starter fix | — | `realworld-event-sourcing` fixture corrected |

New tasks: `realworld-patch-applier`, `realworld-worker-pool`, `realworld-reactive-graph`, `realworld-jsonrpc-framer`, `realworld-wal-kv`, `realworld-retry-circuit-multiturn`.

---

## Local CI verification (Graph CI + Features parity)

All jobs from `.github/workflows/graph-ci.yml` + `features.yml` passed locally after consolidation:

| Job | Result |
|-----|--------|
| Security / containment / SSRF | **5 files / 32 tests passed** |
| Features story-map + `features:check` | **9 tests** + check ok (2 fixtures) |
| Unit tests (projectos core; exclude sample/workbench/e2e) | **466 files / 3146 tests passed** (3 skipped) |
| Workbench typecheck | clean (zero errors) |
| Workbench vitest | **414 files / 2052 tests passed** |
| Desktop typecheck | clean |
| Desktop unit tests | **32 files / 122 tests passed** |

### Component spot-checks

| Scope | Result |
|-------|--------|
| `services/agent-tool-loop` (incl. verifier, sandbox, durability, OS wrapper, watchdog) | **35 files / 307 tests passed** |
| `services/harness` (incl. `sandbox-toolchain`, seatbelt, runtime-adapters) | **40 files / 234 tests passed** |
| `services/agent-orchestrator` + `project-os-local-api.coding-engines` | **21 files / 212 tests passed** |

---

## V8 Agent Eval results

### Unit harness (`npm run test:evals`)

**85/85 passed** — classifier (23) + gate (11) + DeepSeek/OpenAI-compatible runner (17) + suite (34: core mock/Path A, sabotage/taxonomy/compare, soft-stop grading, AG-13 stress, V8-4 realworld mock + Path A oracle + fixture-fail-until-overlay).

### Eval suite inventory

| Suite | Tasks | Purpose |
|-------|------:|---------|
| `core` | 22 | Original Pass@1 coding suite (default CI) |
| `endurance` | 3 | AG-13 long-horizon multi-file |
| `stress` | 5 | AG-13 adversarial stress harness |
| `realworld` | **16** | V7-4 + V8-4 multi-file TypeScript commit-replay |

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
Avg duration: 76–91 ms
Telemetry: 736 in / 1472 out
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
| `tool-loop` | Pass@1 **100.0% (3/3)** — avg turns 2.33; telemetry 104 / 208 |

### AG-13 stress harness (`--suite stress`)

```
Pass@1 100.0% (5/5)
Runner: stress-harness
Avg turns: 9.40
Avg duration: 215 ms
Failure taxonomy: (none)
```

### V8-4 realworld suite (`--suite realworld`, 16 tasks)

| Runner | Result |
|--------|--------|
| `mock` | Pass@1 **100.0% (16/16)** — avg turns 1.13 |
| `tool-loop` | Pass@1 **100.0% (16/16)** — avg turns 2.13; telemetry 528 / 1056 |

Tasks: `realworld-generic-narrowing`, `realworld-async-dedupe`, `realworld-event-sourcing`, `realworld-topo-scheduler`, `realworld-ndjson-stream`, `realworld-config-migrate`, `realworld-lru-ttl-cache`, `realworld-cli-parser`, `realworld-import-cycle`, `realworld-pagination-multiturn`, `realworld-patch-applier`, `realworld-worker-pool`, `realworld-reactive-graph`, `realworld-jsonrpc-framer`, `realworld-wal-kv`, `realworld-retry-circuit-multiturn`.

### Live DeepSeek runner (missing key — CI-safe)

```
env -u DEEPSEEK_API_KEY npx tsx evals/cli.ts --runner deepseek --suite core --task bugfix-typo-constant
→ "[deepseek] DEEPSEEK_API_KEY is unset — tasks will be reported as skipped/errors (CI-safe)."
→ exit 0; no secret leakage in stdout/report
```

### Exact commands for live DeepSeek real-LLM evals (post-merge → V9)

**Immediately after V8 merges, run live `deepseek-chat` on the full 16-task `realworld` suite** to measure the real-LLM Pass@1 jump from V7's **5/10 (50%)** and drive V9:

```bash
cd projectos
export DEEPSEEK_API_KEY=…   # never commit; or --env-file ./path/to/.env.local

# Realworld (16) — primary V8→V9 quality bar under golden + offline tsc + DiffVerifier
npx --yes tsx@4.19.2 evals/cli.ts \
  --runner deepseek \
  --suite realworld \
  --concurrency 2 \
  --max-tokens 2048 \
  --max-run-tokens 150000 \
  --out ./eval-output-deepseek-realworld-v8

# Core (22) — regression check vs prior DeepSeek baselines
npx --yes tsx@4.19.2 evals/cli.ts \
  --runner deepseek \
  --suite core \
  --concurrency 2 \
  --max-tokens 2048 \
  --max-run-tokens 150000 \
  --out ./eval-output-deepseek-core-v8
```

### Path B live CLI runners

**Not executed on this host.** Neither `claude` nor `codex` binaries were on `PATH`. Live `--runner claude-code` / `--runner codex` remains blocked until a machine with those CLIs (and auth) is available. V8-3 dual-engine product wiring unit coverage is green (see spot-check above).

### Interpretation

100% Pass@1 on mock, Path A oracle tool-loop, endurance, stress, and **16-task realworld** proves fixtures, grader, V8-1..V8-4 integration, offline sandbox toolchain PATH, DiffVerifier post-edit gate, and dual-engine orchestrator/local-api wiring. The tool-loop runner still uses a **deterministic oracle model** — it measures engine+tool mediation, **not** live LLM judgment. Treat V8 scores as **harness + Path C product readiness**. True coding quality for V9 must be driven by live `deepseek-chat` Pass@1 on the full **16-task `realworld`** suite (and `core` regression).

---

## V9 transition — Live Pass@1 as the quality bar

V8 closed Path C consolidation: offline sandbox toolchain, DiffVerifier repair gate, dual-engine product wiring, and a hardened 16-task realworld suite. **V9 does not open four more feature threads.** It measures and climbs real-LLM Pass@1 under the consolidated surface.

### Immediate post-merge measurements

1. Live `deepseek-chat` Pass@1 + token totals on **`realworld` (16)** with `toolProfile: "golden"` + offline toolchain + `postEditVerifier`.
2. Live `deepseek-chat` Pass@1 + token totals on **`core` (22)** for regression vs V6/V7 DeepSeek baselines.
3. Measure jump from V7's **5/10 (50%)** realworld Pass@1 → V8's 16-task suite under the new gates.
4. AG-14 taxonomy distribution on failures (no `unknown` over-classification).
5. Optional Path B live CLI score when `claude` / `codex` are available.

### Recommended V9 levers (data-driven)

| Lever | Trigger |
|-------|---------|
| DiffVerifier repair prompt / max rounds | Live failures that oracle verifier would have caught but model ignored |
| Offline toolchain / soft-policy false denies | Permission taxonomy spikes or missing `tsc` on live runs |
| Realworld fixture / grader honesty | Oracle 100% but live Pass@1 << expected on specific new tasks |
| Dual-engine product path | Desktop/local-api coding runs diverge from eval tool-loop mediation |
| ACP/CLI parity | Path A live ≫ Path B live on identical tasks |

Until live DeepSeek Pass@1 exists for **realworld (16)**, treat **V8 100% oracle Pass@1 as Path C consolidation readiness**, not Grok Build parity.
