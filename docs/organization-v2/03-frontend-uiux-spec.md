# 03 · 前端 UI/UX 规格（Greenfield）

**状态**：规格冻结 · Clean-slate  
**读者**：Frontend / Design  
**上游**：[`00-overview-and-first-principles.md`](./00-overview-and-first-principles.md) · [`01-domain-model-and-charter.md`](./01-domain-model-and-charter.md)  
**交叉**：[`02-backend-architecture-and-steering.md`](./02-backend-architecture-and-steering.md)

---

## 0. 明确不复用的遗留 UI

Organization v2 Canvas **不是**下列任一者的皮肤翻新：

| 遗留 | 路径 | 处置 |
|------|------|------|
| Loops 冒充 Org | `LoopGraph/LoopGraphOverlay.tsx` 挂在 Organization Tab | Tab 内容替换；Loops 另入口保留 |
| OrganizationLevel 概览 | `LoopGraph/OrganizationLevel.tsx` | Delete Outright |
| Specialist 节点 / Work Group 框 | `LoopWorkGroupFrame` 等 | Org 主路径不复用布局 |
| AgentWorkforce 卡片视觉 | `components/AgentWorkforce/*` | Org 不用；Chat/Marketplace 薄桥另议 |

新视觉语言：**语义缩放作战地图** + **干净决策对话**，不是流程图节点动物园。

---

## 1. 壳层集成点（必须 100% 对齐现网）

### 1.1 Center Tab

| 现网 | 路径 | v2 行为 |
|------|------|---------|
| Tab id | `centerTabs.ts` → `'organization'` | **保持 id**，避免用户布局迁移成本 |
| 挂载 | `layout/CenterPanel.tsx` 今日渲染 `LoopGraphOverlay` | 改为 `OrganizationV2Canvas`（新组件树） |
| Prompt surface | `data-prompt-surface="organization"` | 保留；投递语义见 §7 |
| 左栏 host | `organizationLoopRailHost.ts` + `LeftPanel` | 拆除 Loop rail host；改为 Org Roster / Pod 列表薄轨（可选） |

### 1.2 Stage Radial（8 扇区）

| 项 | 路径 / 值 |
|----|-----------|
| 组件 | `layout/stageRadial/StageRadialMenu.tsx` |
| 配置 | `stageRadialConfig.ts` → sector id `'organization'` |
| 几何 | `radialGeometry.ts` → `STAGE_RADIAL_SECTOR_COUNT = 8` |
| 行为 | 仍 `openCenterTab('organization')`；**激活内容**变为 Org v2 |
| 塌缩胶囊点击 | 现网呼出 `invokeMainPrompt()` — **保留**；与 Org 并存 |

### 1.3 Main Prompt（Devin 叠层 Composer）

| 项 | 路径 |
|----|------|
| 壳 | `components/MainPrompt/MainPromptComposer.tsx` · `MainPromptHost.tsx` |
| 样式语法 | `MainPromptComposer.module.css`（scrim / featherHalo / stack / tray / upperDrawer / innerCard） |
| 投递解析 | `adapters/resolveMainPromptDelivery.ts` |
| 契约 | `projectos/contracts/main-prompt.ts`（`PromptSurfaceId` 含 `"organization"`） |

**现网问题**：`surfaceId === 'organization'` 被映射为 `'loops'`。  
**v2 锁定**：Organization 表面默认投递改为 Org 专用 target（建议 `PromptTargetId` 增 `'organization_v2'` 或复用扩展 `'organization'`），支持：

- 一句 Prompt Clone  
- Rule Diff 确认发送  
- 对聚焦 Clone 的 steer 文本  

叠层视觉 **复用** Main Prompt 的 stacked grammar；**不要**再造第三套全局输入框。

---

## 2. 信息架构总图

```mermaid
flowchart TB
  Tab[Organization Center Tab]
  Dual{View Toggle}
  Tab --> Dual
  Dual -->|Command Map| SZ[Semantic Zoom L1-L3]
  Dual -->|Roster and Credentials| RC[Roster Table + Hire]
  SZ --> L1[L1 Pod Macro]
  L1 -->|expand in place| L2[L2 Bot 4-zone + Clone pills]
  L2 -->|focus| L3[L3 Right Drawer]
  L3 --> BA[Blueprint Archive]
  L3 --> CW[Clean Clone Workspace]
  Tab --> ETS[Executive Triage Strip]
  ETS --> DC[Decision Cards]
  DC -->|spotlight| SZ
```

---

## 3. L1 — Pod Macro View

### 3.1 布局

- 全画布：少数 `DepartmentPod` 卡片（建议默认 3–7 个舱）。  
- 每舱可见：名称、Lead Bot 头像/名、active clone 计数、预算健康条、protocol 徽记。  
- **禁止**：在 L1 展开全部成员节点；**禁止**卡片堆叠统计条喧宾夺主。  
- 背景：低对比网格 / 大气氛围即可；主锚是舱体集群，不是装饰渐变。

### 3.2 交互

