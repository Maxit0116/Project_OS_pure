# Specialist Agent Domain Playbook — DevPlan

**状态**：P0–P3 已实现；P4 已完成：第二垂直（游戏策划）、人工审校流、运行结束后的里程碑复盘；未做：Marketplace 分发、deferred→Reminder Graph（见 §13）。
**范围**：在 **不推倒** Talent Library / Workforce / Alignment Card / Agent Memory 的前提下，给专职 Agent 增加「**领域 Playbook（行业经验）＋ 覆盖度跟踪 ＋ 主动提案协议 ＋ 决策账本**」，让不懂业务的 vibe coder 可以像老板一样**审批提案**，而不是自己想清楚再写 prompt。
**首个垂直**：**电商（E-commerce）**。Playbook 内容在开发期**由 LLM 直接撰写**（`source: "llm_draft"`，`reviewStatus: "unreviewed"`），上线后再由人工策展沉淀（`curated`）。
**产品定位一句话**：专职 Agent 不是「换了名字的聊天机器人」，而是**带着行业体系的从业者**——知道一般该有什么、哪里有坑、哪些套路直接做、哪些方向要老板拍板；并且有资格**主动开口**。

**权威交叉引用**：

| 文档 | 关系 |
|------|------|
| [`Specialist-Agent-Talent-Library-Dev-Plan.md`](./Specialist-Agent-Talent-Library-Dev-Plan.md) | Template/Instance/Run 三层身份**不变**；本计划给 Instance 增加 `playbookIds`，并落实该文档 §1.4 第 7 条「Domain Specialist 垂直岗」的扩展点 |
| [`Specialized-Agent-Workforce-Dev-Plan.md`](./Specialized-Agent-Workforce-Dev-Plan.md) | Runtime light 只注入 instructions + skills；本计划在其上**追加** playbook 摘要与决策账本摘要 |
| [`Requirement-Alignment-Card-Dev-Plan.md`](./Requirement-Alignment-Card-Dev-Plan.md) | **主接入点**：Gap / Default-fill / Fork 并入 Alignment 区 A/B/C；不新造问答控件 |
| [`Agent-Memory-Dev-Plan.md`](./Agent-Memory-Dev-Plan.md) | 决策账本是**结构化、用户裁决**的决策，不是模型笔记；独立文件存储，不走 `observed→candidate` 通道（见 SP-D6） |
| [`Reminder-Graph-Dev-Plan.md`](./Reminder-Graph-Dev-Plan.md) | `deferred` 条目后续可投影为 reminder（P4，本轮不做） |
| [`Marketplace-Installed-Agent-Compose-Dev-Plan.md`](./Marketplace-Installed-Agent-Compose-Dev-Plan.md) | 创建专职走现有 Draft Card；本计划只预填 `playbookIds` |

---

## 0. 讨论锁定的核心诉求

| # | 诉求 | 本计划对应 |
|---|------|------------|
| 1 | 专职 Agent 自带领域知识（套路、清单、坑、默认值），不依赖用户在 prompt 里说出来 | **Domain Playbook**（§3） |
| 2 | Agent 知道项目「行业基本盘做了多少」，因此有资格主动提 | **Coverage Tracker**（§4） |
| 3 | Agent 可以主动提出开发方向，由用户判断决策 | **Proposal Engine**（§5） |
| 4 | 套路性细节可直接代做；方向性取舍用户拍板；高风险必须先问 | **决策分级 + 自主度旋钮**（§5.3、§6） |
| 5 | 用户的每次裁决沉淀，不重复问、能回头审查 Agent 替他做的主 | **Decision Ledger**（§6） |

**对用户的承诺（话术）**：你只需要说一个大目标。电商该有的东西，我会列清楚；常规的我先按行业惯例做好并告诉你，真正需要你拍板的我带着推荐方案来问你。

---

## 1. 现状与缺口（基于真实仓库）

### 1.1 已有锚点（必须复用）

