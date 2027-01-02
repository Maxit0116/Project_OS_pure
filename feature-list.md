# Feature Status

Snapshot of `Maxit0116/Project_OS_pure` branch `graph` (tip recorded **2026-12-22**: `d4b823c`). Status reflects source and automated tests, not full desktop or external-runtime acceptance unless a tier says otherwise.

**Verification tiers** (use these labels; do not read “Implemented” alone as production-ready):

| Tier | Meaning |
| --- | --- |
| `contract-tested` | Contracts / LocalApi / vitest (or equivalent) pass; no claim of desktop or live provider acceptance |
| `local-e2e-verified` | Observed on a local Electron / workbench run on a developer machine (not a clean second machine) |
| `live-verified` | Observed against real external systems (OAuth mailbox, paid provider, notarized download, second Mac, etc.) |
| `partial-prototype` | Source landed; incomplete wiring, cloud config pending, or later phases not started |

Product-memory docs above this date had stalled around **2026-11-30** / `35b56f75`. Wave 2 consolidation (**PR #44**, 2026-12-17) and Dec 18–22 product surfaces are recorded below.

## Implemented foundations

| Area | Status | Tier | Evidence / boundary |
| --- | --- | --- | --- |
| Project structure map | Implemented | `local-e2e-verified` | C4-style graph, workspace bootstrap, AI-assisted graph completion. Navigation/context only; does not independently grant file-write permission. |
| Agent execution | Implemented foundation | `contract-tested` / `local-e2e-verified` | Model gateway, scoped tool policy, local harness, run events, persisted records. Packaged-app six-question acceptance still open. |
| Context and code facts | Implemented foundation | `contract-tested` / `local-e2e-verified` (sample desktop + packaged app) | Context assembly, retrieval, code-intelligence, plus a read-only CodeGraph sidecar for symbol lookup, callers, and file facts. Function Map stays the architecture view. Local `dist:mac` arm64 and Rosetta x64 packages index without a global `codegraph` CLI; missing runtime falls back to the legacy index. Model-backed Ask quotes were checked on a sample copy. A second Mac and a physical Intel machine are still unverified. |
| Change review and recovery | Implemented foundation | `contract-tested` / `local-e2e-verified` | Diff surfaces, recoverable apply, verification evidence. Desktop harness acceptance questions remain unchecked on a clean machine. |
| Graph CI (PRs targeting `graph`) | Expanded (Wave 3D, 2026-12-22) | `contract-tested` | `.github/workflows/graph-ci.yml`: security/containment/SSRF, features check, projectos core unit (exclude sample + workbench + e2e), workbench typecheck (clean), **workbench vitest**, **desktop typecheck** (projectos + workbench + desktop `npm ci --ignore-scripts`), **desktop unit tests**. Playwright Electron E2E is a local scaffold only (`projectos/e2e/`). |

## Wave 2 local backend (PR #44, merged 2026-12-17)

Consolidation of #41 → #40 → #42 → #43 onto `graph` (`20166a4e`).

| Stream | Scope | Tier | Notes |
| --- | --- | --- | --- |
| 2A (#41) | CI/typecheck baseline; persisted-run interrupt reconcile | `contract-tested` | Workbench typecheck allowlist cleared; `persisted-run.api` green in Graph CI unit job |
| 2D (#40) | Large-file multi-region (`exact-edits`), subdirectory verification, schema audit | `contract-tested` | Live large-file Agent edit was previously observed on one Mac; re-acceptance after Wave 2 not claimed here |
| 2C (#42) | Loops offline queue startup auto-settle; local node ACL / RunBinding | `contract-tested` | Desktop auto-settle UI + live OAuth/mailbox still open |
| 2B (#43) | Hierarchical harness delegate, live waiting, Ask/Plan shared discovery, 4-state `requestDecision` | `contract-tested` | Deep-graph / Ask-Plan reuse / packaged acceptance still open |

## Dec 18–22 product surfaces (on `graph` tip `d4b823c`)

| Area | Status | Tier | Evidence / boundary |
| --- | --- | --- | --- |
| Asset Library | Source on `graph` (`e2d4c874`+) | `partial-prototype` / `contract-tested` | M0–M8 code + contracts/tests landed; Composer/Marketplace/Harness wiring present. Cloud R2/Worker secrets and live CDN cutover **not** configured → not `live-verified`. |
| Reminder Graph team board + chat-digest scheduler | Source on `graph` (`8d9be378`) | `contract-tested` / `partial-prototype` | `ReminderTeamBoard`, digest proposal cards, `chat-digest` services + store tests. Live team multi-user / paid digest model path not claimed. |
| Diagram Graph generation / stage pager / agent tool | Source on `graph` (`e6363b54`, `0ddf45a7`, `d4b823c`) | `contract-tested` / `partial-prototype` | Overlay, verification, i18n, agent diagram tool + tests. Packaged-app diagram acceptance not re-run for this tip. |
| Agent Pool decision trace (P0) | Source on `graph` (`d4b823c`) | `contract-tested` | Observed-only Outcome lens + decision dots; unit tests. P1–P4 (declared protocol, Ask/Plan/Debug/Loop coverage, polish) **not started**. |
| Live node quick card / HUD / capture folder stack | Source on `graph` (`e2d4c874`, `5eaf9dd8`, `b95cff02`) | `partial-prototype` | UI + contract surfaces; treat as prototype until desktop E2E covers them. |
| GitHub Graph history / commit accordion polish | Source on `graph` | `partial-prototype` / `contract-tested` | Swimlane/rails/commit chrome refinements; dirty-tree repair remains earlier `contract-tested` / local-observed. |

## Active product work (carried forward)

| Area | Status | Tier | Next evidence |
| --- | --- | --- | --- |
| Loops Graph (workflow studio + connectors + dual entry) | Active on `graph` | `contract-tested` (security/ACL/offline queue); live connectors `partial-prototype` | Six goals + connector inventory + Gmail read-only plan retained. Live OAuth/paid provider **未配置**. Offline event queue: LocalApi/IPC + Wave 2C auto-settle **contract-tested**; desktop UI settle covered by E2E scaffold only. |
| Pure Voice assistant | Source on `graph` | `partial-prototype` / `contract-tested` | Phase 1–2 + KWS/DeskDive path in source/tests. Packaged-app / live Mac DeskDive acceptance still open. |
| Product Lab desktop panel | Source on `graph` | `contract-tested` | Right-edge panel + jump/sync + pointer passthrough tests. |
| Session Graph confirm jump | Source on `graph` | `contract-tested` | 「等你确认」 → earliest pending Chat confirmation; verify against real Chat cards on desktop. |
| Spatial product direction | Active | `partial-prototype` | Capture sessions, annotations, pins, UI stencils, visual intent — need one end-to-end user flow. |
| Backend completion loop | Active validation | `contract-tested` / `local-e2e-verified` (historical) | Complete a scoped change, inspect evidence, restart/interrupt, review/undo without unintended re-application — re-verify after Wave 2. |
| Structure-graph quality | Active | `local-e2e-verified` (sample) | Check maps on unfamiliar repos; cut-off reply retries once then fails. |
| Node harness / hierarchical agent protocol | In progress; Wave 2B closed several local gaps | `contract-tested` | Durable decisions, planner delegate, Ask/Plan discovery, batch callees **contract-tested**. Remaining: deep-graph evidence, packaged six-question acceptance, external runtime NH-1/NH-7. |
| Packaged macOS app (S6/S8/S9) | Passes on one Mac historically | `local-e2e-verified` | Not clean machine / second account / quarantined download / real Intel Mac / notarized Developer ID. |
| Repositories other than the sample (S7/S8) | Observed on nine besides sample | `local-e2e-verified` | Their own builds/tests not run; >8k files and non-DeepSeek providers open. |
| Plain-language map / language options (S10) | Observed in dev app | `local-e2e-verified` | Packaged rebuild / legend / per-file rewrite still open. |
| Connections that say what they are for (S11) | Observed in dev app | `local-e2e-verified` | Upper-level live language switch and packaged rebuild open. |
| Electron E2E scaffold (Wave 3D) | Scaffold on `graph` | `partial-prototype` | `projectos/e2e/` Playwright Electron fixtures + 4 flow specs; run locally against a built bundle (`PROJECTOS_ELECTRON_APP`). Not CI-gated. |

## Future directions

- Shared team workspaces and collaboration.
- Organization accounts, administration, and billing.
- Hosted development environments and OS-level command isolation.
- General fleet/cross-run scheduling. Full external-runtime integration remains planned in NH-1/NH-7.
- Vector search and broader repository coverage.
- Asset Library cloud CDN cutover; Agent Pool decision-trace P1+.

These are product possibilities, not current release claims. Revisit only when user evidence justifies expanding scope.
