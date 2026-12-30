# Main Prompt Composer Dev Plan

**状态**：MP-1 至 MP-6 Implemented（2026-12-29）— 全局呼出、跨功能路由、确认后跳转、Reminder 确认后提交、未达标表面跳转填入、返回条、桌面快捷键转发已落地。验证层级：`contract-tested`，以及 mock workbench `http://localhost:5174/` 上的 `local-e2e-verified`。未宣称 `live-verified`。本文仍是主 Prompt 输入框的权威开发计划。  
**分期**：MP-1 交付全局壳。MP-2 起交付跨功能 Semantic Routing。Reminder 的自然语言创建 / 查询能力见 [`Reminder-Graph-Prompt-Authoring-Dev-Plan.md`](./Reminder-Graph-Prompt-Authoring-Dev-Plan.md)。线稿 / Loop 等表面在 [`Prompt-Surfaces-Authoring-Closure-Dev-Plan.md`](./Prompt-Surfaces-Authoring-Closure-Dev-Plan.md) 金句通过前，跨功能只跳转并填入。  
**产品名**：Main Prompt Composer（UI 文案：主输入框 / Main prompt）  
**一句话**：全工作台可随时呼出的居中偏下悬浮 Prompt。默认行为等于当前界面自己的输入框；发送时按内容做跨功能 Semantic Routing，必要时跳转并用目标功能完成需求。  
**范围**：Workbench 全部中心 Tab、Graph 浮窗、侧栏、底栏、欢迎页，以及可呼出时机。桌面独立窗口（Product Lab 右侧面板、Spatial Pin 截图浮层）另列 P2。  
**权威邻居**：

| 文档 | 关系 |
|------|------|
| [`Chat-Modes-Consolidation-Dev-Plan.md`](./Chat-Modes-Consolidation-Dev-Plan.md) | 已有 `routeTurn` 只负责 Chat 会话内的 Answer / Plan / Implement / Debug。本计划新增**跨功能路由**，不改写 Chat 模式模型 |
| [`Diagram-Graph-Dev-Plan.md`](./Diagram-Graph-Dev-Plan.md) | Diagram 固定输入框、`generate()`、overlay 互斥样板 |
| [`Reminder-Graph-Dev-Plan.md`](./Reminder-Graph-Dev-Plan.md) | Reminder 固定输入框外壳与确认流 |
| [`Reminder-Graph-Prompt-Authoring-Dev-Plan.md`](./Reminder-Graph-Prompt-Authoring-Dev-Plan.md) | 自然语言创建 / 查询 / 修改提醒的权威计划，2026-12-29 已 Implemented。本计划只规定跳转、填入和补齐后的提交；`sendAuthoringTurn({ prompt, refs? })` 已可调用 |
| [`Prompt-Surfaces-Authoring-Closure-Dev-Plan.md`](./Prompt-Surfaces-Authoring-Closure-Dev-Plan.md) | 其余固定 Prompt 输入框的能力收口。某表面金句未通过前，本计划对该表面只跳转并填入 |
| [`UI-Wireframe-Pack-Dev-Plan.md`](./UI-Wireframe-Pack-Dev-Plan.md) | 线框生成、冻结、交接实现走现有 Wireframe 流程 |
| Function Map 节点输入框 `FunctionMapNodeComposer` | 主输入框的视觉与键盘参考 |
| ⌘K Command Palette | 继续负责搜文件和执行命令；主输入框负责用自然语言发起任务 |
| Pure Voice | 继续负责语音助手；主输入框内的麦克风只做语音转写 |

---

## 0. 核心诉求

| # | 诉求 | 本计划对应 |
|---|------|------------|
| 1 | 现有各位置的 Prompt 输入框位置固定，缺少随时能呼出的主输入框 | 全局悬浮 `MainPromptComposer`，默认隐藏 |
| 2 | 呼出后位于整个界面 layout 的居中偏下 | 相对窗口水平居中，垂直约 65% 高度处 |
| 3 | UI 参考 Function Map 节点旁的输入框 | 不透明浮层、8px 圆角、输入区 + 底栏、附件 / 语音 / 发送 |
| 4 | 不同 Tab 或 Graph 浮窗中，默认效果不同 | Surface Registry：当前界面决定默认功能、提示词和底栏控件 |
| 5 | 用户可用快捷键呼出；长按空格最舒适 | 长按空格为默认呼出；另备可自定义组合键、顶栏按钮和命令面板入口 |
| 6 | 在某功能里呼出，默认应对应这个功能的 Prompt | 呼出时拍上下文快照；发送时默认投递给该功能 |
| 7 | 还要加 Semantic Routing：按输入内容引导或跳转 | 第二期实现。先提示目标功能，用户确认后再跳转；目标能处理时确认后直接提交 |
| 8 | 可用范围覆盖整个项目的所有界面 | 每个可见界面注册为来源；有能力的界面同时注册为目标功能 |

最终产品示例：用户在 Diagram Graph 里输入「提醒我明天下午 3 点检查这张登录流程图」，系统提示将转到 Reminder Graph；用户确认后跳转。Reminder 能力补齐之前，只把原文填进 Reminder 输入框，并说明需要用户自己发送或手动创建。能力补齐之后，确认后才提交给 Reminder。第一期不做这一步跳转。

---

## 1. 锁定决策

