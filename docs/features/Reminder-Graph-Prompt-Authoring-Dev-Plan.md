# Reminder Graph Prompt Authoring Dev Plan

**状态**：Implemented（2026-12-29）— RPA-0–RPA-9 已落地：查询 / 创建 / 修改 / 操作走提案确认；启发式优先，可选 LLM 只产出 Intent；Sample / mock 无模型可跑金句；`sendAuthoringTurn({ prompt })` 留给主输入框。主输入框跨功能直接提交仍归 Main Prompt 计划。  
**产品名**：Reminder Graph Prompt Authoring（UI 仍用现有 `ReminderGoalComposer`）  
**一句话**：用户在 Reminder Graph 日程页，通过底部 Prompt 输入框用自然语言完成**查询、创建、修改、操作**；写操作一律走提案 → 确认 → 落盘。  
**范围**：Day plan 固定输入框、意图解析、时间语义、确认提案、到点通知、Mock / Sample 行为。主输入框跨功能路由不在本文实现，但必须能接到本文落地后的同一套动作。

**权威邻居**：

| 文档 | 关系 |
|------|------|
| [`Reminder-Graph-Dev-Plan.md`](./Reminder-Graph-Dev-Plan.md) | 2026-11-05 MVP：Overlay、Sync、拖动确认、通知。RG-4 只验收「添加 YYYY-MM-DD 冻结日」。本文接管制后的自然语言 authoring |
| [`Main-Prompt-Composer-Dev-Plan.md`](./Main-Prompt-Composer-Dev-Plan.md) | 全局主输入框。本文完成后，确认跳转可直接提交给本文动作 |
| [`Prompt-Surfaces-Authoring-Closure-Dev-Plan.md`](./Prompt-Surfaces-Authoring-Closure-Dev-Plan.md) | 其余表面 Prompt 收口总控。本文是该计划的样板与回归基线，不在该计划里重做 |
| Day plan 现状 | 日程页已是日历 + 工作时段 + 任务卡 + 备忘。Prompt 必须对准这套对象，而不只对准旧相位时间轴 |
| Function Map / `.projectos/features.json` | 管「是什么」；Reminder 管「何时 / 当天怎么排」 |

---

## 0. 核心诉求（讨论锁定）

用户打开 Reminder Graph 之后，**主要靠这个 Prompt 输入框完成日常工作**。点选、表单、拖拽可以保留为辅助路径；输入框必须能独立完成下面四类事：

| # | 诉求 | 本计划对应 |
|---|------|------------|
| 1 | 能问：今天怎么排、某任务为何 parked、两个上午任务能否并行 | **Query**：结合当前日期、选中项、时段与依赖作答 |
| 2 | 能建：提醒、门闩、工作时段、备忘 | **Create**：解析标题、相对/绝对时间、可选关联 |
| 3 | 能改：时间、标题、状态、所属时段、依赖 | **Update**：默认作用在选中项或当前日期 |
| 4 | 能操作：放入/移出时段、完成、延后、勾选清单 | **Operate**：映射到已有 day mutation / milestone API |
| 5 | 说不清就追问，不猜、不造含糊条目 | **Clarify** |
| 6 | 写操作先给人看，确认后才改日程 | **Offer → Accept** |
| 7 | 占位文案只承诺后端真能做的事 | **Copy 与能力对齐** |

**价值链**：

```text
用户在 Reminder Graph 输入
        │
        ▼
上下文快照（项目 / 日期 / 选中项 / 模式 / 时区）
        │
        ▼
意图解释 → 结构化 Intent
        │
        ├── query  → 可读回答（不改索引）
        ├── clarify → 追问（不改索引）
        └── create / update / operate
                    │
                    ▼
            Graph Mutation Proposal
                    │
                    ▼
            确认卡（Accept 才写 timeline.json）
                    │
                    ▼
            日程刷新 + 到点 / 状态通知
```

禁止做成 `Prompt → 直接改 timeline.json`。也禁止把未实现能力包装成「已创建 / 已修改」。

---

## 1. 锁定决策

