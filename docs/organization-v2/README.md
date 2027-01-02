# Organization v2 × Next-Gen Bot — 开发文档索引

**状态**：规格冻结（Documentation-only · Clean-slate）  
**分支意图**：在 `graph`（前端）与 `agent`（后端）并行落地前，先用本文档套件锁定 **Organization Tab 近全量重写** 与 **Next-Gen Bot** 的交汇架构。  
**产品定位一句话**：Organization Tab 不再是「过时的 AgentWorkforce / Loops 组织概览」，而是 **Next-Gen Bot 编制的语义缩放作战地图**——拓扑与宪章分离、原型与任务分身隔离、五类企业协作原语超越群聊、异步双轨执行 + 四类热转向，让多 Bot 规模协作可治理、可验证、可托管。

> **本 PR 范围**：仅新增 `docs/organization-v2/`。**不**改运行时代码，**不**删除遗留模块。遗留拆除清单见 [`04-cleanup-and-roadmap.md`](./04-cleanup-and-roadmap.md)。

---

## 1. 文档清单与阅读顺序

| # | 文件 | 读者 | 内容 |
|---|------|------|------|
| 00 | [`00-overview-and-first-principles.md`](./00-overview-and-first-principles.md) | 全员 | 第一性原理、失败模式、五大支柱、与现状对照 |
| 01 | [`01-domain-model-and-charter.md`](./01-domain-model-and-charter.md) | Backend / Frontend | 领域模型、TypeScript 接口、`.projectos/organization-v2/` 持久化、宪章四级解析 |
| 02 | [`02-backend-architecture-and-steering.md`](./02-backend-architecture-and-steering.md) | Backend | 服务架构、对接 `origin/agent` Next-Gen Bot M1+M2、热转向路由、五原语引擎、API 契约 |
| 03 | [`03-frontend-uiux-spec.md`](./03-frontend-uiux-spec.md) | Frontend / Design | L1–L3 语义缩放、Clean Clone Workspace、决策卡、双视图、与 Main Prompt / Stage Radial 集成 |
| 04 | [`04-cleanup-and-roadmap.md`](./04-cleanup-and-roadmap.md) | Tech Lead / QA | 遗留拆除清单、分阶段 MVP、并行 PR 轨道、DoD 与验证 |

### 按角色推荐阅读顺序

| 角色 | 顺序 |
|------|------|
| **Backend** | README → 00 → 01 → 02 → 04（后端轨道） |
| **Frontend** | README → 00 → 03 → 01（接口面）→ 04（前端轨道） |
| **Design / UIUX** | README → 00 → 03 → 01（决策卡 / Rule Diff 字段） |
| **QA** | README → 00（验收语义）→ 03（交互矩阵）→ 04（分阶段 DoD / 测试） |
| **产品 / 决策者** | README → 00 → 04（路线图总览） |

---

## 2. 权威交叉引用（仓库实锚）

### 2.1 本套件内部

```mermaid
flowchart LR
  R[README] --> O[00 First Principles]
  O --> D[01 Domain Model]
  O --> B[02 Backend]
  O --> F[03 Frontend UIUX]
  D --> B
  D --> F
  B --> C[04 Cleanup + Roadmap]
  F --> C
```

### 2.2 已落地的 Next-Gen Bot（`origin/agent`，PRs #156–#162 及后续）

| 模块 | 路径 | 关系 |
|------|------|------|
| Evolution Spec | `docs/features/Next-Gen-Bot-Evolution-Spec.md`（`origin/agent`） | 专职 Bot 双轨演进 / 隐私 / 顾问 / 履历权威规格 |
| Contracts | `projectos/services/next-gen-bot/contracts.ts` | `SpecialistBlueprint` / `SpecialistInstance` / `EngagementRun` |
| ExperienceStore | `projectos/services/next-gen-bot/experience-store.ts` | 三层 Overlay 经验召回 |
| ProactiveAdvisoryEngine | `projectos/services/next-gen-bot/proactive-advisory-engine.ts` | 拐点顾问卡 |
| VerifiedTrackRecord | `projectos/services/next-gen-bot/verified-track-record.ts` | HMAC 交付回执与履历聚合 |
| Runtime barrel | `projectos/services/next-gen-bot/specialist-runtime.ts` · `index.ts` | M2-A 统一运行时 |
| HTTP facade | `projectos/services/project-os-local-api/next-gen-bot-routes.ts` | M2-B `/api/next-gen-bot/*` |
| Live steering seed | `projectos/services/harness/turn-checkpoint-steering.ts` | `LiveSteeringQueue`（Org v2 四类路由的注入原语） |
| Worktree isolation | `projectos/services/harness/worktree.ts` · `agent-tool-loop/sandbox/worktree-manager.ts` | Clone 隔离执行 |

### 2.3 `graph` 上必须对接的前端实锚

| 模块 | 路径 | 关系 |
|------|------|------|
| Organization 中心 Tab | `projectos/workbench/src/state/centerTabs.ts` · `layout/CenterPanel.tsx` | 今日挂载的是 `LoopGraphOverlay`；v2 将替换为 Org Canvas |
| Stage Radial 8 扇区 | `projectos/workbench/src/layout/stageRadial/StageRadialMenu.tsx` · `stageRadialConfig.ts` | 扇区 `organization` → `openCenterTab('organization')` |
| Main Prompt（Devin 叠层） | `projectos/workbench/src/components/MainPrompt/MainPromptComposer.tsx` · `MainPromptHost.tsx` | 一句 Prompt Clone / Rule Diff 的全局入口 |
| Prompt 投递 | `adapters/resolveMainPromptDelivery.ts` · `projectos/contracts/main-prompt.ts` | 今日 `surfaceId === 'organization'` → `'loops'`；v2 改为 Org 专用投递 |
| 遗留 AgentWorkforce UI | `projectos/workbench/src/components/AgentWorkforce/*` | 拆除 / 薄桥清单见 04 |
| 未挂载的 OrganizationLevel | `LoopGraph/OrganizationLevel.tsx` · `organizationLevelModel.ts` | 明确 **Delete Outright** |

