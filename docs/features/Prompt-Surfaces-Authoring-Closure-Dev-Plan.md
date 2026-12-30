# Prompt Surfaces Authoring Closure Dev Plan

**状态**：第 1 期 `local-e2e-verified`（2026-12-29）— PSC-0 / Wave 1 / PSC-C / Wave 2 已在 mock 工作台 `http://127.0.0.1:5199/` 按金句点过。验证层级：`contract-tested` + 下列金句的 `local-e2e-verified`。未宣称 `live-verified`：Diagram 无模型仍是示例回退图，线稿走启发式解析，Loop Provider 未做 live 三轮。第 2 期、第 3 期、PSC-MP 未做。文档落地 ≠ 全计划完成。  
**产品名**：Prompt Surfaces Authoring Closure（各表面 Prompt 能力收口）  
**一句话**：用户在某个界面输入自然语言后，该界面的目标内容必须按意图被查询、创建或修改；输入框外壳、模式芯片、确认卡齐了，不等于已经能用。  
**范围**：Diagram、Wireframe、Loops、Function Map 节点框、Chat 跨表面回退文案、Marketplace 装配理解、空间箭头提交收口、Agent Flow 纠正、以及后续缺框界面。Reminder 日程框已按独立计划落地，本文只把它当样板和回归基线。主输入框全局呼出与跨功能路由仍归 Main Prompt 计划。  
**实施约束**：用户确认本文全部明晰之前，不开始写业务代码。

**权威邻居**：

| 文档 | 关系 |
|------|------|
| [`Reminder-Graph-Prompt-Authoring-Dev-Plan.md`](./Reminder-Graph-Prompt-Authoring-Dev-Plan.md) | 已 Implemented。本文的意图流水线、提案确认、显式 `prompt`、金句验收，都以它为样板。本文不重做 Reminder 解析器 |
| [`Main-Prompt-Composer-Dev-Plan.md`](./Main-Prompt-Composer-Dev-Plan.md) | 全局主输入框。各表面能力未达标前，主输入框只能跳转并填入，不得把跳转说成已经改好目标内容 |
| [`Diagram-Graph-Dev-Plan.md`](./Diagram-Graph-Dev-Plan.md) | Diagram 固定输入框与生成管线。MVP 明确不做交互式画布编辑；本文补的是 Prompt 对当前图的创建与修改 |
| [`UI-Wireframe-Pack-Dev-Plan.md`](./UI-Wireframe-Pack-Dev-Plan.md) | 线稿套装生命周期。DG-WF-2 只覆盖落盘与 rail；按 Prompt 设计多屏，以本文为准 |
| [`Marketplace-Installed-Agent-Compose-Dev-Plan.md`](./Marketplace-Installed-Agent-Compose-Dev-Plan.md) | Installed 装配确认流已落地。本文只加强匹配理解与结果说明 |
| [`Chat-Modes-Consolidation-Dev-Plan.md`](./Chat-Modes-Consolidation-Dev-Plan.md) | Chat 模式权威。本文不改 Answer / Plan / Implement / Debug 模型 |
| [`Loops-Graph-Six-Goals-Execution-Tracking.md`](./Loops-Graph-Six-Goals-Execution-Tracking.md) | Loop Provider authoring 的 live 状态。未 live 验收前，不得把 Provider 写成已交付 |

---

## 0. 核心诉求（讨论锁定）

用户要的是：打开某个界面后，**主要靠这个 Prompt 输入框完成该界面的日常工作**。点选、表单、拖拽可以保留为辅助路径，但不能是唯一可靠路径。

| # | 诉求 | 本文对应 |
|---|------|----------|
| 1 | 能问：结合当前选中对象和当前界面状态回答 | 各表面 Query |
| 2 | 能建：创建该界面真正的对象，而不是造一个看起来像的替代物 | 各表面 Create |
| 3 | 能改：默认作用在当前打开对象或当前选中项 | 各表面 Update |
| 4 | 能操作：完成、放入时段、冻结、纠正运行等已有动作，Prompt 能驱动 | 各表面 Operate |
| 5 | 说不清就追问，不猜、不造错类型对象 | Clarify |
| 6 | 写操作先给人看，确认后才落盘 | Offer → Accept；Chat / Agent 继续走原有确认 |
| 7 | 占位文案只承诺后端真能做的事；失败或回退必须说清楚 | Copy 与能力对齐 |
| 8 | 已有输入框先说真话、再真正改目标；缺框界面后补；主输入框最后做 | 分期与并行波次 |

**统一价值链**（各表面共用，对象不同）：

```text
用户在该表面输入
        │
        ▼
上下文快照（项目 / 表面 / 选中对象 / 模式 / 草稿隔离）
        │
        ▼
意图解释 → 结构化 Intent
        │
        ├── query   → 可读回答（不改目标内容）
        ├── clarify → 追问（不改目标内容）
        └── create / update / operate
                    │
                    ▼
            该表面自己的确认流
                    │
                    ▼
            目标内容刷新；失败或回退明确可见
```

禁止做成 `Prompt → 假装成功`。也禁止把未实现能力包装成「已创建 / 已修改 / 已纠正」。

上次审计时 Reminder 日程框仍是关键词原型。2026-12-29 该表面已按独立计划落地。本文从**当前代码**出发，不再把 Reminder 列为待实现缺口。

---

## 1. 锁定决策

