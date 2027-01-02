# 00 · 总览与第一性原理

**状态**：规格冻结  
**读者**：全员  
**依赖**：无（本套件入口叙事）  
**下游**：[`01-domain-model-and-charter.md`](./01-domain-model-and-charter.md) · [`02-backend-architecture-and-steering.md`](./02-backend-architecture-and-steering.md) · [`03-frontend-uiux-spec.md`](./03-frontend-uiux-spec.md)

---

## 1. 我们在解决什么问题

Project OS 要把「一个人 + 一群会干活的 Bot」变成 **可编制、可治理、可验证的人机组织**。  
Organization Tab 是这张编制图的主界面；Next-Gen Bot 是编制里每一个专职节点的智能内核。

今日 `graph` 上的 Organization 中心 Tab **实际挂载的是** `LoopGraphOverlay`（Loops 工作流画布），外加一套过程性的 `AgentWorkforce` 选用 / 草稿 / 装配卡片，以及 **已写入但未挂载** 的 `OrganizationLevel` 概览。它们回答的是「如何在 Loop 里放一个 Agent 节点」，**不是**「如何运营一支可扩展的 Next-Gen Bot 部队」。

Terran 已锁定：**Organization Tab 接近全量重写**（前后端 UIUX 皆然）。过时、不可用的过程性产物 **不保留、不做兼容 shim**；从第一性原理设计目标架构，再在迁移期按 [`04-cleanup-and-roadmap.md`](./04-cleanup-and-roadmap.md) 拆除。

---

## 2. 三类「Agent」对照（定位坐标）

| 维度 | Ordinary Agent | Current Bot（今日 Workforce / Specialist） | Next-Gen Bot |
|------|----------------|--------------------------------------------|--------------|
| 身份 | 通用执行器（Chat Agent Mode / General Agent） | 静态 `AgentDefinition` + Playbook 提案 | `SpecialistBlueprint` → `SpecialistInstance` → `EngagementRun` |
| 经验 | 几乎不跨会话复利 | 蒸馏停在 harness 候选；UI 经验层薄弱 | 三层 Overlay（blueprint / team / private）+ 召回注入 |
| 可信度 | 会话印象 | Marketplace 文案 + trustTier | HMAC `DeliveryReceipt` + 去重加权履历 |
| 主动性 | 等指令 | 对齐闸门内提案 | **Proactive Domain Advisor**：拐点指出 Unknown Unknowns |
| 决策权 | 人 | 人 | **100% 在人**（顾问卡可采纳 / 驳回 / 追问） |
| Org 角色 | 临时劳动力 | Loop 节点上的执行主体 | 编制编制内的 **可克隆物种**（Blueprint）与 **任务分身**（MissionClone） |

**Org v2 只为一等公民设计 Next-Gen Bot。** Ordinary Agent 可出现在「尚未专职化」的临时槽；Current Bot / Workforce 仅作为迁移导入源，不再是 Organization Tab 的交互中心。

Next-Gen Bot 的四条产品承诺（对齐 `docs/features/Next-Gen-Bot-Evolution-Spec.md` on `origin/agent`）：

1. **Role-specialized** — `domainKind` + Playbook + objective verifiers，不是万能提示词套壳。  
2. **Experience Compounding** — 跑过的坑与打法沉淀进 Overlay，Kickoff / Error 两阶段召回。  
3. **Verified Track Record** — 客观信号签名回执，反刷分加权。  
4. **Proactive Domain Advisor / Unknown Unknowns** — 在项目拐点主动给出可证据化建议，最终拍板永远是人。

---

## 3. 两条失败路径（为什么不能「画整棵树」或「全员群聊」）

### 3.1 静态全组织树图失败

| 策略 | 症状 | 根因 |
|------|------|------|
| 一次画完整 Org 树 | 节点爆炸、边交叉、缩放无语义 | 视觉复杂度随成员 × 边 ≈ $O(N + E)$ 爆炸，且无任务上下文 |
| 多层嵌套页面钻取 | 上下文碎片化、来回跳转丢焦点 | 分层把「编制全貌」拆成互不看见的局部 |

