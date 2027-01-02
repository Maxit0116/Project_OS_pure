# Project OS — Build Plan

**Date:** 2026-10-27; hackathon priorities revised 2026-10-29; issue/fix-plan review 2026-10-31; shipability focus 2026-11-03
**Status:** **Current priority is shipability: the whole product must work for a real person on the built desktop app.** §0 defines what that means, the contract we ship against, the measured baseline, and gates S0–S6. §15 (H0–H4) is the detailed plan for the cross-component gate S3 and remains valid beneath §0. §14 records earlier progress. Earlier B0–B9/R0–R6 release requirements are longer-term reference, not prerequisites for shipping.
**Audience:** Engineers implementing the desktop product, node harness, execution adapters, and user interface.
**Product type:** Development; local-first, single-user Electron application.

## 0. Shipability — the current priority (2026-11-03)

**Goal:** the whole product works for a real person on the built desktop app. This section outranks §§10–12 and the ordering in §15. §15 (H0–H4) is the detailed plan for gate S3 below; everything else is ordered around it.

**Definition of shippable.** A person launches the built app, opens a project, configures a model, and completes the described user experience — ask, change a file, change across components, debug, stop and undo — with honest results. Each step is proven by an *observed run of the built app*, recorded in `progress.md` with date, commit and model profile. Passing unit tests, a typecheck count, or an "implemented" label does not pass a gate by itself.

### 0.1 The contract we ship against

We do not write a new spec. The product is done when it behaves as already described in these places. The behaviours below are the ship-critical extract; the sources stay authoritative, so do not copy long-form text from them into this plan.

| Contract | Authoritative source |
|---|---|
| User experience | §1.1 success example; §4.1–4.5 (workspace, executor picker, intent card, decisions and waiting, run inspector); README demo Script A (feature change) and Script B (bug fix) |
| Agent logic | `agent-requirements.md` Part 2 (layered agents, one human gate, validation, write authorization) and Part 5 (invariants); `docs/features/Hierarchical-Agent-Protocol-Dev-Plan.md` §1 and §3; §6 of this plan (lifecycle) |
| Agent and model settings | `.projectos/settings.json` (`execution.mode`, `changeExecutionPolicy`, `thinkingDepth`, `modelProfiles`, `agentProfiles`); `projectos/contracts/agent-harness-config.ts` (permissions, sandbox, model-harness); executor selection precedence in §4.2 |
| Acceptance questions | `docs/features/Agent-Harness-Eval-Checklist.md`, the six desktop questions |

**User experience the build must exhibit**

1. The person opens a local repository, sees its graph, and can start Ask, Plan, Change or Debug from global, node or file context (§4.1).
2. The executor picker lists only models that are actually configured. A missing model shows a "configuration required" state with a Manage action; the app never silently substitutes another model or a mock (§4.2).
3. A request produces one intent card — goal, effects, assumptions, acceptance checks, and questions only where the repository cannot answer — and one approval (§4.3; `agent-requirements.md` §2.3).
4. After approval the work continues without more prompts unless its effects expand. Waiting is visible on the map and in chat, and answering resumes the same run (§4.4).
5. The run inspector shows the task tree, executor, phase, usage, proposed versus applied changes, and verification as passed, failed or not run. Success is never inferred from the agent's closing sentence (§4.5).
6. Every applied change is undoable as one task. Stop cancels without a half-applied diff. Killing the app marks the run interrupted and never re-applies files (checklist: 恢复).
7. Replies match the language of the request (`agent-requirements.md` Part 1, item 4). Errors are actionable and keep the user's request.

**Agent logic the build must exhibit**

1. Every node has a stable harness; the executor is interchangeable; a node is not a running process (§1).
2. The master starts from the immediate graph and drills down through inspect, list, read and consult. It checks the repository before asking, and asks only about missing intent (H1).
3. Planners write nothing. Only leaf agents propose changes, one file each. The renderer and the model can never widen their own write scope (`agent-requirements.md` Part 5).
4. Interface contracts exist before dependent tasks run. A consumer receives its producer's actual result. The parent checks the combined result and gets one bounded repair attempt (H2).
5. An independent validation phase precedes apply, and the server rechecks authorization and snapshot freshness. Model output is never authority.
6. Multi-file changes commit as one transaction with task-level undo, and verification is reported honestly.
7. Budgets and usage are visible and Stop works. A step that did not happen is never displayed.

**Settings the shipped build defaults to**

| Setting | Ship default | Note |
|---|---|---|
| Model profiles | At least one callable profile is required | The sample project currently has **zero**. First run must lead the user to configure one; nothing is chosen silently. |
| `execution.mode` / `changeExecutionPolicy` | `auto` / `automatic` | One human gate (the intent); `review_first` stays an optional advanced mode, off by default. |
| `thinkingDepth` | `medium` | Controls appear only where the selected adapter supports them. |
| Tool permissions | Deny > Ask > Allow; unknown shell or network asks | Sandbox is soft only (`softOnly: true`). State this in release notes; OS isolation is out of scope. |
| Verification commands | Unset means `not_run` | Never shown as passed. |
| Credentials | Held by the secret store, not in `settings.json` | Check that the first-run flow uses it. |

### 0.2 Measured baseline (2026-11-02, branch `graph` at `fe3f53f` plus uncommitted work)

| Check | Result |
|---|---|
| Desktop bundle: `cd projectos/desktop && npm run build` | **Pass** (exit 0, about 23 s); main, preload and renderer all build |
| Core typecheck: `cd projectos && npm run typecheck` | **Fail**, 120 errors (114 in source files, 6 in tests) |
| Core package build: `tsc -p tsconfig.build.json` | **Fail**, 113 errors |
| Workbench typecheck | **Fail**, 77 errors, all in source files |
| Desktop typecheck | **Fail**, 162 (main) + 174 (renderer) errors |
| Unit and agent-flow tests | Not re-run. R0 baseline (2026-10-28): 1,568 pass / 131 fail; agent-flow 90 pass / 50 fail |
| App launch with a live model request | **Not observed at this baseline** (the sample project had no model profile). Observed on 2026-11-04 at gate S1; see the S1 result in §0.3. |

So the app bundles, but the project's own build scripts fail, and no live request has ever completed. Logs are not committed; rerun the commands above to reproduce.

**Type-error triage (core, 120).** About 43 are `exactOptionalPropertyTypes` mismatches (an `undefined` passed to an optional property) and about 12 are Node child-process typings in desktop main. Both groups are mechanical. The remaining ~65 are contract drift between schemas and their callers. Some are probably real defects. Examples to check at runtime before fixing or dismissing:

- `attachment-resolver.ts`: `attachment_unavailable` is not a `ProjectOSErrorCode`, and `omissionReason` is missing from the attachment type, so a parser may drop it.
- `agent-orchestrator/index.ts:7431`: run status `interrupted` is not accepted. `:295`: `skippedStaleCount` is missing.
- `debug-session-service.ts:64` reads `nodeId` on a global scope.
- `explicit-context-assembler.ts:3` imports an export that does not exist (`ContextAttachedPayload`).
- `project-os-local-api.ts:1587` returns the wrong type.

### 0.3 Ship gates

Each gate passes only by an observed run on the built app (see the definition above). Order: S0, then SH (the node harness, pulled forward from H5 on the owner's direction), then S1. SH comes before S1 because no live credential is available yet: with one production dispatch path, the whole flow runs on the deterministic executor now, and the live model drops into the same slot later.

| Gate | What must be true | Pass evidence |
|---|---|---|
| **S0 — It builds** | Core build, and core, workbench and desktop typechecks, are clean from a fresh install. Fix the candidate real defects in §0.2 first, then the mechanical groups. | The commands in §0.2 exit 0; `npm run build` in `projectos/desktop` still passes. |
| **SH — Node harness** | Pulled forward from H5. A task is dispatched through `NodeExecutorAdapter` with a production `createScopedHarnessHost` backed by real inspect, list, read, consult, delegate, decision and proposal-staging operations. The built-in model session and the deterministic fake both run through that exact path, the parent's executor choice is inherited by children, and swapping the registered executor changes which one runs without changing graph, node or task identities. `AgentOrchestrator` stays the only hierarchy scheduler. External CLI/SDK runtimes are still out of scope. | Observed in the running app: a request on the fake executor completes through the harness path from intent card to proposal; the same request on the built-in model path (once S1 has a credential) still behaves as before. |
| **S1 — First run** | Launch → open project → add a model profile and key → a read-only Ask returns an answer that cites a file. An empty profile list shows "configure a model", not a mock run. Demo or fixture mode is visibly separate. | Recorded manual run: app, model, project, answer. |
| **S2 — Single-file change** | Script A at file level: select file → request → intent card → approve → diff → apply → honest verification → undo. | Checklist questions 行动, 验证, 恢复 (partial). |
| **S3 — Cross-component change** | The headline demo: §15 H0–H4 (profile API plus UI example), including one question and answer that resumes the same run, and Stop. | H4 acceptance in §15. |
| **S4 — Debug and interruption** | Script B end to end. Kill the app mid-run: run shows interrupted and is not re-applied. An out-of-scope write or unknown shell command is denied or asked, with an audit event. | Checklist questions 恢复, 治理, 改进. |
| **S5 — Surface audit** | Walk every top-level surface once on the built app and record works / fixed: graph map, chat, Agent Flow, diff review and pending changes, code editor, terminal, browser, debug harness, settings, spatial captures and UI stencils, loop graph, session graph, file tree, command palette, welcome screen. Every surface ships working; none is hidden (owner decision, 2026-11-03). | A table in `progress.md`; no visible control reaches a crash or dead end. |
| **S6 — Package and install** | `npm run dist:mac` produces an app that launches on a machine without dev tooling. Data and secret locations are documented. An unsigned, un-notarized build is acceptable for now (owner decision, 2026-11-03). | Recorded run on a clean machine or user account. |

**S0 result (2026-11-04): the type and build half passes; test triage is open.** `npm run typecheck` and `npm run build` in `projectos`, `tsc -p tsconfig.json` in `workbench`, and both `tsc` configs in `desktop` all exit 0 (were 120 / 113 / 77 / 163 + 175), and `npm run build` in `desktop` still passes. Root cause of the "build is broken" feeling: the core package had no `@types/node` and compiled against a hand-written ambient shim (`validation/node-compat.d.ts`) that only worked while `@types/node` 26 leaked in through the workbench's vite import; core now declares `@types/node` ^22, the shim is excluded from the core and desktop programs, and the desktop tsconfigs list `../shared`, `../workbench/vite` and one voice file they were already importing. Real defects the diagnostics exposed and that are now fixed: `saveFileWithHistory` stored a Promise as `currentWork` (the second save threw); `getMapArtifact` rendered browser and note attachments as "undefined"; `attachment_unavailable` was not a declared error code; the attachment chips on sent messages had a remove button that threw; a constructor symbol would crash the outline; two resize handles had no value; the Agent Flow `blocked` outcome had no label. Also fixed after the owner's answers (2026-11-04): **the sample.** The graph that sample-dependent tests expect (`feat_login`, 24 nodes) existed only in the committed fixture mirror; the sample's git-ignored `.projectos` held a 7-node scan, so a fresh clone could not pass them. Added `fixtures:restore` (reconciler `restore [--force]`, which fills in missing files from the mirror and reports a graph or tree that differs) and a vitest global setup that runs it before every core test run. Restored the sample source file `projectos-blocks/loaders/dashboard.ts` that `app/dashboard/page.tsx` imports and that was never committed, removed a dead `POST` handler in `app/api/notifications/route.ts` (it did not compile: missing import, a column that does not exist; no UI path called it), and curated the fixtures for `lib/hooks/useNotifications.ts`. `fixtures:check` passes (106 managed/indexed files, 24 nodes), and in a scratch install the sample passes `tsc --noEmit` and `next build` (28 routes, `/dashboard` prerendered from a seeded database). **The sanitizer.** `sanitizeLegacyProjectGraph` now takes its allowed keys from the strict Zod schemas instead of hand-kept lists, so `authored`, `views`, owners, notes, open questions, `standalone` and `sourceKind` survive every repair and AI scan; views anchored on a missing node or with a duplicate key are dropped, file relations that lose an endpoint (or break the schema's own cross-checks) are dropped one by one instead of costing the whole graph. New `workspace-bootstrap.sanitize.test.ts` (6 tests; 5 of them fail against the old lists). Not yet observed on a live scan (that needs a model: S1). **Open for the rest of S0:** the full core run is 1709 pass / 103 fail (1812 tests; the first number now includes the validation, desktop and workbench suites, so it is not comparable with the earlier 863 / 130 over 993; none of the tests that passed before fails now). The 103 are older drift, in four groups: the R1 approval requirement (about 45; tests start a model run, or apply a run, without an approved intent), stubs written for the old intent-discovery format (5), real-preview suites that need `npm install` inside `sample-graph-saas` (27; they fail with `Cannot find module .../node_modules/prisma`, an environment gap, not a code defect), and about 25 others (missing demo scenario files, tests that poke private fields, a stale Team-mode IPC assertion, environment-bound Monaco and terminal tests). They are listed in `progress.md`; none was changed to pass. Test edits, each because the test encoded a stale assumption (reasons in `progress.md`): the reconciler's file and node counts (100 / 23 to 106 / 24), the code-diagram node name (basename by design), the work-group test (assumed an empty map), the empty-graph test helper (now also drops node-scoped map seeds), and my own SH-4 subtree test (used node ids from the 7-node scan graph). The reconciler's CSS stub now ignores `@import` and `composes:` inside comments and strings, which its own test required.

**S1 result (2026-11-04): passes, observed on the built app.** Evidence is a recorded manual run, not a test. App: the `electron-vite build` output launched directly (`electron out/main/index.js`, so the production renderer, not the dev server), Electron 33, a brand-new `--user-data-dir`, a disposable copy of the curated sample (24 nodes), Chinese locale. Only the native folder dialog was stubbed (through the main-process inspector); every click after it went through the real UI. Model: `deepseek-v4-flash` at `https://api.deepseek.com`, provider Custom, protocol OpenAI Chat Completions; the key was read from `deepseek_api.md` by script and typed into the masked field, never printed. What was observed, in order: the welcome screen opens with an empty Recent list; "Open project" loads the graph map and semantic tree; the composer's model control reads "配置模型" (Configure model) and a send with no profile produces **no mock answer**; Settings shows "通用 · 真实模式" and "模型 · 0 个配置"; the Models form adds a profile and its "测试连接" returns "连接成功 (935 ms)"; a whole-project Ask makes the live model decline to name files (context 0 files, retrieval "未搜索"), which is correct, since nothing from the repository was provided; the same question scoped to the 身份与访问 node returns a structured answer citing six files (five read exactly, `lib/auth.ts` withheld as `secret_risk` and said so by the model), and every claim was checked against the sample source (cookie options, status states, `demoSession()` defaults, request-auth rules) and held; after quitting and relaunching, the profile and key persisted and a file-scoped Ask on `lib/request-auth.ts` ran a bounded read-only tool loop (two reads, two greps) and quoted the code; a wrong key gives HTTP 401; turning presentation mode on swaps the composer's model for "GPT-4o (演示)" so demo and real are visibly different. Defects found and fixed in this gate: (1) **over Electron IPC an error's `code`, `details` and flag never arrived** (only the message, wrapped as "Error invoking remote method ..."), so the transport's translation was dead in the built app and any renderer logic that branches on `error.code`, including the file-ownership choice flow, could not work there; structured errors now travel inside the message (`shared/ipc-error`) and the transport rebuilds them; (2) the raw wrapper text reached users three times per failure; (3) "no model" and provider failures were not actionable: new error code `model_not_configured` at the five sites that disguised it as other failures, and localized messages for no model, rejected key, insufficient balance, unknown model, rate limit and provider outage (en and zh). **Recorded, not fixed:** API keys are stored as plaintext JSON in `secrets.json` with file mode 644 (S6: use `safeStorage` and mode 600); the context assembler withholds `lib/auth.ts` as `secret_risk` although it only holds a mock token (conservative, and the model said so, but a person cannot override it); two profiles with the same vendor name look identical in the list and picker; a "演示目标" badge shows on the login node in real mode; the edit form's Save button is below the fold in a 900 px window; the model once wrote "three values" and listed two. **Not covered:** the native Open dialog itself, opening a different real repository (S2), a packaged build (S6), any provider other than DeepSeek's OpenAI-compatible endpoint, a live Agent-mode change on the built-in model path (the second half of the SH gate; S2 will do it), cost and latency beyond a single answer.