| # | 议题 | 锁定 |
|---|------|------|
| D1 | 产品边界 | 固定输入框仍是各表面的原地操作入口。主输入框后做，只调用各表面已验收的提交函数 |
| D2 | 完成定义 | 以金句验收：界面目标内容变化，或明确失败 / 追问。单测通过、文档改状态，都不自动等于可用 |
| D3 | 样板 | 新表面 authoring 复用 Reminder 的分层：启发式优先 → 可选 LLM 只产 Intent JSON → Zod 校验 → 确定性突变 → 确认。禁止 LLM 直接写文件 |
| D4 | 意图优先于模式 | 表面可以保留模式芯片作提示。明确写意图不得因为停在 Ask / Discuss 而失败 |
| D5 | 上下文 | 每次提交冻结该表面需要的选中对象。指代「这个 / 它 / 当前图 / 当前屏」必须能解析；解析不到就追问 |
| D6 | 写确认 | 会改日程、线稿、Loop 草稿、Agent 库、运行中步骤的操作，都要让用户看见将发生什么。Chat 改代码继续走 Intent → Diff → Apply |
| D7 | 诚实回退 | 无模型、mock、Sample、模板草稿，必须标明。Chat 成功文案与 Overlay 提示一致。禁止把示例图、四屏模板、warning 标记说成已经按用户意图完成 |
| D8 | 草稿隔离 | 各表面提交函数接受显式 `prompt`。主输入框或 Chat 代提交时，不得覆盖该表面固定输入框已有草稿 |
| D9 | 默认修改当前对象 | 已有图 / 已有线稿套装时，默认理解成修改当前对象。「生成一张新的 / 新建套装」必须是用户明确说出，或点了显式动作 |
| D10 | Function Map 节点框口径 | 节点框是「对选中节点下指令」的入口，复用 Chat 的 Answer / Plan / Implement。第一期先让这一轮能在地图上做完，并把文案改成与能力一致。用 Prompt 直接改节点名称 / 状态 / 计划字段，放到后续切片 |
| D11 | 线稿与 Diagram 分流 | 同一 `DiagramGoalComposer` 可以继续承载两种表面，但生成函数必须拆开。线稿 lane 不得改 Diagram LLM 生成；Diagram lane 不得改 pack 模板 |
| D12 | Loop 引擎 | 默认 Provider 保持 fail-closed。规则模式必须消费选中节点 / 连线；做不到的句子追问或失败，禁止默认「末尾追加一个节点」 |
| D13 | Agent Flow 纠正 | 纠正句必须回到该 run。接上之前，占位只能写「记录一条备注」 |
| D14 | 危险操作 | 删除、覆盖当前图、清空 Loop、安装能力、Apply diff、写入终端，继续走原确认。本文不新增静默写权限 |
| D15 | 演示模式 | Sample / demo 可预览 query 或提案，不得改真实工作区文件，也不得声称已改真实内容 |
| D16 | 文案与密钥 | 用户可见文案走 i18n。API Key、Token 不进提示词、日志、草稿或 GitHub |
| D17 | 并行纪律 | 同一波次里，每个共享热点文件只有一个写作者。`en.ts` / `zh.ts`、`workbenchStore.ts`、`diagramGraphStore.ts`、`project-os-local-api.ts` 按 §8 的所有权表执行 |
| D18 | 主输入框时机 | 某表面金句未通过前，主输入框对该表面只跳转并填入。全部目标表面达到本文第一期标准后，才做 Main Prompt MP-1 |
| D19 | Reminder 回归 | 本文任何切片不得改 Reminder 解析器，除非修回归。Reminder 金句在收口时重跑一遍 |
| D20 | 验证层级 | 只允许：`planned` → `contract-tested` → `local-e2e-verified` → `live-verified`。没在本机点过，不写 e2e；没跑过真实模型，不写 live |

---

## 2. 非目标

| 项 | 原因 |
|----|------|
| 重做 Reminder 日程 Prompt | 已 Implemented。本文只回归 |
| 第一期实现主输入框或跨功能 Semantic Routing | 归 Main Prompt 计划，且必须等各表面先能处理请求 |
| 把 Diagram iframe 改成可拖拽画布编辑器 | Diagram MVP 非目标仍有效。本文做的是 Prompt 级创建 / 修改当前图 |
| 高保真线稿、Design Tab、独立线稿 Graph | 线稿计划已锁定 |
| 用 Prompt 替代 Loop 的运行、审批、调度引擎 | 本文只补 Draw 阶段的自然语言编写 |
| 恢复 pure workbench 已移除的 Story / `features.json` 表面 | 当前树 `features` 为 `null`。Story Prompt 另议 |
| 重做 Chat 模式模型 | 归 Chat Modes 计划 |
| 把协作聊天改成 Reminder 操作框 | 协作聊天继续负责发消息；日程操作仍走 Reminder 固定框 |
| 为每个缺框界面一次性做完专用 Prompt | 第 3 期按表面逐个补，且必须先有该表面自己的突变 API |
| 静默执行 git 写操作、发消息、跑命令 | 见 D14 |

---

## 3. 现状快照（2026-12-29 代码）

### 3.1 已达「Prompt 能改目标内容」

| 表面 | 现状 | 本文动作 |
|------|------|----------|
| Reminder Graph 日程框 | 查询 / 创建 reminder·milestone·session·memo / 改期 / 完成，走提案确认。`sendAuthoringTurn({ prompt, refs? })` 已可显式提交 | 只做回归，不重做 |
| 右侧 Chat（代码与对话） | Ask 只读；Plan 出计划卡；Implement 出意图卡，Apply 后写文件 | 保留。只修跨表面回退文案和草稿覆盖 |

### 3.2 有输入框，但还达不到核心目标