| # | 议题 | 锁定 |
|---|------|------|
| D1 | 产品边界 | 主输入框是**全局任务入口**。固定输入框保留，方便原地连续编辑。⌘K 继续管命令与文件。 |
| D2 | 覆盖方式 | 第一期起，所有界面都能呼出。每个界面先有默认上下文和通用回退；专用动作按后续里程碑补齐。第一期不做跨功能跳转。 |
| D3 | 呼出 | 默认长按空格约 **400ms**（设置可在 250–800ms 间调整）。松开后输入框保持打开。 |
| D4 | 备用快捷键 | 默认 **⌘J / Ctrl+J**。实现时核对现有菜单与快捷键目录；若冲突则改到未占用组合，并写入快捷键目录。该快捷键在编辑器、终端、内嵌浏览器中都可用，且只作用于当前 Project OS 窗口。 |
| D5 | 位置与形态 | 窗口水平居中、垂直约 65%；宽约 600px，窄窗口左右各留至少 16px。视觉对齐 `FunctionMapNodeComposer`：`--tech-float-surface` / `--tech-float-shadow`，focus 用 `--tech-float-shadow-focus`。禁止玻璃模糊。 |
| D6 | 展开 | 主输入框的下边缘保持不动。多行、附件、路由建议向上展开。文本区最高约 168–200px，超出内部滚动。 |
| D7 | 遮罩 | 不做强遮罩。用户仍能看到当前图表或代码。主输入框 z-index 高于 Graph 浮窗（浮窗约 12），低于或并列命令面板需在实现时实测，保证主输入框可点。 |
| D8 | 上下文优先级 | 阻塞式模态弹窗 → 用户最近操作的可见区域 → 当前可见 Graph 浮窗 → 当前中心 Tab → 通用聊天。鼠标悬停不改变上下文。隐藏且仍挂载的 Organization / Sessions 槽不参与判断。 |
| D9 | 快照 | 呼出时冻结 `projectId`、来源界面、选中对象、模式、焦点元素。之后后台状态变化不改写这次输入的归属。 |
| D10 | 两层路由 | 第一层：交给哪个功能。第二层：该功能内部怎么做。Chat 继续走现有 `routeWorkbenchTurn` / `routeTurn`。 |
| D11 | 当前功能默认倾向 | 一句话在当前功能里也能合理解释时，留在当前功能。关键词命中其他功能名称，但用户意图仍属于当前功能时，不跳转。 |
| D12 | 跳转时机 | 跨功能路由从第二期开始。输入过程中只做本地提示，页面不动。按下 Enter 后做最终判断，并先显示「将转到某功能」。用户再确认一次后才跳转。第一期发送只投递给当前功能。 |
| D13 | 置信度 | 高：显示目标功能，等待用户确认。中低：输入框上方列出 2–3 个候选，用户选择后再确认跳转。用户手动锁定目标时，以锁定为准，仍需确认才离开当前功能。 |
| D14 | 危险操作 | 删除、强制推送、创建远程分支 / PR、发送协作消息、执行终端命令、安装扩展、应用 Diff，继续走目标功能现有确认。主输入框不新增静默写权限。 |
| D15 | 草稿隔离 | 主输入框使用独立草稿。提交时直接传内容，目标功能原有 `composerDraft` 保持不变。 |
| D16 | Reminder 能力 | 自然语言创建 / 查询提醒已由 [`Reminder-Graph-Prompt-Authoring-Dev-Plan.md`](./Reminder-Graph-Prompt-Authoring-Dev-Plan.md) 落地。第二期确认跳转后直接提交给 Reminder；写操作仍走 Reminder 确认卡。不得把「已打开」写成已经创建了提醒。其他尚未达标的表面，仍只跳转并填入，见 [`Prompt-Surfaces-Authoring-Closure-Dev-Plan.md`](./Prompt-Surfaces-Authoring-Closure-Dev-Plan.md)。 |
| D17 | 单实例 | 同一窗口同一时刻只有一个主输入框。命令面板与语音助手打开时，同一时间只保留一个主要输入浮层。 |
| D18 | Esc | 捕获阶段消费。顺序：下拉菜单 → 取消语音 → 关闭主输入框并保存草稿。一次 Esc 不得连带关闭底下的 Graph 浮窗。 |
| D19 | 键盘 | Enter 发送；Shift+Enter 或 ⌘/Ctrl+Enter 换行；IME 组词期间 Enter 不发送。与 `composerKeyboard.ts` 一致。 |
| D20 | 文案与密钥 | 用户可见文案走 i18n。API Key、Token 不进路由提示词、日志、草稿文件或 GitHub。 |
| D21 | 演示模式 | Sample / demo 界面沿用该模式限制，并明确提示。主输入框不得在演示模式里假装调用真实后端。 |
| D22 | 未打开项目 | 欢迎页只提供打开项目、打开示例、克隆等启动操作。依赖项目数据的请求提示先打开项目。 |
| D23 | 第一期范围 | 第一期只交付 MP-1：全界面可呼出、长按空格、⌘J、默认对应当前功能、草稿、Esc。路由、返回条、专用动作放到后续期。 |
| D24 | 固定输入框 | 主输入框与各功能原有固定输入框同时保留。固定输入框继续负责原地编辑；主输入框负责随时呼出。 |
| D25 | Chat 作为界面 | 右侧 AI Chat 也是来源界面。在 Chat 中呼出时，默认继续当前会话；右侧草稿保持不变。 |
| D26 | 设置与弹窗 | 审批、删除确认这类必须先处理的弹窗阻止呼出。设置面板打开时可以呼出主输入框。 |
| D27 | 结果位置 | 第二期起：简短查询可以留在主输入框上方展示；生成或修改内容时跳到目标功能查看结果。 |
| D28 | 确认后提交 | 第二期中，目标功能已经能处理该请求时：用户确认后跳转，并直接提交给目标功能。危险操作仍走目标功能原有确认。目标功能还不能处理时，按 D16 只跳转并填入。 |

---

## 2. 非目标（本计划第一期）

| 项 | 原因 |
|----|------|
| 替换各 Graph 底部 / 节点旁的固定输入框 | 固定输入框仍是原地编辑的主路径 |
| 用主输入框替代 ⌘K 或语音助手 | 三者分工不同 |
| 多意图任务的自动串行执行 | 放到更后面：先显示拆分步骤，由用户确认后逐步执行。路由上线前，这类句子仍按当前功能发送 |
| 跨项目、跨窗口的统一会话 | 单窗口、单工作区 |
| 静默执行 git 写操作、发消息、跑命令 | 见 D14 |
| 把 Product Lab 桌面面板和 Spatial Pin 浮层做成与主窗口完全相同的路由宿主 | P2 单独接入，默认只在该窗口内呼出，并标明所属项目 |
| 重做 Reminder Graph，或在本计划内补齐自然语言创建 / 查询提醒 | Reminder 能力见 Prompt Authoring 计划。本计划在能力到位前只负责跳转和填入 |
| 第一期实现跨功能 Semantic Routing | 第一期只做 MP-1；路由放到第二期 |
| Boot 时自动打开主输入框 | 与其他 Graph 一样，按用户呼出出现 |

---

## 3. 现状与缺口

### 3.1 已有、可复用