**S2 result (2026-11-04): passes, observed on the built app, after six defects were fixed.** Same setup as S1 (production bundle, fresh `--user-data-dir`, native folder dialog stubbed, `deepseek-v4-flash`), on a disposable git-initialised copy of the curated sample with its dependencies installed so a verification command can really run. The flow, as a person would do it: select `lib/data.ts` in the directory tree; it is linked by two components, so the app asks which functional node owns it (Prisma data access or Content & Search); choose one; switch the composer to Agent; ask for "an optional `limit` argument to `fetchPosts`, default 20, clamped to 1-100, existing callers unchanged". Master discovery (3-5 model calls) returns the intent card "确认要构建的内容": goal, affected capabilities, assumptions, out of scope, acceptance. Its claims were checked against the repo and held (the one caller, `app/blog/page.tsx`, passes no argument; `app/api/posts/route.ts` has its own `take: 20`; `app/api/search` has `take: 10`). Approve, and the leaf run plans one task, generates the edit, an independent validation call marks every criterion satisfied, and the change is applied: `git status` shows only `lib/data.ts`, `tsc --noEmit` on the changed sample exits 0, and the clamp behaves as asked (undefined 20, 5 is 5, 0 and -10 are 1, 1000 is 100, NaN is 20). **Verification is honest in both states.** With no command configured the screen says "尚未运行验证" and the run is not marked failed. With `npx tsc --noEmit` set in the project settings (by hand: there is no settings screen for it yet), "运行验证" shows an approval card with the exact command, and "批准并运行" ends in "验证通过". **Undo works:** "撤销应用" restored `lib/data.ts` byte for byte (identical SHA-1 to the original) after an unverified apply and after a verified one, and the diff returned to its pending state with the Apply button. Defects found and fixed, in the order met: (1) the owner choice and the "file not mapped" message sat inside a collapsed header labelled "未加载上下文" while Send was disabled, so a person saw a dead composer with no reason; they render outside the dropdown now. (2) The approved intent named one owner of a shared file, publication requires every owner, so the whole model pipeline ran and the apply then failed with "exceeds the approved intent capabilities"; the draft now adds the other owners as server-derived touches (`derived: true`) that the card shows, routing ignores them (counting them sent a one-file change to a container-level planner that failed with "invalid plan shape"), and the late failure names the uncovered owners. (3) Intent discovery used a bare `JSON.parse`; DeepSeek answered once with its own tool-call markup and the person saw `Unexpected token '<'`; one corrective retry, then a coded `model_output_invalid` with a plain message in both languages. (4) **A verification that never ran was reported as failed:** approval, a missing runner or a policy denial threw out of `verify()` and three catch sites turned it into `failed`, which marked the run an error and told the person the change was broken; it is now `not_run`, the change stays applied. (5) The chat summary said "已修改并验证" for failed and not-run verification and printed the raw status, and a test pinned that wording for a failed run; one sentence per outcome now. (6) The not-run label said "no command configured" when the command was waiting for approval. **The model parsing the demo software itself:** a copy of the sample with no `.projectos` opens with the 7-node heuristic graph (63 files); with a model profile, 显示, 重新生成 (the confirm dialog accepted by stubbing `window.confirm`) ran 3 model calls in about 2 minutes and produced a valid graph that renders at system, container and component level. The first live scan exposed a seventh defect: DeepSeek's reasoning used most of the fixed 8192-token output cap, the components reply was cut off mid-string (`finish_reason: length`), the scan patched the JSON shut and reported success, and the last component came back named by its id with the wrong parent. The scan now retries once at 16384 and fails (keeping the current graph) if it is cut off again. Re-run on the rebuilt app: the first components reply was cut again, the retry finished (14,197 tokens), and the graph has 24 nodes, 16 components, 100 files, every component named and placed under the right container. **Whole-project Ask:** its context bundle carries no files by design (project description, top-level and container nodes, relations), and the model has no tool loop of its own; what it can read comes from a keyword grep over the words of the question. A question with code-like words ("login", "session") made the app grep twice and read three pages, and the model named real files and said it had not read `lib/auth`; a question without them (S1) finds nothing. Letting the model drive that exploration is proposed, not built. **Tests:** full run 1852 tests, 1748 pass, 80 fail, 24 skipped; the 80 failed at the S1 baseline too and none is new; 26 tests are new and each was mutation-checked; two older assertions were corrected because they encoded the dishonest wording (`Changed and verified` for a failed run, and the raw status `passed` in the Agent Flow banner). Five typechecks and the desktop build are clean. **Recorded, not fixed:** there is no screen to configure verification commands (a person must edit `.projectos/settings.json`; proposal: detect `package.json` scripts and `tsc` and offer them through the existing approval card); 16 of the 106 files in the curated graph have no owning node (`lib/validators.ts`, `lib/utils.ts`, `lib/constants.ts`, `components/Header.tsx` and others), so Agent cannot change them and the screen only says so; after "重新生成" the map keeps the previously selected view and shows an empty canvas until the person goes up a level; the model typed "Workspace Domain Services" as a database; the same request gave three different diffs across runs (all correct); a verification command can write into the repo (`tsc` wrote `tsconfig.tsbuildinfo` from the sample's own incremental setting); the chat summary and the pending-changes bar still describe the change as applied after undo; some tree rows are highlighted green with no explanation; a model profile lives in the project's `.projectos/settings.json` (the key is in the app's data folder), so a new project needs its profile again. **Not covered:** the native Open dialog, a different real repository, a packaged build, providers other than DeepSeek's endpoint, Stop and kill-mid-run (S4), a change across components (S3). The built-in-model half of the SH gate is now observed (Agent mode through the harness path to an applied change); the deterministic-executor half was observed in SH-1 to SH-4.

**S3 result (2026-11-04): the cross-component change works end to end on the built app; two pieces of the gate are not built.** Same setup as S2, global scope, Agent mode, request (in Chinese, no file names): "on the profile page also show how many open tasks this person has, counted the way the Team page counts them". **Observed, one clean run after eight failed ones:** discovery found the second capability on its own (7 model calls reading the graph and source) and wrote an intent card that named three capabilities (`feat_database`, `feat_team`, `feat_profile`) and, as server-derived touches, the five other owners of the shared `lib/db.ts`; approval; the container planner delegated three tasks with a shared `symbol` contract and an ordering (producer first); each leaf planned, generated and was independently validated; the whole tree was validated together and applied: four files (`lib/db.ts` +34, `lib/team.ts` +1 −3, `components/ProfileForm.tsx` +12 −1, `app/profile/page.tsx` +6 −2). The app's own verification (`npx tsc --noEmit`, after the approval card) said "验证通过"; a separate script compared the new `countOpenTasksForMember` with independent SQL on the seeded database for all 12 team/user pairs (0 mismatches, 0 for an unknown team), and the seed includes done, archived and unassigned tasks; undo restored all four files byte for byte. **Defects found and fixed, in the order met** (each has a test that fails without the fix; the thread through all of them is that the model's answer was sound and a server check refused it): (1) planning steps ran at the gateway's 2048-token default and a reasoning model spent it thinking, so the final intent was cut off (now an explicit 8192 budget and one retry at 16384); (2) the planner prompt showed one contract kind and never listed the three the schema accepts, so the model wrote "function"; (3) model-facing schemas were `.strict()`, so a stray key (`"^"`, then `taskKeyNote`) rejected a correct plan twice, and the retry only said "invalid plan shape" (unknown keys are now dropped and a retry names the field and reason); (4) `sanitizePlanText` returned max+1 characters (the ellipsis) against a limit of max, so any rationale over 500 characters failed both attempts; (5) a contract whose tasks did not repeat its id, or whose tasks copied the parent's id, failed the plan (participants are given the contract; ids the plan does not define are ignored because inherited contracts already reach every child); (6) **a consumer task only had the contract, never what its producer proposed**: it re-implemented the shared function and forced types with `as unknown as`, and the independent validator rejected it, correctly (a dependent task now receives its producers' proposed files, bounded with truncation marked, in every model call, and its children inherit them); (7) a file shared by several capabilities (`lib/db.ts` has seven owners) failed at publication after all the work (touches may now declare the files they expect to edit and the other owners are shown on the card as derived touches; a planner is only offered files the approved intent can publish); (8) the intent card came back in English for a Chinese request; (9) an invented structural-proposal kind (`add_relation`) failed intent discovery (the prompt now lists the kinds and the retry names the field); (10) a contract example `"expected": 3` as a number failed a plan; (11) the chat-context digest was capped at 400 tokens; (12) the Agent empty-state hint showed the raw key `chat.globalAgentEmptyHint`, the map's "waiting" status had no translation, and the error banner printed raw English for coded errors (a new test checks every literal message key against the locale files). **Stop** works at the scheduling level: after the click there were no further plan or generation calls and no file changed. What a person saw was wrong: every running task kept reading "executing" and the chat said nothing, because the run stream is closed on Stop (now shown as stopped, with a sentence in the chat). **The question:** two real product questions appeared on the intent card in two runs (what to show when the team cannot be verified; which team scope), approval stays disabled until they are answered, and the chosen option text reached every planning request. **Not built, so the gate is not fully passed:** (a) a question asked *during* a run that pauses it and resumes the same run (§15 H3): the decision store and the chat cards exist, but nothing in the orchestrator creates a decision and waits, and a leaf task's `requestDecision` returns "not available yet"; (b) a clean completion with the answers visible in the applied code: the last run ended because the whole-tree validator returned "valid" with three criteria marked "uncertain" (a build result and another page's wording it cannot read) and the server rejects anything not "satisfied", discarding about 25 model calls; the proposed policy is to treat "uncertain-only" as review-first, not as failure. **What the evidence says about the model:** across the failed runs there was one syntactically broken reply (and one tool-call-markup reply in S2); the rest were valid JSON that our schema or limits refused, and the content was good (correct discovery, an accurate intent card, correct code, a validator that caught a real mismatch). The API supports structured output we do not use: a probe on the configured model (7 calls, one sample each) showed JSON mode gives valid syntax but still returned a number where the schema wanted a string; tool calling with a JSON schema followed the schema in all four variants (auto choice with thinking on or off, forced choice with thinking off, strict mode on `/beta`); a forced `tool_choice` is refused while thinking is on. We send plain chat with no schema, and about 33 files parse JSON themselves. Proposed next: one structured-step runner (schema as a tool, per-step thinking policy, tolerant normalisation, a bounded repair loop that feeds back exact issues, every attempt recorded in the run trace), starting with intent discovery and the planner. **Tests:** full run 1886 tests, 1782 pass, 80 fail (the same 80 as at S1), 24 skipped, 0 new failures; 34 new tests, each mutation-checked. Five typechecks and the desktop build are clean.

**S3 update (2026-11-05): the structured-step runner is built and the cross-component change now completes on the built app, in two observed runs, through a person's review.** *Runner.* `services/structured-step.ts` runs one model step the same way everywhere: the step offers its answers as tools (the provider shapes the JSON), whatever comes back is still checked by the step's own schema, an answer that does not fit is sent back with the exact field and reason (up to three attempts), a cut-off reply is asked again with more room and no scolding, and every attempt is reported (`onAttempt`, kept in the error details when it gives up). The gateway gained `structured: {tools}` and returns the chosen call's arguments as `output` and its name as `toolName` (a model that answers in text anyway comes back as text); `thinkingDepth: "off"` now really switches DeepSeek's thinking off (it used to change nothing, so titles and digests were cut off thinking). Intent discovery is on the runner with one tool per action (`inspect_node`, `list_children`, `read_source`, `consult_node`, `final`); the one-layer planner offers `submit_plan` (node ids or file paths and the three contract kinds as enums), `add_node` and `delete_node` as tools and gets three attempts; the whole-tree planner's four answer shapes are not yet unified into the runner (its parse chain is unchanged). Live, the provider's real tool-call payload carries an extra `index` field that the strict response parser rejected as an "invalid response payload"; unit tests had used a minimal payload, so provider response schemas ignore unknown fields now. *Measured on 116 structured requests across ten live runs:* 115 came back as tool calls (1 as text), about 6 needed a correction round, 2 were cut off and recovered; the earlier plain-JSON path failed outright on one in four runs. *Policy, decided by the owner:* an independent review that finds nothing unsatisfied but cannot confirm some criteria by reading (a build result, another page's wording) no longer fails the run or discards the work: leaf and whole-tree reviews both treat uncertain-only as valid-but-held, the change waits for review with a plain explanation ("Review needed before anything is applied..."), the root announces `diff_ready` (it never did for a held combined change, so there was no Apply bar), and the server's group-commit accepts "uncertain" only because the server itself recorded the hold and the person applied. Unsatisfied criteria and scope violations still reject. *More defects found live and fixed (each with a failing-without-the-fix test):* the final intent was returned nested under `intent` by a model that had seen the text format; a producer listed among its own contract's consumers failed the plan on retry after retry (now read as "the other tasks"); the whole-tree review was cut off at 8192 then 12288 output tokens because it is JSON explaining every criterion of every file (now 16384, then 32768, and it is asked to keep explanations short; the model accepts up to 65536); leaf reviews were cut off at 4096 on a quarter of calls (now 8192); and **applying a held change wrote the files and then threw "Verification commands require explicit user approval" out of `applyDiff`**, so the UI showed an error, never recorded the apply and kept offering to apply what was on disk (verification after an apply that cannot run is now `not_run`; an explicit "run verification" request still raises the approval error that opens the approval card). *Observed end to end (production bundle, live `deepseek-v4-flash`, disposable sample, intent answered by a click, held, applied with a click, approval card, "验证通过", undo):* a 3-file change (`lib/team.ts`, `app/profile/page.tsx`, `components/ProfileForm.tsx`; `tsc --noEmit` 0) applied, verified by the app and undone byte for byte; an earlier 4-file change (`lib/db.ts` shared filter used by both pages) matched independent SQL for all 12 team/user pairs on the seeded database. *Also observed:* the whole-tree reviewer rejected a run that was actually wrong (the page used `prisma.teamMember`, a model that does not exist; the schema's is `membership`), so nothing bad reached disk; the rejection is correct but the run is lost. **Still open for S3:** (a) a bounded repair loop (H2.5): send the reviewer's finding back to the file that has the problem, regenerate it and re-review, instead of discarding the run (a finished leaf run would have to be re-activated; separate slice); (b) a question that pauses and resumes a run mid-run (H3), which becomes one more tool in the same loop once built; (c) the model varies run to run (two of the last four runs touched different files and one produced a wrong page), so one clean run is not a pass rate: a repeat of at least five runs is the honest evidence. **Tests:** full run 1928 tests, 1824 pass, 80 fail (the same 80 as at S1), 24 skipped, 0 new failures; 76 new tests since S2, each mutation-checked; five typechecks and the desktop build are clean.