| 层 | 路径 | 能力 |
|----|------|------|
| Template | `contracts/agent-marketplace.ts`、`services/agent-marketplace/bundled/catalog.json` | 15 条岗位 Template；Domain Specialist 仅「壳」 |
| Instance | `contracts/agent-pool-trace.ts::AgentDefinitionConfig`、`contracts/agent-workforce.ts`、`services/agent-pool-index.ts` | workforce Definition CRUD |
| Runtime | `ProjectOSLocalApi.resolveWorkforceRunOptions` | 仅注入 instructions + skill bodies |
| 对齐闸门 | `contracts/alignment-contract.ts`、`services/alignment-contract.ts`、`PromptRefinementCard.tsx` | 区 A（stated/constraint）、区 B（guess）、区 C（blocking 选项题）；`confirmAlignment` 闸门；决策写入 run brief |
| Refine 入口 | `ProjectOSLocalApi.refinePromptWithExecution`（`request.workforceAgentDefinitionId`） | 已能识别本轮绑定的专职 Agent |
| 记忆 | `contracts/agent-memory.ts`、`services/mirabase/` | 笔记式学习记忆 |
| Chat 绑定 | `workbenchStore.activeAgentDefinitionId` | Chat session 级选用 |

### 1.2 缺口

| 缺口 | 现状 | 本计划 |
|------|------|--------|
| 领域知识结构化、可检查 | 只有 `instructions` 散文 | Domain Playbook（Zod 契约 + 数据文件） |
| 项目对照行业基本盘的覆盖状态 | 无 | Coverage Tracker（决策 + 工作区证据） |
| Agent 主动发起 | 只有「用户发 prompt 后」的被动 Alignment | Proposal Engine：prompt 回合 + 不发 prompt 的 Next-up |
| 决策分级 / 自主度 | 无 | `decisionClass` × `autonomy` |
| 用户决策沉淀与审查 | Alignment 只管单次；Memory 管笔记 | Decision Ledger + 「Agent 代做清单」 |

### 1.3 明确不做（本计划边界）

1. 不重做 Talent Library / Marketplace / Loops 工作组；不改 `catalog.json` 与其签名（避免 TL-D9 重签流程；Template 侧只在契约里预留 `playbookRefs`，不写进 bundled 内容）。
2. 不做多 Agent 并行调度、不做模型驱动的自动拆团队。
3. 不让模型**凭空创造**行业知识并直接当权威呈现：LLM 起草的 playbook 必须带 `source` / `reviewStatus`，UI 标注「AI 起草 · 待审」。
4. 不扩大写权限：Default-fill ≠ 绕过 Alignment 闸门；所有代做项都出现在 Alignment 卡里、可取消勾选；run 仍走 harness 审批。
5. 不做第二个垂直、不做 Marketplace 分发 playbook（P4）。
6. 不做里程碑完成后的自动弹卡（P4）；本轮 Next-up 为**按需计算**，在面板可见时刷新。

---

## 2. 锁定产品决策

| ID | 决策 | 含义 |
|----|------|------|
| **SP-D1** | Persona ≠ Playbook | Template/Instance 仍是人设与边界；Playbook 是**独立数据包**，Instance 通过 `config.playbookIds` 引用 |
| **SP-D2** | Playbook 是结构化条目（Topic），不是散文 | 每条含 why / 标准做法 / 坑 / 默认值 / 分支 / 交付物 / 依赖 / 决策分级 |
| **SP-D3** | 知识来源可追溯 | `source: llm_draft \| curated`、`reviewStatus: unreviewed \| reviewed`；开发期电商 = `llm_draft / unreviewed` |
| **SP-D4** | 决策三分级 | `routine`（套路，代做）/ `directional`（方向，必问并带推荐）/ `risky`（高风险，必先问并说明后果） |
| **SP-D5** | 自主度三档，默认「标准」 | `suggest_only` / `standard` / `hands_off`，项目级设置，存 `.projectos/specialist/state.json` |
| **SP-D6** | 决策账本独立存储 | 不走 Agent Memory 的 `observed→candidate` 准入（那是模型提议；这里是用户裁决）；Run 上下文通过 Alignment brief + Playbook runtime brief 注入 |
| **SP-D7** | 对话回合内的提案**必须与 prompt 相关** | 只有 `keywords` 命中或首次 intake（含领域触发词）才注入，避免用户改个按钮颜色也被问电商清单 |
| **SP-D8** | 节流 | 每轮最多 3 条提案；Alignment 总槽位（items ≤12、questions ≤5、blocking ≤3）由模型原生内容优先，提案只填剩余槽位；同一主题被忽略 2 次后 snooze，不再主动提（用户仍可在面板手动处理） |
| **SP-D9** | 提案对小白友好 | 每条必带：老板语言 why、**推荐项**、可逆性；技术细节（standardPractice）只进 run 上下文，不堆在卡上 |
| **SP-D10** | 双语 | Playbook 面向用户的短文案内置 `{ en, zh }`；服务端按请求语言选择，不做运行时机翻 |
| **SP-D11** | 覆盖度来源 | `decided`（用户/Agent 默认已决策）优先；其次工作区证据启发式 `covered`（文件路径关键词，**仅作提示**，不得升格为「已完成」结案） |