| 表面 | 输入框 | 现在实际能做 | 主要缺口 |
|------|--------|--------------|----------|
| Diagram Graph | `DiagramGoalComposer` | 有模型时可按 Prompt 新建图；Refine 为可选项 | 默认发送新建一张图，不改当前图；无选中节点；无模型时给固定示例图；Chat 成功文案不区分回退 |
| UI 线稿 | 复用 Diagram 框 | Prompt 当前 48 字当标题，固定生成 List / Detail / Empty / Error | 不理解屏幕与区域；再发送会新建 pack；`updateWireframePackDraft` 未接 UI；无模型也表现为生成成功 |
| Loop Graph | `LoopGoalComposer` | 确认流在；Provider 契约在；规则模式可追加节点 | 规则引擎不看选中对象，默认追加节点；占位超前；`authoringThread` 不渲染；Provider **live 未验** |
| Function Map 节点框 | `FunctionMapNodeComposer` | 选中节点后走 Chat `sendPrompt` | 文案像在改节点；确认卡 / Diff 主要在 Chat；发送时不打开 Chat |
| Marketplace Installed | `MarketplaceComposeDock` | 同意 → 装配卡 → 确认创建，流程真实 | skill / MCP 匹配是名称子串；不调模型 |
| 空间截图箭头 | 画布 / Overlay 内联输入 | 可提交到 Ask / Plan / Change / Debug | 工作台与 Overlay 两套提交；`OverlayArrowPrompt.tsx` 未引用 |
| Agent Flow 纠正 | 步骤详情 / Inspector | 记下 correction，步骤标 warning | 不回灌该 run，运行结果不变 |
| 团队看板 | 预设 Ask 按钮 + 表单 | 能问固定问题、改字段、写评论 | 没有自由 Prompt 操作卡片 |
| 主 Prompt | 无 | 只有计划 | 代码中不存在 |

### 3.3 必须正视的跨表面问题

1. **Chat 仍把原文写入 Diagram / Wireframe 草稿。** `workbenchStore.sendPrompt` 在画图和线稿分支调用 `diagramStore.setComposerDraft(visiblePrompt)`，会覆盖用户原草稿。`generate()` 已能接受 `options.prompt`，Chat 应改为显式传入。
2. **Chat 成功文案只有「已在 Diagram Graph 中打开。」** 示例图和线稿模板也会走这句。
3. **Diagram `generate()` 仍同时分流线稿。** 线稿生成前会 `wireframeStore.setComposerDraft(draft)`。并行开发前必须先拆函数。
4. **Loop `sendAuthoringTurn()` 仍只读 store 草稿。** 主输入框以后不能直接调用，否则覆盖 Loop 草稿。
5. **Main Prompt 计划 §3.2 / §8.1 仍写着 Reminder 只能识别日期关键词。** 这与 2026-12-29 的 Reminder 落地状态不一致，收口时要改文档，不改 Reminder 代码。

### 3.4 还没有专用 Prompt 框的表面

Session Graph、GitHub Graph、Organization 总览、Loop 运行详情、代码编辑器、终端、浏览器、设置、欢迎页、空 Function Map。这些表面第 1 期不铺空壳。第 3 期按「先有突变 API，再做 Prompt」补入口。

---

## 4. 统一能力规格

每个纳入本文的表面，第一期至少交付下表对应列。做不到的列必须在占位文案里拿掉。

| 表面 | Query | Create | Update 当前对象 | Operate | Clarify | 确认 |
|------|-------|--------|-----------------|---------|---------|------|
| Reminder | 已交付 | 已交付 | 已交付 | 已交付 | 已交付 | 提案卡 |
| Diagram | 解释当前图（第 2 期） | 按 Prompt 新建图 | 默认修改当前图 | 打开详情 / 切图仍用按钮 | 类型歧义时追问 | 覆盖当前图前确认；新建可直接出图，但必须能看出是新图 |
| Wireframe | 解释当前套装 / 屏（第 2 期） | 按 Prompt 生成多屏，而不是固定四屏 | 默认改当前 pack / 当前屏 | 冻结 / 交接继续按钮确认 | 缺屏幕清单时追问 | 改已有 pack 先提案 |
| Loop | Discuss 看得到回答 | 按目标生成可审阅草稿，而不是固定两节点敷衍了事 | 改选中节点 / 连线说明 | 运行仍走原确认 | 规则模式做不到就追问 | `pendingGraphEditOffer` |
| Function Map 节点 | 针对该节点回答 | 不在第一期用 Prompt 新建地图节点 | 第一期不改节点字段；代码修改走 Implement | 确认卡在地图上可完成 | 路由不清时追问 | 复用 Chat 确认 |
| Chat | 已交付 | 跨表面创建必须调用目标表面真实能力 | 改代码走 Diff | Apply / 审批 | 已有路由确认 | 原确认流 |
| Marketplace | 说明将匹配哪些能力 | 确认后创建 Agent | 不在本文改已有 Agent | 安装缺失能力仍走确认 | 匹配为空时说明 | 装配卡 |
| Agent Flow | 解释当前步骤（第 2 期） | 不在纠正框新建任务 | 纠正必须影响该 run | 暂停 / 重跑走原入口 | 无活动 run 时明确失败 | 危险重跑需确认 |
| 空间箭头 | Ask 回答截图问题 | Change 走现有 refinement | 不在第一期改标注几何 | 提交后进入原 Agent 流 | Prompt 为空拒绝 | 原 Chat / Diff 确认 |

---

## 5. 各表面详细缺口与做法

### 5.1 Diagram Graph

**目标**：有当前图时，用户说「把 401 分支改成刷新 token 后重试」，当前图被改；没有当前图时，用户描述一张图，Overlay 出现与描述相符的新图。

**做法**：