**S3 repeat (2026-11-05): the cross-component change passed 5 of 5 on the final build, after a repeat exposed what one clean run had hidden.** Three batches of five live runs on the built app (production bundle, `deepseek-v4-flash`, the same profile-page request, a fresh disposable sample each time; a driver applied any held change, ran `tsc --noEmit` on the result and recorded one line per run). *Batch 1* (repair loop built, nothing else new): 3 of 5. Failures: three sibling components each picked `lib/db.ts` and the duplicate was refused only when the batch was assembled; and the whole-tree reviewer reworded one of eleven criteria while copying them back, which the server wanted byte for byte. *Batch 2* (claims and position matching added): 2 passed plus 2 changes that were applied automatically (the driver could not type-check those), 1 repair observed live, 2 failed. Failures: an inherited acceptance criterion required a per-member filter inside a Prisma nested `select`, which cannot be written, so the leaf reviewer correctly refused it twice (a planning-quality failure the harness cannot repair; recorded); and the container planner fanned a three-component request out to eight components because the co-owners of the shared file were listed as touches and read as work. *Batch 3* (fan-out fixed): **5 of 5 verified**: three held for review then applied by a click, two applied automatically, every result `tsc --noEmit` 0, 29 to 31 model calls and 240 to 300 seconds each, no correction round needed. **Live repair, observed once** (batch 2): the first whole-tree review rejected `lib/team.ts` (a criterion required exporting the shared constant); the finding went back to that file, it was regenerated, the batch was reviewed again and came back valid. **Built:** (1) a bounded repair loop (`MAX_WHOLE_TREE_REPAIR_ROUNDS = 1`): rejected files only, each regenerated against its own located edit target with the reviewer's finding in the prompt, independently reviewed again, then the batch reviewed again; a finished leaf run is reopened with a fresh budget and its events and status restored; a second rejection fails the run with what the reviewer said; (2) file claims at planning time: the first plan to pick a file claims it, later planners are not offered it, and a simultaneous clash is sent back with a plain reason, checked and claimed in one synchronous step; (3) reviewer replies (whole-tree, delegated batch, per file) are matched to the plan by task id else by position, the server's own ids, paths and criterion text are kept, and only a different count is refused, naming which, with the retry told what was wrong; (4) a planner is offered only the children the work reaches (`plannerChildrenForIntent`), and co-owners approved only for a shared file reach the model as `sharedFileCoOwners` with a note not to assign them work. **Caveats.** The repeat tuned one request; a different request is the next generalisation test. One failure class stays open: an acceptance criterion that cannot be satisfied as written (the nested `select` case) fails the run, and nothing escalates it. Two stalls in the repeat (41 minutes in one run, a whole batch) were the laptop losing network (`getaddrinfo api.deepseek.com`), not the app; the run simply waits on a model call, which is worth a visible "model unreachable" state (open). **Tests:** full run 1944 tests, 1840 pass, 80 fail (the same 80 as at S1), 24 skipped, 0 new failures; five typechecks and the desktop build are clean.

**S4 result (2026-11-05): all three parts observed on the built app; four defects found on the debug path and fixed.** *Kill the app mid-run.* A cross-component run was started and the whole app killed with SIGKILL 55 seconds in (15 model calls spent, no file changed). Three run logs were left with no terminal event. On relaunch against the same data, startup reconciliation appended `run_interrupted {"writes":"none"}` to all three, no file was changed or re-applied, and no model call was replayed. **What the person saw was wrong:** the restored Agent Flow said "错误" (error), tasks that were running said "已停止"/"stopped", a task never reached said "等待中" (waiting), and the word "interrupted" appeared nowhere; `reconcileStaleFlowStatus` also mapped an interrupted or cancelled run on disk to "complete". Fixed: `run_interrupted` is now an `interrupted` flow state ("已中断"), a task that was running is "已中断", a task never reached is "未启动" (not started) once nothing is running, and a cancelled run on disk reads as idle (each with a test that fails without it). Re-run: header "已中断", two tasks "已中断", one "未启动", files unchanged before and after relaunch. *Governance.* With the verification command not yet approved, the automatic verification after an apply recorded `run_verification deny` in `governance-audit/approvals.jsonl` and ran nothing; the person asked for verification and got the approval card showing the exact command (`npx tsc --noEmit`); approving it recorded `run_verification allow` with the command-set hash and the check passed ("验证通过"). Every file applied also left an `apply_diff allow` record with a path hash (four for a four-file change). An out-of-scope write was not re-provoked live in S4 (the model cannot be made to attempt one on demand): the publication boundary refused one in S2 before its fix (nothing written) and unit tests cover scope violations. *Script B, the debug flow, file-scoped to `lib/team.ts` in the disposable sample with a seeded bug (`done` counted as open in `OPEN_TASK_STATUSES`; the bug lives only in the sample's working tree).* Observed on the built app: the person describes the bug in Debug mode; the model returns hypotheses with probabilities and evidence (alternatives are kept and shown); instrumentation puts probes into the file and the file still compiles (`tsc` 0); "我已复现问题" runs analysis, which names the root cause (the right one, with the constant and both call sites) and a suggested fix; "应用建议修复" starts the fix run, whose change **waits in the diff review** (it is the review-first policy, and an independent validation accepted it); "应用" applies it (the file then holds the fix plus the probes, `tsc` 0); "问题已修复 — 清理插桩" removes the probes. Result: 0 probes left, the file is byte for byte the committed version (the sample's `git status` is clean), `tsc` 0. "运行验证" showed the approval card with the exact command (`npx tsc --noEmit`), "批准并运行" ended in "验证通过", and the audit holds `apply_diff allow` (path hash) and `run_verification allow`. **Defects found and fixed here, each with a test that fails without the fix:** (1) a debug fix at global scope (no file selected) raised `debug_session_not_found` in raw English; it is now `debug_target_unresolved` with a plain sentence that says to select the file, in both languages. (2) The hypotheses, instrumentation and root-cause replies were cut off at the gateway's 2048-token default (the person saw placeholder hypotheses); they now run on the structured-step runner with explicit budgets (8192, retry 16384) and exact-issue feedback for anchors and root-cause ids. (3) Probes were inserted at a text anchor, once inside an object literal, so the file stopped compiling; insertion now finds the containing statement with the TypeScript parser, skips a probe that cannot be placed or that would add a syntax error, and reports what it skipped. (4) **"Clean up" put the bug back.** Cleanup restored the file as it was before the probes went in, which was the buggy file, so after the fix was applied "问题已修复 — 清理插桩" threw the fix away (seen live: `['todo','in_progress','done']` again). Cleanup now removes only the marked probe blocks from the file as it is, so later edits survive (and a file removed since is skipped, not an error). The first re-run after that fix exposed a fifth, which came from my driver pressing "clean up" while the fix still waited for review: the change had been prepared against the instrumented file, cleaning the probes made it stale, and "应用" then refused with the raw English "Generated diff is stale for 'lib/team.ts'", leaving a finished session and an unfixed file. I did not loosen the stale check (a change is published only against exactly the file that was reviewed). Instead: while the fix runs or waits for review the panel says so and in which order to proceed ("尚未应用 … 请先在代码 / Diff 里点应用，再清理插桩"), pressing "clean up" at that point asks for confirmation (never refuses, so someone who does not want the fix is not left with probes in their code), and a stale change now reads as a plain sentence in both languages ("can no longer be applied … ask again"). Observed: the warning showed while the fix waited and went away after "应用"; the confirmation itself is covered by unit tests only (a native dialog is not driven here). **Recorded, not fixed:** the button "应用建议修复" only starts the fix run, the change itself is applied afterwards in the diff review, and the label suggests more than it does; a debug fix has no reject path while it is in review; a kill during apply or verification and a live out-of-scope write were not exercised (unit tests and the S2 refusal cover them). **Tests:** full run 1977 tests, 1873 pass, 80 fail (the same 80 as at S1, none new), 24 skipped; the debug work added or extended tests for instrumentation placement and cleanup, the hypothesis steps, the pending-fix hint and its helper, and the stale-change message, and each behaviour was mutation-checked (budgets, anchor feedback, probe placement, cleanup, hint, stale message: test fails with the fix removed); five typechecks and the desktop build are clean.

**S5 first pass (2026-11-05): the eight gaps listed after S4, fixed or tested on the built app.** The owner's note that S5 "sort of overlaps" is right: five of the eight are surface problems, so they were done as the start of S5 and the audit that remains covers the other surfaces. *1. Verification commands had no screen.* Settings now has a 验证 / Verification section: the configured commands as one line each (`npx tsc --noEmit`) with a timeout, add and remove, and "recommended for this project" built from `package.json` scripts, `tsconfig.json` and the lockfile (nothing is added or run until the person picks it); a line with `&&`, a pipe or a redirect is refused with a plain sentence, because the runner starts a program without a shell; saving resets the stored approval, so the first run shows the approval card again. Observed live: Save disabled until something changed; adding the suggested `npm run build` and saving wrote both commands into `.projectos/settings.json`; `npm run lint && npm test` was refused and the file stayed as it was. *2. A different request.* "Add a teams-joined column to the admin user directory" (single owner, three files, nothing tuned for). The first run **failed**: one delegated leaf got a reply that was not JSON, its two dependants were blocked, and about 16 model calls were thrown away; my traffic capture had not logged the failed call, so the cause is not proven. The provider layer now asks again once when a 200 reply is empty or not JSON, puts the same 120 s deadline on reading the body as on the headers (a stalled body had no limit), and records what the provider sent in the error details. After that: 3 of 3 live runs passed (31 calls held for review then applied, 27 and 34 calls auto-applied, one with a correction round), `tsc` 0 each, the last diff in scope. That is 3 of 4 on a request that was not tuned for, with the one failure before the retry existed. *3. Debug with no file selected.* Found live: with no probes there are no logs, so the app never asked the model for a root cause and never had a file; the fix ended in a plain "select the file" message. Now the root-cause step must name the files it means, the resolver uses a named path only if the project has that file, and when no file can be resolved the fix is handed to Agent with the bug and the diagnosis (a chat line says so; Agent's own discovery finds the file and its intent card keeps the person in charge). Observed live: message shown, mode switched to Agent, intent card after 50 s, approved, held for review, applied; `lib/team.ts` back to `['todo','in_progress']`, `tsc` 0. *4. A criterion that cannot be met as written.* Only the explanation is fixed, not the gate: the final rejection now carries the first finding (file and requirement) and the workbench says "not applied, nothing was written, reword the request or drop that requirement". Unit-tested, not run live. Whether an unsatisfiable requirement should instead be held for review with the unmet criterion shown is a policy question for the owner (it would loosen the rule that an unsatisfied criterion rejects). *5. A question that pauses and resumes a run* is not built; it is a design discussion. *6. Files with no owning node.* A file nobody owns can now be given to a feature without regenerating the map: the context header offers the features that own files beside it (with the folder and count) and a picker for any other; the server refuses a file that already has an owner, the project node and a path that is not a file, writes `graph.json` with the previous graph restored on failure, and rebuilds the tree. Observed live on `lib/validators.ts`: offered four features, chose 身份与访问 from the picker, the graph on disk and the file index both said so, the header showed the new owner and Send was enabled; then Agent changed `validateEmail` (rejects `..`, rejects over 254 characters), applied, correct at 254 and 255 characters, `tsc` 0. Limits: suggestions come from folders only (the sample has no import link to this file), so for `lib/` the first offer was not the best one; and a map regenerated by the model may drop the assignment (not tried). *7. A lost connection looked like a hang.* The provider now says `Model provider unreachable (dns|refused|unreachable|connection)` or `Model request timed out after N s` with codes, and the workbench turns both, in an error banner and in a failed run's chat line, into a plain sentence with the host. Observed live with the profile pointed at `models.invalid`: "提问失败：无法连接到模型服务（models.invalid）。请检查网络连接…" and no raw `fetch failed`. The 120 s timeout was not waited out live. *8. Not tested at all* is unchanged: providers other than DeepSeek, a repository that is not the sample, a packaged install, and the `origin/graph` merge. **Tests:** full run 2031 tests, 1927 pass, 80 fail (the same 80 as at S1, none new), 24 skipped; every new behaviour was mutation-checked (the test fails with the fix removed); five typechecks and the desktop build are clean. **Automation note:** twice the driver lost the renderer because Chromium froze the unfocused page (the main thread idle, CDP unanswered); `Page.setWebLifecycleState active` wakes it. It is not an app bug and is built into the helpers now. **Recorded, not fixed:** the agent also rewrote existing column headers in one admin run (not asked for; the reviewer passed it); "应用建议修复" still only starts the fix run.