---

## 3. Domain Playbook

### 3.1 契约（`projectos/contracts/domain-playbook.ts`）

```ts
LocalizedText = { en: string; zh: string }
DecisionClass = "routine" | "directional" | "risky"
PlaybookPhase = "discover" | "foundation" | "core" | "growth" | "launch"   // 排序用

PlaybookFork = {
  question: LocalizedText
  options: Array<{ id; label: LocalizedText; description?: LocalizedText; recommended?: boolean }>  // 2–5，至多 1 个 recommended
}

PlaybookTopic = {
  id: string                         // 稳定 slug
  phase: PlaybookPhase
  priority: 1..5                     // 5 最重要
  decisionClass: DecisionClass
  title: LocalizedText
  whyItMatters: LocalizedText        // 老板语言，≤140 字
  standardPractice: string           // English，进 run 上下文（给模型看）
  commonPitfalls: LocalizedText[]    // ≤5
  defaultChoice?: LocalizedText      // routine 必填；directional 在 hands_off 下取 fork 推荐项
  fork?: PlaybookFork                // directional / risky 建议提供
  artifacts: string[]                // 应产出的交付物
  dependsOn: string[]                // 前置 topic id
  keywords: string[]                 // prompt 相关性（中英混合，小写匹配）
  evidenceHints: string[]            // 工作区路径关键词（小写，子串匹配）
}

DomainPlaybook = {
  version: "0.1.0"
  id: string                         // "ecommerce"
  domain: string
  name / description: LocalizedText
  specialistName: LocalizedText      // 创建专职时的显示名
  specialistRoleLabel: string
  specialistInstructions: string     // Persona 部分（精炼，≤2k 字）
  domainKeywords: string[]           // intake 触发词（电商 / shop / store …）
  source: "llm_draft" | "curated"
  reviewStatus: "unreviewed" | "reviewed"
  topics: PlaybookTopic[]            // 校验：id 唯一、dependsOn 存在且无环、routine 必须有 defaultChoice
}
```

### 3.2 电商 Playbook（首个垂直，LLM 起草）

目标 **约 20 条**，覆盖「商品—交易—履约—增长—合规」：

| Phase | Topic（id） | 分级 | 备注 |
|-------|-------------|------|------|
| discover | `business_model`（B2C/B2B/C2C/订阅） | directional | 其余多数 topic 的前置 |
| discover | `target_market`（地区/币种/语言） | directional | 决定税、支付、物流 |
| foundation | `catalog_model`（SPU/SKU/规格/类目） | directional | |
| foundation | `user_accounts`（注册登录/游客结账/地址簿） | routine | 默认：邮箱+第三方登录+游客结账 |
| foundation | `admin_backoffice`（商家后台） | routine | |
| core | `cart_checkout`（购物车与结账流程） | directional | |
| core | `pricing_promotions`（价格/优惠券/满减） | directional | 常见坑：优惠叠加 |
| core | `inventory`（库存/超卖/预占） | risky | 超卖 |
| core | `orders_state_machine`（订单状态机） | routine | 默认：待付款→已付款→已发货→已完成/取消/退款 |
| core | `payments`（支付/对账/幂等回调） | risky | 资金安全 |
| core | `fulfillment_shipping`（运费/物流/发货） | directional | |
| core | `after_sales`（退货退款/售后） | directional | |
| core | `search_discovery`（搜索/筛选/排序） | routine | |
| growth | `reviews_ugc`（评价） | routine | |
| growth | `notifications`（邮件/短信/站内信） | routine | |
| growth | `analytics_funnel`（埋点与转化漏斗） | routine | |
| growth | `marketing_seo`（SEO/落地页/分享） | routine | |
| launch | `security_privacy`（隐私、权限、PCI 边界、防刷） | risky | |
| launch | `tax_compliance`（税务/发票/合规声明） | risky | |
| launch | `performance_reliability`（性能/高峰/监控/备份） | routine | |