| # | 议题 | 锁定 |
|---|------|------|
| D1 | 产品边界 | 固定输入框是 Reminder Graph 日程页的主操作入口。侧栏备忘、时段表单、任务卡保留，作为等价辅助路径 |
| D2 | 对象范围 | 第一期覆盖 `reminder` / `milestone` / `session` / `memo`。`inbox` 可查询、可挂到某日或某时段；不在本期做完整 inbox 工作流 |
| D3 | 意图优先于模式 | Ask / Edit 芯片保留为提示。明确的查询走回答；明确的写意图生成提案。用户停在 Ask 时说「添加下午工作时段」，不得因为模式不对而失败 |
| D4 | 上下文 | 每次提交冻结：`projectId`、`selectedDate`、`selectedItemId`、当前日 sessions、composer 模式、IANA 时区、可选外部引用 |
| D5 | 选中项 | 「这个 / 它 / 刚才那条」优先解析到 `selectedItemId`。没有可靠目标时追问，不改错对象 |
| D6 | 时间 | 相对时间按工作区本地时区解释。「明天下午 3 点」→ 具体 `dueAt`。「下午」无钟点时，优先落入当天已有下午时段；没有时段则追问或只挂日期 |
| D7 | 种类 | 「提醒我 / reminder / 到点叫我」创建 `kind: reminder`。「冻结 / 验收 / 门闩 / milestone / deadline」创建 `kind: milestone`。「工作时段 / session / 上午块」创建 session |
| D8 | 写确认 | 创建、修改、删除、完成门闩、改依赖，全部生成 `pendingEditOffer`。Accept 才写。查询和追问不写 |
| D9 | 提案内容 | Offer 必须带可读 `summary` 与结构化 `changes[]`。Accept 必须回写 `items` **以及** `sessions` / `memos` |
| D10 | 解析器 | 先确定性规则，后可选 LLM。LLM 只产出 Intent JSON，经 Zod 校验后再进 mutation。禁止 LLM 直接写文件 |
| D11 | 无模型 | 无 profile / 无 key / mock：走确定性解析。规则覆盖不了就追问或明确失败。禁止假装成功 |
| D12 | 通知 | 带 `dueAt` 的 reminder 到点必须能通知。现有 milestone due / reminder ready / digest 通道复用 |
| D13 | 草稿隔离 | `sendAuthoringTurn` 接受显式 `prompt`。主输入框提交时不得覆盖 Reminder 固定输入框已有草稿 |
| D14 | 危险写 | 删除提醒、删除时段、清空当天安排，提案文案必须写明删除对象。默认可 Dismiss |
| D15 | 文档回写 | 用户手建、无 `sourceRefs` 的条目，Accept 只改 `timeline.json`。触及 Sync 来源段落时，沿用现有 rewrite + eval 门闩 |
| D16 | 演示 | Sample 模式可演示 query / 提案预览，不写真实 `timeline.json`。不得在演示里声称已改真实日程 |
| D17 | 文案 | 用户可见字符串走 i18n（en/zh）。Ask 回答跟随 UI locale |
| D18 | 主输入框 | 本文先把 Reminder 固定输入框做完整。主输入框第二期再调用同一动作；在此之前不得把跳转成功说成提醒已创建 |

---

## 2. 非目标

| 项 | 原因 |
|----|------|
| 重做 Day plan 视觉壳、通知中心、团队看板 | 本文只补 Prompt 操作面 |
| 用 Prompt 替代 Sync 从 PRD / Dev Plan 抽门闩 | Sync 仍是文档时间意识入口 |
| 完整个人日历 / ICS / 多项目甘特 | 原 Reminder 非目标仍有效 |
| 自动阻止 coding agent 开发未到点功能 | 仍只提醒 + commitments |
| 主输入框全局呼出与跨功能 Semantic Routing | 归 Main Prompt 计划 |
| 通知中心协作聊天、Team Board 的自然语言改卡 | 另页另入口，本期不接 |
| 多意图自动串行执行 | 先拆成一条主意图；其余写入回答，请用户再说一句 |
| Boot 自动打开 Reminder Graph | 与其它 Graph 一致 |