| 能力 | 位置 |
|------|------|
| 节点悬浮输入框 | `projectos/workbench/src/components/FunctionMap/FunctionMapNodeComposer.tsx` 与 `.module.css` |
| 节点提交 | `projectos/workbench/src/state/mapNodeComposerStore.ts` → `sendPrompt(..., { revealChat: false, preserveComposerDraft: true })` |
| Diagram / Wireframe 输入与生成 | `DiagramGoalComposer.tsx`、`diagramGraphStore.generate()` |
| Reminder 输入 | `ReminderGoalComposer.tsx`、`reminderGraphStore.sendAuthoringTurn()` |
| Loop 输入 | `LoopGoalComposer.tsx`，模式 `ask \| edit \| create_agent` |
| Chat 输入 | `PromptComposer.tsx` + `sendPrompt` |
| Marketplace 装配输入 | `MarketplaceComposeDock.tsx` |
| 共享键盘 | `composer/composerKeyboard.ts` |
| Graph 浮窗互斥 | `chatSessionStore.canvasOverlay` |
| 浮层栈 | `components/overlays/overlayStack.ts` |
| Chat 内语义路由 | `projectos/services/semantic-routing/` |
| 图意图启发式 | `looksLikeDiagramRequest`、`looksLikeFunctionMapRequest` |
| 壳挂载点 | `AppShell` 已挂 `CommandPalette`、`VoiceAssistantHost` |

### 3.2 必须正视的缺口

1. **没有全局主输入框。** 各功能输入框位置固定，彼此草稿和提交逻辑分散。
2. **现有 Semantic Routing 不跨功能。** `routeTurn` 的 specialty 只有 `function_map`、`wireframe`、`diagram`，且服务 Chat 会话。
3. **Reminder 能力已补齐，其余表面未齐。** 日程 Prompt 见 [`Reminder-Graph-Prompt-Authoring-Dev-Plan.md`](./Reminder-Graph-Prompt-Authoring-Dev-Plan.md)。线稿、Loop、Diagram 默认改当前对象等缺口见 [`Prompt-Surfaces-Authoring-Closure-Dev-Plan.md`](./Prompt-Surfaces-Authoring-Closure-Dev-Plan.md)。那些表面金句通过前，主输入框只跳转并填入。
4. **部分提交函数仍绑定 store 草稿。** `reminderGraphStore.sendAuthoringTurn({ prompt })` 与 `diagramGraphStore.generate(source, { prompt })` 已能显式提交。`loopGraphStore.sendAuthoringTurn()` 仍只读自己的 `composerDraft`。主输入框不得调用仍绑定草稿的方法。
5. **Reminder 模式写在文档上。** `setComposerMode` 会改 `document.composerMode`。跨功能提交应为单次请求指定模式，不改用户原来的模式偏好。
6. **空格键已被占用。** React Flow 默认 `panActivationKeyCode = 'Space'`。Spatial Captures 文案写明「H / 空格平移」。空格还用于输入、IME 选词、按钮激活、页面滚动。
7. **Esc 会穿透。** Diagram、Reminder 等浮窗在 `window` 上监听 Escape 并关闭自己，未走 `overlayStack`。主输入框必须在捕获阶段拦截。
8. **浏览器 `webview` 不把键盘事件交给外层页面。** 备用快捷键由 Electron `before-input-event` 转发；自定义组合键也会同步到桌面主进程。
9. **语音快捷键默认是 `Control+Shift+Space`。** 主输入框的长按空格不得抢走这个组合，也不得抢走输入框内已有的 `⌘⇧Space` 麦克风切换。

---

## 4. 体验规格

### 4.1 呼出与关闭

| 场景 | 行为 |
|------|------|
| 画布或普通页面，按住空格达到阈值，期间未拖动、未与其他键组合 | 呼出主输入框并聚焦。屏蔽本次 Space 的按键自动重复，直到松开，避免新输入框被写入一串空格 |
| 短按空格 | 保留原行为 |
| 按住空格并拖动画布 | 优先平移，取消本次呼出 |
| 输入框刚弹出、空格仍按着、用户尚未输入，此时开始拖动画布 | 收起输入框并进入平移 |
| `input` / `textarea` / `select` / contentEditable / Monaco / xterm / IME 组词 | 空格就是空格 |
| 焦点在按钮、复选框、菜单、文件树行 | 保留该控件的空格操作 |
| 内嵌网页或 iframe 获得焦点 | 网页保留空格；备用组合键由桌面端转发 |
| 主输入框已打开 | 空格是普通空格 |
| ⌘J / Ctrl+J，或顶栏按钮，或命令面板「呼出主输入框」 | 打开或把焦点送回已打开的主输入框 |
| Esc / 点击输入框外 | 按 D18 / 点击外部收起，保存草稿，焦点还给呼出前的元素 |
| 阻塞式审批或删除确认弹窗打开 | 不呼出。用户处理完弹窗后再呼出 |
| 设置面板打开 | 可以呼出。默认带上当前设置分组，投递给通用聊天 |
| 命令面板已打开 | 打开主输入框时关闭命令面板 |
| 语音助手正在录音 | 保留语音助手，或由用户主动切换；不叠两个主输入浮层 |

长按检测只在主窗口渲染进程生效。`event.repeat`、修饰键、以及 `Control+Shift+Space` 等组合一律不进入长按计时。

### 4.2 布局

```text
┌──────────────────────────────────────────────┐
│ [Diagram Graph ▾]  [当前图表：登录流程 ×]  自动 │
│                                              │
│ 明天下午 3 点提醒我检查这张登录流程图          │
│                                              │
│ 将转到 Reminder Graph · 创建提醒              │
│                                              │
│ [修改当前图表]                 [语音] [发送]   │
└──────────────────────────────────────────────┘
```

- 顶部：当前功能下拉、子视图、可移除的选中对象、路由模式（自动 / 已锁定）。
- 中部：多行输入。占位提示随功能变化。空状态可附 2–3 个短示例。
- 路由提示行：第二期才出现。本地预览，例如「将转到 Reminder Graph」。此时不跳转。用户确认后才离开当前功能。第一期不显示跨功能提示。
- 底部：随当前功能切换的模式控件，以及附件、语音、发送 / 停止。
- 动画：150–200ms 淡入并轻微上移；`prefers-reduced-motion` 时只保留不透明度变化。
- 固定输入框保持可见、可继续原地编辑。主输入框关闭后，用户可以回到原来的固定输入框。两者草稿互不影响。

### 4.3 发送后的反馈