> 这是 LLM 起草的**初版**，上线前后由人工逐步校准；条目 id 是稳定契约，文案可迭代。

### 3.3 Persona 注入（Runtime v2）

`resolveWorkforceRunOptions` 在原有 instructions 之后追加 **Playbook runtime brief**（`services/domain-playbook/runtime-brief.ts`）：

1. **工作方式（固定段）**：你是该领域的从业者；老板可能不懂业务；套路项按默认推进并说明；方向项先给 2–3 个选项和推荐；不得把用户已 `rejected/not_needed` 的主题再做进代码；已决策主题以账本为准。
2. **主题摘要**：每个 topic 一行（title + standardPractice 截断）；按相关性裁剪，总量上限（≤ ~6k 字符）。
3. **决策账本摘要**：已 adopted/customized/not_needed/deferred 的主题及选择。

---

## 4. Coverage Tracker

```text
TopicStatus
  decided     已有账本记录（adopted / customized，decidedBy = user）
  defaulted   Agent 按默认代做（decidedBy = agent_default），待用户知晓/可撤销
  covered     工作区路径证据命中（启发式，仅提示，SP-D11）
  deferred    用户推迟
  not_needed  用户明确不需要
  blocked     前置 topic 尚未解决
  gap         缺失且可提
  snoozed     被忽略 ≥2 次，不再主动提
```

计算：`computeCoverage(playbook, state, evidencePaths)` → `{ topics[], counts, resolvedPercent }`，`resolvedPercent = (decided + defaulted + covered + not_needed) / total`。

工作区证据：有界遍历（跳过 `node_modules/.git/.projectos/dist/build`；最多 4000 文件，深度 ≤ 8），把相对路径小写后与 `evidenceHints` 子串匹配；最多回传 3 条证据路径。

---

## 5. Proposal Engine

### 5.1 提案类型

| 类型 | 触发条件 | 在 Alignment 里的形态 | 在面板里的形态 |
|------|----------|----------------------|----------------|
| **Gap** | 缺项；`suggest_only` 下的 routine；无 fork 的 directional | **区 B** guess（默认不勾选；勾选=采纳） | 「采纳 / 稍后 / 不需要」 |
| **Default-fill** | `routine`（`standard`/`hands_off`）；`directional` 在 `hands_off` 下取推荐项 | **区 A** constraint（默认勾选；取消=否决） | 「知晓 / 修改 / 撤销」 |
| **Fork** | `directional` 有 fork（`standard`/`suggest_only`）；`risky` 有 fork（任何档位） | **区 C** 选项题（带「推荐」标记；`standard` 下 directional/risky 为 blocking） | 选项按钮 + 自定义 |
| **Risk** | `risky` 且无 fork | **区 B** guess，文案带风险说明 | 「已了解 / 稍后」 |

### 5.2 触发时机（本轮）

| 时机 | 做法 | 状态 |
|------|------|------|
| **A. Prompt 回合** | `refinePrompt` 完成后（`workforceAgentDefinitionId` 绑定了含 `playbookIds` 的专职）→ `selectProposals(prompt-aware)` → 并入 Alignment | P1 |
| **B. Intake（无 prompt）** | 面板打开 / 选中专职 → `getSpecialistState().nextUp`（按 phase+priority，最多 3 条）| P2 |
| **C. 里程碑复盘** | 每次 `getSpecialistState` 都**重算**覆盖度（run 完成后工作区变化自动反映）；不做主动弹卡 | P2 简版；自动弹卡 P4 |

### 5.3 选择算法（`proposals.ts`）

1. 过滤：状态必须是 `gap`（排除 decided/defaulted/covered/deferred/not_needed/blocked/snoozed）。
2. **相关性**（回合内）：`relevance = Σ keywords 命中数`；`promptMode` 仅取 `relevance > 0`，或首次 intake（账本为空且 prompt 含 `domainKeywords`）时取全部；`nextUp` 模式不要求相关性。
3. 排序：`relevance desc → phase 序 asc → priority desc → 声明顺序`。
4. 截断：`max = 3`；其中 blocking（Fork 且 standard 下的 directional/risky）≤ 2。
5. 类型映射：见 §5.1 与自主度（§6.2）。

