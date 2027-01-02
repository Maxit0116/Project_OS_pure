# 04 · 遗留拆除清单与分阶段路线图

**状态**：规格冻结  
**读者**：Tech Lead / Backend / Frontend / QA  
**上游**：[`00-overview-and-first-principles.md`](./00-overview-and-first-principles.md) · [`02-backend-architecture-and-steering.md`](./02-backend-architecture-and-steering.md) · [`03-frontend-uiux-spec.md`](./03-frontend-uiux-spec.md)  
**本 PR**：仅文档；下列拆除在后续实现 PR 执行。

---

## 0. 拆除原则

1. **默认删除** Organization Tab 上过时、未挂载、过程性产物。  
2. **不**为旧 UI 布局做视觉兼容层。  
3. Loops Graph **作为工作流产品面保留**——只解除「Organization Tab = Loops」的错误等同。  
4. Workforce / Playbook API 在 Chat、Marketplace、Agent Pool 仍被引用期间走 **Keep Thin Bridge**，直到调用方迁到 Next-Gen / Org v2。  
5. 每阶段有可验证 DoD；前后端可并行。

分类图例：

| 标签 | 含义 |
|------|------|
| **Delete Outright** | 无调用方价值或仅服务已废弃 Org 概览；直接删 |
| **Replace Cleanly** | 文件可留至替换 PR，但行为/挂载点被 Org v2 取代 |
| **Keep Thin Bridge** | 过渡期保留最小 API/组件供非 Org 调用方 |

---

## 1. 前端拆除审计（`graph` 实路径）

### 1.1 Delete Outright（Organization 伪概览 / 死代码）

| 路径 | 理由 |
|------|------|
| `projectos/workbench/src/components/LoopGraph/OrganizationLevel.tsx` | 未挂载；Overlay 测试禁止 `data-organization-level` |
| `projectos/workbench/src/components/LoopGraph/OrganizationLevel.module.css` | 同上 |
| `projectos/workbench/src/components/LoopGraph/OrganizationLevel.test.tsx` | 同上 |
| `projectos/workbench/src/components/LoopGraph/organizationLevelModel.ts` | 仅服务死概览模型 |
| `projectos/workbench/src/components/LoopGraph/organizationLevelModel.test.ts` | 同上 |
| i18n 中仅被 OrganizationLevel 使用的 `chat.loopGraph.organization.*` 死键 | 删除前用 rg 确认无引用；Org v2 改用 `organizationV2.*` |

### 1.2 Replace Cleanly（挂载点 / Org 壳）

| 路径 | 现状 | 替换动作 |
|------|------|----------|
| `layout/CenterPanel.tsx` | Organization 槽挂 `LoopGraphOverlay` | 挂 `OrganizationV2Canvas` |
| `components/LoopGraph/organizationLoopRailHost.ts` | 左栏 Loop rail 桥 | 改为 Org 左轨 host 或删除并内联新 host |
| `components/LoopGraph/organizationLoopRailHost.test.ts` | 同上 | 随 host 替换 |
| `layout/LeftPanel.tsx` | `data-organization-loop-rail-host` | 更名/重接 Org rail |
| `state/chatSessionStore.ts` | `loopGraphOpen` 与 Organization tab 耦合 | 拆分 `organizationOpen` vs `loopGraphOpen` |
| `state/overlaySidebarFocus.ts` | `loopGraphOpen: centerTab === 'organization'` | 对准新语义 |
| `state/mainPromptStore.ts` / `mainPromptSurfaceRegistry.ts` | Organization → loops 文案/投递 | 改为 Org v2 投递 |
| `components/MainPrompt/adapters/resolveMainPromptDelivery.ts` | `organization` → `'loops'` | → `'organization_v2'`（或新 target） |
| `projectos/contracts/main-prompt.ts` | `PromptTargetId` 无 Org 专用 | 扩展 target + 路由规则 |
| `layout/stageRadial/stageRadialConfig.ts` | sector 打开 Organization | **保留**；验证打开的是 v2 Canvas |
| `sampleWorkspace/*organization*` 信号 | 示例仍指向 loop-graphs | 更新为 Org v2 fixture 或双信号 |

### 1.3 Keep Thin Bridge（非 Org 调用方仍需要）