**S5 second pass (2026-11-05): the owner's three yeses (hold-with-unmet, in-run questions, a second repository), and what the repository found.** *Unsatisfiable requirement (gap 4):* the final whole-tree review that still calls a requirement unmet after the one repair no longer discards the run when that is the only objection (the files agree with each other). The change is held with the unmet requirements listed, the ordinary Apply refuses it (`review_unmet_requirements`, even under the automatic policy), and a separate `applyDespiteUnmetRequirements` call writes it after recording the choice in the audit trail; the reviewer's verdict stays "invalid" on record, and files that disagree with each other still fail. *In-run questions (gap 5):* a planning, locating, generating or editing step may reply with `{"ask_user": …}`; the orchestrator records a clarification card, waits (the run's wall clock stops), keeps the answer for every later step, and asks the step again; reviewers never ask, two questions per run at most, "let Agent decide" is always an option, cancel supersedes the card and leaves the run cancelled (two paths used to overwrite that status with an error). *Second repository:* `gothinkster/node-express-realworld-example-app` (40 source files, Nx, Express, Prisma): map generated in 36 s with 2 model calls, 18 nodes, none unowned; an Ask answer named the right files (verified by grep); a slug-uniqueness request failed at 14 calls on a 3,000-token file limit (the main service file is 12.7 KB), the limit is now 12,000 and the request was applied (service plus 201 lines of tests, no new type error against a baseline, since dependencies were not installed) and undone byte for byte. Six defects found there or while auditing, each fixed with a test that fails without it: blank map after generation (stale scope), the file limit, a planner sent into a childless container, an opaque "subtrees failed", the Ask notification rejected for having no run id, and literal `**` in the Chinese apply summary. **Not observed live:** a model asking a question mid-run and the held-with-unmet screen (the intent step takes every question and settles contradictions before the run begins; both are test-proven only). **Open:** Plan mode on a session that had run an Agent change produced no message and no model call (not isolated); the editor outline is empty without a language server; S6.

**S5 third pass and S6 result (2026-11-05, evening): the open items from the second pass were taken one by one, then the app was packaged and run.** *Plan mode (found, fixed, observed):* the "dead" Send button was real and had one cause that also explained the stale question card. A conversation's pending approval card (and a run's question card) stayed in the screen state when the person moved to another conversation, and switching mode opens a fresh conversation by default. The approval card is drawn only in Agent mode, so a Plan conversation inherited a pending approval it could not show and its Send stayed disabled with nothing on screen to say why; a question card from an earlier run appeared in a conversation that never asked it. Both reset on a switch now, a conversation still in a run asks the server for that run's questions, and a pending approval holds only Agent mode. Observed on the built app: Agent request left at its approval card, switch to Plan, Send enabled, plan built in one model call. The old build was not re-run to show the failure; the cause comes from the code and from tests that fail without the fix. *Outline:* "no symbols" for TypeScript was a race, not a missing server: a file is opened in the language server with an empty placeholder until its text is read, the outline asked then and cached nothing; it asks again after the text arrives (observed on repo 2 and in the package). *Not solved, with reasons:* the suffixed-slug recompute is the model's change and both model reviewers missed it, there is no defect in our code to fix; a requirement that cannot be met is still found after planning (the hold-and-apply-anyway path makes it recoverable, not earlier); repo 2's own tests were not run because installing an external project's dependencies was declined by the harness permission check and the owner did not authorize it. *S6 (observed on the packaged app, with the limits below):* `npm run dist:mac` failed here (electron-builder recompiled `node-pty` with node-gyp, which needs Python distutils; `node-pty` already ships prebuilt binaries, so the rebuild is off). Two more problems surfaced in the package itself: `typescript` was a devDependency, so no packaged app could start a working language server for a project without its own `node_modules` (now a dependency, with `node-pty` and both language-server packages unpacked from the asar), and an unsigned bundle on Apple Silicon fails `codesign --verify` (an `afterSign` hook signs it ad hoc; it then verifies and `spctl` gives the ordinary "rejected, not notarized"). The result is a dmg (176 MB) and a zip (169 MB), arm64 only. Run: the app installed from the dmg into a throwaway folder and launched with `env -i`, `PATH=/usr/bin:/bin:/usr/sbin:/sbin` (no Node, npm or Electron) and a fresh data folder: it opens a project, shows the map, the file outline works, the terminal opens a `zsh` in the project, an Ask is answered correctly, an Agent change (the S2 request) asks its one question, is approved, applies and passes `tsc`, the conversation is restored after a restart, and one quit ends every process (language-server children included) in about a second. The run also found four defects of ours, each fixed with a test that fails without the fix: `secrets.json` (plain-text model keys) was written readable by every account (the owner's own file was 0644; now 0600 and tightened at start-up); a conversation whose run had finished reopened as "running" with a Stop button, and the conversation list called any conversation with a run id running; the first Cmd+Q closed the window and left the app running (reproduced on the dev build too; a second quit was needed); and `release/` was untracked and made the root typecheck read the bundled sample's sources. *Limits, stated plainly:* this is not a clean machine or a second account (the same Mac with its dev tools, its Python and its `git`; macOS resolves app data from the account, not from `HOME`, so a "fresh user" cannot be faked with an environment variable, and the first launch touched only runtime caches in the owner's real data folder), a downloaded copy with the quarantine flag was not tried, Intel Macs were not built, a machine without `git` was not tried, and the terminal and Ask were observed on the earlier package of the same configuration (the final package was re-run for launch, outline, the Agent change, quit and restore). The data and secret locations are documented in `project_description.md`. An uncaught `reading 'dimensions'` exception is logged by xterm's own timer when the terminal is torn down; nothing visible breaks. Keys remain plain text in a 0600 file; moving them to the Keychain prompts per build for an unsigned app and is the owner's call.

**S7 generalization pass (2026-11-06): four more repositories of different shapes, where each one broke, and what was fixed.** Asked "can I open any repository and do a full workflow?", the honest answer was no (two repositories, both TypeScript). So the packaged-app workflow (open, map, Ask, Agent change, apply) was run on four more, as source only (their dependencies were not installed, so none of their own test suites ran): `more-itertools` (Python library, 39 files, one 176 KB module), `fastapi/full-stack-fastapi-template` (Python backend plus React, 252 files), `spring-petclinic` (Java and Thymeleaf, 132 files), `excalidraw` (TypeScript, 1,328 files). *What broke, and the fix (each with tests):* (1) the model's `architecture` block, filled with project metadata, failed validation and a good map became a placeholder; it is now validated and the usable parts kept. (2) The model was always asked for "about 8 to 20" components and the gate then wanted two files per component, so a seven-source-file library was rejected; the prompt now carries a size-scaled component budget and the gate scales. (3) Only the first 400 files in directory order were listed or indexed (components held at most 12), so a large repository's code was mostly absent; the scan now inventories the whole tree (cap 8,000), samples it evenly for the prompt and adds a directory overview. (4) Scan calls ran with hidden reasoning on: replies hit the output cap and were retried at double the budget, and excalidraw's map did not finish in 30 minutes; with reasoning off the same request takes about 10 s (measured: 8 to 9 s against 26 to 273 s, 2 of 6 replies cut off) and the map completes in about 35 s. (5) Python's absolute imports were never read (0 of 43 files resolved; now 23 of 43, 110 file relations instead of 47) and C, C++, C#, Ruby and PHP were not counted as source. (6) An Ask on a large repository took the first twelve matching lines in file order and found nothing (excalidraw zoom control); exploration now ranks files and excerpts around the matches. (7) An Ask, Plan or Debug on a selected file above 12,000 tokens was refused with an Agent-only message; it now falls back to the feature's context plus excerpts. (8) The planner picked a 93,000-token `App.tsx` as one of two tasks and the whole run failed; files too large to edit are no longer offered. (9) The outline said "no symbols" for every non-TypeScript file; a line-based outline now covers Python, Java, Kotlin, Scala, C#, Swift, PHP, Go, Rust and Ruby. (10) The Verification screen suggested nothing outside JavaScript; it now reads go.mod, Cargo.toml, pyproject.toml, pom.xml, build.gradle, .sln/.csproj and Gemfile. (11) Every applied change announced "Google Login is now active" (demo copy). (12) A reply-body read is now bounded by its deadline (a 120 s deadline was once reported after 17 minutes; cause not established, not reproduced after the change). *After, observed on the app:* more-itertools map 26 s (was a placeholder twice), outline, large-file Ask and a clear refusal of an Agent edit the person aimed at that file; the FastAPI template's Agent change (a query filter plus a 124-line test, 22 calls, 155 s) and the Java change (an owners-list column, 26 calls, 134 s) applied and read as correct; excalidraw map 36 s with 2 calls, the zoom Ask reaches the zoom code, and the zoom-format Agent change (31 calls, 228 s) landed in `actionResetZoom` in a 15 KB file. The packaged app was rebuilt and re-run on more-itertools (map 17 s, outline, large-file Ask). *Known limits that remain:* Agent edits on a file above 12,000 tokens (windowed edits would change every validator's input, so it is a redesign); symbol and impact analysis is TypeScript and JavaScript only (non-TS projects get the file-level import graph, and Python exports are not extracted); verification commands run from the project root only (a `backend/` subfolder is not covered) and none were run on these four; the file inventory stops at 8,000 files; Ask reads at most five files, so questions that span many files get honest partial answers; only DeepSeek was used; Go and Rust maps were not run; `projectType` knows Next, Node and "unknown" only.

**S8, fixing the gaps (2026-11-06 to 2026-11-07): the limits S7 left, then a second round of repositories.** The owner asked what the gaps were, then said to fix them. *Fixed, each with tests (and a live check where one was possible):* (1) **Agent edits on files above 12,000 tokens.** Such a file is now kept exactly in the run's context (up to about 1 MB) and shown to the model as an outline of its declarations plus exact regions: the ones the request's words point to while the edit is located, the declarations the plan anchors name while it is written, the ones around each change while it is validated. The model must answer with search/replace edits, applied by the server to the full file, each search unique in the whole file; validators get unified hunks (`agent-orchestrator/large-file-view.ts`). Live on excalidraw's 93,000-token `App.tsx`: a Shift check added inside `handleCanvasDoubleClick` (21 calls, 130 s; the largest prompt about 28,000 tokens). (2) **Verification only at the project root.** A command now has an optional folder inside the project, resolved with links followed and refused when missing or outside; settings rows have a Folder box and suggestions look in top-level folders (FastAPI template: pytest in `backend/`, npm in `frontend/`). The folder is part of what is approved. Live up to the approval card, which shows `"cwd":"backend"`; running it was blocked by this machine's permission check on external code, so execution in a folder is proven by the sandbox test only. (3) **Code understanding outside TypeScript.** Python, Go, Rust, Java, Kotlin, Scala, C#, Ruby, PHP and Swift files now have public declarations (by each language's rule) and impact from the map scan's import resolvers (a Go import counts as its package folder; C# through the types a file uses in the namespaces it can see). On the FastAPI template, `crud.py`'s 8 importers and the 4 files that use `get_user_by_email` match grep exactly. (4) **Ask coverage.** The prompt now says how many matching files were read and lists the best unread ones, with an instruction to say so when the answer depends on them; questions about the whole project (all, every, list, 所有, 哪些 …) read up to ten files in shorter excerpts. (5) **Model mistakes our checks missed.** The proposal validator now gets this project's definitions of the functions a change calls and of the types they take. On gitea the model wrote `db.Count[Star](ctx, builder.Eq{...})`, which does not compile (`db.Count` takes a `FindOptions`), and both validators passed it; replayed with the definitions, the validator rejected it 2 of 2 times citing `FindOptions`, while without them it rejected it only when that run's plan happened to demand another call. (6) **Intel Macs.** `dist:mac` builds arm64 and x64; the x64 build could not start a terminal (node-pty's x64 `spawn-helper` lacked the execute bit) until `ensure-native-binaries.js` fixed every darwin prebuild. Both bundles verify; the x64 one ran under Rosetta and spawned a shell. (7) **An unanswered intent card** now stays with its Agent conversation (live: left, came back, card and its choices there). (8) The outline of every `.tsx` file was 459 `<unknown>` entries on `App.tsx` (the language server was told a `.tsx` file was plain TypeScript); it now names `App`, `DataTable` and so on. *Second round of repositories (source only, none of their code run):* ripgrep (Rust), eShopOnWeb (C#), gitea (Go, 6,407 files) and create-t3-turbo (TypeScript monorepo). Found and fixed: the model gave two ripgrep edges the same id and the map was refused (ids made unique); C# had no import relations and the quality gate refused eShopOnWeb's map (C# type references); one component held at most 120 files, so 653 of gitea's 3,480 source files were outside the index Ask and Agent work from (cap raised to the graph's per-node limit; 12 left, all in the skipped `build/`); an Ask on ripgrep came back empty because reasoning used the whole 2,048-token budget (Ask and Plan now have room for reasoning, and an empty answer cut at the limit is asked again without it). After: all four map (ripgrep 103 of 103 source files indexed, eShopOnWeb 256 of 256, gitea 3,468 of 3,480, t3-turbo 76 of 76); Asks on gitea and ripgrep answered correctly; Agent changes in Go (gitea, `CountStargazers`), Rust (ripgrep, `BinaryDetection::is_none` with a test), C# (eShopOnWeb, `Basket.TotalPrice`) and across two packages of the monorepo (a tRPC `count` query and its use in the Next.js page) applied and read as correct. *Still open:* none of these repositories' own builds or tests ran (installing or running external code is declined by this machine's permission check), so "read as correct" is a reading, not a compile; the 17-minute deadline overrun was not seen again and its cause is unknown; only DeepSeek has been used; repositories above 8,000 files are untried; a real Intel Mac, a clean machine or second account, a quarantined download, a Developer ID build and Keychain storage remain the owner's decisions or need another machine; the batch (multi-file) review does not yet get the called definitions.

**S9, the merge and what comes after it (2026-11-07).** The owner answered the S8 decisions: install and run external repositories' own tests (yes), merge `origin/graph` (yes), and signing, Keychain and a second Mac after the merge. *Merge:* `origin/graph` (10 commits by Maxit0116, 764 files, about a quarter of them services and contracts: GitHub and git operations, MCP and skills marketplaces, agent pool and workforce, loop authoring, reminder graph, first principles, a redesigned settings panel and composer) merged into `graph` as `962b584`, locally. 47 conflict blocks in 27 files, each kept from both sides (details in the commit); two pieces of theirs that the automatic merge dropped were restored; their code's type errors under our strict settings (398 on their branch alone, 80 after the merge) were fixed with types only, plus one real bug. Their empty-conversation clean-up now keeps a conversation that waits on the person. Checked: five typechecks 0; the full run's failures attributed by name (our standing ones, theirs from their branch alone, and one of ours broken by the merge, fixed); in the merged app, a map, an Ask and an Agent change with apply on the FastAPI template. *Keychain:* model and GitHub keys are encrypted with Electron's safeStorage (key in the Keychain item "projectos-desktop Safe Storage"); an earlier plain-text file is encrypted when first read (observed in the dev and the packaged app; a restart still reads them). *Developer ID:* `electron-builder.config.cjs` signs under the hardened runtime and notarizes when the owner's certificate and Apple credentials are in the environment, and a build that asked to be signed but was not now fails (it passed with exit 0 before); a real signature was not possible here (no certificate). *Found on the way, fixed:* the packaged app mapped more-itertools as a placeholder twice; the model wrote node types as `type` instead of `elementType`, so no node had a level. The scan now reads `type`, `kind` and the id, and retries the component round once when the gate refuses it for a reason another round can fix; three packaged runs in a row then completed. *Not done:* running external repositories' own tests is still declined by this machine's permission check (the owner's yes in the chat does not change it; it needs an allow rule in the Claude Code settings, or the owner runs the commands), and Go, Rust, .NET and Java 17 are not installed here; a real Developer ID build and the second-Mac run need the owner.

**S10, the map for people who do not code, and language (2026-11-08).** The owner asked for language options (interface in English or Chinese), for the map's node level to show the names of the nodes that carry the first intention and function with the file names under them, for connections too, and for the experience to suit people who build with AI and do not code. *Done:* (1) **Simple view (default) and Technical view** (display menu of the map, remembered): a feature box shows its plain name, one sentence of what it does, and its file names (logic first, tests last; four, then "+N more files"); connections show what they are for, never just a protocol; levels are called Big picture, Parts, Features, Files (全貌, 模块, 功能, 文件) with plain explanations on hover; the framework tag on boxes and on the dashed frame is dropped. Technical keeps the previous vocabulary. (2) **Language.** A first-time visitor gets the system's language (a real window only, so tests keep the Chinese default); the start screen has a language switch; switching tells the project (`interfaceLanguage` in its settings). The map's own text is written in that language instead of the README's, and both scan rounds are told to write for a reader who does not code (names say what a part is for, summaries what it does for the user, connection labels what is asked for or sent, technology only in its own field). An existing map in the other language gets a display-menu item, "Rewrite this map in English / 用中文重写这张地图", which runs a new `translate` scan mode: names, summaries, descriptions and connection labels rewritten in batches of twenty with every id, edge and file link kept (live: 23 nodes, 22 connections, 155 files, same ids, about 9 s). (3) **Found and fixed on the way:** Ask, Plan and Debug failed with "Selected node 'code_file_…' was not found" when a code-level box was selected (fixed earlier today); feature boxes overlapped after the step that makes room for connection labels moved one 280 px down with no collision check (a collision pass now follows it, tested on this project's real layout); eighteen tests assumed the Chinese default and broke when the default followed the system (now only in a real window). *Observed live (dev app, fresh data folder, English system):* English start screen with a 中文 switch; Big picture / Parts / Features / Files; feature boxes with file names and plain connection labels; interface switched to Chinese in Settings; the map rewritten in Chinese; no overlapping boxes; the Chinese choice remembered across a restart. *Not done:* the file descriptions in the detail panel (generated per file) are not rewritten by translate; the technical vocabulary still appears in the detail panel in Simple view; a second language beyond English and Chinese; a plain-language onboarding or legend on first open; the packaged app was not rebuilt for this round.

**S11, connections that say what they are for, and an Agent request that failed on a code box (2026-11-08).** The owner reported that the Agent timeline and flowchart showed nothing, asked for the code graph page's connections in both languages, and for every level's connections to say what function they carry. *Found:* an Agent request with a code-level box selected failed before any run existed ("Master discovery referenced unknown node 'code_file_…'"): the box's view-only id went to the server, the same cause as the Ask failure of earlier today, in the Agent path (intent extraction and refinement) that had not been covered; the only sign was a red bar in the chat. *Done:* (1) the Agent request names the box's component and file; map notes, map images and "write the answer as a decision" send the component too. (2) The Agent flow names its 19 step kinds in plain words in both languages, draws the flowchart left to right, and shows the error instead of the generic text when a request failed before a run. (3) **Code page connections** say which functions or components they take ("Uses AddUser" / "用到 AddUser") in the interface language and follow a switch at once; the saved "a.tsx → b.tsx" placeholder and the hard-coded "导入：" are gone. (4) **Upper levels:** the scan now asks for a verb phrase naming the function, and a new scan mode `connections` with a display-menu item rewrites an existing map's labels that way (live: 22 labels on the FastAPI template, "REST API 调用" became "获取和保存数据"). *Observed live:* the failing request on the same `admin.tsx` box gets an intent card after 21 s and a +1/−1 change after 44 s (not applied), with the timeline and a four-step flowchart filled in; code-page labels switch between Chinese and English with the interface. *Not done:* upper-level labels hold one language at a time (switching means rewriting; a stored second language is the next step if wanted); boxes on the code page still show `[Code]` and member names in Simple view; the English rewrite of upper-level labels and map notes on a code box were not run in the app; the packaged app was not rebuilt, and a rebuilt dev app needs a restart (a reload keeps the old main process).

Order: S0 → SH → S1 → S2 → S3 → S4 → S5 → S6 (S5 closed with the third pass; S6 passes in the form above, on one machine). Do S5 as each surface is touched; the open items after S6 are listed in `progress.md`.

**SH slices (2026-11-03).** Each slice is verifiable on its own. The built-in model pipelines are not touched until SH-3.

- **SH-1 — Dispatch seam and scoped host. Done in source, with tests; not yet observed in the app.** `AgentOrchestrator` takes an `ExecutorRegistry`. A run can be bound to a registered adapter (`runtimeExecutor`; run identity `kind: "runtime"`; children inherit it). `executeRun` dispatches a leaf-file task through `NodeExecutorAdapter` with a run-bound `createScopedHarnessHost`: reads are limited to the task's allowed paths, and a proposal is staged only after the server's scope check accepts it, one per task. The run then stops at `awaiting_review`. Runtime proposals have no independent validation yet, and `requireValidatedProposal` still refuses to apply them; that invariant is kept. Planner, global, create and delete scopes, and the host's inspect, list, consult, delegate and decision operations, report "not available yet". Code: `AgentOrchestrator.runRuntimeExecutorTask`, `contracts/executor-selection.ts`.
- **SH-2 — Selection. Done in source; observed once in the Electron dev app (2026-11-04).** A request can choose a registered executor. `listExecutors` (contract → IPC → client → local API) feeds an "Agent runtime" section of the composer picker; the choice applies to Agent-mode changes only (`selectExecutorForRequest`), Ask, Plan and Debug stay on the model. For a runtime choice, `extractRequestIntent` derives a one-file intent locally (no model), the user approves it on the intent card, `prepareIntentExecution` binds the runtime to the refinement, and `confirmExecutionOnce` creates the run with `runtimeExecutor`. The other `resolveModelExecution` call sites (Ask, Plan, Debug, prompt refine) deliberately still reject a runtime with "can only change one selected file … need a model profile". The dev-only `ScriptedExecutorAdapter` (`services/harness/scripted-executor.ts`) appends one comment line saying no model was used; `createExecutorRegistry` registers it only when `!app.isPackaged` or `PROJECTOS_SCRIPTED_EXECUTOR=1`, and its label always says "dev, no model". Observed in the dev app with zero model profiles: picker lists it → intent card names it → approve → Agent Flow shows the harness steps → diff review shows the proposal → Apply is refused (no independent validation), file untouched. Known gap: the refusal reaches the user as a raw IPC error string (fix in SH-3 with the validator).
- **SH-3 — Validation and the built-in model on the harness path. Done in source (2026-11-04); the live-model half is verified only against stubs.** (a) A runtime proposal is applicable only after an independent validator model accepts it. The validator is fixed on the approved intent (`RequestIntent.validatorSnapshot`, covered by the approval hash, shown on the intent card) and judges against `intent.acceptance`, never against text the executor wrote. No validator, or a `devOnly` executor, means review-only (`diff_ready.reviewOnly`, Apply hidden, reason shown inline). An invalid verdict fails the run; a runtime executor is not restarted with feedback. (b) The built-in model's proposal now goes through the same path: `proposeThroughHarness` + `ProjectOSModelExecutor` build an `ExecutorTask`, run it with the scoped host, and stage it through the server's scope and snapshot checks (the executor's `before` must equal the file the task was given). Locate, validate, regenerate, apply, verify and the post-verify repair stay in the orchestrator pipeline. Not done on purpose: moving locate and repair behind the adapter, and reading through the host (the model still reads the file itself); both wait for a live model so they can be checked for real. Verified: full API path with a stub validator (intent → validate → apply → undo) and the existing orchestrator suite unchanged apart from one scope-check count (2 → 3).
- **SH-4 — Planner and delegation. Partly done (2026-11-04; host ops extended 2026-11-30).** Done: a hierarchy child's `ExecutorTask` is identified by its qualified plan task id and carries its own interface contracts (before, `taskId` was the run id, so contracts never reached the task); the host's `listChildren` is real, paged, and limited to the task's own node and the nodes beneath it; a child run inherits its parent's runtime binding and validator (tested). Also on the leaf host now: `inspectNode` and `consultNode` (assembled then projected through the task's `allowedReadPaths`, so unauthorized file contents never reach the executor; runtime-only consult uses a deterministic summary when no model profile is bound), and `requestDecision` when a durable decision store is wired (mid-run wait + resolve). Soft sandbox SB-3 confines allow-listed Node network/writes without OS isolation. Still deferred: `delegate` through the host for the model planner (the host contract wants authorized child runs, so a stage-only seam would be decorative until a live planner can be exercised; scaffold, deletion and greenfield plans stay off the harness). Runtime planners at the root are not possible because a runtime intent still requires a selected file. Known gap found in review: contracts a leaf inherits from its ancestors name the ancestor planner's task id, so the leaf's task filter drops them (a leaf gets only the contracts it directly produces or consumes), and a child whose parent run is no longer in memory falls back to its run id and gets none; the model path still receives them through its own context. Fix by storing the qualified task id on the child's state and adding an inherited-contracts field to `ExecutorTask`. **Gate SH is still not fully passed**: leaf host discovery/decision ops are wired and tested; planner `delegate` and desktop acceptance are not.

### 0.4 Rules for this phase

- **Work only on what unblocks a gate.** No new feature slices, graph vocabulary or abstractions that no gate needs.
- **Tests are not the gate.** Keep existing tests as regression protection for ship-path code (intent, orchestrator, apply and undo, run state, workbench store). Add no new suites and set no coverage targets. When fixing a gate bug, add at most one focused regression at the point of the fix. Triage failing tests that are on the ship path; list the rest without fixing them. Do not delete tests without sign-off.
- **Evidence beats claims.** Record each gate in `progress.md` with date, commit, model profile and what was observed. Mocked output never counts. A manual run on the built app does.
- **Keep the deferrals, with one exception.** Everything in the §15.2 "Defer" column stays deferred, plus external CLI/SDK runtime adapters, shared workspaces and hosted execution. The common executor dispatch (H5) is no longer deferred; it is gate SH. The exception is "unrelated repository-wide build cleanup": S0 promotes it, because the project's own build and typecheck scripts fail today and the drift hides real defects.
- **Run full suites on a disposable copy.** The R0 baseline did, and it checked the sample project afterwards; the suites can touch the sample's `.projectos` state.

### 0.5 Decisions (owner, 2026-11-03)

1. **Live-run credentials.** Build the node harness first (gate SH). S1's live model run uses DeepSeek; the owner keeps the key in `deepseek_api.md` at the repo root (git-ignored, never committed, never copied into docs or logs). Read it only at S1. Nothing is fabricated if it is absent, and the fake executor is always labelled as such in the UI. A dev seeder already exists (`workbench/src/dev/seedDeepSeekDevProfile.ts`) and a smoke script (`projectos/scripts/deepseek-smoke-test.mts`); check both at S1 before writing new setup code.
2. **Ship target.** No signed or notarized build for now. S6 is an unsigned `dist:mac` that launches.
3. **Surfaces in scope.** Fix all of them, including spatial captures, UI stencils and the loop graph. Nothing ships hidden.
4. **Canonical sample (owner, 2026-11-04).** The sample is the curated 24-node `sample-graph-saas` graph committed as the fixture mirror in `projectos/client/sample-projectos-fixtures`. The sample's own `.projectos` is git-ignored derived state, so it is seeded from that mirror (`npm run fixtures:restore`, and automatically before every core test run) instead of being trusted to exist. The first scan of a bare folder produces a different, 7-node graph; that is what a fresh clone used to get.
5. **Graph sanitizer (owner, 2026-11-04).** `sanitizeLegacyProjectGraph` must never drop a field the graph schema defines. Fixed (see the S0 result).

## 1. Product outcome

Project OS lets a person understand and change software through its functional/architectural graph. The person can select a project, node, or file; describe an intended outcome; choose a model or agent runtime; confirm the intent; and follow the work through changes, decisions, verification, and undo.

The core product we build is a **stable harness around every node**. An agent is an interchangeable executor attached to that harness for a task. Creating a graph node does not start an agent process. Switching executors does not replace the graph, node identity, task history, or project knowledge.

The global/master agent begins with the immediate structure and main components. It can inspect deeper graphs, files, and relevant evidence; consult node harnesses; and delegate work. Its initial context is a useful starting view, not a restriction on how deeply it can investigate.

The release must support both:

1. **Model execution:** Project OS owns the execution loop and calls a configured model provider.
2. **Agent-runtime execution:** A compatible external agent runtime owns its loop and connects to Project OS through an adapter.

A Cursor-style picker makes these choices easy to find. It lists actual configured models and installed compatible runtime adapters. A model provider and an agent runtime are different executor types behind a common user-facing selection contract.

### 1.1 Success example

A user selects Billing and asks, “Send a receipt when payment succeeds.”

1. The master inspects Billing and discovers Notifications and notification preferences are relevant.
2. It asks only about a material product ambiguity the repository cannot answer.
3. The intent card describes the behavior, affected capabilities, structural effects, assumptions, and acceptance checks.
4. After approval, the appropriate parent creates child tasks with a shared receipt contract.
5. The selected executor performs the tasks through their node harnesses.
6. The map shows active nodes and any pending user decision.
7. Project OS validates the combined proposals and publishes the authorized source/graph changes as one recoverable task transaction.
8. The configured commands run. The result clearly distinguishes passed, failed, and not run.
9. The user can inspect the changed behavior and files, see decision history, and undo the task.

## 2. Decisions already made

These are requirements, not questions for the implementing engineer to reopen.

| Topic | Decision |
|---|---|
| Plug-in support | Both models inside our loop and complete agent runtimes through adapters. |
| Master agent | Can drill down, inspect, consult, coordinate, and delegate. |
| Graph size | No arbitrary product maximum of components, children, or agents. Context, concurrency, and transaction capacity are separate resource concerns. |
| User confirmation | Confirm intent before mutation. Continue automatically within that intent. Ask again when the intended effects materially expand. |
| Clarification | Inspect repository facts first. Ask about missing user intent. Show reasonable assumptions for minor choices. No fixed total of three questions. |
| Budget | Configurable per-request budget, visible usage, stop controls, and preserved progress. |
| Waiting | Visible on the map, with configurable desktop notifications. |
| Decisions | Make pending decisions and recorded answers accessible from the run/node. Detailed UI placement below is the proposed implementation. |
| Node placement | Normally attach to the correct parent/children. Otherwise show the node in the appropriate level's graph/view. Never hide a valid standalone node or invent a dependency to connect it. |
| Integration | Define contracts before related tasks run; inspect their combined results; report actual verification evidence. |
| Evaluation | Use a controlled multi-block fixture and a real multi-service repository. |
| Existing safety model | Server-owned authorization, leaf-scoped source proposals, recoverable transactions, and task-level undo remain the publication boundary. |

### 2.1 Initial release boundary

Build on the existing Electron/React workbench, graph, model gateway, context assembly, transaction coordinator, and run records. The first release of this plan delivers the complete request-to-result flow for both execution modes.

Cloud hosting, team accounts, billing, permanent autonomous agents at every node, arbitrary new graph-level vocabularies, and a cross-project agent fleet scheduler are outside this release. Existing Loop functionality remains supported; its statuses must understand waiting/paused runs, but this plan does not redesign the Loop editor.

### 2.2 Current milestone: ship the whole product, led by the hackathon demo

The governing priority is shipability (§0): the whole product works on the built app, proven gate by gate. The cross-component demo below is gate S3, not the whole goal.

Deliver the live model-driven orchestration flow in §15 first. One local process, one configured model and a small multi-component project are enough for this milestone. Complete external-runtime execution and production hardening remain future product work; neither gates the first working demonstration. Existing code changes are foundations until the actual app completes the scenario.

## 3. Starting point and integration surfaces

Implementation lives under `projectos/`. Use these existing boundaries instead of introducing parallel systems.

| Responsibility | Existing surface | Required extension |
|---|---|---|
| Shared types and API | `contracts/`, `contracts/api.ts` | Executor, intent, decision, budget, checkpoint, and node-placement contracts. |
| Model configuration | `contracts/settings.ts`, `services/settings-service.ts` | Runtime profiles, node defaults, capability-aware selection, migration. |
| Model providers | `services/model-gateway/` | Retain provider handling; feed frozen model bindings into it. |
| Current execution | `services/agent-orchestrator/index.ts` | Adapter dispatch, inherited bindings, task coordination, checkpoints. |
| Local API | `services/project-os-local-api.ts` | Resolve choices once; serve context, decisions, task lifecycle, and projection APIs. |
| Harness infrastructure | `services/harness/` | Shared node-session interfaces, executor registry, budgets, decisions, recovery. |
| Context | `services/local-context-assembler.ts`, `services/context-assembly.ts`, `services/retrieval/` | Global drill-down, explicit discovery snapshots, consultation. |
| Code facts | `services/code-intelligence/` | Analyze proposed snapshots as well as current files. |
| Graph mutation | `services/graph-change-set-engine.ts`, `contracts/graph.ts` | Explicit graph/view membership and consistent hierarchy rules. |
| Publication and undo | `services/workspace-transaction-coordinator.ts` | Accept validated adapter proposals through the same transaction path. |
| Live map | `contracts/live-graph.ts`, `services/live-graph/`, `workbench/src/components/FunctionMap/` | Waiting/paused projections, decision references, executor identity. |
| Composer | `workbench/src/components/ChatPanel/composer/` | Searchable model/runtime picker, scope, pending selection behavior. |
| Workbench state | `workbench/src/state/workbenchStore.ts` | Carry explicit per-turn selection and consume canonical run/decision records. |
| Existing refinement UI | `workbench/src/components/ChatPanel/PromptRefinementCard.tsx` | Migrate to the intent card through a temporary compatibility adapter. |
| Client transport | `client/mock-project-os-api-client.ts`, `client/real-project-os-api-client.ts`, `client/transport/IpcTransport.ts` | Keep mock, real client, IPC validation, preload, and API contracts aligned. |
| Desktop notifications | `desktop/src/main/notifications.ts`, `workbench/src/notifications/` | Pending-decision destination, preferences, deduplication. |

### 3.1 Current implementation caveats

The earlier discussion plan is at [Hierarchical-Agent-Protocol-Dev-Plan.md](docs/features/Hierarchical-Agent-Protocol-Dev-Plan.md); user answers are recorded in [problems.md](problems.md).

The reviewed code at `fe3f53f` contains committed model-binding, intent, decision/checkpoint, notification, and sample-view foundations. The earlier preview-file and initial-test notes described a historical checkpoint and are not the current work inventory. Preserve unrelated working-tree changes; use `git status` and the canonical progress log before edits.

The sufficiency review passed 69 focused existing tests but reproduced defects outside their coverage. Root typecheck reported 121 diagnostics; the review did not classify every diagnostic against a comparable baseline. Current evidence and problem IDs are in `problems.md`. Passing focused tests or labeling failures “baseline” does not satisfy the release gates.

Full external-runtime support and orchestration-level wait/resume remain missing. Approval callbacks and answer propagation have since been improved, but startup recovery and some mutation routes remain incomplete. Standalone visibility is implemented without compatible routing. Use the progress audit and demo-first sequence in §§14–15 to complete the working orchestration flow. Keep the earlier findings in `problems.md` as a later hardening backlog.

## 4. Product screens and behavior

### 4.1 Workspace and graph

- Open a local repository and display its project graph.
- Preserve node ids across scans when identity remains the same.
- Distinguish hierarchy, architectural dependencies, and runtime activity.
- Selecting a node focuses its description, owned resources, related nodes, and task history.
- Users can start Ask, Plan, Change, or Debug from global, node, or file context.
- Unresolved ownership is visible. A file with ambiguous ownership cannot receive write authorization until the ambiguity is resolved.
- Standalone nodes remain visible in their assigned level/view and remain valid task entry points.
- Scanning or repairing graph membership must not silently regroup nodes to meet a numerical template.

### 4.2 Executor picker

Use the existing composer control as the entry point. Opening it shows:

- Search across executor name, provider/runtime name, and model identifier.
- **Models**: configured profiles using the built-in executor.
- **Agents**: configured, installed runtime profiles supported for the current mode/role.
- Selected item, connection/capability status, and a Manage action.
- Thinking-depth controls only where the selected adapter supports them.

Selection precedence:

```text
explicit choice for this request
    -> node default
    -> project default
    -> configuration-required state
```

A project may offer “use project default” at a node without copying the current default into every node record. Resolve that reference when a new request starts.

Selecting a model must actually control the subsequent request. An old agent-profile binding must not override an explicit user choice. Capture the binding when a request is accepted, retain it through clarification/refinement/confirmation, and inherit it throughout the task tree. Changing the picker or settings affects new work.

While selection is being saved, prevent dispatch with a stale selection. On save failure, keep the prior choice and show a recoverable error. Preserve an available choice when search has no matches; an empty result is not a new selection. Support keyboard navigation, Enter, Escape, focus return, visible selected state, and a bounded scrolling list.

Do not silently choose a different executor when a profile is missing or a runtime is unavailable. Offer configure, retry, or explicit replacement. Demo/fixture execution is visibly separate from a live executor choice.

### 4.3 Intent card

Show the card after enough discovery to state useful effects. Include:

- Goal in plain language.
- Affected capabilities and why they matter.
- Add/delete/connect effects, including server-computed deletion impact where available.
- Assumptions and explicit exclusions.
- Acceptance checks describing observable behavior.
- Material open questions, presented in manageable steps.
- Chosen executor and an understandable budget summary.
- Edit, approve, and cancel actions.

The user approves product intent and effects, not a raw file list. The server retains exact identities and authorization details internally.

Resolve and validate routing before approval. Freeze the approved revision and hash. Do not change an approved card in place. New material effects produce a revised card and a linked pending decision.

### 4.4 Decisions and waiting

Proposed first UI: a **Pending decisions** section in the existing chat/run inspector, with a pending count and badges on affected nodes. The same decision can be opened from the card, run inspector, map, or notification.

Each item shows the question, reason work is waiting, relevant effects/evidence, recommended choice, alternatives, and optional free-text answer. Completed answers stay in run history.

Initial decision kinds:

- Intent approval.
- Material clarification.
- Scope expansion.
- Budget extension or stop.

Keep tool-permission requests distinct from product decisions. An intent answer does not grant shell/file/network authority.

Notifications are configurable and deduplicated by decision id. Clicking opens the exact unresolved decision. If it has already been answered, open its recorded answer rather than presenting another approval.

### 4.5 Run inspector and result

Show task tree, executor identity, active phase, elapsed active time, waiting time, usage, decisions, proposed/applied changes, and verification evidence.

Use separate facts for:

- Planned work.
- Work currently executing.
- Changes published.
- Verification passed, failed, or not run.

Never derive success from an agent's closing sentence. A published change with failing verification is shown as “changes applied; verification failed” with repair/undo actions. Undo does not automatically run merely because a test fails.

## 5. Core data contracts

Names below are proposed contracts, not claims that these APIs already exist. Use strict validated schemas consistent with the repository's Zod conventions.

### 5.1 Executor configuration and binding

```ts
type ExecutorSelection =
  | { kind: 'model'; modelProfileId: string }
  | { kind: 'runtime'; runtimeProfileId: string }

type ExecutorCapabilities = {
  modes: Array<'ask' | 'plan' | 'change' | 'debug'>
  roles: Array<'global' | 'planner' | 'leaf'>
  structuredPlans: boolean
  proposalExport: boolean
  mediatedTools: boolean
  cancellation: boolean
  nativeResume: boolean
  usage: 'reported' | 'estimated' | 'unavailable'
  thinkingDepths: Array<'off' | 'low' | 'medium' | 'high'>
}
```

`RuntimeProfile` contains id, display name, registered adapter id, adapter-version/configuration version, validated transport configuration, credential references, and enabled state. Adapter-specific schemas validate configuration. Do not accept an arbitrary executable string from model output.

`ExecutorBinding` is a server-owned snapshot containing selection, resolved configuration/version, effective capabilities, thinking settings, and the identity needed for cancellation/resume. Public metadata excludes credential material. Store credential references in protected configuration; do not copy raw secrets into run JSONL, graph nodes, or chat records.

Freeze the effective binding for the task tree. Child configuration overrides require an explicit delegation decision included in the plan; never reread mutable defaults mid-tree. Start with inheritance only; add mixed-executor child assignment after its tests exist.

### 5.2 Node harness context

`NodeHarnessContext` contains:

- Project id, node/view id, role, graph revision, and task id.
- Description, immediate parent/children, relevant relations, and file manifest.
- Current context snapshot ids, source hashes, provenance, truncation/omission information.
- Available discovery and delegation operations.
- Server authorization references, not agent-authored path grants.
- Root budget and decision references.

Global context starts with the immediate system/block graph. `inspectNode`, `listChildren`, `readSource`, and `consultNode` can expand it. Context expansion is read access; requesting a new write target creates an authorized task through the coordinator.

### 5.3 Request intent

`RequestIntent` contains id, project id, raw request, goal, touched node ids/reasons, allowed effect categories, structural effects, assumptions, exclusions, acceptance checks, questions/answers, graph revision, revision number, status, approval timestamp, and approval hash.

Structural effects distinguish proposed effects from server-derived facts. Deletion counts and dependency impact must come from current graph/source analysis. Unknown impact remains unknown.

Validate identifiers before approval. Invalid identifiers trigger repair or an actionable error; do not silently drop them and approve a narrower interpretation.

### 5.4 Tasks, contracts, and reports

`TaskRecord` contains id, root/parent ids, owner node/view, executor binding reference, objective, dependencies, acceptance checks, interface-contract ids, status, result references, and authorization reference.

`InterfaceContract` contains producer/consumer task ids, symbol/endpoint/message identity, payload or signature, meaningful units and behavior, relevant failure semantics, and executable acceptance examples when available.

`ChildReport` contains outcome, provided/consumed interfaces, changed-resource references, deterministic evidence, semantic review, deviations, unresolved questions, and escalation requests. Separate model assertions from derived facts.

### 5.5 Decisions, budgets, and checkpoints

`RunDecision` contains id, project/root/run/node references, kind, question, options, recommendation, context/evidence references, revision, status, answer, and timestamps. Resolution uses an expected revision and a stable answer-request ID. An identical retry returns the persisted result; a conflicting answer, stale revision, or superseded decision is rejected. Decision records retain their original project/root/run identity.

`RunBudget` contains optional spend/token limits, active-time limit, concurrency setting, used/reserved amounts, accounting precision, and policy for exhaustion. The root owns the ledger; every descendant charges the same ledger.

`RunCheckpoint` contains approved intent revision/hash, task tree, executor bindings, completed proposals/reviews, context/graph hashes, pending decisions, usage reservations, transaction receipts, event cursor, and optional adapter resume tokens.

Persist a root execution record with its accepted request key, immutable initial approval, active approved revision, state version, task/checkpoint cursor, and pending dispatch intents. Scope-expansion revisions remain on this root; an intentional new execution requires a new request key. Answering a decision and scheduling its continuation must be one recoverable state transition, not unrelated writes to decision/checkpoint files.

Checkpoint schema versions must be explicit. Transaction receipts and executor checkpoints are separate records: a resumed agent must never replay an already-published transaction.

## 6. Runtime and state transitions

### 6.1 Request lifecycle

The mutation lifecycle below applies to Change, Debug fixes, and execution of an accepted Plan. Read-only Ask/Plan/discovery still bind an executor and consume a request budget, but require no mutation approval; converting their results into mutations enters this lifecycle.

```text
request
  -> resolve executor and capabilities
  -> read-only discovery
  -> draft intent / resolve material questions
  -> await intent approval
  -> plan and authorize tasks
  -> execute / consult / report / integrate
  -> validate complete proposal group
  -> publish transaction
  -> run configured verification
  -> report result with evidence and undo
```

During execution, a run may wait for a decision, pause for budget/user action, be interrupted, fail, or be cancelled. These are distinct from completion.

Keep lifecycle state, publication outcome, and verification outcome separate:

```ts
type Publication = 'not_applied' | 'applied' | 'rolled_back' | 'recovery_required'
type Verification = 'not_run' | 'running' | 'passed' | 'failed'
```

Use existing terminal states where possible; add waiting/paused states with reason and checkpoint references. Update all consumers together: run contracts, persistence, IPC, client store, Live Graph, Loop runtime, and result UI.

### 6.2 Approval and scope expansion

1. Determine scope from discovery and validate it against graph ownership.
2. Freeze the intent after approval.
3. Refine approved capabilities into per-file authorizations as tasks are planned.
4. Compare new effects with the approved intent before dispatch/publication.
5. If effects exceed it, block affected dispatch/publication, checkpoint, and create a scope-change decision with a proposed new intent revision.
6. Approval advances the same root run to the new immutable revision; it does not create a second root or reassign previous decisions. Decline ends the unapplied work. Preserve any prior receipts and their verification/undo actions.

Check the approved effect set separately from source/graph freshness. Validate current canonical paths, file identities/hashes, graph revision, and the full proposed operation group under the existing transaction lock immediately before writes. If preparation occurs earlier, repeat freshness checks under that lock. Record revisions produced by this root's own receipts as provenance; do not blindly compare every repair/resume to the original graph hash, or silently accept unrelated graph changes. Changed external facts require revalidation and renewed approval only when product effects change.

Changing internal routing within approved effects does not require another product decision. Adding a new capability, deletion, or structural effect outside the card does.

### 6.3 Delegation and integration

The parent creates typed child tasks. The server verifies membership and issues their authorization. Children may run concurrently under the root concurrency budget.

Before dependent tasks start, provide the same interface contract to both sides. Analyze the combined proposed snapshot, including new files, rather than comparing only old on-disk exports.

Integration evidence has three layers:

1. Deterministic structural/interface checks where supported.
2. Independent semantic review of proposals against requirements/contracts.
3. Executed commands/tests with actual results.

Name/argument-count matching alone is not behavioral verification. Include a fixture where both functions have matching signatures but disagree about dollars versus cents.

Repair stays within approved effects and remaining budget. Keep the initial bounded repair policy during migration; record attempted repairs. An unresolved pre-publication failure leaves authoritative files unchanged.

### 6.4 Pause, stop, budget exhaustion, and restart

- Reserve shared budget before dispatching concurrent work; reconcile actual usage afterward.
- Track active execution time separately from time waiting for the user.
- On exhaustion, stop new work, cancel or settle in-flight executor work according to demonstrated capabilities, and write a checkpoint.
- A transaction already committing must finish or recover through its journal. Do not terminate it halfway to enforce a timer.
- On resume, revalidate intent, graph revision, file hashes, executor availability, and transaction receipts.
- Reuse valid completed proposals. Regenerate only invalidated or unfinished work, with an explicit event.
- Where native runtime resume is unavailable, restart the unfinished role task using the harness checkpoint. Do not claim that the runtime's internal conversation resumed.
- Cancellation accepted before the commit boundary fences new dispatch and publication. An already committing transaction must settle or recover, and its receipt remains authoritative. Report cancellation/interruption alongside any applied changes; do not imply those changes vanished. Requests after a terminal outcome return that recorded outcome. Restarting a cancelled task requires a new execution identity.
- A crash may leave a runtime attempt's outcome unknown. Reconcile with its recorded adapter session/task identity or report interrupted/recovery-required; do not blindly retry an uncertain side effect. Guarantee one authoritative publication per transaction identity, without claiming exactly-once external computation.

A monetary ceiling is strict only when the adapter/provider can bound in-flight spending or the harness can conservatively reserve it. Otherwise label cost as estimated/unavailable and expose enforceable time/token controls. Never display unknown cost as zero.

## 7. External runtime integration

Introduce the execution adapter above the model gateway, at the node-task/session boundary.

```ts
interface NodeExecutorAdapter {
  describe(): ExecutorCapabilities
  validateConfiguration(config: unknown): ValidatedExecutorConfig
  start(task: ExecutorTask, host: HarnessHost): Promise<ExecutorHandle>
}

interface ExecutorHandle {
  events: AsyncIterable<ExecutorEvent>
  result: Promise<ExecutorResult>
  cancel(reason: string): Promise<void>
  checkpoint?(): Promise<AdapterCheckpoint>
}
```

Define the referenced types in implementation. `ExecutorResult` is a validated union for answer, plan/delegation, source proposal, or escalation. Events report actual progress, tool activity, decisions, usage, and completion. Do not expose raw hidden chain-of-thought as required product data.

`HarnessHost` exposes only the operations permitted for the task/role: context discovery, consultation, delegation, decision requests, and proposal submission. The server owns authorization and publication.

The built-in adapter wraps the existing execution loop at the node-session boundary and may retain its internal multi-step generation/review/repair pipeline. The shared harness owns durable task state, budgets, product decisions, authorization, transaction publication, and verification receipts. `submitProposal` means accepted for validation, not written to the authoritative workspace. Evolve the current diff-only result and minimal host contracts to support typed answers, planner/delegation results, proposals, and escalations before routing every mode through them. Keep one owner for each validation and commit step; do not nest two orchestrators that can both publish. External adapters may use a different internal sequence while producing compatible task results and truthful events.

For a runtime that requires native filesystem writes, use controlled staging and import its complete change set as proposals. A worktree is not filesystem confinement. Prove that the integration cannot write the authoritative workspace outside the publication path. Do not merge the staging worktree directly as a substitute for authorization/transaction checks.

Before choosing SDK versus CLI transport, inspect the runtime's current official interface and test:

- Structured task/result handling.
- Roles and tool mediation.
- Proposal export.
- Cancellation of descendants.
- Usage availability.
- Native resume behavior.
- Authoritative-workspace isolation.

Ship one complete runtime adapter first, then the next through the same contract. The picker is adaptable and does not depend on a particular vendor. Both execution modes are release requirements; a fake runtime only proves the contract, not external integration completion.

## 8. Graph placement and scaling

Maintain three separate concepts:

1. Parent/child hierarchy.
2. Membership in a level's graph/view.
3. Architectural dependency edges.

Every node must have an unambiguous placement. Normal child nodes inherit placement through a valid hierarchy. Legitimate standalone nodes receive explicit membership in an appropriate level/view. The global coordinator routes tasks across independent roots/views when no common hierarchical ancestor exists.

Extend the existing architecture-view vocabulary where possible. Update graph schemas, mutation validation, topology calculation, scanning, context discovery, C4 view selectors, and tests in one coordinated slice. Existing documents must migrate without losing ids or file ownership.

Inspect the sample's About, Contact, Pricing, and Search nodes using source evidence. Assign a natural parent if justified; otherwise give explicit level/view membership. The current sample has 14 components under `container_next_web`; this is not an error in itself.

Use pagination and bounded context expansion for large graphs. Queue executable tasks under a concurrency limit. Increase or replace current schema caps only with measured transaction and validation tests. If a request exceeds current transaction capacity, preserve the plan and report the limit before publication. Do not silently publish part of a task or alter graph structure to fit the runtime.

## 9. API, persistence, and frontend state

Add shared API methods along these lines, with exact names finalized consistently across all clients:

| Operation | Required behavior |
|---|---|
| List/probe executors | Return configured profiles and demonstrated capabilities; no implied availability from a name. |
| Save executor profile/default | Validate references and adapter configuration; preserve existing model settings through migration. |
| Discover node context | Return current, provenance-labelled snapshots with read policy applied. |
| Extract/update/approve intent | Versioned intent; idempotent approval; no mutation authority from the client. |
| Start task | Require approved intent and resolved binding; return run identity without blocking IPC for the full run. |
| Subscribe/get run | Ordered events, snapshots, and reconnect cursor. |
| List/resolve decisions | Canonical pending state; reject stale or duplicate conflicting answers. |
| Pause/stop/resume task | Use durable checkpoint and capability-aware cancellation. |
| Inspect/undo result | Reference the real transaction receipt and verification evidence. |

Extend existing run storage under `.projectos/`; do not create a parallel authority in React state. Persist critical state before acknowledging transitions. A failed checkpoint or approval write must surface as an error and must not dispatch work as if it succeeded.

Frontend stores hold projections and request status. After restart/reconnect, rebuild from server snapshots and events. Event ids/order prevent duplicate rendering or repeated notifications. Bound event/history memory without discarding the authoritative persisted record.

Existing settings and run documents must load through backward-compatible migrations. Missing executor metadata on an older run means unknown/legacy, not the model currently selected in settings.

## 10. Full-product build sequence and completion gates (after the hackathon milestone)

Each phase is a coherent deliverable. Review unfinished current edits against these gates before retaining them. Commit verified development slices with the project's Lore commit format.

| Phase | Deliverable | Acceptance gate |
|---|---|---|
| **B0 — Baseline** | Reproducible fixture setup, typecheck/test inventory, disposable evaluation workspace. | Baseline failures have exact reproduction and classification; shared sample state is not mutated by tests. |
| **B1 — Reliable selection** | Searchable picker; explicit per-request executor choice; immutable model binding through refinement, confirmation, and children. | Selected model wins old agent defaults; settings edits/removal cannot redirect running work; invalid/unavailable selections fail explicitly; keyboard and failure states work. |
| **B2 — Adapter contract** | Node-task interface, capability registry, built-in adapter, deterministic fake external adapter, real-runtime feasibility probe. | The same task/result contract works for both adapter kinds; fake faults cannot bypass publication checks; at least one real transport is proven feasible. |
| **B3 — Durable execution state** | Decisions, checkpoints, lifecycle migration, root budget ledger, restart reconciliation. | Waiting survives restart; shared reservations hold under concurrency; duplicate answers do not double-dispatch; applied transactions never replay. |
| **B4 — Discovery and intent** | Global drill-down, intent card, routing, scope comparison and widening decision. | Master discovers relevant deeper files; repository facts do not become unnecessary user questions; unapproved effects cannot publish. |
| **B5 — Waiting UI** | Map badges, pending-decision list/history, notification preferences and deep links. | Every surface resolves the same decision; stale links open recorded state; disabled notifications remain silent. |
| **B6 — Hierarchical integration** | Typed delegation, consultation, shared contracts, child reports, integration/repair evidence. | Producer/consumer tests pass; semantic mismatch is detected; unknown checks remain unverified; unresolved pre-commit failures publish nothing. |
| **B7 — Graph placement** | Explicit standalone membership, sample corrections, migration, view/routing support, paged high-fan-out planning. | Standalone nodes are visible/targetable; cycles and ownership errors still fail; 14 components remain valid; no silent target omission. |
| **B8 — Real agent adapter** | Complete supported runtime through common harness, settings and picker. | Real planner/leaf tasks, cancellation, proposal publication, usage and supported recovery pass the shared suite. |
| **B9 — Release evidence** | Controlled and held-out cross-block runs, desktop acceptance, documentation and operational errors. | Both modes pass the end-to-end scenarios; failed/not-run verification stays honest; task undo and restart are demonstrated. |

Recommended order:

```text
B0 -> B1 -> B2 -> B3 -> B4 -> B5
                       |      |
                       +------+--> B6
B0 -> B7 (align graph/context contracts with B4)
B2 runtime probe -> B8 (complete against B3/B4/B6)
B5 + B6 + B7 + B8 -> B9
```

The first visible milestone is B1: pick a model, send a request, verify the chosen model actually handles it, and retain that choice through child work. B1 alone does not claim external-runtime support or completion of the node-harness product.

### 10.1 Suggested engineering ownership

- **Harness/backend owner:** contracts, API, executor dispatch, authorization boundary, state machine, checkpoints, budgets.
- **Workbench owner:** picker, intent, decisions, map projections, notifications, keyboard/responsive states.
- **Graph/evaluation owner:** placement migration, fixtures, scenario runner, held-out repository evidence.

A single engineer may do these sequentially. With parallel implementation, freeze shared contracts first and keep one owner for the orchestrator. Frontend can work against a mock client; fake success must never be counted as backend acceptance.

## 11. Test plan

### 11.1 Contract and unit tests

- Reject malformed executor selections and unknown runtime/profile references.
- Load legacy settings/runs without fabricated executor identity.
- Resolve explicit > node > project precedence.
- Clone/freeze model configuration and thinking settings.
- Preserve parent binding after defaults or profiles change.
- Validate membership, reciprocal hierarchy, cycles, dangling references, and ownership.
- Validate immutable intent revisions and idempotent decision resolution.
- Reserve/reconcile budget atomically across concurrent children.
- Distinguish structural evidence, semantic review, and executed verification.

### 11.2 Service integration tests

- Start Ask/Plan/Change/Debug with an explicit choice and inspect actual gateway/adapter calls.
- Change settings between refinement and confirmation: the original binding remains.
- Change settings during parent execution: children inherit the original binding.
- Continue plan clarification and debug phases without silently switching executor.
- Pause for scope or budget, restart the process, answer, and resume only valid unfinished work.
- Edit source while paused: stale proposals cannot publish.
- Cancel during generation and near publication: no unauthorized or duplicate writes.
- Import a runtime proposal outside scope: reject it before publication.
- Apply source plus graph changes, then undo both through one task receipt.

### 11.3 Browser and desktop tests

- Picker search by label/provider/model; empty results; current selection; loading/error; keyboard navigation; focus return; long names; small window.
- Choosing a model while a run is active affects the next request only.
- Intent editing, material questions, approval, cancellation, and revised scope.
- Waiting badge, pending count, decision list, answer history, and notification navigation.
- Correct result labels for applied/failed-verification/not-run states.
- Desktop restart restores pending work and decisions from canonical storage.

Use the real desktop for IPC/filesystem acceptance. An isolated browser component preview is useful for UI validation but cannot prove desktop execution.

### 11.4 End-to-end scenario matrix

Run against the model executor and at least one real runtime adapter. Record versions, configuration, usage precision, active/wait time, repair count, human decisions, publication outcome, and verification evidence.

| ID | Scenario | Required result |
|---|---|---|
| E1 | One-file heading change | One authorized proposal, one publication, actual verification result, working undo. |
| E2 | Multi-file change in one block | Correct entry, complete group validation, atomic task publication/undo. |
| E3 | Billing-to-notifications interface | Shared contract; correct payload semantics; no success inferred from signatures alone. |
| E4 | Real cross-service change | Producer/consumer integration on controlled fixture and held-out repository. |
| E5 | Add/delete component | Intent describes effects; fresh dependency impact; source/graph consistency and undo. |
| E6 | Ambiguous request | Useful discovery first; material user questions; explicit assumptions. |
| E7 | Scope grows mid-run | Checkpoint and revised intent; no outside effects before approval. |
| E8 | Budget exhaustion with parallel children | Shared accounting; no new dispatch; preserved progress; explicit continuation. |
| E9 | App/runtime interruption | No double publication; honest resume/restart behavior. |
| E10 | Large or standalone-node graph | All targets remain visible/routable; no artificial regrouping or silent omission. |
| E11 | Missing runtime capability | Clear unsupported operation; no fallback to another executor. |
| E12 | Stale/duplicate decision | No double execution and no approval of a superseded intent. |

## 12. Full-release verification commands and criteria (after the hackathon milestone)

From `projectos/`, use the existing scripts:

```sh
npm run typecheck
npm run test:unit
npm run test:agent-flow
npm run build
```

For touched frontend/desktop surfaces, run their `typecheck` and `build` scripts. Run `npm run fixtures:check` for fixture changes, and `git diff --check` for each slice. There is no general lint script in the inspected manifests; use the existing static checks rather than introducing a dependency just to create a nominal lint step.

Run tests against disposable workspaces with explicit fixtures. Establish setup before interpreting fixture-related failures. Keep baseline and current results separately. Do not weaken unrelated tests to obtain a green report, and do not describe a dirty baseline as fully verified.

Release requires:

- Both execution modes working through the shared harness.
- Both required execution modes pass E1–E12, with recorded evidence. A withheld adapter or failed/not-run required scenario keeps this plan incomplete; an interim model-only milestone must be labeled as such.
- No known authorization, duplicate-publication, or recovery failure.
- Real desktop evidence for request, decision, change, verification, restart, and undo.
- Updated `project_description.md`, `feature-list.md`, and `progress.md` reflecting shipped behavior and remaining limitations.
- Required typecheck/build/test checks pass in the documented supported environment. Baseline classification helps development proceed but is not a waiver for failing release checks.
- Feature commits containing implementation, behavioral tests/evidence, and relevant documentation.

## 13. Implementation choices and risks

| Choice or risk | Required engineering response |
|---|---|
| First runtime vendor/transport | Prove capabilities against its current official interface in B2; select the adapter that can satisfy publication/cancellation requirements. Keep the registry vendor-independent. |
| External runtime can bypass controlled publication | Require demonstrated tool mediation or controlled staging. Do not enable automatic editing for an adapter that cannot uphold the boundary. |
| Weak or unavailable usage reporting | Label precision and enforce only demonstrable limits. |
| Checkpoint contains sensitive content | Apply existing project storage/access rules and redaction; never retain raw credentials or hidden reasoning. |
| Broad changes to a large orchestrator | Introduce a small execution boundary, preserve behavior with tests, and extract only the necessary responsibility per slice. |
| Graph membership migration | Version schema changes and test schema/engine/topology/views together. |
| Selection races and mutable settings | Bind at request acceptance, serialize selection saves, inherit the binding, and reject unavailable explicit choices. |
| UI appears complete while runtime is incomplete | Show only usable executors; keep capability/status evidence separate from marketing labels. |

## 14. Progress check — 2026-10-31

**We are building Project OS's project-wide agent orchestration system:** a master that understands the immediate graph, explores deeper when necessary, plans work, delegates through node harnesses, collects results, and delivers a working change. The next milestone is a convincing live demo of that loop.

This update inspected current source and the previous check results. The last H0 fix run passed **41 tests across the intent API and two workbench suites**. The preceding broader check passed 95 tests and failed one editor-buffer test; that same failure appears in the R0 baseline log. Earlier orchestration suites recorded 68 passing tests. Previously recorded core checks failed with 120 typecheck diagnostics and 113 build diagnostics; these are not fresh checks of every current edit. No tests or product-code changes were made for this planning-only review. The sample settings were inspected again and still contain zero model profiles. A complete live UI/model/app-result demonstration remains unverified.

| Capability | What exists now | What is still needed for a working demo |
|---|---|---|
| Model selection | Explicit model snapshots and inheritance through child runs. | Confirm the chosen live model handles the actual UI request and children. |
| Master and hierarchical execution | `AgentOrchestrator` has global, context/container/component and leaf pipelines. | Connect one predictable request-to-result flow across entry points. |
| Dependencies and shared contracts | Hierarchy plans carry dependencies and producer/consumer contracts. The orchestrator orders subtrees and injects contracts into model requests. | Show actual producer results reaching consumers, then review the combined output. |
| Node/file entry points | Direct components now enter the hierarchy planner. New intent records retain a selected file, and edit-only requests within that owner retain leaf-file routing. | Demonstrate both routes live; cover explicit multi-component expansion from a selected file and older stored intents. |
| Discovery | Request-intent extraction now runs an action loop for node inspection, child listing, context-listed source reads, and read-only node consultation, with duplicate-action suppression and a 24-action ceiling. | Add focused evidence for deep traversal, more than six branches, repeated-action termination, and repository-answerable questions; wire/use the same discovery path for Ask and Plan. |
| Node harness / interchangeable executors | Typed task/result schemas, registry, fake adapter and `createScopedHarnessHost` exist. Source search finds the scoped host used in tests, with no production factory or built-in adapter dispatch. | Wire the existing model session into a usable node-task interface, then exercise a second executor through that same call site. |
| Consultation and reporting | Host method signatures and child-report schemas exist. | Real consultation calls and report collection consumed by parent planning and integration. |
| Waiting and continuation | Decisions and UI surfaces exist; records can be listed and resolved. | Suspend the affected work and resume it on the same live root after an answer. |
| Applying changes and showing results | Existing diff, apply, verification, graph activity and undo mechanisms. | Complete one real cross-component request through them and show the resulting app behavior. |
| External runtime / restart recovery | Contract/fake and storage primitives. | Later milestone; neither is required to prove the first working model-driven orchestration demo. |

**Source anchors:** `projectos/services/agent-orchestrator/index.ts` (`executeRun`, `runNodePlanningPipeline`, `runHierarchyPlanningPipeline`, `completeWithTrace`); `projectos/services/project-os-local-api.ts` (`confirmExecution`, `buildPlan`, `confirmDebugFix`, `resolveRunDecision`); `projectos/services/request-intent-extraction.ts`; `projectos/services/harness/executor-adapter.ts`, `executor-registry.ts`, `hierarchy-plan-adapter.ts`; `projectos/contracts/executor-adapter.ts`.

## 15. Active hackathon build plan — make orchestration work first

**Scope note (2026-11-03):** this section is the detailed plan for ship gate S3 in §0. Where it conflicts with §0 on priority or on what counts as done, §0 wins: a gate passes on an observed run of the built app, and the S0 build gate, S1 first run and S5 surface audit are not deferred by anything below. In particular, §15.2 defers "repository-wide build cleanup"; S0 reverses that.

**This section supersedes the previous remediation-first execution order.** Safety/permission redesign, interprocess locks, transaction algorithms, crash-proof dispatch and exhaustive recovery testing are deferred. They are not dependencies for the hackathon milestone. Existing apply/undo and runtime behavior are reused as implementation infrastructure; this plan does not schedule a transaction-engine rewrite or a safety-system removal project.

### 15.1 Target demonstration and algorithm

Use one configured live model and one running Project OS process. A user opens a project, selects global or node scope, requests a change spanning two components, watches the master discover and delegate work, answers one material question if needed, and sees the resulting behavior in the app.

```text
User request + selected model + graph scope
  -> Master reads the immediate graph
  -> Inspect nodes / source / consult another node as needed
  -> Form the task plan and shared interface contracts
  -> Existing brief intent confirmation, where the flow already uses it
  -> Dispatch ready tasks through node harnesses
  -> Collect child reports and proposed changes
  -> Give dependent tasks the producer's result and shared contract
  -> Integrate, check the result, and repair a failed task when needed
  -> Apply through the existing change path
  -> Show changed behavior, task results, and actual check outcomes
```

`AgentOrchestrator` remains the scheduling owner. Reuse its run records and existing planner/leaf pipelines. The host supplies project operations; an attached executor performs a node task. An adapter must not create a second hierarchy scheduler. Node existence does not imply a permanently running agent.

**First demo scope:** existing graph, existing model provider, two cooperating components, one live request, one optional user decision, visible child work, combined changes and a final result. Start with an edit-only producer/consumer feature; node creation/deletion, graph migrations and all-graph scale are follow-up work. Both full model and external-agent execution remain the product direction; demonstrate the working model route first.

### H0 — Connect a working request path and choose the demo project

**Implement next.** This is the next coding task before more generic harness or persistence work.

**Current status (2026-10-31):** H0 remains in progress. Component routing and the Plan/Debug handoff are implemented in the working tree. The latest focused fixes preserve selected-file routing and keep a ready plan visible when run confirmation fails; 41 tests passed after those fixes. Electron startup previously succeeded, but a live model request has not been demonstrated. The sample has no configured model profile. Follow the issue-specific fix order in §15.3; do not restart transaction or lock work.

**Files:** `projectos/services/project-os-local-api.ts`, `projectos/services/agent-orchestrator/index.ts`, `projectos/workbench/src/state/workbenchStore.ts`, existing ChatPanel components; `projectos/contracts/api.ts`, client and IPC methods only where the response shape changes.

1. Launch the actual Electron development app using `cd projectos/desktop && npm run dev`. Fix installation/startup/runtime errors that prevent this demo path from running. Record a reproducible launch command; do not turn this into checkout-wide cleanup.
2. Choose a small demo repository with two clearly mapped components and real runnable behavior. A concrete target is a profile API and profile UI: request a new display-name field from the API and render it in the UI. Use a disposable demo copy; fix only the graph IDs/file mapping necessary to run that example. Select a configured model that is actually callable.
3. Trace the real ChatPanel request into `extractRequestIntent` / `prepareIntentExecution` / `confirmExecution` / `startRun`. Preserve the selected model, user answers, selected file or node, and request text. Make the first change complete through the existing diff/apply path.
4. Retain and verify the component-routing fix: new direct component requests now use `component`, while existing stored `node-plan` runs remain compatible. Demonstrate equivalent dependency/contract behavior when a component is selected directly or reached from the master. Preserve leaf-file routing for a selected-file edit; broader approved effects must use the appropriate parent planner.
5. Connect Plan → Build and Debug → Fix to that same usable execution entry. Reuse the existing intent card if required by the current route. Keep Plan ready and Debug diagnosed until a run actually starts; failures return an actionable error with the request preserved. Spatial-pin invocation can follow once this core path works.

**Done when:** the UI can start and finish a real one-file edit; the same component is executable both directly and through global planning; Plan → Build and Debug → Fix reach execution; actual gateway calls use the chosen model. Demonstrate this through normal app/API entry points, not only private helpers.

### H1 — Give the master an iterative discovery loop

**Files:** `projectos/services/request-intent-extraction.ts`, `agent-orchestrator/index.ts`, `project-os-local-api.ts`, `local-context-assembler.ts`, and existing retrieval/context schemas.

1. Replace the single six-branch follow-up with an explicit action loop. The model can request `inspect_node`, `list_children`, `read_source`, or `consult_node`, then either produce a plan or ask the user a material product question. Parse these actions into a small discriminated union and execute them through existing context services.
2. Start global work with the immediate graph and descriptions. After each action, supply the observations and accumulated facts to the next model call. Allow traversal down to components and files, plus relevant related nodes; initial context must not become a permanent depth restriction.
3. Track inspected nodes/source hashes and avoid identical repeated reads. Use a configurable round/token/time allowance for the request. When it ends, return the partial findings and a clear reason; do not silently omit branches or invent a repository fact.
4. Implement consultation as a short read-only node task using the selected executor. Pass a specific question and node context, return a compact answer with source references, and feed it to the parent. No permanent agent processes are required.
5. Reuse this discovery behavior for global requests, selected-node requests, read-only Ask and Plan. Ask the user only after repository inspection cannot resolve the remaining choice.

**Done when:** the master discovers a required second component and reads relevant source without the user naming its files; a three-level traversal and a request touching more than six branches work; repeated inspection terminates; repository-answerable questions are answered from inspected code.

### H2 — Complete delegation, report-up and integration

**Files:** `projectos/services/agent-orchestrator/index.ts`, `project-os-local-api.ts`, `harness/hierarchy-plan-adapter.ts`, `projectos/contracts/hierarchy-delegation.ts`, `executor-adapter.ts`, and existing proposal/batch-validation services.

1. Keep one root task tree using current run state. For each task retain owner node, parent, objective, dependencies, executor binding, shared contracts, state and result. Reuse existing schemas; add fields only when needed by actual dispatch or UI.
2. Route global, selected-node and file tasks through the same task semantics. Dispatch ready work under a configurable in-process concurrency limit. Preserve the complete task list; concurrency is a resource setting, not a maximum graph size.
3. Materialize the existing `ChildReport` contract in the production path. At minimum report outcome, concise summary, changed files, provided/consumed interfaces, unresolved issues and observed checks. Return reports to the parent; a schema with no production producer/consumer is not done.
4. Before a consumer starts, give it its producer's report and proposed output, as well as the shared interface contract. Use an in-memory overlay or the existing proposed-source view so consumers can see new names/payloads before files are applied. Do not force consumers to reread only the old on-disk code.
5. Have the parent review the combined proposals against the request and shared interfaces. Run an appropriate project check and use the existing repair loop for a bounded retry when it fails. Keep the failing task and explanation visible when repair cannot finish; do not claim success from a closing model sentence.
6. Apply the successful combined result using the existing implementation. Transaction/lock redesign is outside this work package. Report actual modified files and check results back to the root.

**Done when:** the profile API/UI example is planned as cooperating tasks, the consumer receives the producer's new result, the parent detects a deliberately mismatched field or units, and one repair attempt fixes it or reports a clear failure. Verify the visible app behavior after applying the combined change.

### H3 — Make waiting, answers and Stop work during a live session

**Files:** `projectos/services/agent-orchestrator/index.ts`, decision/run contracts, `project-os-local-api.ts`, `projectos/workbench/src/state/workbenchStore.ts`, ChatPanel and graph run-status projections.

1. Add a real waiting state to the active execution loop with an in-memory continuation describing the pending task and question. Show the task waiting on the map and in chat.
2. When an answer arrives, attach it to the same root/task context and continue from the saved point. Do not restart completed children or create a new root just to answer a question.
3. Surface running, waiting, completed, failed and stopped task states, with model identity and concise progress. Keep the active run's events arriving while viewing a child or an earlier decision.
4. Make Stop cancel current model work where supported and prevent scheduling further tasks. Keep the completed proposals and task history visible. If the app process exits, report the run interrupted; process-restart continuation is deferred.

**Done when:** a live cross-component request asks one question, resumes on the same root after the answer, and finishes. A second run can be stopped and schedules no further children. A waiting task cannot look completed just because its model call ended.

### H4 — Rehearse the complete hackathon demo

**Files:** the demo fixture, a short runnable scenario script where useful, and the existing UI/flow tests plus `progress.md`.

1. Start from the documented project/model configuration. Run the profile API/UI request through the actual Electron UI with a real model.
2. Capture the master finding both components, the task tree, producer/consumer ordering, shared contract, child reports, optional question/answer continuation, final change and resulting UI behavior.
3. Run one configured project check that validates the changed behavior. Keep failed and not-run results explicit. Repeat the request on a fresh demo copy to check that the demonstration is reproducible.
4. Exercise one normal failure and one Stop action so the presenter has a clear explanation when a model/tool call fails. Keep user-facing recovery simple: retry the failed task or rerun the request.
5. Record exactly what works, the startup command, model/profile requirement and remaining limitations. Fix build errors that block launching or running this chosen demo. Full core/desktop/workbench cleanup and packaging are follow-up work unless the demo needs them.

**Hackathon milestone passed:** a person can watch a real request become a coordinated cross-component change in the running app, follow the agents' work, answer a question, and inspect the working result. Passing schema/unit tests alone is insufficient; a working demo does not imply full production readiness.

### H5 — Attach executors to the working node harness

**Dependencies:** H0–H4 establish and demonstrate the live model workflow. This is the next extension after the first demo; adapter generalization must not block it.

**Files:** `projectos/services/harness/executor-adapter.ts`, `executor-registry.ts`, `fake-executor.ts`, `agent-orchestrator/index.ts`, and the relevant model/session dispatch code.

1. Wire `createScopedHarnessHost` to actual project operations for inspect/list/read/consult/delegate/decision/proposal staging. Use existing context, orchestration and result services. The host contract must have a production caller and real implementations.
2. Wrap the existing model node session in `NodeExecutorAdapter` at the point a task is dispatched. Preserve the existing generation/review/repair behavior. `AgentOrchestrator` continues to schedule the tree; the adapter returns an answer, delegation result, proposal, waiting result or failure for its task.
3. Run both the built-in model executor and deterministic fake through this exact dispatch/host path. Verify the chosen executor actually handles the task. A wrapper around one gateway call that leaves all task execution on a separate path does not satisfy this step.
4. Preserve the parent's executor choice for children. Show only usable choices in the picker. A complete external CLI/SDK runtime is the next extension after the model demo, not a prerequisite for it.

**Done when:** the same planner and leaf task contracts work through the production host with both model and fake; swapping the registered executor changes which executor runs without replacing graph/node/task identities. Existing live model demo still works after the refactor.

### 15.2 Execution order, verification and deferred work

```text
H0 working UI/API path
  -> H1 master discovery
  -> H2 child execution, reports and integration
  -> H3 live waiting/continue/Stop
  -> H4 live demo acceptance
  -> H5 common executor dispatch (next extension)
```

Use the smallest focused checks that prove each behavior. The prior 68 tests are a regression base; add or run relevant checks when changing the planner, dispatcher, propagation or live continuation. Keep the full failing check inventory visible, but do not spend the next milestone clearing unrelated diagnostics. No global coverage target, crash-injection matrix or held-out benchmark blocks this demo.

| Do now | Defer until the orchestration demo works |
|---|---|
| Working model call from the UI; master inspection; node tasks; shared contracts; producer reports; integration/repair; live waiting and Stop; actual app result | Interprocess locks, crash-safe start/dispatch journals, fsync/receipt-lineage work, exhaustive authorization matrices, transaction-engine redesign, restart recovery, multi-window reconciliation, provider spend guarantees, notification hardening, broad graph migrations/high-fan-out stress tests, full external-runtime acceptance, held-out repository evaluation, and unrelated repository-wide build cleanup |

The deferred findings remain in `problems.md` and the full-product design above. They are no longer the immediate build queue. If existing behavior prevents the ordinary demo request from running, fix that concrete blocker; do not expand it into a general hardening project. Retain the existing apply/undo infrastructure and concentrate engineering time on agent reasoning, coordination and user-visible results.

**Next implementation task:** H0. Launch the desktop development app, choose the two-component demo project, and make the normal selected-model request complete from UI to changed behavior. Then extend the master's discovery loop in H1. Do not begin another lock, journal or transaction workstream.


### 15.3 Current issues and the concrete fix plan — 2026-10-31

**Scope:** identify and plan the functional work needed for the hackathon orchestration demo. This section refines H0–H4; it does not authorize or schedule new lock, transaction or security-hardening work.

#### Already fixed in the working tree — retain, do not rebuild

- **Selected-file context was lost.** The earlier public-flow probe showed a file request becoming a component run. `RequestIntent.requestedFile`, extraction and `prepareIntentExecution` now preserve the original file/owner for edit-only intents confined to that owner. A focused regression reaches `leaf-file` execution. Multi-component expansion and legacy records still need coverage. Sources: `projectos/contracts/request-intent.ts`, `projectos/services/request-intent-extraction.ts`, `projectos/services/project-os-local-api.ts:2086`.
- **Plan Build falsely looked started after confirmation failure.** The earlier UI probe reproduced a cleared ready plan and `planConfirmed=true` despite a rejected start. `confirmRefinement` now calls `onStarted` only after server run acceptance; `confirmPlanBuild` retains the ready plan on a rejected start. A focused success test and failure regression pass. Sources: `projectos/workbench/src/state/workbenchStore.ts:3096`, `:3403`; `workbenchStore.agentConversation.test.ts`.
- **Selected components used a separate legacy pipeline.** New component requests now select the hierarchy-aware `component` scope. Keep the existing `node-plan` route only for compatibility; demonstrate this change in H0 rather than rewriting the orchestrator again.

These are focused-code results, not proof that the complete live demo works. The current changes remain uncommitted in the shared working tree.

#### Open issues

| ID / priority | Issue and evidence | Demo impact |
|---|---|---|
| D1 — First | **No configured live model or completed live scenario.** Current `sample-graph-saas/.projectos/settings.json` has zero model profiles. Electron startup previously succeeded; the browser-control service was unavailable at that time. No live request/app-result evidence exists. | A queued mocked run cannot demonstrate useful agent work. Browser-tool availability is an environment limitation, not proof of an app defect. |
| D2 — Capability gap | **A ready global plan without file targets is refused at Build.** `plan-service.ts:150` marks a plan ready when its questions are answered; `approveExistingActionIntent` requires an owned file or explicit node. The plan stays ready and reports “no graph node or existing file to build”; it does not invent write scope. H1 discovery is needed to fill this gap by identifying files before Build. | A global plan built only from prose cannot execute yet. Preserve the refusal and use H1 to resolve concrete node/file targets. |
| D3 — Implemented in worktree | **A queued in-memory root is rescheduled on retry.** The early return now persists the approval record if needed, requeues the existing root when its status is still queued, and leaves running/terminal runs alone. This has source coverage but no regression test was run in this turn. | Verify with the earlier persistence-failure reproduction; keep process-restart/multi-window handling deferred. |
| D4 — Partly fixed in worktree | **Plan status distinguishes a prepared proposal from an applied build.** `awaiting_review` now maps to `proposal_ready`; `built` is reserved for a completed/applied run. Debug → Fix uses the explicit-action intent handoff. The full normal API and UI route has not been exercised end to end. | Verify the proposal-ready badge, applied result and Debug completion in the live flow. |
| D5 — Test fixture fix in worktree | **The editor-buffer test did not reset `editorSavedBuffers`.** Cleanup now clears both editor buffer maps; the R0 copy confirms the old assertion was already failing. The fix has not been retested in this turn. | Keep the reset and confirm with the relevant workbench test when verification is next requested. |
| D6 — High / H1, implementation started | **Master discovery was shallow.** Replaced the six-branch single follow-up in `request-intent-extraction.ts` with an iterative inspect/list/read/consult/final action loop. Source reads are restricted to files returned by the server's inspected node context; repeated actions are skipped, node ids must be in the discovered neighborhood, and exhaustion is surfaced in assumptions. | Source implementation now supports deeper discovery, but behavior is not yet verified on nested and >6-branch fixtures; Ask/Plan reuse and bounded discovery telemetry remain open. |
| D7 — High / H2 | **Ordering and contracts do not yet provide full report-up integration.** Task dependencies and contract injection exist, but production consumption of structured child reports and a view of producer proposals for consumers remain incomplete. See `agent-orchestrator/index.ts` and the report schemas in `contracts/executor-adapter.ts`. | A consumer can start in the right order while still reading old source and guessing the producer's actual result. |
| D8 — High / H3 | **Resolving a stored decision is not yet a working continuation.** `project-os-local-api.ts:3500` resolves records, but the planned live-task suspension/continuation path is still unfinished. | A run can display a question without reliably continuing the same task after the answer. |
| D9 — Later / H5 | **The common adapter is still mostly a contract.** `createScopedHarnessHost`, the registry and fake exist; the built-in model session is not dispatched through a production host factory. | Important for interchangeable executors, but it must not delay the first working model-driven demo. |

#### Fix order and acceptance

**1. Establish the live demo configuration — D1, H0.**

- Reuse the existing Electron dev command. Choose one disposable demo project with two correct component/file mappings and one configured model.
- Use the current model settings UI and credential-reference mechanism. Verify availability with a small read-only request before attempting changes; do not fabricate a usable profile when credentials are absent.
- Record the exact project, model/profile and launch command. If UI automation remains unavailable, keep that limitation explicit and obtain an observed desktop run rather than substituting mocked output for live evidence.
- **Acceptance:** a prompt entered in the running app reaches the chosen model and the returned answer appears in that same run. No broad code changes are needed merely to satisfy this setup step.

**2. Close remaining ordinary H0 routing and retry gaps — D2–D5.**

- Global plans with no files remain ready and report a missing concrete target until H1 discovery finds one. Never grant a broad graph scope just to make Build pass.
- In `confirmExecutionOnce` and `maybeStartPendingOrchestratorRun`, distinguish a known queued-but-never-started root from an already running or terminal run. Reattach/schedule the queued live-session root once, preserving its ID; return the current state for running/finished work. Add the focused startup-failure/retry case. Defer process-crash and multi-window protocols.
- D3's in-memory retry behavior, D4's proposal status and D5's buffer-test reset are now edited in the working tree; retain them and get fresh focused evidence. Do not treat the old 68-test result as verification of these latest H0 edits.
- Keep the file-scope and Plan-start fixes. Add focused coverage for file-only requests, explicitly expanded requests, older intent records, failed starts, and retry after failure. Finish the real Debug handoff through its normal API; check that the selected model, target and diagnosed fix survive.
- Reuse existing run/apply states in the UI to show “proposal ready,” “changes applied” and check outcomes. Reserve any “working result” claim for the observed changed behavior. Align the Plan `built` label with those facts.
- Clear `editorSavedBuffers` in the test reset. The live select path fetches disk content for a fresh file in desktop mode.
- **Acceptance:** Change, Plan → Build and Debug → Fix each start through normal entry points; a selected-file edit stays on that file unless the user-confirmed effects expand; a failed Plan start remains retryable; a queued retry actually starts; proposed versus applied results are visibly distinct.

**3. Build iterative master reasoning — D6, H1.**

- Add the action loop already specified in H1 to the existing discovery/orchestrator services: inspect node → inspect children/source → consult if needed → update facts → plan or ask.
- Keep inspection history, return observations to the next model call, and terminate on a usable plan, a real question, an exhausted request allowance, or a clear error. Allow further pages/deeper nodes rather than treating six branches as a total limit.
- **Acceptance:** the master finds the relevant second component from a high-level request and reads its code before planning; it also handles a three-level traversal and more than six candidate branches without silent omission.

**4. Connect producer results to consumers and the parent — D7, H2.**

- Instantiate child reports in the existing run state and return them to the parent. Include outcome, summary, changed paths, interfaces, unresolved issues and actual check evidence.
- Give each dependent task the completed producer's report and proposed source view before dispatch. Keep inherited contracts attached down to the implementing leaves.
- Review the combined proposal, run an appropriate project check and use the existing bounded repair loop for one targeted correction when needed.
- **Acceptance:** the profile API/UI example uses the producer's new field consistently; a deliberately mismatched field or unit is detected and repaired or clearly reported. The final applied app behavior is observable.

**5. Connect questions to live continuation — D8, H3.**

- Keep an in-memory continuation for the waiting task on the same root. Feed the answer into its next model call and continue only remaining work.
- Keep status and Stop functional in the existing chat/map surfaces. Completed child tasks should not be rerun just because a user answered a question.
- **Acceptance:** one real question/answer interaction resumes the same root and completes; Stop prevents additional child dispatch. Process-restart continuation stays deferred.

**6. Rehearse H4, then extend H5 — D9.**

- Complete one real two-component request from UI to changed behavior and repeat it on a fresh demo copy. Keep the startup instructions and limitations in `progress.md`.
- After that succeeds, wrap the working node session with the common adapter and wire the host factory. The existing orchestrator remains the single hierarchy scheduler.
- **Acceptance:** a reproducible hackathon demonstration comes first; adapter interchangeability is the next milestone.

**Next implementation pass:** unblock H0's live request by configuring a callable model in the demo project; then add focused evidence for the new H1 action loop and connect the same discovery behavior to Ask and Plan. H1 is not complete until nested/>6-branch traversal and repetition termination are demonstrated. No test suite was run for the current discovery implementation.