| 输入 | 结果 |
|------|------|
| 单击舱 | 选中 + Triage 过滤到该舱 |
| 双击 / Expand | **就地**进入 L2（相机 zoom + 舱放大），无路由 |
| 键盘 | `Enter` expand；`Esc` 回到 L1 全图 |

### 3.3 性能

L1 语义节点 = Pod 数（通常 ≪ 40）。

---

## 4. L2 — In-place Pod Expansion

### 4.1 Next-Gen Bot 四区节点

每个 `NextGenBotBlueprint` 渲染为 **单一节点、四分区**（映射 `zones`）：

```text
┌──────────────────────────────────────────┐
│ A Identity     │ B Capabilities          │
│ name/domain    │ skills / verifiers      │
├────────────────┼─────────────────────────┤
│ C Credentials  │ D Charter               │
│ trust / receipts│ rigor / rule count     │
└──────────────────────────────────────────┘
```

- 选中节点：高亮 + 右侧可预览 Blueprint Archive 摘要。  
- **禁止**旧「专职 Agent 单行头像 + 卫星 skills 虚线」作为 Org 默认（那是 Loops wiring 语法）。

### 4.2 Active Clone 卫星胶囊（Satellite Pills）

- 附着在父 Blueprint 节点外侧的小胶囊：标题缩写、status 点、预算火花。  
- 单击 → L3 Clean Clone Workspace。  
- 拖拽分离 **不**改变拓扑汇报关系；仅调整布局。  
- Auto-Fork 新生胶囊用短时运动（scale-in 150–200ms）出现。

### 4.3 节点预算

L2 可见语义节点 = 舱内 Blueprint 数 + Active Clone pills。  
若成员过多：聚合为「+N more」或按 status 分桶；**硬预算 ≤ 40**。超出必须聚合，禁止缩小到不可读。

---

## 5. L3 — Dual-mode Right Focus Drawer

宽度：桌面约 420–520px；小屏改为底部 sheet。  
模式切换 Segmented：`Blueprint Archive` | `Clean Clone Workspace`。

### 5.1 Blueprint Archive

- 版本、oneSentencePrompt、zones 详情、经验召回摘要、履历红acted case 列表。  
- CTA：`一句 Prompt 克隆` → 唤起 Main Prompt（预填表面 Organization + blueprintId 上下文）。  
- CTA：`从 Marketplace 升级 / 替换` → Roster 雇佣流。

### 5.2 Clean Clone Workspace（核心）

**必须严格分区**：

```text
┌─ Drawer Header: clone title / status / budget ─╮
│ Live Execution Strip (collapsible)             │
│  └─ tool logs, commands, diffs (noisy)         │
├────────────────────────────────────────────────┤
│ Clean Human↔Bot Decision Chat                  │
│  └─ decisions, briefs, questions only          │
├────────────────────────────────────────────────┤
│ Input (NEVER disabled) + steering badges       │
└────────────────────────────────────────────────┘
```

#### Live Execution Strip

- 默认折叠为单行「运行中 · 最近工具」；展开虚拟列表。  
- 数据：`clone.tool_log` push。  
- **不得**与决策聊天混流。

#### Decision Chat

- 只呈现：Coordinator 摘要、Decision 提问、人类指令、转向 ACK。  
- 不刷 raw tool JSON。

#### 输入框不灭

- Worker `running` / `verifying` 时输入框仍可提交。  
- 发送后本地 optimistic badge，待 `steering.ack` 校正。

#### 转向 Badge

| Badge | 文案 | 对应 class |
|-------|------|------------|
| hot | `⚡ 已热注入` | `live_steer` |
| queue | `⏭ 已排入下一步` | `append` |
| fork | `🔀 已另开并行分身` | `auto_fork` |

Conflict Gate **不**亮成功 badge；改为升起 Decision Card 并可选把 Clone 标为 `awaiting_human`。

---

## 6. Executive Triage Strip & Decision Card

### 6.1 Triage Strip

- 钉在 Organization Tab 顶端（画布上方），高度紧凑。  
- 显示 open DecisionCard 计数与最高 severity。  
- 点击展开卡片栈（最多强调 3 张；其余「查看全部」）。

### 6.2 Decision Card UI

| 元素 | 规格 |
|------|------|
| 标题 / 正文 | `LocalizedText` 按 UI 语言 |
| Severity | `irreversible_high_risk` 最强对比；`nice_to_have` 弱化 |
| Variant 色相 | advisory / approval / conflict / budget / org_expansion 用语义 token，**避免**紫系默认 AI 皮肤 |
| 动作 | 一键 `采纳` / `驳回` / `追问`（映射 accept / reject / ask_more） |
| Spotlight | 确认前/悬停时 Command Map 相机 Focus+Context 聚光 `spotlight.*` |

### 6.3 Focus+Context 相机

- 聚光目标放大至可读；其余降对比（不卸载，免丢上下文）。  
- `prefers-reduced-motion: reduce` 时跳过平移动画，瞬时切相机。

---

## 7. Command Map ↔ Roster & Credentials

### 7.1 切换

- 画布左上或 Stage 近旁的 view toggle。  
- 状态写入 `Organization.defaultView`（本地偏好可覆盖）。

### 7.2 Roster 视图