1. 已有 `currentArtifactId` 且用户没有说「新建 / 再画一张」时，发送默认带 `baseDiagramId`。保留「Refine current」芯片，但默认值改为修改当前图。
2. 「生成新图」做成显式动作，避免默认把旧图丢进历史里让用户自己找。
3. Chat 在 Overlay 已打开某张图时，同样传入当前图 id；`generate('chat', { prompt, preserveComposerDraft: true })`，不再 `setComposerDraft`。
4. 请求增加可选选中对象：第一期至少支持「当前图 + 用户点名的节点标题」；做得到再接点选 id。
5. 无模型 / mock：继续返回示例图，但 Overlay 与 Chat 都必须标明这是示例，不是按 Prompt 生成。
6. Refine 仍可产生新 artifact id，但舞台必须切到修改后的图，详情里能看出基于哪一张。

**金句**：

- 无当前图：「画一个 401 时 bearer token 刷新的时序图」→ 新图类型为 sequence，内容围绕 401 刷新。
- 有当前图：「把失败分支改成先刷新 token 再重试」→ 当前图被更新，而不是只在 rail 里多一张无关新图。
- 无模型：同一句 → 出现示例图，并看到「示例图 · 未接入实时模型」；Chat 不得只说已打开。

### 5.2 UI 线稿

**目标**：用户描述一个功能后，套装里的屏幕、角色、空态 / 错误态跟描述走；已有套装时，默认改当前套装或当前屏。

**做法**：

1. 替换 `defaultScreenPlans` 的「无视 Prompt、固定四屏」路径。第一期用确定性解析：从 Prompt 抽出屏幕名、角色（list/detail/settings/empty/error/loading）、关键区域。解析不出屏幕清单则追问。
2. `screenHints` 由解析器填入，不再只靠 UI 从不发送的可选字段。
3. 有模型时，LLM 只产出 pack Intent JSON，经现有 Zod 后再渲染 L1 HTML。LLM 失败回退到确定性解析；解析也失败则追问，不落一套假 pack。
4. 已有 `currentPack` 时，发送默认走更新：调用已有 `updateWireframePackDraft`，先出变更摘要，Accept 后写草稿。明确说「新建套装」才 `generate`。
5. 生成请求带上 `currentPackId`、`currentScreenId`。
6. 模板或低置信结果必须标明「草稿模板」，Chat 文案同步。
7. Gaps 的「Mark fixed」继续只改 gap 状态；用 Prompt 修 gap 是第 2 期，且必须改屏幕 HTML，不能只改 gap 字段。

**金句**：

- 「从 0 做团队协作看板，需要列表、详情、空态与错误态」→ 四屏可以出现，因为用户明确要了这四类，而不是因为模板碰巧如此。
- 「给设置页加角色选择，并补一个无权限空态」→ 出现设置屏和无权限空态，而不是又一套 List/Detail/Empty/Error。
- 已有套装时再说「详情页加上负责人字段」→ 当前详情屏更新，当前 pack id 保持。

文档回写：`UI-Wireframe-Pack-Dev-Plan.md` 的 DG-WF-2 旁注「落盘完成；Prompt 条件生成见本文 PSC-W」。

### 5.3 Loop Graph

**目标**：用户在 Draw 阶段用 Prompt 创建或修改当前 Loop；选中节点后，Prompt 改的是这个节点。

**做法**：

1. 规则模式 `editLoopGraphHeuristic` 增加 `selectedNodeId` / `selectedEdgeId` / `focus`。选中节点时，默认 patch 该节点标题、prompt、完成标准；选中连线时，只改 prompt / kind / branchKey。
2. 规则模式遇到无法可靠执行的句子，返回 clarify，不再追加一个以 Prompt 前 40 字为标题的 implement 节点。
3. 空图创建：规则模式可以继续给粗骨架，但确认卡必须写明「这是粗骨架，不是完整工作流」。Provider 模式才承诺按描述生成图。
4. Composer 活动区渲染 `authoringThread`，Discuss 的回答可见。
5. 澄清题回答后，Provider 路径再跑一轮模型；规则路径保持启发式，但必须把答案写回目标上下文。
6. `sendAuthoringTurn({ prompt?, mode? })`：显式 prompt 不覆盖 `composerDraft`；单次 mode 不改用户当前模式偏好。
7. 占位文案按当前引擎能力切换：规则模式只承诺规则模式做得到的事。
8. 安排 Provider 三轮 live 验收：空图创建、改选中节点、Accept 后画布一致。未跑之前，跟踪表保持 **live未验**。

**金句**：

- 选中节点，规则模式：「把完成标准改成测试通过」→ 该节点完成标准变化的提案，而不是末尾新节点。
- 规则模式说一句它做不到的拓扑：「删掉 A 到 B 的连线，改接到 C」→ 追问或明确失败。
- Discuss：「这个流程的完成条件是什么？」→ 活动区看得到回答。

### 5.4 Function Map 节点框

**目标（第一期）**：用户对着某个节点下指令，这一轮的回答、确认、Diff 能在地图上下文里做完；文案不再暗示节点字段已经被改掉。

**做法**：

1. 占位改为「向 Agent 询问或安排针对 {name} 的工作…」。状态「任务已发送」改为能区分「已回答 / 需要确认 / 正在改代码」。
2. 发送后若出现 `pendingRoutingConfirm`、带问题的 intent、Plan 卡或 Diff，节点旁或地图上必须能完成确认，或自动打开 Chat 并定位到该卡。禁止只收起输入框、让用户自己去找。
3. 继续 `preserveComposerDraft: true`，不覆盖右侧 Chat 草稿。
4. 第 3 期才评估节点重命名、计划、验收的 Prompt 突变；做之前地图 inspector 保持只读。

**金句**：