| 结果 | 反馈 |
|------|------|
| 留在当前功能 | 输入框可收起；结果出现在当前功能原有位置（图、时间线、聊天等） |
| 跨功能，等待确认 | 第二期：发送后先显示目标功能，用户确认前不跳转、不提交 |
| 跨功能跳转 | 用户确认后打开目标界面，显示「来自 Diagram Graph · 返回」。返回只恢复来源页面、选中项和视图位置。任务本身的撤销走目标功能 |
| 目标功能尚不能处理 | 确认后跳转，把原文填进目标输入框，并说明需要用户自己发送或手动完成。Reminder 在独立能力计划落地前走这条 |
| 简短查询 | 可在输入框上方直接展示摘要，并提供「前往查看」 |
| 生成或修改内容 | 跳到目标功能查看结果 |
| 需要确认 | 跳到目标界面，展示该功能原有确认卡，主输入框不代替确认 |
| 失败 | 显示原因，恢复可编辑内容。重试前确认上一次是否已被接收 |
| 目标忙碌 | 保留输入，提示等待、查看当前任务，或改选其他功能 |
| 用户已离开目标页，任务完成 | 通知告知结果，保持用户当前页面 |

---

## 5. 全界面目录

每个界面都是**来源**。有可执行能力的界面同时是**目标**。第一期即使专用动作未接完，也必须能呼出，并带着该界面上下文走通用聊天或该界面已有输入框。下表「典型跨功能」从第二期开始生效，而且都要先确认再跳转。

上下文解析：最近一次 `pointerdown` / `focusin` 所在的已注册可见区域优先。实现上用 `data-prompt-surface` 标记区域，挂载时注册，隐藏或卸载时注销。

### 5.1 项目结构与设计

| 界面 | 默认上下文 | 默认投递 | 典型跨功能 |
|------|------------|----------|------------|
| Function Map，未选节点 | 整个项目 | Chat，`hasSelectedNode: false` | 「画出架构图」→ Diagram |
| Function Map，单节点 / 多节点 | 节点名；多选显示数量 | 单节点复用 `mapNodeComposerStore.send`；多节点把节点列表作为 Chat 上下文 | 「明天提醒我检查这个模块」→ Reminder，关联节点 |
| Function Map Story | 当前 Epic / 功能 / 步骤 | Chat + Story 焦点；尊重 `locked` | 「给这一步补线框」→ Wireframe |
| Function Map 空地图 | 尚未生成 | 提供扫描地图；项目级描述走 Chat | — |
| Diagram Graph | 当前图表、`typeHint`、`refineMode`、`surfaceMode` | 复用 Diagram 生成 / 修改当前图 | 「提醒我检查这张图」→ Reminder |
| Wireframe Pack | 当前线框包 / 页面 | 复用 Wireframe 生成；实现交接走现有 `handOffImplementToAgent` | 「按线框实现」→ Chat 修改流程 |

### 5.2 规划、提醒与自动化

| 界面 | 默认上下文 | 默认投递 | 典型跨功能 |
|------|------------|----------|------------|
| Reminder 时间线 | 选中日期、选中提醒 | 询问或创建 / 修改提醒 | 「把这个提醒关联的问题修一下」→ 节点或代码 |
| Reminder 团队看板 | 选中卡片 | 询问卡片、改状态、评论 | 批量移动先展示影响范围 |
| Reminder 通知 | 选中通知 | 解释、筛选、打开关联任务 | — |
| 协作聊天 | 当前讨论串、收件人 | 默认询问 AI；明确要发消息时生成草稿并显示收件人，确认后发送 | — |
| Organization 总览 | 部门 / 工作组 | 查询组织与 Loop；新建 Loop 草稿 | 「给这个部门建一个发布流程」→ Loops |
| Loops | 当前 Loop；选中节点或连线 | 复用 `sendLoopAuthoringTurn`，带 focus | 启动运行需单独确认 |
| Loops 运行详情 | 当前运行 | 查询状态与失败原因；改流程定义时说明改的是草稿还是运行 | — |
| Agent 人才库 | 选中 Agent | 查看或起草职责、Skills、MCP、约束 | — |

Loop 正在等待澄清问题时，主输入框显示「正在回答：…」。用户可直接回答，也可移除该标签后发起新任务。

### 5.3 会话与 Agent

| 界面 | 默认上下文 | 默认投递 |
|------|------------|----------|
| 右侧 AI Chat | 当前会话、模式、模型 | `sendPrompt`；不改写右侧输入框草稿 |
| Chat 等待计划确认或澄清 | 「回复待确认计划」 | 默认作为对当前问题的回答；移除标签后可发新任务 |
| Session Graph 总览 | 当前层级 | 查找、总结、整理建议；应用整理前先预览 |
| Session Graph 选中会话 | 所选会话，即使右侧 Chat 开着别的会话 | 继续该会话，或创建分支 |
| 聊天历史抽屉 | 选中历史会话 | 打开或继续 |
| Agent Flow | 运行 / 步骤 | 解释当前步骤；指出错误时走现有纠正入口 |
| Agent Pool | 选中 Agent / 任务 | 查询进度、决策、阻塞 |

### 5.4 代码、文件与版本

| 界面 | 默认上下文 | 默认投递 |
|------|------------|----------|
| 代码编辑器 | 当前文件；有选区时保存路径、起止行、选中文本和文件版本 | Chat，Ask / Plan / 修改。分屏取最近操作的窗格 |
| 代码，未打开文件 | 整个项目 | 查找文件或项目问答 |
| Diff / 待处理变更 | 当前文件或全部变更 | 解释或生成新的修改提案。应用、撤销需确认 |
| 语义文件树 / 目录树 | 文件或目录 | 解释职责、定位所属功能 |
| 大纲 / 时间线 | 符号或事件 | 围绕该对象提问 |
| GitHub 分支 / 功能 / 历史 | 分支、功能、提交或 PR | 查询与定位。创建分支、切换、建 PR、删除、强制推送必须确认 |

编辑器和终端内，长按空格继续输入字符，呼出依赖备用快捷键或顶栏按钮。关闭主输入框后恢复原来的光标和选区。

### 5.5 视觉、浏览器与试用

| 界面 | 默认上下文 | 默认投递 |
|------|------------|----------|
| 空间截图列表 / 文件夹 | 文件夹、多选截图 | 查找、整理、比较 |
| 单张截图 / 选中区域 | 截图与区域 | 分析或发起修改 |
| UI 模板 | 模板与生成范围（仅 UI / UI+API / 全栈） | 编辑模板说明并生成 |
| 浏览器网页 | 标题、URL、选中文字 | 打开、总结、解释。提交时按需读取页面，排除密码等敏感字段 |
| 浏览器 HTML 文档 | 文档名 | 解释或修改该文档 |
| Product Lab 体验 / 审阅 / 修复 | 页面、问题、截图 | 记录问题或把问题交给修复流程 |

空间截图画布继续保留空格平移。

### 5.6 终端、运行状态与设置类