表格/列表列建议：

| 列 | 内容 |
|----|------|
| Bot | Blueprint 显示名 |
| Pod | 所属舱 |
| Domain / Rigor | zones |
| Trust | credentials.trustTier |
| Active Clones | 计数 + 状态点 |
| Actions | Clone / Swap / Retire |

### 7.3 Marketplace 雇佣 / 替换

- 入口：Roster CTA 或 Blueprint Archive。  
- 流程：浏览 catalog → 对比 credentials → 确认替换 memberBlueprintIds。  
- Org self-expansion：Lead Bot 提案 `DecisionCard.org_expansion`（新舱 / 新岗位 / 晋升规则）→ 人采纳后写 store。

---

## 8. 一句 Prompt Clone & Rule Diff Card × Main Prompt

### 8.1 触发

1. Blueprint Archive CTA  
2. L2 节点右键「Clone with prompt…」  
3. 全局 Main Prompt 在 Organization 表面识别 clone 意图  

### 8.2 Main Prompt 叠层用法

复用 stacked composer：

1. 下层 `innerCard`：用户编辑 mission prompt。  
2. 若服务端返回 Rule Diff：在 **upperDrawer** 或 innerCard 上方嵌入 **Rule Diff Card**（对比表）。  
3. 用户确认 → `confirmMainPromptRoute` / Org 专用 `createCloneFromPrompt`。  
4. Esc 阶梯沿用 `MainPromptHost`：先关下拉/Diff → 再关 composer → 不关 Org Tab。

### 8.3 Rule Diff Card 内容

- 行：规则指纹 / statement。  
- 列：Blueprint 基线 · 提案 Patch · 冲突标记。  
- 冲突行强制人裁（勾选 keep parent / take patch）后才能创建 Clone。

---

## 9. 运动、无障碍、性能预算

### 9.1 有意运动（至少 2–3）

1. L1→L2 相机 zoom + 舱就地展开。  
2. Decision Card spotlight Focus+Context。  
3. Clone pill / steering badge 的短时出现反馈。  

禁止无意义循环 glow、粒子、彩虹描边。

### 9.2 无障碍

- 全部主操作可达键盘：扇区、expand、drawer 模式、采纳/驳回/追问、发送。  
- 焦点环可见；badge 不只靠颜色（附文字）。  
- `prefers-reduced-motion` 降级。  
- 文案走 i18n（`en.ts` / `zh.ts` 新增 `organizationV2.*` 命名空间）。

### 9.3 性能

| 预算 | 值 |
|------|----|
| 同屏 semantic nodes | ≤ 40 |
| L3 tool log | 虚拟列表；默认折叠 |
| 嵌套页面跳转 | **0**（Org 内） |
| Triage 强调卡 | ≤ 3 |

---

## 10. 建议组件树（落地时）

```text
projectos/workbench/src/components/OrganizationV2/
  OrganizationV2Canvas.tsx          # Tab root
  CommandMap/
    PodMacroLayer.tsx               # L1
    PodExpansionLayer.tsx           # L2
    BotFourZoneNode.tsx
    CloneSatellitePill.tsx
  Drawer/
    FocusDrawer.tsx                 # L3 shell
    BlueprintArchive.tsx
    CleanCloneWorkspace.tsx
    LiveExecutionStrip.tsx
    CloneDecisionChat.tsx
    SteeringBadgeRow.tsx
  Triage/
    ExecutiveTriageStrip.tsx
    DecisionCard.tsx
  Roster/
    RosterCredentialsView.tsx
    HireSwapPanel.tsx
  Diff/
    RuleDiffCard.tsx
  camera/
    focusContextCamera.ts
  state/
    organizationV2Store.ts          # Zustand or existing store style
```

`CenterPanel` 在 `'organization'` 分支挂载 `OrganizationV2Canvas`。  
`LoopGraphOverlay` 改由其他入口（例如 graphs 二级或显式 Loops 命令）打开——迁移细节见 04。

---

## 11. 与 Chat / Specialist 的边界

- Org Decision Chat **不是** 右侧 `ChatPanel` 的替身；可「在 Chat 打开副本」但默认抽屉内闭环。  
- `SpecialistPanel` 的覆盖率 / Next-up 语义被 Decision Card + Blueprint Archive 吸收；过渡期可只读深链，不在 Org 内嵌旧面板。

---

## 12. UI 验收金句（抽样）

1. 打开 Organization：看到 Pod 宏观，而不是 Loop 节点海。  
2. 展开工程舱：四区 Bot 节点 + clone pills，无页面跳转。  
3. 进入 Clone：工具日志与决策聊天分离；运行中仍可输入。  
4. 发送「立刻先别改 API」→ 出现 `⚡ 已热注入`。  
5. 发送「同时开一个 graph UI 分身」→ `🔀` + 新 pill + 可选 Rule Diff。  
6. 预算硬顶 → Triage 升起 budget 卡；可驳回。  
7. Stage Radial 点 Organization → 进 v2 Canvas；塌缩胶囊仍呼出 Main Prompt。  
8. Main Prompt 在 Org 表面不再误投递到 Loops authoring。