**推论**：需要的不是更大的树，而是 **Semantic Zoom**——同一画布上按缩放等级切换信息密度，节点数有硬预算（见支柱 1 / UI 规格 ≤ 40 semantic nodes）。

### 3.2 仅靠 Group Chat 失败

无结构广播下，N 个 Bot 互相关注的消息扇出近似 $O(N^2)$：上下文被噪声淹没、责任边界消失、无法做独立验证、无法做预算与断路。

**推论**：群聊最多是 **临时作战室（Ephemeral War Room）** 的瞬时介质；稳态协作必须升级为 **结构化企业原语**（支柱 4）。

---

## 4. 五大核心支柱

```mermaid
flowchart TB
  P1[1 Semantic Zoom Canvas<br/>Command Map ↔ Roster]
  P2[2 Topology ≠ Charter<br/>4-tier rules]
  P3[3 Blueprint ≠ MissionClone<br/>experience backflow]
  P4[4 Five Enterprise Primitives]
  P5[5 Dual-Track + 4-Class Steering]
  P1 --> P2
  P2 --> P3
  P3 --> P4
  P4 --> P5
```

### 支柱 1 — 3 级语义缩放画布 + 双视图

| 级别 | 名称 | 看见什么 |
|------|------|----------|
| **L1** | Pod Macro View | 部门舱（`DepartmentPod`）卡片 / 集群；Lead Bot；预算与健康度 |
| **L2** | In-place Pod Expansion | 舱内展开：定制 Next-Gen Bot **四区节点** + Active Clone **卫星胶囊** |
| **L3** | Dual-mode Right Focus Drawer | 右侧抽屉二选一：**Blueprint Archive** 或 **Clean Clone Workspace** |

双视图切换（同一数据，两种透镜）：

- **Command Map**：拓扑 + 实时执行态（默认作战视图）。  
- **Roster & Credentials**：能力 / 履历对照、Marketplace 雇佣与替换、自扩编提案。

零嵌套页面跳转；相机用 Focus+Context 聚光，而不是路由进子页。

### 支柱 2 — 拓扑 vs 宪章分离

- **拓扑（Topology）**：谁在哪个舱、谁向谁汇报、哪些 Clone 在跑——画布上的结构。  
- **宪章（Charter）**：行为约束与协作协议——**不是**画在边上的提示词碎片。

四级解析（详见 01）：

```text
Org Charter  →  Pod Charter  →  Blueprint Charter  →  ClonePatch
```

能力：

- 继承 + 显式 override 策略（禁止静默吞掉上层强制规则）。  
- **一句 Prompt Clone**：用自然语言从蓝图拉起 MissionClone，并生成 **Rule Diff Card**。  
- **规则上浮（upward promotion）**：Clone / Pod 验证有效的局部规则可提案晋升到上层宪章（经 Decision Card）。

### 支柱 3 — 原型 vs 任务分身隔离 + 回流

| 对象 | 稳定含义 | 可变状态 |
|------|----------|----------|
| `NextGenBotBlueprint` | 物种 / 岗位原型（对齐 `SpecialistBlueprint`） | 版本、策展经验包、默认宪章 |
| `MissionClone` | 某次任务的活体分身 | worktree/branch、预算、截止、运行状态机 |

**隔离**：Clone 的脏上下文、失败实验、临时规则 **默认不得污染** Blueprint。  
**回流**：客观验收通过后，经验单元与 `DeliveryReceipt` **自动**写回 Instance Overlay / Track Record（隐私默认本地；跨用户导出需 opt-in）。

### 支柱 4 — 超越群聊的五类企业协作原语

| # | 原语 | Identifier | 替代的群聊反模式 |
|---|------|------------|------------------|
| 1 | 结构化制品契约交接 | `ArtifactContract` | 「我发了个文件你看着办」 |
| 2 | 干净上下文独立验证闸 | `VerificationGate` | 同一脏会话里「你再 review 一下」 |
| 3 | 共享黑板状态总线 | `BlackboardEntry` | 在聊天里刷状态、刷进度 |
| 4 | 执行简报与决策卡 | `DecisionCard` | 领导在群里被 @ 到崩 |
| 5 | 临时作战室 | `EphemeralWarRoom` | 永久群、无归档、无摘要 |