#### AgentWorkforce UI

| 路径 | 调用方 | 桥策略 |
|------|--------|--------|
| `components/AgentWorkforce/AgentPicker.tsx` | Chat `ComposerModeSwitch`、Loop Palette/Overlay | 保留直至 Chat/Loop 改为 Next-Gen picker |
| `components/AgentWorkforce/AgentDraftCard.tsx` | ChatPanel、LoopGoalComposer | 保留 |
| `components/AgentWorkforce/AgentAssemblyCard.tsx` | MarketplaceOverlay | 保留 |
| 对应 `*.module.css` | 同上 | 保留 |

> Org v2 **不** import AgentWorkforce。雇佣流走 Roster + Marketplace，数据写 `NextGenBotBlueprint`。

#### Specialist UI / Store

| 路径 | 桥策略 |
|------|--------|
| `components/ChatPanel/SpecialistPanel.tsx` (+ css/test) | Chat Agent 模式过渡保留；Org 不嵌入 |
| `state/specialistStore.ts` (+ test) | 保留到顾问决策统一进 Org/Next-Gen API |

#### LoopGraph 主体（保留为 Loops 产品，移出 Org Tab）

以下 **不是** Org v2 组件，但需从 Organization Tab 解耦后继续存活：

- `LoopGraphOverlay.tsx` 及 Palette / Rail / GoalComposer / ContextMenu / Review / Run / Recover / Wiring / WorkGroup / Layer / Duty* / Inspector / SaaS 集成等全套  
- `state/loopGraphStore.ts` 及其 department / supervisor / workGroup 测试  

**动作**：提供显式 Loops 入口（例如 Stage Radial `graphs` 二级、Command Palette「打开 Loops Graph」、或中心 Tab 策略另议）。**禁止**继续让 `'organization'` tab 渲染 Loop 画布。

### 1.4 文档层（历史 DevPlan）

| 路径 | 处置 |
|------|------|
| `docs/features/Specialized-Agent-Workforce-Dev-Plan.md` | 标记 Superseded by Organization v2 / Next-Gen Bot；勿删历史 |
| `docs/features/Specialist-Agent-Talent-Library-Dev-Plan.md` | 同上（Blueprint catalog 仍有参考价值） |
| `docs/features/Specialist-Agent-Domain-Playbook-Dev-Plan.md` | 顾问规则根基；标注被 Next-Gen + Org DecisionCard 超集 |
| `docs/features/Loops-Graph-Agent-Work-Group-Dev-Plan.md` | 仍服务 Loops；与 Org 脱钩说明 |
| `docs/features/Loops-Graph-Agent-Wiring-Dev-Plan.md` | 仍服务 Loops |
| `docs/features/Main-Prompt-Composer-Dev-Plan.md` | 增补 Organization 投递变更的交叉引用 |
| `docs/features/Next-Gen-Bot-Evolution-Spec.md`（`origin/agent`） | 保持权威；Org 套件交叉引用 |

---

## 2. 后端拆除审计

### 2.1 Delete Outright

无单独「Organization 后端」可删。死前端模型删除即可。  
**不要**删除 Next-Gen Bot 模块。

### 2.2 Replace Cleanly（导入后退役写路径）

| 路径 | 说明 |
|------|------|
| `.projectos/agent-definitions/*.json`（workforce） | 迁移期只读导入 → `NextGenBotBlueprint.legacyWorkforceDefinitionId`；新写走 Org/Next-Gen |
| `.projectos/specialist/state.json` | 可选导入 Decision Ledger；新顾问决策写 Org `decisions/` + Next-Gen engine |

### 2.3 Keep Thin Bridge（IPC / services）

| 路径 | 理由 |
|------|------|
| `projectos/contracts/agent-workforce.ts` | Chat/Marketplace/Pool 仍用 |
| `projectos/contracts/agent-assembly.ts` | Marketplace assemble |
| `projectos/contracts/domain-playbook.ts` | SpecialistPanel / playbook runtime |
| `projectos/services/workforce-agent-draft.ts` (+ test) | draft API |
| `projectos/services/workforce-agent-assemble.ts` (+ test) | assemble API |
| `projectos/services/agent-pool-index.ts` 中 workforce CRUD | 列表/创建仍被 IPC 使用 |
| `projectos/services/domain-playbook/**` | 过渡 |
| `projectos/contracts/api.ts` 中 workforce/specialist 方法 | 保留；并行增加 organization-v2 方法 |
| `desktop/.../ipcArgumentValidation.ts` 相关校验 | 保留并追加 Org 校验 |