| 界面 | 默认上下文 | 默认投递 |
|------|------------|----------|
| 终端 | 当前终端、目录、选中输出 | 默认分析。生成的命令先展示，确认后才写入 PTY。日志附带前脱敏 |
| 活动 / 服务 / 诊断 | 当前筛选或选中项 | 总结、解释。「打开这个服务」→ 浏览器；「修复这些错误」→ 代码修改 |
| Debug Harness | 当前调试会话或假设 | 继续调试 |
| Marketplace 已安装 | Agent 装配 | 复用现有装配输入 |
| Marketplace 目录 / 详情 | 分类或扩展 | 搜索比较；安装前确认来源和权限 |
| 资产库 | 选中资产 | 搜索、解释、带入其他功能 |
| 设置 | 当前分组 | 查找并定位设置项。凭据引导到原设置页填写，不把密钥放进主输入框 |
| 欢迎页 | 未打开项目 | 打开最近项目、示例或克隆 |
| 项目加载中 | 加载状态 | 允许先写草稿，加载完成后再发送 |

### 5.7 路由示例

用户在代码编辑器选中一段登录代码：

| 输入 | 结果 |
|------|------|
| 「解释这里」 | 留在代码上下文回答 |
| 「把这段逻辑画成流程图」 | 第二期：提示将转到 Diagram，用户确认后跳转并提交，附带选中代码 |
| 「看看谁改过这里」 | 第二期：确认后跳转 GitHub 提交历史，筛选该文件 |
| 「每天早上检查这里的测试」 | 第二期：确认后跳转 Loops，生成定时检查草稿，不自动开跑 |
| 「明天提醒我重构这里」 | 第二期：确认后跳转 Reminder。能力未补齐时只填入原文；补齐后才创建并关联文件和行号 |
| 「画一张提醒功能的流程图」 | 留在或进入 Diagram，因为用户要的是图 |
| 「提醒」 | 候选列表，不自动提交 |

第一期遇到上表中的跨功能句子时，仍投递给当前界面的默认功能，不跳转。

---

## 6. 架构

```text
呼出（长按空格 / ⌘J / 顶栏 / 命令面板）
        │
        ▼
Surface Registry ──拍快照──► MainPromptStore
        │                         │
        │                         ▼
        │                  MainPromptComposer（Portal）
        │                         │ Enter
        │                         ▼
        │              Surface Router（本地规则 → 模型分类）
        │                         │
        │            ┌────────────┼────────────┐
        │            ▼            ▼            ▼
        │         留在当前      候选确认      跳转目标
        │            │                         │
        │            └────────────┬────────────┘
        │                         ▼
        │              PromptTargetAdapter
        │              open → waitUntilReady → submit
        │                         │
        ▼                         ▼
  来源界面上下文            目标功能自己的确认 / 结果 UI
```

### 6.1 分层

| 层 | 职责 | 建议路径 |
|----|------|----------|
| 契约 | 界面 id、快照、路由请求 / 结果、提交结果 | `projectos/contracts/main-prompt.ts` |
| 路由服务 | 纯函数规则 + 可选模型分类；只从已注册目标中选择 | `projectos/services/main-prompt-routing/` |
| LocalApi / Client | 路由调用走现有模型网关；无密钥时回退本地规则 | `project-os-local-api.ts`、client |
| Surface Registry | 注册、注销、最近激活、快照 | `workbench/src/state/mainPromptSurfaceRegistry.ts` |
| Store | 开关、快照、草稿、锁定目标、路由状态、返回点 | `workbench/src/state/mainPromptStore.ts` |
| 适配器 | 每个目标功能的打开、就绪、提交、取消 | `workbench/src/components/MainPrompt/adapters/` |
| UI | 悬浮输入框、路由候选、返回条 | `workbench/src/components/MainPrompt/` |
| 快捷键 | 长按空格与备用键 | `workbench/src/components/MainPrompt/useMainPromptShortcut.ts` |
| 桌面转发 | `webview` 内备用快捷键 | `projectos/desktop/src/main/` |

`AppShell` 在就绪工作台和欢迎页都挂载 `MainPromptHost`，位置靠近 `CommandPalette`。

### 6.2 注册接口

```ts
interface PromptSurfaceDefinition {
  id: PromptSurfaceId
  parentId?: PromptSurfaceId
  /** 当前是否可见、可成为来源 */
  isActive(): boolean
  getContext(): PromptContextSnapshot
  getPresentation(context: PromptContextSnapshot): PromptPresentation
  /** 该界面作为目标时打开自己。来源界面可以没有 capabilities。 */
  open?(context?: PromptContextSnapshot): Promise<void>
  capabilities: PromptCapability[]
}

interface PromptTargetAdapter {
  id: PromptTargetId
  capabilities: PromptCapability[]
  getAvailability(): PromptAvailability
  open(context: PromptContextSnapshot): Promise<void>
  waitUntilReady(projectId: string): Promise<void>
  submit(request: PromptSubmission): Promise<PromptSubmissionResult>
  cancel(requestId: string): Promise<void>
}
```

`getPresentation` 决定顶部标签、占位提示和底栏控件。新增界面时注册一次，即可获得默认行为和被其他界面路由到达的能力。

建议的 `PromptTargetId`（第一期目标，后续可加）：

```text
chat | function-map | diagram | wireframe | reminder | loops
| session-graph | github | browser | spatial | marketplace
| code | terminal | settings | welcome
```

### 6.3 上下文快照

```ts
interface PromptContextSnapshot {
  projectId: string | null
  surfaceId: PromptSurfaceId
  capturedAt: string
  title: string
  refs: PromptContextRef[]
  mode?: Record<string, string>
  focusRestore: { surfaceId: PromptSurfaceId; selectionText?: string }
}

interface PromptContextRef {
  kind: 'node' | 'file' | 'selection' | 'diagram' | 'reminder' | 'session' | 'commit' | 'capture' | 'url' | 'terminal' | 'other'
  id: string
  label: string
  /** 仅用于展示和目标功能自己的解析，不跨类型冒充对方 id */
  meta?: Record<string, string>
}
```

跨功能只传递用户提到或明确附带的对象。「提醒我检查这张图」传递当前图表引用；图表节点 id 不得被写成 Reminder 条目 id。

### 6.4 提交状态

```text
composing
  → routing
  → awaiting_choice          （可选）
  → opening_target
  → waiting_ready
  → submitting
  → accepted | needs_confirm | failed
  → cancelled
```

每次提交生成 `requestId`。发送后立即锁定，防止连按 Enter 重复执行。路由结果绑定输入版本号；用户改字后，旧的异步结果丢弃。路由期间切换项目，取消旧请求，禁止把任务提交到新项目。