### 5.4 Alignment 桥接（`alignment-bridge.ts`）

- id 约定：item `pb:<playbookId>:<topicId>`；question `pbq:<playbookId>:<topicId>`。**禁止**依赖文案反推（对应 `agent-requirements` 的「不用聊天文案反推契约」）。
- 文案前缀 `【电商 · 商品模型】` / `[E-commerce · Catalog]`，使用户一眼分清「行业提案」与「模型自己的理解」。
- 槽位：模型原生内容优先；新增后仍须满足 normalize 的上限，超出者留在面板 Next-up。
- Fork 选项 label 末尾追加「（推荐）/ (Recommended)」；description 写成本/可逆性一句话。
- **确认回写**（`confirmAlignment` 成功后）：
  - 选中的 `pb:` item：`constraint` → `adopted` + `decidedBy: agent_default`（待知晓）；`guess` → `adopted` + `decidedBy: user`；带 comment → `customized`。
  - 未选中的 `guess`：`ignoreCount += 1`；未选中的 `constraint`（否决默认）：记 `deferred` 并保留 comment。
  - `pbq:` 已答：`optionId` → `adopted`（带 `optionId`）；仅自定义文本 → `customized`。
  - 未答的非 blocking `pbq:`：`ignoreCount += 1`。

---

## 6. Decision Ledger 与自主度

### 6.1 状态文件

`.projectos/specialist/state.json`（gitignore 由 `.projectos` 约定已覆盖；**不含** API key）：

```ts
SpecialistStateFile = {
  version: "0.1.0"
  settings: { autonomy: "suggest_only" | "standard" | "hands_off" }   // 默认 standard
  playbooks: {
    [playbookId]: {
      decisions: Record<topicId, DecisionRecord>
      ignoreCounts: Record<topicId, number>
    }
  }
}

DecisionRecord = {
  topicId, kind: "adopted" | "customized" | "not_needed" | "deferred",
  choice?: string            // 选项文案或自定义文本（短）
  optionId?: string
  decidedBy: "user" | "agent_default"
  acknowledged: boolean      // agent_default 是否已被用户确认知晓
  reversible: boolean
  note?: string
  createdAt: string
}
```

原子写、容错读（损坏 → 空状态 + 诊断），沿用项目内 `writeDurableTextReplacing` 或同类 helper（实现时选用现有的）。

### 6.2 自主度矩阵

| decisionClass | `suggest_only` | `standard`（默认） | `hands_off` |
|---------------|----------------|--------------------|-------------|
| routine | Gap（区 B，不勾选） | **Default-fill**（区 A，勾选可撤） | Default-fill |
| directional | Fork（非 blocking）/ 无 fork 则 Gap | Fork（**blocking**，带推荐） | **Default-fill = 推荐项**（`decidedBy: agent_default`） |
| risky | Fork（blocking） | Fork（blocking） | Fork（blocking）——**永远先问** |

### 6.3 面板操作 → 决策

`resolveSpecialistProposal` 支持：`adopt`（可带 `optionId`）、`custom`（文本）、`defer`、`not_needed`、`acknowledge`（确认知晓 agent_default）、`reopen`（撤销该主题决策，使其回到 gap，同时清零 ignore）。

---

## 7. API（Local API + IPC）

| 方法 | 入参 | 出参 |
|------|------|------|
| `listDomainPlaybooks` | `{ projectId }` | `{ playbooks: PlaybookSummary[] }` |
| `getSpecialistState` | `{ projectId, playbookId, language? }` | 覆盖度、`nextUp` 提案、`agentDefaults`、`autonomy`、`playbook` 摘要 |
| `resolveSpecialistProposal` | `{ projectId, playbookId, topicId, resolution }` | 刷新后的 `SpecialistState` |
| `updateSpecialistSettings` | `{ projectId, autonomy }` | `{ autonomy }` |

接线点（逐个对齐）：`contracts/api.ts`、`client/real-project-os-api-client.ts`、`client/transport/{IpcTransport,NotConnectedTransport}.ts`、`desktop/src/main/ipcArgumentValidation.ts`、`services/project-os-local-api.ts`。

