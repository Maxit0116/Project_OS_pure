# Chat Modes Consolidation Dev Plan

**状态**：Active — authority for mode-surface decisions (2026-12-10)  
**范围**：Workbench AI Chat sidebar stances, Agent Semantic Routing, DeepTalk (ex-立论), Debug System (Lab SoT + Deep Diagnose), Anchored removal  
**取代（mode 表面决策）**：对本文件冲突时，以本文件为准：

| 旧文档 | 仍权威于 | 被本文件取代的部分 |
|--------|----------|-------------------|
| [`Chat-Modes-Cursor-Parity-Dev-Plan.md`](./Chat-Modes-Cursor-Parity-Dev-Plan.md) | Ask 探索 / Plan 可编辑等能力缺口 | 一级 mode 枚举、Anchored 保留、Ask/Plan 独立 picker |
| [`Ask-First-Principles-Mode-Dev-Plan.md`](./Ask-First-Principles-Mode-Dev-Plan.md) | L0–L4 协议、Thesis、卡片、Diagram | 「不进 `CHAT_MODES` / 挂 Ask 二级」 |
| [`Product-Lab-Dev-Plan.md`](./Product-Lab-Dev-Plan.md) | Lab Card / findings / checklist / bootstrap UX | 「Lab 不是 mode / 不替代 Debug」 |

**邻居（不变）**：`Agent-Harness-Dev-Plan.md`（写权限）、`Requirement-Alignment-Card-Dev-Plan.md`（Alignment）、Function Map / `.projectos/features.json`（`locked`）。

---

## 0. Goal

Replace Ask / Plan / Agent / Debug / Anchored (+ Ask·立论) with three stances:

| Stance | Internal id | Role |
|--------|-------------|------|
| **Agent** | `change` | Default work. Semantic routing → Answer / Plan / Implement protocols; Ask & Plan cards retained. |
| **DeepTalk** | `deeptalk` | Former Ask·First Principles. Deep discussion → Thesis → handoff. |
| **Debug** | `debug` | Acceptance / verification gate. Product Lab UX = SoT; old Composer Debug = optional Deep Diagnose. |

**Non-goals:** open write tool-loop, harness leaf-write rewrite, full `lab*` → `debug*` package rename in one PR, deleting Lab features.

---

## 1. Locked product decisions

1. Primary composer stances: `change` · `deeptalk` · `debug`. Custom modes remain a side path.
2. Ask / Plan leave the picker; remain Agent **turn protocols** (pipelines + cards).
3. Anchored deleted as a mode; selection / chatAnchor injects node scope.
4. Composer Pin: `Auto | Answer | Plan | Build` overrides the router (not a fifth mode).
5. Routing confidence: high → auto protocol; medium/low plan vs implement → **confirm card**; clear Q&A → Answer; **never** silent write — Implement still hits Alignment / Refinement / leaf harness.
6. DeepTalk: Agent may only **soft-suggest**; never auto-enter.
7. Debug brand: product name **Debug**; Lab Card / checklist / findings / zero-prompt chrome / `startLabFromLoop` preserved.
8. Old Debug panel → **Deep Diagnose** on a finding (optional), not default acceptance path.
9. Org gates (Loop / work-group / Agent Pool) open the **same** Debug System; `AgentPoolAcceptanceCard` is a thin shell.
10. Hydrate legacy `ask` / `plan` / `anchored` / `first_principles` without breaking history.

---

## 2. Layer split

```text
SessionStance   — chip: change | deeptalk | debug
TurnIntent      — per send: answer | plan | implement | suggest_deeptalk | suggest_debug | specialty
ExecutionEnvelope — readonly | plan_only | write_scoped | debug_gate  (derived; model cannot self-upgrade)
```