---

## 3. 现状与缺口

### 3.1 已有、可复用

| 能力 | 位置 |
|------|------|
| 固定输入框 UI | `ReminderGoalComposer.tsx`：Ask/Edit、语音、发送/停止、活动/选中项面板、Accept/Dismiss |
| Authoring 入口 | `reminderGraphStore.sendAuthoringTurn()` → `sendReminderAuthoringTurn` |
| 确认提案 | `pendingEditOffer` + `acceptReminderEditOffer` / `dismissReminderEditOffer` |
| 日程突变 | `applyReminderDayMutation`：session / memo / assign / checklist / promote |
| 门闩完成 | `setReminderMilestoneStatus` |
| 日成员判断 | `itemBelongsToDate`、`selectedDate` |
| 通知 | milestone due / passed、reminder ready、conflict、每日 digest |
| Mock 根 | `reminderWorkspaceRoot()` 把 `mock://` 落到 tmp |

### 3.2 必须正视的缺口

1. **Ask 不会回答。** 固定返回 `Timeline has N items (X parked, Y ready).` 加上 prompt 截断。占位文案「今天上午这两个任务可以并行吗？」无法被回答。
2. **Edit 只认窄关键词。** `添加 / 加一个 / create / add` 或 `YYYY-MM-DD`。命中后一律新建 `kind: milestone`。
3. **创建不出 reminder。** 「提醒我明天下午 3 点……」直接失败。当前可靠创建 reminder 的路径是备忘「加到今天」。
4. **占位文案超前。** Edit 写「添加 14:00–18:00 工作时段」。后端不会建 session；带「添加」时还可能提案一条同名 milestone。
5. **改不了已有对象。** 请求体只有 `mode` + `prompt`。`selectedId`、`selectedDate` 不进后端。
6. **LLM 未接入 authoring。** Local API 传入 `gateway` / `profile`，`sendReminderAuthoringTurn` 里 `void deps`。
7. **Accept 只回写 items。** `acceptReminderEditOffer` 使用 `offer.timelineAfter.items`，忽略 snapshot 里已有的 `sessions` / `memos`。Prompt 一旦创建时段或备忘，确认后会丢。
8. **带钟点的 reminder 到点不通知。** `applyDueMilestoneStatuses` 只处理 milestone。digest 能统计 overdue reminder，但没有 reminder due 事件。
9. **默认 Ask 成为创建门槛。** 用户不先切 Edit，什么都建不出来。
10. **Sample Edit 直接拒绝。** 开发预览无法走提案流。
11. **Day plan 完成门闩入口变窄。** `completeMilestone` 仍在 store，按钮留在已不挂载的 `ReminderTimelineRow`。Prompt 的 operate 必须能完成门闩；卡片上的等价按钮同期补回，避免只剩语言一条路。
12. **无 authoring 单测。** `sendReminderAuthoringTurn` 没有覆盖查询、相对时间、reminder 创建、session 创建。

旧 MVP 验收「添加 YYYY-MM-DD 冻结日 → 出现 milestone（经确认）」只覆盖上表第 2 条的一条窄路径。它不能当作核心目标已完成。

---

## 4. 对象与动作

### 4.1 用户可指向的对象

| 对象 | 用户说法 | 真相源字段 |
|------|----------|------------|
| 提醒 | 提醒、任务、这件事 | `items[]` 且 `kind: reminder` |
| 门闩 | 门闩、验收、冻结、milestone | `items[]` 且 `kind: milestone` |
| 工作时段 | 上午 / 下午 / 14:00–18:00 时段 | `sessions[]` |
| 备忘 | 备忘、灵感、先记一下 | `memos[]` |
| 当前日 | 今天、明天、周五、12 月 31 日 | UI `selectedDate` + 解析日期 |
| 选中项 | 这个、它、当前任务 | UI `selectedItemId` |

### 4.2 动作表

