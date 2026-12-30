# Agent Pool — Decision Trace Dev Plan

## 1. Goal

Agent Pool used to judge and show an agent's stages mainly by **time**. Time stays as a weak reference.
The primary view now answers: **what did the agent decide, and how did each decision land in the implementation?**

## 2. Decision model

| Axis | Values |
| --- | --- |
| Scale (nesting, like folders) | `direction` → `design` → `implementation` |
| Kind | `decomposition`, `delegation`, `scope`, `approach`, `implementation`, `review`, `policy`, `recovery` |
| Importance | `key` or normal, **independent of scale**; key rows get a tinted background + 1px edge + flag badge (no side bars) |
| Origin | `observed` (P0), `declared` (P1+), `reviewed` |
| Status | `realized`, `failed`, `pending`, `unverified`, `superseded` |
| Evidence | `diff`, `apply`, `verify`, `review`, `child` |

Raw `provider_reasoning` is never read or shown by the decision view.

### Key scoring (system-computed in P0)

`direction` +1, 2 files +1 / ≥3 files +2, public surface +2, destructive +3, recovery/superseding approach +3,
failed +2, policy ask/deny +2, reviewer rejection +2, ≥3 children +1. Key = score ≥ 3, not superseded,
capped at `max(1, ceil(total × 0.25))`. Folder markers (`subtreeHasKey`, `subtreeHasFailed`) bubble up.

## 3. Phases

| Phase | Scope | State |
| --- | --- | --- |
| P0 | Observed-only trace derived from existing events; collapsed life-line shows the current decision as type + title and scrolls when the next decision starts; expand opens the nested decision history | Done |
| P1 | Declared protocol: optional `decisions[]` on stage outputs, lenient parse, normalization + ref verification, `decision_recorded` event, flag `decisionProtocol: off \| observed \| declared` | Not started |
| P2 | Linking / nesting from declared refs, pin/unpin key | Not started |
| P3 | Cover Ask, Plan, Debug, Loop modes | Not started |
| P4 | Polish: filters, export, a11y pass | Not started |

## 4. P0 implementation map (`projectos/workbench/src/`)

- `components/AgentFlow/AgentPool/projectAgentPoolDecisions.ts` — projector + `flattenDecisionRows`.
- `projectAgentPool.ts` — stores `decisions` on `AgentPoolTask` / history entries (computed where raw events exist).
- `AgentPoolDecisionTree.tsx` / `AgentPoolDecisionPath.tsx` (+ CSS Modules) — views.
- `decisionPath.ts` — collapsed ticker picker: deepest pending, otherwise latest live leaf; live waiting for the next scale.
- `AgentPoolRowExpand.tsx` — nested decision history; Duration is the last KPI.
- `AgentPoolRow.tsx` — collapsed life-line is the current decision ticker; elapsed stays a muted label.
- Tokens: `--tech-decision-key-{bg,edge,fg}`; i18n: `agentFlow.pool.decision.*` (en/zh).

Event → decision mapping: `plan_created` → direction; `task_delegated` → design; `edit_plan_created` → design/approach
(repeat for the same path = recovery, supersedes the earlier one; `changeRequired:false` = scope);
`decision_summary` → implementation; `diff_proposed` / `apply_result` / `verification_result` → evidence;
`proposal_validation_result` / `batch_validation_result` → review; `tool_policy_decision` ask/deny → policy.

## 5. Acceptance (P0)

- Runs without decision events show an honest empty state plus the current action.
- Collapsed life-line shows one current decision as scale + kind + title; it replaces vertically when the next decision starts.
- No time-proportional geometry in Pool; time shown only as muted elapsed / `+Xs`.
- Direction/Design folders expanded, Implementation collapsed; "Key only" keeps key rows and their ancestors.
- Keyboard navigation (arrows, Home/End, Left/Right, Esc); `role="list"` semantics.
- Unit tests: `projectAgentPoolDecisions.test.ts`, `decisionPath.test.ts`, `AgentPoolDecisionTree.test.tsx`; en/zh i18n parity.