---

## 8. Workbench UI

**`SpecialistPanel`**（`components/ChatPanel/SpecialistPanel.tsx`，挂在 Agent 模式对话区，PromptRefinementCard 之前）：

1. 无专职且会话为空：一行 CTA「启用电商专职顾问」→ 预填 Draft Card（`playbookIds: ["ecommerce"]`，instructions 取 `specialistInstructions`），走**现有** Draft → Create → 自动选用流程。
2. 已选中含 playbook 的专职：折叠头「电商专职 · 已覆盖 6/20」+ 进度条；展开后：
   - **Next up**（≤3 条提案卡）：标题、老板语言 why、推荐项高亮、按钮（采纳推荐 / 其他选项 / 稍后 / 不需要）。
   - **Agent 已代做的默认**：列表 + 「知晓 / 撤销」。
   - **自主度**：三档分段控件。
   - 来源徽标「AI 起草 · 待审」。
3. 样式遵循 tech theme tokens；i18n `specialist.*`（en/zh）；不使用 glass。

状态：`workbench/src/state/specialistStore.ts`（Zustand，独立小 store，仅调用 `client`，不进 `workbenchStore` 大文件）。

---

## 9. 里程碑

| Milestone | 内容 | 主要落点 | DoD |
|-----------|------|----------|-----|
| **P0** | 契约 + 电商 Playbook（LLM 起草）+ 校验器 + 注册表 + 单测 | `contracts/domain-playbook.ts`、`services/domain-playbook/{bundled/ecommerce,registry,validate}.ts` | Zod 校验通过：id 唯一、依赖无环、routine 有 default、fork 恰≤1 推荐 |
| **P1** | 状态存储 + Coverage + Proposal 选择 + Alignment 桥接 + 确认回写 + Runtime brief + `playbookIds` 持久化 | `services/domain-playbook/{store,coverage,proposals,alignment-bridge,runtime-brief}.ts`、`agent-pool-trace/agent-workforce/agent-pool-index`、`project-os-local-api` refine/confirm/runtime hook | 发「做一个电商网站」→ Alignment 出现行业提案；确认后账本写入；二次不重复问；未命中关键词的 prompt 不出提案 |
| **P2** | 4 个 API 接线 + `SpecialistPanel` + store + i18n | 见 §7、§8 | 无需发 prompt 即可在面板看到覆盖度与 Next-up，并能裁决 |
| **P3** | 自主度三档 + Default-fill 可见/知晓/撤销 + 面板设置 | `proposals.ts` 矩阵、面板 | 三档行为符合 §6.2 矩阵（单测）；撤销后主题回到 gap |
| **P4（后续）** | 第二个垂直；Playbook 作 Marketplace listing（签名/信任）；deferred→Reminder Graph；里程碑自动复盘卡；人工审校流程 | — | 不在本轮 |

**回归门**：`alignment-contract.test.ts`、`prompt-refinement-service.test.ts`、`agent-pool-index.test.ts`、`workforce-agent-draft.test.ts`、`schema-hardening.test.ts`、`PromptRefinementCard.test.tsx`、`usedKeys.test.ts` 必须保持通过；Ask/Plan/Debug 与未绑定 playbook 的 Agent 回合行为**完全不变**。

---

## 10. 文件级改动清单

| 文件 | 改动 |
|------|------|
| `docs/features/Specialist-Agent-Domain-Playbook-Dev-Plan.md` | 本文 |
| `projectos/contracts/domain-playbook.ts` | **新增**：契约 + API Schema |
| `projectos/contracts/index.ts` | 导出 |
| `projectos/contracts/api.ts` | 4 个方法 |
| `projectos/contracts/agent-pool-trace.ts` | `AgentDefinitionConfig.playbookIds?` |
| `projectos/contracts/agent-workforce.ts` | `WorkforceAgentDraft.playbookIds?` |
| `projectos/contracts/agent-marketplace.ts` | Listing 预留 `playbookRefs?`（optional，不改 bundled） |
| `projectos/services/agent-pool-index.ts` | create/update 持久化 `playbookIds` |
| `projectos/services/domain-playbook/**` | **新增**：playbook 数据、注册表、存储、覆盖度、提案、桥接、runtime brief + 测试 |
| `projectos/services/project-os-local-api.ts` | 4 个 API；refine 后增强 Alignment；confirm 后回写账本；runtime 注入 |
| `projectos/client/**`、`desktop/src/main/ipcArgumentValidation.ts` | 接线 |
| `projectos/workbench/src/state/specialistStore.ts` | **新增** |
| `projectos/workbench/src/components/ChatPanel/SpecialistPanel.{tsx,module.css}` | **新增** |
| `projectos/workbench/src/components/ChatPanel/ChatPanel.tsx` | 挂载 |
| `projectos/workbench/src/i18n/locales/{en,zh}.ts` | `specialist.*` |