### 2.4 刻意不继承的遗留规格（仅作历史对照）

- `docs/features/Specialized-Agent-Workforce-Dev-Plan.md`
- `docs/features/Specialist-Agent-Talent-Library-Dev-Plan.md`
- `docs/features/Specialist-Agent-Domain-Playbook-Dev-Plan.md`
- `docs/features/Loops-Graph-Agent-Work-Group-Dev-Plan.md`

以上描述的是 **今日可运行但将被 Org v2 超集替换** 的编制 / 人才库 / Playbook / 工作组模型。Org v2 **不**要求向后兼容它们的 UI 布局或过程性产物。

---

## 3. 快速术语表（Glossary）

| 术语 | EN Identifier | 一句话 |
|------|---------------|--------|
| 组织 | `Organization` | 一个工作区级的 Bot 编制根实体 |
| 部门舱 | `DepartmentPod` | L1 语义缩放单元；含 Lead Bot、协议模板、预算策略 |
| 蓝图 / 原型 | `NextGenBotBlueprint` | 可版本演进的「物种」；对接 `SpecialistBlueprint` |
| 任务分身 | `MissionClone` | 绑定 worktree/branch 的一次性或循环任务执行体 |
| 宪章规则 | `CharterRule` | Org→Pod→Blueprint→ClonePatch 四级继承的行为约束 |
| 剧本环 | `PlaybookLoop` | 可复用的部门 / 蓝图协作闭环模板 |
| 制品契约 | `ArtifactContract` | 结构化交接物（schema + 验收），替代无结构群聊附件 |
| 独立验证闸 | `VerificationGate` | 干净上下文 + 断路器的二次验证 |
| 共享黑板 | `BlackboardEntry` | 跨 Clone 的结构化状态总线条目 |
| 决策卡 | `DecisionCard` | 需人类拍板的执行摘要卡（顾问 / 审批 / 冲突 / 预算 / 扩编） |
| 临时作战室 | `EphemeralWarRoom` | 短命多 Bot 会商空间；结束后摘要归档 |
| 热转向 | `SteeringEvent` | 四类 Live Steer / Append / Auto-Fork / Conflict Gate |
| 指挥官视图 | Command Map | 拓扑 + 运行态的语义缩放画布 |
| 花名册与履历 | Roster & Credentials | 蓝图 / Clone 的能力与可验证履历对照表 |
| 语义缩放 | Semantic Zoom L1–L3 | Pod 宏观 → 就地展开 → 右侧聚焦抽屉 |
| 协调者 | Always-Available Coordinator | <1s 响应人类消息的前台编排面 |
| 后台工人 | Background Worker | 非阻塞、隔离 worktree / sandbox / cloud agent 的执行体 |

---

## 4. 五大支柱（速查）

1. **3 级语义缩放画布** + Command Map / Roster & Credentials 双视图  
2. **拓扑 vs 宪章分离**（四级继承 + 一句 Prompt Clone / Diff 迁移 + 规则上浮）  
3. **Blueprint 原型 vs MissionClone 隔离** + 经验与履历自动回流  
4. **五类企业协作原语**（Artifact Contract / Verification Gate / Blackboard / Decision Card / War Room）  
5. **异步双轨执行** + **四类热转向路由** + 时间无界托管  

细节见 [`00-overview-and-first-principles.md`](./00-overview-and-first-principles.md)。

---

## 5. 持久化命名空间（Clean Break）

| 命名空间 | 用途 |
|----------|------|
| `.projectos/organization-v2/` | **唯一** Org v2 真相源（本套件定义） |
| `.projectos/agent-definitions/` | 遗留 Workforce Definition（迁移期只读桥；最终拆除） |
| `.projectos/specialist/state.json` | 遗留 Domain Playbook 状态（迁移期可选导入） |
| `.projectos/experience/repo-lessons.jsonl` | Harness 仓库级经验（Next-Gen Bot / Org 可消费） |
| `.projectos/agent-worktrees/` · `agent-worktrees.json` | Clone 隔离执行已有基建 |

Org v2 **不**写入遗留 Workforce JSON 作为权威状态；若需过渡，仅允许单向导入适配器。

---

## 6. 文档写作约定

1. 正文 **简体中文**；类型名、路径、API、枚举、组件名保持 **英文技术标识符**。  
2. 接口以 **TypeScript** 为准；持久化为 **JSON**（pretty，UTF-8）。  
3. 引用仓库路径时使用 repo-relative（如 `projectos/services/next-gen-bot/contracts.ts`）。  
4. `origin/agent` 上尚未合并进 `graph` 的模块，文档中明确标注 **（origin/agent）**。  
5. Mermaid 图仅描述架构与状态机，不替代接口定义。  

---

## 7. 非目标（本套件）

- 不在本 PR 修改 / 删除任何运行时代码。  
- 不要求兼容旧 `OrganizationLevel` 节点布局或 AgentWorkforce 卡片视觉。  
- 不做跨项目 SaaS 计费 / Organization 账号体系（那是 `feature-list.md` 的另一条「组织账户」未来项）。  
- 不把 Loops Graph 工作流画布本身拆掉——Loops 仍是执行原语之一；Organization Tab 不再 **等同于** Loops 画布。