### 2.4 必须保留并组合（`origin/agent`）

见 [`02-backend-architecture-and-steering.md`](./02-backend-architecture-and-steering.md) §2.1——`next-gen-bot/*`、`turn-checkpoint-steering.ts`、worktree、experience hooks。

### 2.5 Loops 后端（保留，非 Org）

`loop-graph` / `loop-work-group` / `loop-departments` / `loop-execution` / `loop-agent-wiring` 等 **继续服务 Loops**。Org Clone 可 **引用** Loop 文档 id，但不把 Loop schema 当 Org 真相源。

---

## 3. 分阶段 MVP 路线图（可并行 PR 轨道）

```mermaid
flowchart LR
  subgraph Docs
    D0[Doc suite on graph]
  end
  subgraph AgentTrack["origin/agent track"]
    A1[A1 Contracts+Store]
    A2[A2 Coordinator+Steer]
    A3[A3 Primitives+Gov]
    A4[A4 API+WS]
  end
  subgraph GraphTrack["graph track"]
    G1[G1 Shell swap+Camera]
    G2[G2 L1-L3 UI]
    G3[G3 Triage+Diff+Prompt]
    G4[G4 Teardown dead Org]
  end
  D0 --> A1
  D0 --> G1
  A1 --> A2 --> A3 --> A4
  G1 --> G2 --> G3 --> G4
  A2 -.-> G3
  A4 -.-> G3
```

### Phase D0 — Documentation（本 PR）

| DoD | 验证 |
|-----|------|
| `docs/organization-v2/` 五文齐全 | 链接可点；路径经 `git ls-tree` / 工作区核实 |
| Clean-slate 与拆除原则写清 | Review |

---

### Phase A1 — Domain contracts + disk store（`agent`）

**范围**：`projectos/contracts/organization-v2.ts` · `services/organization-v2/store.ts` · `charter-resolve.ts` · `next-gen-bridge.ts`（只读接线 runtime）

| DoD | 测试 |
|-----|------|
| 读写 `.projectos/organization-v2/` 样例 fixtures | store round-trip |
| `resolveCharter` 四级 + forbid_override | unit table |
| bridge `createInstance` 默认拒绝跨用户导出 | privacy assert |

---

### Phase A2 — Coordinator + Steering Router（`agent`）

**范围**：`coordinator-service.ts` · `steering-router.ts` · `clone-provisioner.ts` · 接 `LiveSteeringQueue`

| DoD | 测试 |
|-----|------|
| `steerClone` 四类分类金句稳定 | router golden tests |
| live_steer / append 真正 enqueue | queue fake Worker |
| auto_fork 产生新 Clone + 事件 | provisioner test |
| conflict_gate 升 DecisionCard 且不注入 | assert no enqueue |
| ACK 路径不阻塞（单测 fake） | latency contract test |

---

### Phase A3 — Primitives + Governor（`agent`）

**范围**：ArtifactContract 校验、VerificationGate runner、Blackboard pub/sub、War Room、BudgetDeadlineGovernor、Decision aggregation（接 `ProactiveAdvisoryEngine`）

| DoD | 测试 |
|-----|------|
| Gate 2-strike → `circuit_open` | gate-runner |
| Hard budget 暂停 Worker | governor |
| War Room auto-archive | lifecycle |
| 顾问拐点 → DecisionCard 映射 | bridge adapter |

---

### Phase A4 — API / IPC / Push（`agent`）

**范围**：LocalApi 方法 + 可选 `organization-v2-routes.ts` + push 事件

| DoD | 测试 |
|-----|------|
| IPC 与 HTTP 对等资源面 | contract tests |
| `clone.tool_log` / `decision.upsert` 可订阅 | integration |
| 与 `/api/next-gen-bot/*` 共存无路由冲突 | router register test |

---