### 支柱 5 — 异步双轨 + 四类热转向 + 时间无界托管

```text
Human message ──<1s──► Always-Available Coordinator
                              │
                              ├── Live Steer / Append / Auto-Fork / Conflict Gate
                              │
                              └── spawn / observe ──► Background Workers
                                   (worktree / sandbox / cloud agent)
```

- **Coordinator** 永远可聊、输入框 **永不因 Worker 忙碌而禁用**。  
- **Worker** 在隔离环境跑，可时间无界托管（预算 / 截止 / 人工暂停是硬闸，不是隐式超时杀死对话）。  
- **四类 Live Steering Router**（详见 02）：

| Class | Badge（UI） | 语义 |
|-------|-------------|------|
| Live Steer | `⚡ 已热注入` | 当前 turn 后注入 delta，不重启 |
| Append | `⏭ 已排入下一步` | 入队，下一规划步消费 |
| Auto-Fork | `🔀 已另开并行分身` | 冲突或并行意图 → 新 MissionClone |
| Conflict Gate | （升起 Decision Card） | 无法安全自动合并 → 人裁 |

---

## 5. 与仓库现状的诚实对照

| 现状（`graph`） | Org v2 目标 |
|-----------------|-------------|
| Organization Tab = `LoopGraphOverlay` | Organization Tab = Semantic Zoom Org Canvas；Loops 仍可从舱/Clone 跳转，但不再冒充 Org |
| `OrganizationLevel` 未挂载 | **删除**；不复活旧概览布局 |
| `AgentWorkforce` Picker / Draft / Assembly | Chat/Marketplace 过渡期可 **Keep Thin Bridge**；Org 主路径不依赖 |
| SpecialistPanel + `specialistStore` | 顾问 / 决策语义上收至 Decision Card + Next-Gen Advisory；旧面板最终替换 |
| Main Prompt：`organization` → `'loops'` | 改为 Org 投递：Clone / Rule Diff / Charter 命令 |
| Stage Radial 扇区 `organization` | **保留入口**；打开的内容换成 Org v2 Canvas |
| Next-Gen Bot M1+M2 仅在 `origin/agent` | Org 后端 **直接组合** 这些模块，不重写经验 / 顾问 / 履历内核 |

---

## 6. 设计不变量（全局）

1. **人是最终决策者** — 顾问可吵、可提醒，不可静默改生产宪章或合并冲突策略。  
2. **隐私默认 100% 本地** — 对齐 NG-D4；`allowCrossUserExport: false`。  
3. **拓扑不是宪章** — 画布边 ≠ 规则；规则走 Charter 存储与 Diff。  
4. **Blueprint 不被 Clone 污染** — 回流必须经客观信号 / 审核闸。  
5. **输入永不禁用** — Worker 再忙，Coordinator 对话面保持可写；用 badge 表达转向结果。  
6. **语义节点预算** — 单屏 ≤ 40 semantic nodes；超出靠聚合与缩放，不靠嵌套页。  
7. **Clean-slate 迁移** — 遗留过程性 UI / schema 以拆除为默认；薄桥仅服务并行期调用方。  

---

## 7. 成功图像（Acceptance Narrative）

用户打开 Organization Tab，在 L1 看见少数几个部门舱而不是上百节点。点开「工程舱」，L2 展开 `Project OS Engineer` 四区节点及其正在跑的 `agent` 24h loop 分身与 `graph` 前端分身胶囊。点开某个分身进入 L3 Clean Clone Workspace：上方可折叠工具日志，下方是干净人机决策对话，输入框始终可用；用户打一句「先别动 API，改完 UI 再跑验证」，系统亮起 `⚡ 已热注入`。另一句「顺便把同样规则给后端分身」触发 Rule Diff Card，经 Main Prompt 叠层确认后 Append 或 Auto-Fork。Lead Bot 在 Executive Triage Strip 升起一张预算卡——用户一键驳回扩编。验证闸在干净 worktree 跑第二次失败后断路升级为人审。全程没有全员群聊风暴，也没有钻进第三层设置页。

这就是 Organization v2。