```mermaid
flowchart TB
  subgraph stances [SessionStance]
    Agent
    DeepTalk
    DebugStance[Debug]
  end

  subgraph agentInner [Agent Semantic Routing]
    Pin[ComposerPin]
    Router[routeTurn]
    Answer[AnswerProtocol]
    PlanProto[PlanProtocol]
    Implement[ImplementProtocol]
  end

  subgraph debugSys [Debug System]
    Chrome[Topbar zero-prompt]
    Org[Loop Pool Org]
    LabUX[Lab Card UX]
    DeepDiag[Deep Diagnose]
  end

  Agent --> Pin --> Router
  Router --> Answer
  Router --> PlanProto
  Router --> Implement
  Router -.->|soft_suggest| DeepTalk
  Router -.->|soft_suggest| DebugStance
  DebugStance --> LabUX
  Chrome --> LabUX
  Org --> LabUX
  LabUX --> DeepDiag
  DeepTalk -->|Go handoff| PlanProto
  DeepTalk -->|Go handoff| Implement
```

---

## 3. Semantic Routing (`projectos/services/semantic-routing/`)

```ts
routeTurn(signals: RoutingSignals): RoutingDecision
// { intent, envelope, confidence, disposition: auto|soft_suggest|confirm_card, reasons[] }
```

**Fixed pipeline order:**

1. Sticky protocol (`pendingPlan`, DeepTalk active, Debug verifying, awaiting alignment)
2. User Pin / slash (`/ask` `/plan` `/build`)
3. Specialty (function map / wireframe / diagram)
4. Stance gate (DeepTalk / Debug short-circuit)
5. Heuristic scorer
6. Confidence → disposition
7. Safety clamp (Answer ⇒ readonly; Plan ⇒ plan_only; Implement ⇒ existing write gates)

v1 = heuristics only (no LLM classifier).

---

## 4. Slice sequence

| Slice | Content | Status |
|-------|---------|--------|
| S0 | This authority doc + neighbor cross-links | Done |
| S1 | `semantic-routing` + golden tests + live hook | Done |
| S2 | Agent live routing + Pin + confirm card | Done |
| S3 | DeepTalk stance promotion | Done |
| S4 | Picker cut Ask/Plan; hydrate maps | Done |
| S5 | Delete Anchored from picker (legacy hydrate kept) | Done |
| S6 | Debug branding + composer → Lab session | Done |
| S7 | Pool/Loop acceptance → Debug System | Done |
| S8 | Deep Diagnose fold-in | Done |
| S9 | Contract deprecations + doc sweep | Done |

Do **not** combine S2+S6 in one PR.

---

## 5. Acceptance matrix

1. Composer primary modes ≤ 3: Agent, DeepTalk, Debug.
2. Q&A in Agent → readonly Answer; no diff.
3. Multi-step build → Plan cards or confirm; Build still reviewable.
4. Vague vision → DeepTalk soft-suggest only.
5. No Anchored chip; node selection still scopes questions.
6. Topbar Debug still zero-prompt experiences and records findings.
7. Org/Loop/Pool acceptance opens same Debug checklist UX; pass releases gate; fail continues fix.
8. Old Ask/Plan/FP/Lab card interaction patterns remain recognizable.
9. Legacy sessions hydrate without crash.
10. Implement path never skips Alignment/Diff/leaf policy via routing.

---

## 6. Implementation rules

- Extract routers/protocols; do not grow `workbenchStore.sendPrompt` unboundedly.
- Preserve card components; change **triggers**, not visual language (tech theme).
- i18n all user-facing renames (en + zh).
- Every slice: unit tests for routing/hydrate; smoke composer mode menu.
- Respect `locked: true` on Function Map / features.json; never invent UI `epic_flow`.

---

## 7. Code anchors

| Concern | Path |
|---------|------|
| Mode visuals / cycle | `projectos/workbench/src/components/ChatPanel/composer/chatModeVisuals.ts` |
| Mode switch | `ComposerModeSwitch.tsx` |
| Send fan-out | `workbenchStore.sendPrompt` |
| Plan heuristic | `suggestPlanMode.ts` |
| First Principles | `services/first-principles/`, `contracts/first-principles.ts` |
| Lab / Debug UX | `productLabStore.ts`, `contracts/product-lab.ts`, `ProductLabCard.tsx` |
| Old debug | `DebugSessionPanel.tsx`, `contracts/debug-session.ts` |
| Pool acceptance | `AgentPoolAcceptanceCard.tsx` |
| Session mode schema | `contracts/chat-session.ts` |