### Phase G1 — Shell swap + camera scaffolding（`graph`）

**范围**：CenterPanel 挂新 Canvas 空壳；Stage Radial 验证；Main Prompt delivery 改指向；`organizationOpen` 解耦

| DoD | 测试 |
|-----|------|
| Organization Tab 不再出现 Loop 画布默认 | Overlay 不在 org slot |
| Radial sector 打开 v2 shell | component test |
| Main Prompt org surface ≠ loops | `resolveMainPromptDelivery` test |

---

### Phase G2 — L1–L3 UI（`graph`）

**范围**：Pod macro、四区节点、clone pills、Focus drawer、Clean Clone Workspace 分区、永不禁用输入、badges

| DoD | 测试 |
|-----|------|
| 语义节点 ≤40 聚合逻辑 | unit |
| 工具条与决策聊分离 | RTL |
| 运行中可发送 | interaction test |
| reduced-motion 相机降级 | css/contract |

---

### Phase G3 — Triage + Rule Diff + Main Prompt 集成（`graph`）

**范围**：Executive Triage Strip、DecisionCard 三键、Rule Diff Card、Main Prompt upperDrawer 嵌入、Spotlight

| DoD | 测试 |
|-----|------|
| 采纳/驳回/追问打到 API | mock client |
| Prompt Clone 预填 + Diff 确认 | e2e mock |
| Spotlight 选中正确 pill | camera unit |

---

### Phase G4 — Dead Org teardown（`graph`）

**范围**：执行 §1.1 Delete Outright；清理死 i18n；更新示例信号；Docs Superseded 标记

| DoD | 测试 |
|-----|------|
| 仓库无 `OrganizationLevel` 引用 | rg CI |
| `data-organization-level` 永不出现 | 保留/迁移现有否定测试 |
| AgentWorkforce 仍服务 Chat/Marketplace | smoke |

---

## 4. 跨轨道依赖与合并策略

| 依赖 | 说明 |
|------|------|
| G3 需要 A2（至少 mock） | 前端可先用 MSW/mock；合主前接真 IPC |
| G1 可先于 A1 | 空壳 + fixture JSON |
| Next-Gen M1+M2 必须已在 `agent` | Org bridge 不重写经验/顾问/履历 |
| Loops 入口迁移与 G1 同 PR 或紧随 | 避免用户暂时「找不到 Loops」 |

建议：`agent` 轨道 PR 系列与 `graph` 轨道 PR 系列 **分开**；契约文件可先落 `agent` 再 cherry-pick / merge 到 `graph`，或共享 contracts 包路径按现有 monorepo 习惯。

---

## 5. 迁移期数据流

```text
.projectos/agent-definitions/*.json
        │ one-shot importer (read-only)
        ▼
NextGenBotBlueprint + optional SpecialistInstance
        │
        ▼
.projectos/organization-v2/**   ← 唯一权威

.projectos/specialist/state.json
        │ optional ledger import
        ▼
DecisionCard history / Advisory suppressions
```

导入器失败不得阻塞空 Org 初始化（空舱 + 默认 Engineering Pod 模板可接受）。

---

## 6. 总验收（Org v2 MVP Done）

1. Organization Tab = Semantic Zoom Org Canvas（非 Loops）。  
2. 可从 Blueprint 一句 Prompt 创建 Clone，Rule Diff 可审。  
3. Clone Workspace：日志/决策分离；输入永不禁用；三 badge 可见。  
4. 四类转向在后端有测试，前端有 ACK。  
5. VerificationGate 2-strike 升级人审；预算硬顶可暂停。  
6. Decision Card 三键可用；顾问来自 Next-Gen engine。  
7. 隐私默认本地；导出需 opt-in。  
8. `OrganizationLevel` 及死模型已删；AgentWorkforce 仅薄桥。  
9. Stage Radial / Main Prompt 集成点行为与本文一致。  
10. 持久化只在 `.projectos/organization-v2/` 权威写入。

---

## 7. 明确不在 MVP

- 多工作区 SaaS Organization 账号 / 计费  
- 自动收费 Marketplace 结算  
- 用群聊替代五原语  
- 复活 OrganizationLevel 布局  
- 为旧 Workforce 卡片做 Org 视觉兼容包