| 动作 | 模式倾向 | 写盘 | 行为 |
|------|----------|------|------|
| `query.day` | Ask | 否 | 回答某日有哪些时段和任务 |
| `query.item` | Ask | 否 | 解释状态、依赖、为何 parked / ready |
| `query.parallel` | Ask | 否 | 判断同时段任务是否可并行（同时段默认可并行；有 `dependsOn` 则说明） |
| `create.reminder` | Edit | 提案 | 新建 reminder，可带 `dueAt` / `scheduledDate` / `sessionId` |
| `create.milestone` | Edit | 提案 | 新建 milestone，可带 `targetDate` / `dueAt` |
| `create.session` | Edit | 提案 | 新建工作时段 |
| `create.memo` | Edit | 提案 | 新建备忘 |
| `update.item` | Edit | 提案 | 改标题、摘要、日期、钟点、依赖 |
| `update.session` | Edit | 提案 | 改时段标题或起止时间 |
| `operate.assign` | Edit | 提案 | 把任务放入/移出时段，或挂到某日 |
| `operate.complete` | Edit | 提案 | reminder → `done`；milestone → `passed` |
| `operate.snooze` | Edit | 提案 | reminder → `snoozed`，写 `snoozeUntil` |
| `operate.drop` | Edit | 提案 | reminder → `dropped`，或删除无来源的手建项 |
| `operate.checklist` | Edit | 提案 | 勾选/取消清单行 |
| `clarify` | 任一 | 否 | 缺时间、缺对象、多候选时追问 |

同一句只执行一条主动作。例如「添加下午时段，并把登录提醒放进去」：若两步都高置信，提案里按顺序列出两步，Accept 一次落地；任一步低置信则整句改追问。

---

## 5. 意图流水线

```text
Prompt + ContextSnapshot
        │
        ▼
Heuristic parser  ──high──► Intent
        │ low / none
        ▼
Optional LLM interpreter ──Zod──► Intent
        │ fail
        ▼
clarify 或 明确失败
        │
        ▼
Intent validator（对象存在、时间合法、时段 start < end）
        │
        ▼
Deterministic mutator → after document
        │
        ▼
Offer builder（summary + changes + timelineAfter）
```

### 5.1 上下文快照

```ts
interface ReminderPromptContext {
  prompt: string
  mode: 'ask' | 'edit'
  locale: 'zh' | 'en'
  timeZone: string
  nowIso: string
  selectedDate: string
  selectedItemId: string | null
  selectedSessionId: string | null
  refs?: Array<{
    kind: 'diagram' | 'file' | 'feature' | 'node'
    id?: string
    path?: string
    title?: string
  }>
}
```

固定输入框从 store 取 `selectedDate` / `selectedId`。主输入框以后传入同一结构，并自带 `prompt`，不读 Reminder `composerDraft`。

### 5.2 Intent 契约

新增到 `projectos/contracts/reminder-graph.ts`，保留现有 `ReminderAuthoringTurnRequest` 并扩展字段。

```ts
interface ReminderAuthoringTurnRequest {
  mode: 'ask' | 'edit'
  prompt: string
  locale?: 'zh' | 'en'
  timeZone?: string
  nowIso?: string
  selectedDate?: string
  selectedItemId?: string | null
  refs?: ReminderPromptRef[]
}

type ReminderIntent =
  | { type: 'query'; question: string }
  | { type: 'clarify'; question: string; missing: string[] }
  | { type: 'mutate'; ops: ReminderPromptOp[]; reason: string }
```

`ReminderPromptOp` 使用判别联合，字段对齐现有 item / session / memo 契约。禁止把自由文本直接写进 timeline。

### 5.3 确定性规则（第一期必须覆盖）

中英文都要有语料测试。

| 信号 | 意图 |
|------|------|
| 今天有什么、上午安排、what’s on today | `query.day` |
| 为什么 parked、能否并行、这个依赖谁 | `query.item` / `query.parallel` |
| 提醒我、叫我、reminder、remind me | `create.reminder` |
| 冻结日、验收、门闩、milestone、deadline | `create.milestone` |
| 工作时段、session、上午块、14:00–18:00 | `create.session` |
| 记一下、备忘、memo | `create.memo` |
| 改到、移到、放到下午、reschedule | `operate.assign` 或 `update.item` |
| 做完了、标为完成、complete | `operate.complete` |
| 延后到、snooze、明天再提醒 | `operate.snooze` |
| 删掉、取消这个提醒 | `operate.drop` |