- 选中 Login 节点：「这个节点做什么？」→ 回答针对该节点；地图节点字段不变。
- 选中 Login 节点：「给登录加上失败提示」→ 进入 Implement 确认；用户能在当前上下文完成确认，不必先发现 Chat 被藏起来。

### 5.5 Chat 跨表面

**目标**：Chat 继续作为代码与对话入口；一旦把请求交给 Diagram / Wireframe / Function Map，结果声明必须诚实，且不踩各表面草稿。

**做法**：

1. 画图 / 线稿分支改为 `generate(source, { prompt, preserveComposerDraft: true })`。
2. 成功文案读取生成结果：live 图、示例图、线稿条件生成、线稿模板，四套句子分开。
3. Function Map 引导句保持「切到地图」；不在 Chat 里假装已经改了节点。
4. 不改 Agent / DeepTalk / Debug 模式。

### 5.6 Marketplace 装配

**目标**：用户描述一个专职 Agent 后，装配卡上的能力匹配说得清依据；确认流保持不变。

**做法**：

1. 保留同意外搜、装配卡、确认后创建。
2. 匹配结果增加 `reason`：名称命中 / 目录建议 / 模型排序。无命中时明确说没有匹配，不塞无关能力。
3. 有模型时，模型只重排已召回候选，不直接安装。
4. Catalog 页第一期不加第二个装配框。

### 5.7 空间箭头

**目标**：工作台画布和桌面 Overlay 走同一套提交；Prompt 继续发起该区域的 Agent 任务。

**做法**：

1. 抽出共享 submit helper，两处 UI 调用同一函数。
2. 删除或重新接上未引用的 `OverlayArrowPrompt.tsx`，避免第三套输入。
3. 第一期不把箭头 Prompt 做成「改截图像素」。

### 5.8 Agent Flow 纠正

**目标**：用户描述需要纠正的内容后，该 run 真正收到纠正；做不到时文案改口。

**做法**：

1. 先查现有 harness / orchestrator 是否已有 correction 入口。有则接上；没有则新增 `correctAgentRunStep`，把用户句子送回该 run，并按返回更新步骤。
2. Sample 模式只演示，不假装已纠正真实 run。
3. 若第 1 期接不上运行时，PSC-AF 只改文案为「记录一条备注」，并把「真正纠正」留到运行时入口就绪之后。不允许继续用「描述需要纠正的内容」承诺做不到的事。

### 5.9 第 3 期才补框的表面

每个表面开工前必须先有自己的读写 API。Prompt 只调用这些 API。

| 表面 | 第一期专用 Prompt 做什么 | 确认 |
|------|--------------------------|------|
| 团队看板 | 问当前卡片、改状态、写评论 | 改状态前确认 |
| Session Graph | 查找、总结当前会话；整理先预览 | 应用整理前确认 |
| GitHub Graph | 查询与定位 | 建分支 / PR / 删除 / 强推继续原表单确认 |
| Organization / Loop 运行详情 | 问部门与本次运行；改流程时说明改的是草稿还是运行 | 运行操作原确认 |
| 代码选区 / 终端 / 浏览器 | 把上下文注入 Chat；终端命令先展示 | 命令写入 PTY 前确认 |
| 空 Function Map | 项目级描述 → 扫描 / 生成地图 | 扫描沿用现有入口 |

协作聊天保持消息输入。若要「问这个讨论串」，加明确 Ask 芯片，不把发消息改成 Prompt 操作。

---

## 6. 架构

各表面保持自己的 store 与服务。本文新增的是收口纪律，以及少数共享拆分。

```text
表面 Composer
    │ 显式 prompt + 上下文快照
    ▼
表面 store.submit(...)
    │
    ▼
LocalApi / 表面 service
    │
    ├── query / clarify
    └── mutate → 该表面确认对象
                    │
                    ▼
            Accept 后写该表面真相源
```

| 层 | 职责 | 路径 |
|----|------|------|
| 线稿意图 | 从 Prompt 得到屏幕计划或更新 Op | `projectos/services/ui-wireframe-pack/prompt-*.ts`（新建） |
| 线稿生成 | 条件生成 pack；禁止再把 Prompt 只当标题 | `generate-pack.ts` |
| Diagram 生成 | 当前图 refine / 新建；回退标记 | `generate-diagram.ts`、`diagramGraphStore.ts` |
| Loop 规则编辑 | 消费选中对象；做不到就 clarify | `loop-graph-edit-service.ts` |
| Loop 提交 | 显式 prompt / mode | `loopGraphStore.ts` |
| 节点指令闭环 | 确认卡可见 | `mapNodeComposerStore.ts`、`FunctionMapNodeComposer.tsx` |
| Chat 诚实路由 | 显式 prompt、分结果文案 | `workbenchStore.ts` 仅画图 / 线稿分支 |
| Agent Flow 纠正 | 回灌 run 或改口 | `workbenchStore.injectFlowCorrection`、Agent Flow UI |
| 装配匹配说明 | reason 字段 | `workforce-agent-assemble.ts` |
| 空间提交 | 共享 helper | 新建 `spatialPinSubmit.ts`，两处 UI 调用 |

共享热点：

- `diagramGraphStore.ts`：PSC-0 拆完后冻结分流函数。
- `workbenchStore.ts`：只允许 PSC-C 改画图 / 线稿分支；PSC-AF 只改 `injectFlowCorrection`。两刀不得并行。
- `en.ts` / `zh.ts`：各 lane 只提交本表面 key 清单，由该波次的 i18n 收口人写入。
- `project-os-local-api.ts`：各 lane 只改自己的 API 方法；同一波次若两个 lane 都要改此文件，改为串行合入。

---

## 7. 里程碑