目标页加载使用就绪信号，例如 Reminder 的 `document != null && !busy`、Diagram 的 `ensureSkill + loadForWorkspace` 完成。禁止用固定延时。

### 6.5 草稿

- 键：`projectId + surfaceId + 主选中对象 id`。
- 未发送就关闭：保存。再次呼出同一上下文时恢复。
- 主输入框草稿与目标功能 `composerDraft` 分开。
- 可提供「带入当前输入框草稿」，由用户主动复制，不自动覆盖。
- 草稿存在本地。不写入 API Key。

### 6.6 适配器接入深度

| 深度 | 适用 | 做法 |
|------|------|------|
| A. 复用专用输入 | Function Map 节点、Diagram、Wireframe、Reminder、Loops、Chat、Marketplace 装配 | 抽出「传入 prompt / mode / context」的提交函数，固定输入框和主输入框共用 |
| B. 通用聊天 + 上下文 | 代码、文件树、GitHub、浏览器、会话图、设置等。第一期即可使用 | 不离开当前界面也可以把上下文注入 Chat；需要时先打开来源界面，再 `sendPrompt` |
| C. 专用动作 | 各界面的筛选、创建、定位、确认 | 在 B 的基础上把常用操作做成明确 capability，提高执行准确性 |

深度 A 的改造要求：

- `generateDiagram` / wireframe generate 接受显式 `prompt`，成功后只清空调用方指定的草稿。
- Reminder / Loop 的 authoring 接受显式 `prompt` 和本次 `mode`，不改写用户当前模式，除非用户在主输入框里改了模式且该功能要求持久化。
- Chat 提交使用 `preserveComposerDraft: true`。
- 节点提交继续走 `mapNodeComposerStore` 的选中节点语义；主输入框提交同一节点时，不要求节点旁输入框保持展开。

---

## 7. Semantic Routing

### 7.1 与现有路由的关系

```text
Main Prompt
  → surface router          选择目标功能与动作
      → 若目标是 chat / function-map 节点
          → 现有 routeWorkbenchTurn / routeTurn
      → 若目标是 diagram / reminder / loops / ...
          → 该功能自己的模式与确认
```

现有 `routeTurn` 保持不变。主 Prompt 不得把「创建提醒」误送进 Chat 的 Implement。

第一期不启用本节的跨功能路由。第一期发送只走当前界面的默认投递。下面的规则从第二期开始生效。

### 7.2 判断顺序

1. 用户锁定了目标功能：使用该功能。
2. 纯导航，例如「打开 Reminder Graph」「打开设置」：提示后，用户确认才只跳转，不提交任务。
3. 本地规则命中高置信度，且与当前功能不冲突：采用该结果，但仍先展示目标，等待确认。
4. 当前功能能处理，且没有明确指向其他功能：留在当前功能，可直接发送。
5. 其余交给快速模型做结构化分类。
6. 中低置信度或模型失败：展示候选，或让用户手动选择。手动选中当前功能后可直接发送。

本地规则输入过程中就可以跑，用于提示行。模型分类发生在发送后，或用户停止输入后的预览；预览仍然不跳转。跨功能结果在用户确认前不跳转、不提交。

### 7.3 模型输出

```ts
interface SurfaceRouteDecision {
  target: PromptTargetId
  action: string
  navigateOnly: boolean
  confidence: 'high' | 'medium' | 'low'
  disposition: 'auto' | 'choose' | 'clarify'
  alternatives: Array<{ target: PromptTargetId; action: string; label: string }>
  missing: string[]
  carryRefIds: string[]
  reason: string
}
```

约束：

- `target` 必须落在本次请求给出的已注册目标列表里。
- 模型不得输出文件写入、命令执行或密钥。
- 缺少时间、对象等必要信息时，`disposition = clarify`，在输入框内追问，例如「你想在什么时间收到提醒？」。
- 超时、断网、无模型：保留输入，允许重试或手动选择。
- 路由提示词只含：当前界面、能力清单、用户文本、已附带引用的标题。不含源码全文、终端原文密钥、设置中的 token。

### 7.4 本地规则（第二期至少覆盖）

| 信号 | 目标 |
|------|------|
| 打开 / 去某个界面 | 对应目标，`navigateOnly` |
| 画图、时序图、流程图、架构示意图，且不是「功能地图 / C4」 | `diagram` |
| 线框、wireframe、界面稿 | `wireframe` |
| 提醒我、reminder、明天下午、闹钟式到期 | `reminder` |
| 在 Diagram 内说「提醒功能的流程图」 | 仍是 `diagram`（D11） |
| 定时每天、loop、工作流 | `loops` |
| 谁改过、commit、PR、分支 | `github` |
| 修复这些错误、改这个文件 | `code` → Chat 修改流程 |
| 仅功能地图 / C4 / 项目结构 | `function-map` |

中英文都要覆盖。规则表放在路由服务里，并配单元测试语料。

---

## 8. Reminder 交接

自然语言创建 / 查询提醒不在本计划内实现，权威计划是 [`Reminder-Graph-Prompt-Authoring-Dev-Plan.md`](./Reminder-Graph-Prompt-Authoring-Dev-Plan.md)。本计划只规定主输入框如何接到 Reminder。

### 8.1 现状

Reminder 日程 Prompt 已于 2026-12-29 按 [`Reminder-Graph-Prompt-Authoring-Dev-Plan.md`](./Reminder-Graph-Prompt-Authoring-Dev-Plan.md) 落地。主输入框确认跳转后，可以调用 `sendAuthoringTurn({ prompt, refs? })`。写操作仍走 Reminder 确认卡。不得把「已打开 Reminder」说成已经创建提醒，除非该次提交真的生成了提案或落盘。

### 8.2 尚未达标的其他表面

线稿、Loop 等表面若还不能按 Prompt 改目标内容，第二期确认跳转后只填入原文，并说明需要用户自己发送。规则与 [`Prompt-Surfaces-Authoring-Closure-Dev-Plan.md`](./Prompt-Surfaces-Authoring-Closure-Dev-Plan.md) D18 相同。第一期连跨功能跳转也不做。

### 8.3 Reminder 提交

主输入框确认跳转后，直接调用 `sendAuthoringTurn({ prompt, refs? })`。写操作仍走 Reminder 原有确认。期望结果包括：解析出本地时区的具体时间、关联当前图表、固定输入框原草稿不被覆盖。

### 8.4 验收样例

在 Diagram Graph 呼出并输入：

> 提醒我明天下午 3 点检查这张登录流程图