---

## 11. 测试计划

| 层 | 用例 |
|----|------|
| Playbook 校验 | 电商 playbook 通过；重复 id / 缺失依赖 / 环 / routine 无 default / 多个 recommended 均被拒 |
| Store | 缺文件→默认 standard；损坏文件→空状态；原子写；ignore 计数 |
| Coverage | 决策优先于证据；证据命中→covered；依赖未解→blocked；snoozed |
| Proposals | prompt 无关→空；命中→按序；max 3 / blocking≤2；三档矩阵；hands_off 下 risky 仍 Fork |
| Bridge | id 约定；槽位上限；推荐标记；原生问题优先；幂等（重复增强不重复加） |
| 确认回写 | constraint 选中→agent_default；guess 选中→user；comment→customized；未选 guess→ignore+1；pbq 回答→adopted/customized；二次 select 不再出现已决策主题 |
| Local API | refine（fixture 路径）绑定 specialist 后含 `pb:` 内容；未绑定不变；4 个 API 往返 |
| Runtime | brief 含决策摘要；未绑定不注入 |
| UI | 面板：折叠/展开、采纳、撤销；i18n 键完整 |

---

## 12. 风险与缓解

| 风险 | 缓解 |
|------|------|
| LLM 起草的 playbook 不够专业/有误 | `llm_draft/unreviewed` 标识 + UI 徽标；Playbook 是数据文件，可迭代；提案措辞是「行业惯例/建议」而非断言；risky 项永远先问 |
| 对齐卡变臃肿 | SP-D7 相关性闸门 + SP-D8 槽位/节流；提案默认折在区 B/C，不替换模型原生理解 |
| Default-fill 越权 | 只作为可取消勾选的 constraint；写权限仍受 harness；账本记录 `decidedBy` 可审查 |
| 与 Memory 概念重复 | SP-D6：用户裁决 vs 模型笔记，边界写进两篇文档互链 |
| 与现有 Alignment 槽位冲突 | 桥接只填剩余槽位；超出留在面板 |

---

## 13. 修订记录

| 日期 | 变更 |
|------|------|
| 2026-12-22 | 初稿：Playbook / Coverage / Proposal / Ledger / 自主度；首个垂直 = 电商（LLM 起草）；P0–P3 本轮实现，P4 延期。 |
| 2026-12-22 | P0–P3 实现完成：契约/服务/API/IPC、对齐卡桥接、运行时 brief、`SpecialistPanel`（启用 CTA、覆盖度、下一步提案、代做默认的知晓/撤销、自主度）；i18n `specialist.*`。测试：domain-playbook 21 + local-api specialist 2 + 回归 541 通过。P4（第二垂直、Marketplace 分发、deferred→Reminder、里程碑自动复盘卡、人工审核流）未做。 |
| 2026-12-22 | P4 部分完成：① 第二垂直 `game_design`（17 主题，LLM 起草/待审），CTA 改为按已注册 playbook 数据驱动；② 人工审校流：`updateSpecialistSettings` 增加 `review {playbookId, reviewed}`，按项目写入 `state.json` 的 `playbooks[id].review`，摘要/状态视图的 `reviewStatus` 即时反映，面板可「标记为已审校/撤销审校」；③ 里程碑复盘：`activeRunId` 结束后自动刷新覆盖度、展开面板并显示本轮新增覆盖数（不弹窗）；④ 面板拆出可测的 `SpecialistCoverageView` + 新增 UI/Store 测试。**未做**：Marketplace 分发（需要 catalog 重新签名与信任链，单独立项）、deferred→Reminder Graph（Reminder 以文档为事实源，需先定义写回契约）。 |