| ID | 内容 | 完成标准 |
|----|------|----------|
| **PSC-0** | 文档锁定；拆分 Diagram / Wireframe 提交函数；登记文件所有权；修正 Main Prompt 文档里过期的 Reminder 现状 | `generate()` 不再内联两套业务；线稿与 Diagram 可分文件继续改；邻接文档不再声称 Reminder 仍是关键词原型 |
| **PSC-W** | 线稿按 Prompt 生成 / 更新当前 pack | §5.2 金句通过；无模型时标明模板或追问 |
| **PSC-L** | Loop 规则模式消费选中对象；渲染 thread；显式提交；文案分引擎 | §5.3 金句通过；默认追加节点的回归测试失败即红 |
| **PSC-AF** | Agent Flow 纠正回灌，或文案改口 | 纠正句要么改变 run，要么 UI 不再承诺纠正 |
| **PSC-M** | Marketplace 匹配原因与空匹配 | 装配卡能看出为何选中这些能力 |
| **PSC-C** | Chat 显式提交 Diagram / Wireframe；成功文案区分回退；不覆盖表面草稿 | Chat 金句与 Overlay 金句一致 |
| **PSC-D** | Diagram 默认修改当前图；Chat 带当前图；无模型诚实 | §5.1 金句通过 |
| **PSC-F** | Function Map 节点框确认闭环 + 文案 | §5.4 金句通过 |
| **PSC-S** | 空间箭头提交收口 | 工作台与 Overlay 同一 helper；去掉死代码或接上 |
| **PSC-D2 / W2 / L2** | 第 2 期：Diagram 点选对象、线稿 Prompt 修 gap、Loop Provider live 三轮 | 各表面第 2 期金句；Loop 未 live 不升级验证层级 |
| **PSC-N** | 第 3 期缺框表面，按 §5.9 逐个做 | 每个表面单独验收，不捆绑发布 |
| **PSC-MP** | 主输入框 | 仅在目标表面第一期金句通过后，按 Main Prompt 计划做 MP-1 |

**建议实现序**：PSC-0 → 第 1 波并行（PSC-W / PSC-L / PSC-AF / PSC-M）→ PSC-C → 第 2 波并行（PSC-D / PSC-F / PSC-S）→ 第 2 期加深 → 第 3 期缺框 → PSC-MP。

PSC-C 必须等 PSC-W 的生成结果能区分「条件生成 / 模板」，否则 Chat 文案没有可靠字段可读。PSC-D 必须等 PSC-0 拆分完成。

---

## 8. 并行开发与防踩踏

实现阶段默认用多个 subagent 并行。并行的前提是文件所有权已经按波次切开。未列入本波次写作者的文件，subagent 只读。

### 8.1 角色

| 角色 | 职责 |
|------|------|
| 主会话 | 切波次、分配 lane、合并、跑该波次测试、更新本文勾选。不把两个会写同一热点的 lane 同时派出 |
| Lane subagent | 只改自己的允许文件；自带该表面测试；提交本表面 i18n key 清单，不直接改 `en.ts` / `zh.ts` |
| i18n 收口 | 每波次结束后，由主会话或单独一个 subagent 把各 lane 的 key 写入 `en.ts` / `zh.ts` |
| 热点收口 | `workbenchStore.ts`、`project-os-local-api.ts`、IPC / client transport 若该波次有改动，由一个收口人按 lane 提供的补丁说明合入 |

### 8.2 波次

```text
PSC-0  串行，1 个实现者
   │
   ▼
Wave 1 并行
   ├─ Lane W   线稿
   ├─ Lane L   Loop
   ├─ Lane AF  Agent Flow
   └─ Lane M   Marketplace
   │
   ▼
Wave 1 收口  串行：i18n + 必要的 LocalApi / IPC
   │
   ▼
PSC-C  串行：只改 Chat 跨表面分支
   │
   ▼
Wave 2 并行
   ├─ Lane D   Diagram
   ├─ Lane F   Function Map 节点框
   └─ Lane S   空间箭头
   │
   ▼
Wave 2 收口  串行：i18n + Chat 若还需读 Diagram 新字段
   │
   ▼
第 2 期 / 第 3 期按表面再拆 lane
   │
   ▼
PSC-MP  主输入框，串行
```

### 8.3 Lane 所有权

**PSC-0（串行）**

- 可写：`diagramGraphStore.ts` 的分流拆函数；`docs/features/Main-Prompt-Composer-Dev-Plan.md` 过期现状；本文状态。
- 不做：线稿解析、Diagram refine 默认值、Chat 文案。

**Wave 1 · Lane W 线稿**

- 可写：`projectos/services/ui-wireframe-pack/**`、`projectos/contracts/ui-wireframe-pack.ts`、`wireframePackStore.ts`、`WireframePackWorkspace.tsx`、`WireframeComposerSheets.tsx`、线稿测试。
- 只读：`DiagramGoalComposer.tsx`、`diagramGraphStore.ts`。若必须改 composer 占位，只提交 i18n key，不改组件结构。
- 禁止：`generate-diagram.ts`、`workbenchStore.ts`、`en.ts`、`zh.ts`、Reminder 目录。

**Wave 1 · Lane L Loop**

- 可写：`loop-graph-edit-service.ts`、`loop-goal-authoring-service.ts`、`loop-graph-service.ts` 中 authoring 段、`loopGraphStore.ts`、`LoopGoalComposer.tsx`、Loop 测试。
- 若需改 `project-os-local-api.ts` 的 `sendLoopAuthoringTurn`，只改该方法，并在收口时同步 IPC / client。
- 禁止：Diagram / Wireframe / Chat / Reminder 文件、`en.ts`、`zh.ts`。

**Wave 1 · Lane AF Agent Flow**