第二期：

1. 先显示将转到 Reminder Graph，用户确认前不跳转。
2. 确认后打开 Reminder，并提交给 Reminder authoring。
3. 写操作出现 Reminder 确认卡；Accept 前不落盘。
4. Diagram 与 Reminder 固定输入框原草稿仍在。
5. 只有真正生成提案或落盘后，才可以说提醒已提出或已创建。

创建、关联和通知的细节，由 [`Reminder-Graph-Prompt-Authoring-Dev-Plan.md`](./Reminder-Graph-Prompt-Authoring-Dev-Plan.md) 验收。

---

## 9. UI 实现要点

- 组件：`MainPromptComposer`、`MainPromptRouteHint`、`MainPromptReturnBar`、`MainPromptHost`。
- 样式：CSS Modules + `--tech-*`。复用 `ComposerSendStopButton`、`VoiceInputDock`、`useComposePromptVoice`、`handleComposerReactKeyDown`。
- 图标：lucide，尺寸 12 / 14 / 16，`strokeWidth` 1.75。新增功能图标走 `iconRegistry`。
- 无障碍：输入框有 `aria-label`；路由提示用 `aria-live="polite"`；焦点陷阱限于主输入框内部的下拉，关闭后恢复焦点。
- 顶栏：`WorkbenchChromeActions` 增加图标按钮，`aria-label` 为呼出主输入框。
- 快捷键目录：新增分组或并入 view / chat，写明「长按空格」和备用组合键。
- 设置：可关闭长按空格、调整时长、修改备用快捷键。关闭长按后，备用键和按钮仍然可用。
- i18n：`en.ts` 与 `zh.ts` 同步。
- 命令面板：增加呼出主输入框、以及「打开某功能」类导航，方便发现。

节点输入框样式参考（实现时保持同等表面语言，宽度放大到约 600px）：

```1:21:projectos/workbench/src/components/FunctionMap/FunctionMapNodeComposer.module.css
.toolbar {
  z-index: 32;
}

.shell {
  width: min(440px, calc(100vw - 48px));
  max-width: var(--node-composer-available-width, 100%);
  display: flex;
  flex-direction: column;
  gap: 0;
  border-radius: 8px;
  background: var(--tech-float-surface);
  box-shadow: var(--tech-float-shadow);
  color: var(--tech-text-primary);
  --tech-bg-muted: var(--tech-float-inset);
  overflow: visible;
}

.shell:focus-within {
  box-shadow: var(--tech-float-shadow-focus);
}
```

---

## 10. 异常与边界

| 情况 | 处理 |
|------|------|
| 关闭时未发送 | 保存草稿 |
| 目标已有草稿 | 不覆盖 |
| 连按 Enter | `requestId` + 发送锁 |
| 目标忙碌 | 保留输入，给出等待 / 查看 / 改目标 |
| 目标未加载完 | 显示加载，就绪后再提交 |
| 路由失败 | 保留输入，可重试或手选 |
| 缺少信息 | 输入框内追问 |
| 路由中取消 | 中止，保留草稿，不跳转 |
| 路由中切换项目 | 取消旧请求 |
| 选中对象已删除 | 提示引用失效，可移除或重选 |
| 提交后关闭输入框 | 任务继续；停止用目标功能的停止按钮 |
| 执行失败 | 显示原因并恢复内容 |
| 演示模式 | 明示限制 |
| 后台任务完成但用户已离开 | 通知，不抢当前页面 |
| 窄窗口 | 输入框不超出视口 |
| IME | 组词中不呼出、不发送 |
| 多窗口 | 快捷键只作用于当前聚焦的 Project OS 窗口 |

---

## 11. 里程碑

| ID | 内容 | 完成标准 |
|----|------|----------|
| MP-0 | 本文档 | 计划入库，决策锁定 |
| MP-1 | 第一期：全局壳 | 所有已打开界面可呼出；长按空格与 ⌘J；UI；草稿；Esc；发送只投递给当前功能。Function Map、Diagram、Chat 走各自默认投递；其余界面走通用回退 |
| MP-2 | 第二期：跨功能路由 | 发送后提示目标功能；用户确认后跳转。目标能处理则直接提交；不能处理则填入并说明。含候选选择和返回条 |
| MP-3 | 专用输入框复用 | Wireframe、Loops、Marketplace、Reminder 固定输入框、节点多选接入深度 A |
| MP-4 | 分界面专用动作 | 按第 5 节各类补深度 C：代码选区、GitHub 确认流、浏览器、截图、终端分析、Session Graph、设置定位 |
| MP-5 | 桌面与独立窗口 | `webview` 快捷键转发；Product Lab 桌面面板与 Spatial Pin 浮层的窗口内呼出 |
| MP-6 | 观测与语料 | 第二期之后：中英文路由语料、纠正率与失败率记录 |

第一期 = MP-1。MP-1 必须覆盖「所有界面都能呼出」，但不包含跨功能跳转。MP-3 / MP-4 提升默认动作的准确度。Reminder 创建能力不在 MP-2 内完成。 |

### MP-1 任务拆分

1. 契约与 store、草稿持久化。
2. Surface Registry，以及中心 Tab、各 Graph 浮窗、左右栏、底栏、欢迎页的注册。
3. 长按空格状态机，含平移冲突、按键重复、IME、编辑器与终端排除。
4. 备用快捷键、顶栏按钮、命令面板、快捷键目录、设置项。
5. `MainPromptComposer` UI 与 i18n。
6. 适配器：Chat、Function Map 节点、Diagram。发送只投递给当前功能。
7. 通用回退适配器：把当前 surface 上下文交给 Chat。
8. 单测：快捷键状态机、上下文优先级、草稿键、Esc 捕获。第一期不测跨功能跳转。

### MP-2 任务拆分

1. `main-prompt-routing` 规则与测试语料。
2. 模型分类接口、超时、失败回退、Zod 校验。
3. 确认后再跳转：`canvasOverlay` / `centerTab` / 右侧栏，等待就绪。
4. 目标能处理时直接提交；Reminder 等尚不能处理的目标只填入并说明。
5. 返回条与来源恢复。
6. 重复提交、项目切换、取消。

---

## 12. 测试计划

### 12.1 单元 / 契约