标题抽取：去掉时间短语、动词和「提醒我」之后的剩余文本。剩余不足 2 字则追问「这条提醒叫什么？」。

### 5.4 时间语法

| 输入 | 结果 |
|------|------|
| `2026-12-31` | `targetDate` / `scheduledDate` |
| `2026-12-31 15:00`、`明天下午 3 点`、`tomorrow 3pm` | `dueAt` = 该时区墙钟转 ISO |
| `明天` 无钟点 | 只挂日期，不编造钟点 |
| `下午` 且当天已有下午时段 | 询问是否放入该时段；或高置信时提案放入 |
| `14:00–18:00` / `2-6pm` | session `startTime` / `endTime` |
| 无法解析的时间 | `clarify`，不创建 |

`dueAt` 存 ISO 8601。展示用本地时区。测试固定 `timeZone: 'Asia/Shanghai'` 与 `nowIso`。

### 5.5 LLM 解释器

有可用模型时，把 **压缩后的当天日程**（id、kind、title、status、session 名、时间）和用户句子交给模型，要求只返回 Intent JSON。

门闩：

1. Zod 校验失败 → 回退启发式。
2. 引用了不存在的 id → 回退或 clarify。
3. 输出含 prompt 泄漏、空 ops、或把查询说成 mutate → 丢弃。
4. 弱模型不得强行落盘。

无模型时整段跳过。

### 5.6 目标解析优先级

1. 用户点名的标题（唯一命中）
2. `selectedItemId`
3. 当前日唯一候选
4. 否则列出 2–3 个候选，等待用户下一句

---

## 6. 确认与落盘

### 6.1 Offer 必须可读

现有确认卡只显示 `offer.reason`。本期改为：

```text
将添加提醒「检查登录流程图」
时间：2026-12-30 15:00
日期：2026-12-30
[Accept] [Dismiss]
```

`changes[]` 至少包含：动作、对象标题、关键字段前后值。

### 6.2 Accept 回写完整快照

当前实现：

```186:205:projectos/services/reminder-graph/rewrite-service.ts
export function acceptReminderEditOffer(
  workspaceRoot: string,
): ReminderTimelineDocument {
  const current = readReminderTimeline(workspaceRoot);
  const offer = current.pendingEditOffer;
  if (!offer) return current;
  applyDocRewrites(workspaceRoot, offer.docRewrites ?? []);
  touchFeaturesPhase(
    workspaceRoot,
    offer.featuresTouched ?? [],
    offer.reason,
  );
  return writeReminderTimeline(
    workspaceRoot,
    normalizeTimeline({
      ...current,
      items: offer.timelineAfter.items,
      pendingEditOffer: null,
    }),
  );
}
```

必须改为同时应用 `timelineAfter.sessions` 与 `timelineAfter.memos`。Dismiss 继续回到 `timelineBefore` 的完整快照。

### 6.3 与 day mutation 的关系

Prompt 不在确认前调用 `applyReminderDayMutation`。Mutator 在内存里生成 after document，写入 offer。Accept 一次性替换快照。这样 Dismiss 才能完整回滚，包括新建的 session。

手动表单仍可直接 `applyDayMutation`，不必绕提案。两条路径写同一份 `timeline.json`。

### 6.4 提案未处理时

已有 `pendingEditOffer` 时，新的写意图先提示先处理当前提案。查询仍可回答。

---

## 7. 查询与追问 UX

| 状态 | 界面 |
|------|------|
| Query 成功 | 活动面板展示回答；日程不闪 |
| Clarify | 活动面板展示追问；草稿保留，方便用户补一句 |
| Mutate 提案 | 打开活动面板 + 确认卡；Accept 前日程可预览高亮新增/变更行 |
| 失败 | 明确错误，保留草稿 |
| Busy | 沿用现有 working / stop |