- 可写：`AgentFlowStepDetail.tsx`、`AgentFlowInspector.tsx`、`workbenchStore.ts` 里 **仅** `injectFlowCorrection` 及其直接调用的新 helper、相关测试。
- 禁止：`sendPrompt`、Diagram 分支、`en.ts`、`zh.ts`。
- 与 PSC-C 互斥：Wave 1 期间不得同时改 `workbenchStore.ts` 的其他函数。

**Wave 1 · Lane M Marketplace**

- 可写：`workforce-agent-assemble.ts`、`workforce-agent-draft.ts`、`MarketplaceComposeDock.tsx`、`MarketplaceOverlay.tsx` 装配卡展示、装配测试。
- 禁止：Loop / Diagram / Chat 文件、`en.ts`、`zh.ts`。

**PSC-C（串行）**

- 可写：`workbenchStore.ts` 画图 / 线稿分支、对应测试。
- 依赖：PSC-0、PSC-W 已能返回可区分的生成结果。
- 禁止：重写 `sendPrompt` 的 Agent / Plan / Debug 主路径。

**Wave 2 · Lane D Diagram**

- 可写：`generate-diagram.ts`、`diagram-graph/**`、`diagramGraphStore.ts` 中 Diagram 生成段、`DiagramGoalComposer.tsx`、`DiagramStagePager.tsx`、Diagram 测试。
- 禁止：`ui-wireframe-pack/**`、`wireframePackStore.ts`、`workbenchStore.ts`、`en.ts`、`zh.ts`。
- Chat 若需改口，把字段名交给 PSC-C 的后续补丁，不自己改 `workbenchStore.ts`。

**Wave 2 · Lane F Function Map**

- 可写：`FunctionMapNodeComposer.tsx`、`mapNodeComposerStore.ts`、节点框测试。
- 若确认卡必须复用 Chat 卡片，只新增地图侧宿主，不改 `ChatPanel.tsx` 的主提交流。
- 禁止：`workbenchStore.ts`、`en.ts`、`zh.ts`。

**Wave 2 · Lane S 空间箭头**

- 可写：`SpatialCaptureCanvas.tsx` 提交段、`OverlayApp.tsx` 提交段、新建共享 helper、`OverlayArrowPrompt.tsx`。
- 禁止：Chat store、Diagram、Loop、`en.ts`、`zh.ts`。

### 8.4 明确禁止的并行组合

| 组合 | 原因 |
|------|------|
| Lane W 与 Lane D 同时改 `diagramGraphStore.ts` 或 `DiagramGoalComposer.tsx` | 同一 composer、同一 generate 分流 |
| Lane AF 与 PSC-C 同时改 `workbenchStore.ts` | 同一巨型 store，冲突难解 |
| 任何两个 lane 同时改 `en.ts` / `zh.ts` | 文案文件必冲突 |
| 任何 lane 与 Reminder 回归同时改 `reminder-graph/**` | Reminder 已收口，只允许主会话跑回归 |
| PSC-MP 与任一表面 lane 并行 | 主输入框依赖各表面显式提交函数稳定 |
| 第 3 期多个缺框表面同时改 `workbenchStore.sendPrompt` | 上下文注入必须先有单一 helper，再并行接表面 |

### 8.5 每个 subagent 的交付格式

每个 lane 结束时必须交回：

1. 改动文件列表，确认没有越出所有权。
2. 本表面金句：通过 / 失败 / 未测。
3. 新增 i18n key 中英对照。
4. 若需要改热点文件，给出精确函数名和补丁说明，不直接改。
5. 验证层级：只报自己真正跑过的那一级。

主会话合并后重跑：该波次全部金句 + Reminder 回归 + typecheck。未通过不得进入下一波。

### 8.6 建议的 subagent 数量

| 阶段 | 并行数 | 说明 |
|------|--------|------|
| PSC-0 | 1 | 拆分和文档，避免多人改 store |
| Wave 1 | 4 | W / L / AF / M，文件不相交 |
| Wave 1 收口 | 1 | i18n 与热点合入 |
| PSC-C | 1 | Chat 分支 |
| Wave 2 | 3 | D / F / S |
| Wave 2 收口 | 1 | i18n；必要时补 Chat 文案字段 |
| 第 2 期 | 最多 3 | 仍按表面拆，不碰主输入框 |
| 第 3 期 | 每次 1–2 个表面 | 先做共享 Chat 上下文 helper，再并行表面 UI |
| PSC-MP | 1 | 主输入框单独做 |

不要为了并行把 PSC-C、i18n、主输入框拆给多个 subagent。

---

## 9. 测试计划

### 9.1 每表面金句

金句在对应表面执行。写操作先看到确认，Dismiss 后目标内容与提交前一致。无模型路径单独跑。

**Reminder 回归（只跑，不改）**

- 「提醒我明天下午 3 点检查登录流程」仍提案 reminder。
- 「添加 14:00–18:00 工作时段」仍提案 session。

**Diagram**

- 见 §5.1。

**Wireframe**

- 见 §5.2。
- 负例：「画一张登录流程图」不得走进线稿 pack。

**Loop**

- 见 §5.3。
- 负例：规则模式不得再把任意句子追加成新节点。

**Function Map**

- 见 §5.4。

**Chat**

- 从 Chat 生成示例图或模板线稿时，成功句必须带上与 Overlay 相同的回退说明。
- Chat 代提交后，Diagram / Wireframe 原草稿仍在。

**Marketplace**

- 「装配一个会做支付对账的专职 Agent」→ 卡片列出匹配能力及原因；确认前不创建。
- 库存为空 → 明确无匹配，不创建空壳 Agent，除非用户确认仍要创建。

**Agent Flow**