- 长按：短按不呼出；达到阈值呼出；拖动取消；编辑器内长按不呼出；`event.repeat` 不写入空格。
- 上下文：浮窗优先于中心 Tab；最近操作的终端优先于已打开的 Diagram；隐藏的 Organization 槽不抢上下文。
- 第一期：发送不会因为文本提到其他功能而跳转。
- 第二期路由：第 5.7 节与第 7.4 节语料，中英文；确认前不跳转。
- Reminder 交接：确认后填入原文；目标已有草稿时不覆盖；不宣称已创建提醒。
- 适配器：显式 prompt 提交后，固定输入框草稿不变。
- 路由输出：非法 target 被拒绝。

### 12.2 工作台交互

在本地 workbench / Electron 中走完：

1. Function Map、Diagram、Reminder、Loops、Sessions、Code、Spatial、欢迎页都能呼出，且默认标签正确。
2. Diagram 画布长按空格呼出；空格拖动仍能平移。
3. 代码编辑器里长按空格只输入空格；⌘J 能呼出并带上选区。
4. 第一期：在 Diagram 输入提醒类句子，仍按 Diagram 默认功能处理，不跳转。
5. 第二期：同一句话先提示将转到 Reminder；确认后打开 Reminder 并提交 authoring；写操作出现确认卡；返回后回到原图。
6. 设置面板打开时可以呼出；审批弹窗打开时不能呼出。
7. 一次 Esc 只关闭主输入框。
8. 窄窗口输入框仍完整可见。
9. 中文输入法选词不被发送或呼出打断。
10. 右侧 Chat 呼出后默认继续当前会话，右侧草稿不变。

### 12.3 验证层级

| 层级 | 本计划宣称条件 |
|------|----------------|
| `contract-tested` | 对应期的快捷键、草稿、适配器测试通过；第二期再加路由测试 |
| `local-e2e-verified` | 开发机上按 12.2 实际点过 |
| `live-verified` | 第二期真实模型分类在本机观察过。未观察前不写这一级。Reminder 通知不由本计划宣称 |

写完代码或文档，都不自动升级验证层级。

2026-12-29 在 mock workbench `http://localhost:5174/` 上按 12.2 点过：欢迎页、Function Map、Diagram、Reminder、Organization、Sessions、Code、Spatial、Settings、Chat 都能呼出且默认标签正确；短按空格不呼出，Function Map 上长按空格呼出；编辑器里长按空格只输入空格，⌘J 能呼出并带上 `hello.js`；设置可呼出，错误弹窗打开时不能呼出；一次 Esc 只关主输入框，Diagram / Reminder / Settings 仍开着；窄窗口 420px 输入框完整可见；Chat 呼出继续当前会话且右侧草稿不变。同日第二期路径：在 Diagram 输入「提醒我明天下午 3 点检查这张登录流程图」先显示将转到 Reminder，确认前不跳转；确认后打开 Reminder，authoring 提出「检查这张登录流程图」并出现接受 / 放弃确认卡，Accept 前未落盘；Reminder 固定输入框草稿仍为空；返回后回到 Diagram。「画一张提醒功能的流程图」留在 Diagram；仅输入「提醒」出现候选。未在 Electron 实机里核对 webview 内自定义快捷键，也未做中文输入法实机选词，未观察真实模型分类。

---

## 13. 验收清单

1. 任意已注册界面都能呼出同一个主输入框，位置为窗口居中偏下。
2. 默认功能、提示词、底栏与当前界面一致。
3. 长按空格可呼出；短按、平移、输入、IME 不受破坏。
4. 备用快捷键在编辑器、终端、浏览器内可用。
5. 第一期发送只投递给当前功能，不因句子里出现其他功能名称而跳转。
6. 第二期：跨功能先提示目标，用户确认后才跳转。
7. 第二期：目标能处理时，确认后直接提交；Reminder 能力未补齐时只填入原文并说明原因。
8. 「画一张提醒功能的流程图」留在 Diagram。
9. 低置信度出现候选；锁定目标后不再改道。
10. 固定输入框保留，其草稿不被主输入框覆盖。
11. 危险操作仍出现目标功能的确认。
12. 返回只恢复视图，不偷偷撤销已确认的任务。
13. 无项目时不能把项目任务发出去。
14. 设置面板打开时可以呼出；审批弹窗打开时不能呼出。
15. 快捷键说明、顶栏按钮、命令面板都能找到该功能。
16. 文案中英齐全；界面符合 tech theme，无新增玻璃效果。

---

## 14. 风险

| 风险 | 缓解 |
|------|------|
| 长按空格与画布平移互相抢 | 阈值 + 拖动优先 + 弹出后尚未输入时允许改回平移 |
| 路由误跳转打断当前工作 | 当前功能默认倾向；输入中不跳转；跨功能必须再确认一次 |
| Reminder 现有 NLP 太弱 | 能力见 Prompt Authoring 计划。补齐前只跳转并填入，明确说明还不能创建提醒 |
| 各 store 草稿耦合 | 先抽显式提交函数，再接主输入框 |
| 浮窗 Esc 穿透 | 捕获阶段 + 注册 overlay stack |
| 模型分类不稳定 | 本地规则优先；失败时手选；记录纠正 |
| 上下文读到密码或 token | 浏览器与终端脱敏；路由提示词最小化 |
| 范围过大导致第一期做不完 | 第一期只做 MP-1：全界面可呼出和三个深度 A 适配器；路由和专用动作放到后面 |

---

## 15. 建议文件

```text
docs/features/Main-Prompt-Composer-Dev-Plan.md          本文
projectos/contracts/main-prompt.ts
projectos/services/main-prompt-routing/
projectos/workbench/src/state/mainPromptStore.ts
projectos/workbench/src/state/mainPromptSurfaceRegistry.ts
projectos/workbench/src/components/MainPrompt/
projectos/workbench/src/components/MainPrompt/adapters/
projectos/desktop/src/main/                             webview 快捷键转发（MP-5）
```

实现时同步：

- `AppShell.tsx` 挂载 Host
- `WorkbenchChromeActions.tsx` 按钮
- `keyboardShortcutCatalog.ts` 与快捷键测试
- `CommandPalette.tsx` 入口
- `en.ts` / `zh.ts`
- Diagram / Reminder / Loop / Chat 提交函数的显式参数改造
- Reminder 输入框的填入接口；自然语言创建能力不在本计划改契约

---

## 16. 实施顺序建议

先做 MP-1，让用户在任何界面都能用同一方式呼出，并在 Function Map、Diagram、Chat 上感到「默认就是当前功能」。第二期再做 MP-2：跨功能先确认，再跳转。Reminder 能创建提醒之前，确认后的结果是打开 Reminder 并填入原文。其余界面按第 5 节的类别接入，每完成一类就补该类的默认上下文验收，再补专用动作。