选中任务后，「选中项」面板继续显示上下文。Query「这个为什么还不能做」必须用这条选中项。

Composer 占位在能力落地后改为与能力一致，例如：

- Ask：`今天上午怎么安排？这条为什么还 parked？`
- 写：`提醒我明天下午 3 点检查登录流程，或添加 14:00–18:00 工作时段`

在对应里程碑完成前，不得提前改成这些句子。

---

## 8. 到点通知

创建带 `dueAt` 的 reminder 之后，到点必须打扰用户。

| 条件 | 行为 |
|------|------|
| reminder.`dueAt` ≤ now，且状态不是 `done` / `dropped` / `snoozed` | 发出提醒到期事件 |
| `snoozeUntil` 仍在未来 | 不通知 |
| 用户正聚焦该条 | 沿用现有抑制 |
| 仅有日期、无钟点 | 进入当日 digest / overdue，不发精确到分钟的闹铃 |

新增 notify kind 时同步：`ReminderNotifyKindSchema`、`diffReminderNotifications`、`reminderNotification.ts`、i18n。打开通知仍进入 Reminder Graph 并 focus 该条。

调度复用现有 digest / 窗口聚焦检查，不新做一套常驻进程。至少在：打开项目、打开 Reminder Graph、Accept 提案、窗口重新聚焦时扫描到期 reminder。

---

## 9. 架构与关键路径

```text
ReminderGoalComposer
        │
        ▼
reminderGraphStore.sendAuthoringTurn({ prompt? })
        │
        ▼
LocalApi.sendReminderAuthoringTurn
        │
        ▼
interpretReminderPrompt  →  ReminderIntent
        │
        ├─ query / clarify → { document, reply }
        └─ mutate → build offer → write pendingEditOffer
                                      │
                                      ▼
                         accept / dismiss → timeline.json
```

| 层 | 路径 |
|----|------|
| 契约 | `projectos/contracts/reminder-graph.ts` |
| 时间解析 | `projectos/services/reminder-graph/prompt-time.ts`（新建） |
| 意图解析 | `projectos/services/reminder-graph/prompt-intent.ts`（新建） |
| LLM | `projectos/services/reminder-graph/prompt-intent-llm.ts`（新建） |
| 突变 | `projectos/services/reminder-graph/prompt-mutate.ts`（新建） |
| 查询 | `projectos/services/reminder-graph/prompt-query.ts`（新建） |
| 入口 | `rewrite-service.ts` 的 `sendReminderAuthoringTurn` 改为编排上述模块 |
| Accept | `acceptReminderEditOffer` / `dismissReminderEditOffer` |
| 通知 | `notify-diff.ts`、`digest.ts`、workbench `reminderNotification.ts` |
| Store | `projectos/workbench/src/state/reminderGraphStore.ts` |
| UI | `ReminderGoalComposer.tsx`、确认卡、Day plan 完成门闩按钮 |
| i18n | `locales/en.ts` / `zh.ts` → `chat.reminderGraph.*` |
| Mock | `mock://` tmp 根上走同一套服务，默认无 LLM |

主输入框以后只依赖 `ReminderAuthoringTurnRequest` 扩展字段，不复制一套时间语义。

---

## 10. 里程碑