- 有活动 run 时提交纠正 → run 收到该句，或 UI 已改口为备注。
- Sample 模式不改真实 run。

### 9.2 单测

- 线稿：屏幕解析、追问、更新当前 pack、模板标记。
- Diagram：默认 `baseDiagramId`、显式新建、无模型 `isFallbackMock`。
- Loop：选中节点 patch、无法执行则 clarify、显式 prompt 不覆盖草稿。
- 节点框：出现确认时地图可继续，或 Chat 被打开。
- Chat：不再 `setComposerDraft(visiblePrompt)`。
- 装配：reason 字段。
- Agent Flow：纠正回灌或文案。

启发式金句必须在无 LLM 下稳定。LLM 测试用 loopback / fixture，不打真实付费接口。Provider live 只在人工观察后记录。

### 9.3 工作台交互

在本地 Electron 中走完各表面金句。主会话负责点选，不把「代码已写」当成 e2e。

### 9.4 验证层级

| 层级 | 宣称条件 |
|------|----------|
| `contract-tested` | 该切片单测通过 |
| `local-e2e-verified` | 开发机按金句点过 |
| `live-verified` | 真实模型观察过。Loop Provider、Diagram live、线稿 LLM 未观察前不写这一级 |

---

## 10. 验收清单

第 1 期收口时勾选。未勾选不得把本文改成 Implemented。

- [x] 1. Reminder 回归金句仍通过。
- [x] 2. 线稿「设置页 + 无权限空态」不再生成固定四屏模板。
- [x] 3. 已有线稿套装时，修改当前屏不会换成新 pack id。
- [x] 4. Diagram 有当前图时，默认修改当前图。
- [x] 5. 无模型生成 Diagram 时，Overlay 与 Chat 都声明示例图。
- [x] 6. Loop 规则模式选中节点后，Prompt 改该节点或追问，不追加无关节点。
- [x] 7. Loop Discuss 的回答在 Composer 里看得到。
- [x] 8. Function Map 节点指令若需确认，用户能在当前上下文完成，或 Chat 被打开并定位。
- [x] 9. Chat 代提交不覆盖 Diagram / Wireframe 草稿。
- [x] 10. Marketplace 确认前不创建 Agent；匹配原因可见。
- [x] 11. Agent Flow 纠正要么作用于 run，要么文案已改口。
- [x] 12. 空间箭头两处提交走同一 helper。
- [x] 13. 各表面占位文案与已交付能力一致。
- [x] 14. 主输入框仍未把未达标表面说成已经可直接提交。
- [x] 15. 中英文案齐全；无新增玻璃效果。

---

## 11. 风险

| 风险 | 缓解 |
|------|------|
| 并行 subagent 同时改 store / i18n | §8 所有权；热点文件单写作者 |
| 线稿 LLM 不稳定 | 启发式先闭环；LLM 只产 JSON |
| Diagram 默认改当前图，用户其实想新建 | 识别「新建 / 再画一张」；保留显式新建动作 |
| Loop 规则模式能力仍窄 | 文案按引擎切换；做不到就追问 |
| 把 Chat 确认卡搬到地图时改坏 Chat | 节点框只做宿主，不改 Chat 主路径 |
| Agent Flow 运行时没有纠正入口 | 先改口，再补入口，禁止假纠正 |
| 过早做主输入框 | D18；未达标表面只跳转填入 |
| 文档再次超前 | 占位修改绑在对应金句通过之后 |
| 与 Reminder 已交付行为回归冲突 | 每波次收口重跑 Reminder 金句 |

---

## 12. 建议文件

```text
docs/features/Prompt-Surfaces-Authoring-Closure-Dev-Plan.md   本文
projectos/services/ui-wireframe-pack/prompt-intent.ts         新建
projectos/services/ui-wireframe-pack/prompt-mutate.ts         新建
projectos/services/ui-wireframe-pack/generate-pack.ts
projectos/services/diagram-graph/generate-diagram.ts
projectos/services/loop-graph-edit-service.ts
projectos/services/workforce-agent-assemble.ts
projectos/workbench/src/state/diagramGraphStore.ts
projectos/workbench/src/state/wireframePackStore.ts
projectos/workbench/src/state/loopGraphStore.ts
projectos/workbench/src/state/mapNodeComposerStore.ts
projectos/workbench/src/state/workbenchStore.ts               仅热点收口人
projectos/workbench/src/components/DiagramGraph/DiagramGoalComposer.tsx
projectos/workbench/src/components/LoopGraph/LoopGoalComposer.tsx
projectos/workbench/src/components/FunctionMap/FunctionMapNodeComposer.tsx
projectos/workbench/src/components/AgentFlow/
projectos/workbench/src/components/SpatialCaptures/SpatialCaptureCanvas.tsx
projectos/workbench/src/overlay/OverlayApp.tsx
```

实现时同步：

- `project-os-local-api.ts` 仅改被点名的方法
- IPC / client transport / `ipcArgumentValidation`
- `en.ts` / `zh.ts` 仅 i18n 收口人
- 邻接计划中的过期现状句
- Reminder 目录默认不改

---

## 13. 实施顺序建议

先做 PSC-0，把 Diagram 与线稿的提交函数拆开，并改掉邻接文档里过期的 Reminder 描述。然后 Wave 1 四个 lane 并行：线稿、Loop、Agent Flow、Marketplace。收口后再做 Chat 诚实路由。Wave 2 再并行 Diagram、Function Map 节点框、空间箭头。各表面第一期金句通过后，才做第 2 期加深和第 3 期缺框表面。主输入框放在最后，并且只调用已经验收的显式提交函数。

用户确认本文之前，不开始实现。确认后按波次开工，每一波结束先合并和回归，再开下一波。