| ID | 范围 | 验收要点 |
|----|------|----------|
| **RPA-0** | 契约：扩展 authoring request；Intent / Op / Offer summary；Accept 回写 sessions+memos；Dismiss 完整回滚 | 旧客户端只传 `mode+prompt` 仍可解析；Accept 后新建 session 仍在 |
| **RPA-1** | 时间解析 + 目标解析 + 语料测试 | 「明天下午 3 点」在固定 now/时区得到次日 15:00；「这个」命中选中项 |
| **RPA-2** | Query：按日、按选中项、并行/依赖；locale 回答 | 占位问句能得到基于当天数据的回答，而不只是条目计数 |
| **RPA-3** | Create：reminder / milestone / session / memo → 提案 | 「提醒我明天下午 3 点检查登录流程」出现待确认 reminder；「添加 14:00–18:00 工作时段」出现待确认 session |
| **RPA-4** | Update / Operate：改期、改标题、放入时段、完成、延后、删除 | 选中任务后说「放到下午时段」生成提案；Accept 后卡片进入该时段 |
| **RPA-5** | Clarify + 启发式失败处理；禁止错误种类创建 | 「提醒我」无标题则追问；「添加下午时段」不再变成 milestone |
| **RPA-6** | 可选 LLM 解释器 + eval 门闩；无模型回退 | 弱输出不落盘；无 key 时启发式仍能完成 RPA-3 金句 |
| **RPA-7** | Composer：上下文入参、追问、确认卡 changes、占位文案、Sample 可预览提案 | 文案与已交付能力一致；Sample 不写真实文件 |
| **RPA-8** | reminder `dueAt` 到点通知 + Day plan 补回完成门闩按钮 | Accept 一条 1 分钟后到期的提醒，到点有通知；门闩可在日视图标完成 |
| **RPA-9** | 测试收口、更新本文状态、给 Main Prompt 留提交缝 | 见 §11；`sendAuthoringTurn({ prompt })` 不覆盖已有草稿 |

**建议实现序**：RPA-0 → RPA-1 → RPA-2 → RPA-3 → RPA-5 → RPA-4 → RPA-7 → RPA-8 → RPA-6 → RPA-9。  
LLM 放在启发式闭环之后，避免第一期被模型质量卡住。RPA-0 的 Accept 回写必须先于任何 session/memo 创建。

---

## 11. 验收清单

金句均在 Reminder Graph 日程页、真实或 mock 工作区执行。除特别说明外，写操作先看到提案，Dismiss 后日程与提交前一致。

**验收结果（2026-12-29）**：Sample mock 工作区 UI 金句 + `prompt-authoring.test.ts` / `reminderGraphStore.authoring.test.ts`。

- [x] 1. Ask：「今天上午这两个任务可以并行吗？」→ 回答引用当天上午时段内的任务，不再只返回 `Timeline has N items`。
- [x] 2. 选中一条 parked 任务，Ask：「这个为什么还不能做？」→ 回答其依赖或日期原因。
- [x] 3. 「提醒我明天下午 3 点检查登录流程图」→ 提案 `kind: reminder`，`dueAt` 为本地次日 15:00。Accept 后出现在对应日期。确认卡显示 `2026-12-30 15:00`，并跳到该日。
- [x] 4. 「添加 2026-12-31 冻结日」→ 提案 milestone。Accept 后可见。
- [x] 5. 「添加 14:00–18:00 工作时段」→ 提案 session，当前选中日出现 14:00–18:00。Dismiss 回滚未确认时段。
- [x] 6. 「记一下：以后要把 Marketplace 做成可延后开关」→ 提案 memo。Accept 后侧栏出现该备忘。
- [x] 7. 选中任务后说「把它放到下午时段」→ Accept 后 `sessionId` 指向该时段。
- [x] 8. 选中任务后说「做完了」→ Accept 后 reminder 为 `done`，或 milestone 为 `passed`。日视图保留「标为完成」。
- [x] 9. 「提醒我」无标题、无时间 → 追问，不创建条目。
- [x] 10. 用户停在 Ask，直接说第 3 条金句 → 仍生成 reminder 提案。
- [x] 11. 解析失败或无模型且规则覆盖不了 → 保留草稿，说明缺什么。
- [x] 12. 确认卡展示将要发生的变更，不只显示内部 reason 字符串。
- [x] 13. Accept 创建 session / memo 后，重新打开 Reminder Graph，对象仍在。
- [x] 14. 带 `dueAt` 的 reminder 到点后，走现有通知通道；点击后打开 Reminder Graph 并 focus。扫描点：打开项目、打开 Reminder Graph、Accept、窗口聚焦、30s due poll。到期事件单测覆盖；UI 未单独等待 1 分钟闹铃。
- [x] 15. Sample 模式可看到 query 或提案预览，真实 `timeline.json` 不被改写。
- [x] 16. 无模型的 mock 工作区能跑通第 3、5 条金句。
- [x] 17. 旧的窄路径「添加 YYYY-MM-DD 冻结日」继续可用。
- [x] 18. 主输入框若只填入原文，不把「已打开 Reminder」说成「已创建提醒」。提交缝：`sendAuthoringTurn({ prompt, refs? })` 不覆盖固定输入框草稿。主输入框直接提交同一 request 仍归 Main Prompt 计划。

---

## 12. 测试策略

| 层 | 内容 |
|----|------|
| 时间单测 | 相对日、上下午、12/24 小时、跨月、非法钟点、固定 `nowIso` + `Asia/Shanghai` |
| 意图语料 | §11 金句 + 中英对照 + 负例（「提醒功能的流程图」不得建成 reminder） |
| 突变单测 | 每类 Op 生成合法 after document；非法时段被拒绝 |
| Offer 单测 | Accept 写 items+sessions+memos；Dismiss 全回滚 |
| Query 单测 | 并行、parked 原因、空日 |
| LLM 门闩 | 非法 JSON、未知 id、查询被标成 mutate → 回退 |
| 通知单测 | reminder due、snooze 抑制、done 不通知 |
| Store / UI | 显式 prompt 不覆盖草稿；clarify 保留草稿；确认卡渲染 changes |
| 回归 | Sync、拖动确认、digest、day mutation 原测试保持通过 |

启发式金句必须在无 LLM 下稳定通过。LLM 测试用 loopback / fixture，不打真实付费接口。

---

## 13. 风险与缓解

| 风险 | 缓解 |
|------|------|
| 规则把「添加时段」收成 milestone | RPA-5 把种类判断放在创建之前；金句做回归 |
| LLM 胡写 id 或时间 | 只接受 Zod Intent；未知目标 clarify |
| Accept 丢掉 session | RPA-0 先修回写 |
| 相对时间跨时区算错 | 请求带 IANA `timeZone`；测试锁时钟 |
| Ask 模式挡住创建 | D3 意图优先 |
| 到点不通知，创建提醒失去意义 | RPA-8 与 create 同期验收 |
| 文案再次超前 | 占位修改绑在对应里程碑之后 |
| 与主输入框两套解析 | 主输入框只调用本文 request |
| Sample / mock 与真工作区行为分叉 | 同一 interpret + mutate；只替换持久化根 |

---

## 14. 与主输入框的交接

Main Prompt 计划已把 Reminder 能力补齐划出本文之外。交接约定：

**本文完成前**

- 主输入框可以识别「提醒我……」并打开 Reminder Graph。
- 原文填入固定输入框，不覆盖已有草稿。
- 界面说明需要用户自己发送。
- 不出现「已创建提醒」。

**本文完成后**

- 主输入框确认跳转后，调用扩展后的 `sendReminderAuthoringTurn`，传入独立 `prompt` 与来源 `refs`。
- 写操作仍在 Reminder 页出确认卡。
- 固定输入框草稿保持不变。

跨功能样例「提醒我明天下午 3 点检查这张登录流程图」的创建、时间、关联，由本文 §11 第 3 条加上 `refs` 验收。主输入框计划只验收跳转和提交，不重复实现解析器。

---

## 15. 实现备注

- 遵循 tech theme tokens；用户可见文案走 i18n。
- 新模块保持纯函数，便于无 UI 测试。
- `sendReminderAuthoringTurn` 继续作为唯一 authoring 入口，避免 store 里再写一套关键词。
- 扩展 request schema 时保持向后兼容：新增字段 optional。
- 改 IPC / LocalApi 参数校验时，同步 `ipcArgumentValidation`、`IpcTransport`、`NotConnectedTransport`、API 类型。
- Mock 模式必须不依赖真实 LLM 就能演示 §11 第 3、5 条。
- Day plan 完成门闩按钮只补回现有 `completeMilestone`，不借机重做日视图。
- 本文状态在 RPA-9 完成后改为 Implemented，并回写 §11 勾选结果。
