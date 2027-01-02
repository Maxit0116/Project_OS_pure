# Project OS Workbench — UI/UX 优化审查清单

**日期：** 2026-12-23  
**状态：** 只读审查。本文件列出全部可优化点与对应方案，尚未改 UI。  
**标准：** Quiet Precision — 减文案、统一边线与内边距、`--tech-*` token、实心表面、无玻璃/模糊、密度来自工作内容。  
**范围：** `projectos/workbench/src` 全工作台。  
**用法：** 后续按 ID 逐条实现。实现时以本文件各模块正文为准；文首索引只作导航。跨模块重复项保留各自 ID，实现时先做共享层再做模块层。

---

## 0. 怎么用这份文档

1. 先看 **§3 实现波次** 和 **§4 P0 总表**。
2. 打开对应模块章节，按 ID 读「问题 + 优化方案」。
3. 每做完一条，在该 ID 后标注完成；不要跳过细节项。P2 里有大量对齐、token、copy、a11y 缺口。
4. 共享层（M0 token/原语、M2 overlay 骨架、M15 文案与横切）先做，模块层后做，避免每个表面各改一套。

本轮 **没有** 改代码。视觉走查受限制：部分模块因无法打开本地工程或 Electron 窗口，结论以源码为准。

---

## 1. 审查方法与覆盖

19 个并行审查面，全部完成。每个 finding 都带位置、问题和优化方案。

| 模块 | 范围 | 约 finding 数 |
|---|---|---:|
| M0 | Token、全局样式、`ui/` 原语、Cursor UI 规则 | 160 |
| M1 | App Shell、标题栏、Stage Rail、欢迎页 | 90 |
| M2 | GraphOverlay 共享骨架 / header / close / rail | 40 |
| M3 | Toast、通知、命令面板、语音、错误对话框 | 108 |
| M4 | Bottom Dock 与 Terminal | 50 |
| M5 | 左栏、文件树、Outline、停靠 rail | 36 |
| M6 | 主 Chat 与 Composer | 65 |
| M7 | Function Map | 56 |
| M8 | Code / Diff / 编辑器 chrome | 30 |
| M9 | Spatial Captures / Compose Hub | 50 |
| M10 | Sessions Graph | 95 |
| M11 | Organization / Loop Graph | 72 |
| M12 | Diagram Graph / Wireframe | 40 |
| M13 | Reminder Graph | 82 |
| M14a/b | GitHub Graph / Browser | 68 |
| M14c | Agent Flow / Pool / Workforce | 78 |
| M14d/e | Marketplace / Product Lab / Settings | 69 |
| M15a | 文案与 i18n 减法 | 116 |
| M15b/c/d | 横切 hex / 半径 / 字号 / 间距 / 主题 / a11y | 14 组（覆盖 71+ 文件） |

合计约 **1319** 个带 ID 的条目。M15b/c/d 是分组清单，组内还有文件级样本。

---

## 2. 抽查核实（高严重度）

以下 P0 已对照源码，结论成立：

| ID | 核实 |
|---|---|
| M0-53 | `Button.module.css` 在 primary/secondary/mode 的 `:active` 使用 `scale(0.98)` |
| M0-63 | `Chip.module.css` 仍用 `--glass-border` |
| M0-139 / M3-21 | `WorkbenchErrorBoundary` 崩溃文案硬编码英文，主按钮 `color: #fff` |
| M1-01 | `RightPanel.module.css` `.header { overflow: hidden }` 会裁切 tab 菜单 |
| M3-01 / M3-48 | `CommandPalette` 未 `createPortal`，也没有 `role="dialog"` |
| M3-04 | `pushToast` 默认 `autoDismiss = 5000`，error 也会自动消失 |
| M4-01 | Map bleed 仍放行 `[data-terminal-dock]`，活体 dock 是 `data-bottom-dock` |
| M5-01 | Organization 停靠 rail 用 `revealedIds` 控制展开，hover 才 `isRevealed` |
| M5-02 | Function Map 左栏 detail `height: 100%` |
| M6-02 | Chat 在 `sessionsLoading` 时渲染 `null` |
| M9-35 | `hubMotion.module.css` 仍有 live `backdrop-filter: blur(6px)` |
| M10-01 | “Move to Misc” 在 `shouldHardDeleteInsteadOfMisc` 为真时直接 `deleteSession` |
| M11-05 | Loop CSS 使用未定义的 `--tech-danger`，回退到 neon hex |

---

## 3. 建议实现波次

后续逐条实现时，按这个顺序比按模块号更稳：

1. **共享契约：** M0 token/原语/规则、M2 overlay 36px header、M15b token/z-index。没有这一层，模块改完还会漂。
2. **打断主路径的缺陷：** M1-01/02/03、M3 堆叠与模态、M4 bleed、M5 左栏裁切、M6 composer/空白加载、M8 diff 工具条、M10 误删与多选、M14c jump menu。
3. **身份分叉：** Function Map 彩虹边、Loop SaaS 卡、GitHub GitKraken 色、Marketplace 商店网格、Reminder 协作聊天第二套产品、Compose Hub 第二套视觉。
4. **文案减法：** M15a 以及各模块 empty/helper。
5. **P2 细节：** 半径、字号、inset、死 CSS、focus、图标字形。

---

## 4. 跨模块重复（实现时不要各改各的）

| 主题 | 主责 | 模块会再次出现 |
|---|---|---|
| `--tech-*` vs `--color-*` vs `--glass-*` | M0、M15b | 几乎所有表面 |
| 未定义 `--tech-danger` / hex 回退 | M11-05、M15b | Loop、Session、GitHub、Agent Pool |
| Overlay header 未锁 36px、Stage Rail 碰撞 | M2 | GitHub、Diagram、Loop、Spatial |
| 999px pill、12px 半径、Button scale | M0、M15b | Chat、Reminder、Terminal、Pool |
| 空态长文案、Hint/Desc | M15a | Captures、Chat、Welcome、Settings |
| 未标注 `×`、lucide 以外字形 | M15b-08/14 | LeftPanel、Dock、Agent Flow、Voice |
| z-index 魔法数 | M3-02、M15b-13 | Account menu、palette、capture menu、hub modal |
| 浅色主题硬编码深色 | M15b-09 | Browser `#1c1c24`、Diagram `#181818`、hub `rgba(255,255,255)` |

---

## 5. P0 总表

P0 = 主路径损坏、身份分叉、对比度失败、或会教后续实现走回玻璃/彩虹体系。完整问题与方案见各模块正文。

### M0 设计系统

| ID | 问题 | 方案 |
|---|---|---|
| M0-05 | Chip / Skeleton / ErrorBoundary 仍读 `--glass-*` | 改 `--tech-border*`，再清玻璃 token |
| M0-06 | UI 原语混用 `--color-*` 与 `--tech-*` | chrome 只用 `--tech-*` |
| M0-07 | `--color-*` 与 `--tech-*` 两套平行色板 | `--tech-*` 为唯一公开名 |
| M0-08 | 玻璃 bleed token 仍在，浅色 panel 半透明 | 删 bleed，浅色改实心 chrome |
| M0-09 | 半径契约与 4/6/8 不一致，无 4px token | 发布 `--radius-xs/sm/md`，停用 12px 默认 |
| M0-10 | 缺 `--icon-size` / `--control-height` / `--overlay-header-height` / `--inset-panel` | 补 token 并绑到原语 |
| M0-14 | 浅色语义色仍是 iOS 绿红 | 浅色与深色共用同一 `--tech-*` 色相 |
| M0-28 | `.tech-button-*` 与 `ui/Button` 两套按钮 | 只保留 `ui/Button` |
| M0-29 | `.tech-field` 与 TextInput 分叉 | 字段走原语 |
| M0-30 | layout 仍挂 `glass-panel-edge-*` | 改名为 tech panel class |
| M0-45 | `architecture.mdc` 仍教 frost glass | 改写为 solid tech chrome |
| M0-46 | `liquid-glass-ui.mdc` 名称与数值过期 | 改名为 tech theme 规则并同步 token |
| M0-53 | Button 按下缩放 0.98 | 去掉 scale，只用填充变化 |
| M0-63 | Chip 仍是玻璃边 + 旧色 | 绑 `--tech-*` |
| M0-73 | TabBar 无方向键 / roving tabindex | 接上已有 `rovingTabKeyboard` |
| M0-139 | ErrorBoundary 硬编码英文 | i18n |

### M1 壳层

| ID | 问题 | 方案 |
|---|---|---|
| M1-01 | 右栏 header `overflow: hidden` 裁切 Chat/Harness 菜单 | header 改为 visible |
| M1-02 | 账户菜单画在侧栏下面 | portal 或抬高 z-index |
| M1-03 | Stage Rail hover 条挡住 Mac 标题栏拖拽 | 热区移到 chrome 下方 |
| M1-04 | Mac 只有 28px 条，非 Mac 只有 48px 顶栏 | 始终挂 48px 顶栏，Mac 28px 只负责灯与拖拽 |

### M2 Overlay 骨架

| ID | 问题 | 方案 |
|---|---|---|
| M2-01 | header 是 min-height 36，实际 38–40 | 锁死 36px |
| M2-02 | leading/trailing 侵入 Stage Rail 中带 | 限制宽度，溢出进菜单 |
| M2-20 | Spatial Capture 用英文 Exit 胶囊关闭 | 共享图标关闭 |
| M2-28 | GitHub header 过载并带 hex chip | 图标动作 + token 色 |
| M2-34 | Loop settle bar 与 rename 占中带 | settle 下移，标题走共享 header |

### M3 反馈层

| ID | 问题 | 方案 |
|---|---|---|
| M3-01 | palette/voice 被 Function Map bleed 困在低 stacking context | portal 到 body |
| M3-02 | 反馈层 z-index 无 token | 发布 `--z-*` |
| M3-04 | 错误 toast 5 秒自动消失 | error 不自动消失 |
| M3-15 | 错误对话框无 focus trap | trap + 背景不可 Tab |
| M3-21 | 崩溃主按钮白字打在浅灰 accent 上 | 用 `--tech-accent-foreground` |
| M3-27 | 欢迎页 ⌘⇧N 藏 toast 却不打开通知中心 | 欢迎页忽略快捷键或仍挂中心 |
| M3-28 | 通知中心不是真模态 | 注册 overlay、trap、aria-modal |
| M3-48 | 命令面板不是 dialog | portal + dialog + trap |
| M3-80 | 若重挂 DiffReadyBanner，300ms 就消失 | 先修 linger 再挂 |

### M4 Bottom Dock

本模块审查未标 P0。最高优先是 P1：重复关闭、demo 按钮、map bleed 选择器、切视图卸载 xterm。见 M4 正文。

### M5 左栏

| ID | 问题 | 方案 |
|---|---|---|
| M5-01 | Organization 停靠文件夹只能 hover 展开 | 停靠态点击/始终展开 |
| M5-02 | Map detail `height: 100%` 裁切 Agents HUD | 去掉 100% 高度，HUD 钉住 |
| M5-03 | 文件树选中与 hover 同一填充 | hover 用 muted，选中用 accent-subtle |

### M6 Chat

| ID | 问题 | 方案 |
|---|---|---|
| M6-01 | Composer 是文档流底栏，不是浮动 dock | 绝对定位 dock + `--chat-dock-h` |
| M6-02 | session 加载时 transcript 空白 | 保留 chrome，给一行加载态 |
| M6-03 | debug CTA 无样式且与 debug 面板重复 | 删重复行 |
| M6-04 | context 加载用整卡 Skeleton | 单条 12px bar |

### M7 Function Map

| ID | 问题 | 方案 |
|---|---|---|
| M7-01 | 关系边五色彩虹 | 结构边统一 muted，关系用虚线/线宽 |
| M7-02 | 运行节点发光、呼吸、整块染色 | 1px 语义边 + 状态点 |
| M7-03 | live badge 骑在节点顶并与标题碰撞 | 收进节点内一枚状态 chip |
| M7-04 | 选中覆盖 live/error 边框 | live 拥有边框，选中另层 |
| M7-05 | scan 卡 Tailwind 回退，浅色对比失败 | 只用 `--tech-*` |
| M7-06 | 工具栏、focus chip、scan 卡抢顶带 | 收成一行 chrome |
| M7-07 | 底栏控件与 unmapped rail 基线不一致 | 统一 12px inset |
| M7-08 | C4 形状与 Feature 卡片两套节点语言 | 画布只保留一种节点原语 |

### M8 Code / Diff

| ID | 问题 | 方案 |
|---|---|---|
| M8-01 | Editor/Diff 子 tab 叠在文件 tab 上，两套语言 | 同一 35px chrome 行 |
| M8-02 | Diff 文件卡套卡 | 拉平成工作区列表 |
| M8-03 | Apply/Undo 随内容滚走，且全是 primary | sticky 工具条，主次按钮分开 |
| M8-04 | 活体编辑器看不到 Save / Unsaved | tab 尾部脏标记 + ⌘S |

### M9 Spatial Captures

| ID | 问题 | 方案 |
|---|---|---|
| M9-16 | 捕获菜单 z-index 70，侧栏 90，菜单被挡住 | 抬到侧栏之上 |
| M9-25 | Stencil 分类彩虹色 | muted 处理 |
| M9-26 | Live stub 绿 accent + `#041016` 字 | `--tech-accent` / foreground |
| M9-34 | GitHub 卫星卡 86px 裁切主操作 | 按内容增高或滚动 |
| M9-35 | Hub 第二套彩虹 + live blur | 统一卫星 chrome，去掉 blur |

### M10 Sessions

| ID | 问题 | 方案 |
|---|---|---|
| M10-01 | “Move to Misc” 可能直接硬删除 | 删除改 Trash 文案并确认 |
| M10-02 | Shift 多选没有可见选中态 | 选中环 + 数量 |
| M10-03 | 卡片标题键盘打不开 | click/Enter 打开 |
| M10-04 | 滚轮缩放不以指针为原点 | 指针锚点缩放；滚轮平移 |

### M11 Organization / Loop

| ID | 问题 | 方案 |
|---|---|---|
| M11-01 | Recover/settle 使用 neon 红黄绿 | `--tech-error/warning/success` |
| M11-02 | Run 状态点 Tailwind 色 | 同一套 status token |
| M11-03 | SaaS 节点是 n8n 卡 | 回到 6px Agent/Human 节点 |
| M11-04 | 对比 fixture 自建 navy 主题 | 用真实 `tokens.css` |
| M11-05 | `--tech-danger` 未定义，回退 neon | 改 `--tech-error` |
| M11-06 | 主按钮白字打在灰 accent 上 | `--tech-accent-foreground` |
| M11-07 | Agent/Human/Config 粉彩 | 图标 + 标签，去分类彩虹 |
| M11-08 | Layer 六色糖果框 | 中性虚线框 |
| M11-09 | Review path 第二套 neon | token + 虚线 |
| M11-10 | Duty checklist 完成/阻塞 neon | success/error token |
| M11-11 | SaaS 徽章永远中文 | i18n |
| M11-12 | SaaS 节点丢掉 duty/status | 与其他节点同一 body |

### M12 Diagram / Wireframe

| ID | 问题 | 方案 |
|---|---|---|
| M12-01 | Sample toolbar 出现在生产 overlay header | `import.meta.env.DEV` |
| M12-02 | Fallback banner 用样品金 `#d3a76a` | token accent |
| M12-03 | Diagram composer 无可见 focus ring | `--tech-shadow-focus` |

### M13 Reminder

| ID | 问题 | 方案 |
|---|---|---|
| M13-01 | 协作 transcript 是 messenger 气泡 | 改成主 Chat 的 6px 文章行 |
| M13-02 | 协作 composer 是 22px 胶囊 | 复用 PromptComposer 几何 |
| M13-03 | 协作 composer 与主 Chat / Day-plan 三套工具条 | 一个 composer 原语 |
| M13-04 | 协作面板第二套产品 chrome | 对齐主 Chat |
| M13-05 | 协作配色/头像/反应与主 Chat 分叉 | 去掉色相身份与反应条 |
| M13-27 | Reminder 通知中心标题/嵌套问题 | 见 M13 正文 |

### M14a GitHub / M14b Browser

| ID | 问题 | 方案 |
|---|---|---|
| M14a-01 | 泳道 8 色 GitKraken 盘 | 3–4 个 muted lane token |
| M14a-02 | 节点 kind 用 GitHub neon | 中性 + 真状态色 |
| M14a-03 | dirty/clean/danger hex | `--tech-warning/success/error` |
| M14a-04 | 详情面板 `#fca5a5` | `--tech-error` |
| M14a-05 | JS inline 泳道 hex，无法跟主题 | CSS 变量 |
| M14a-06 | GitHub header 塞满中带 | 共享 overlay header 槽位 |
| M14b-01 | Browser chrome `#1c1c24` | `--tech-bg-*` |
| M14b-02 | HTML 预览白底冲进卡片 | 预览与 chrome 分离，chrome 跟 token |
| M14b-03 | sample doc shell 自带色板 | 预览可保留内容色，外框跟 token |
| M14b-04 | Browser sample toolbar 进生产 | DEV gate |
| M14b-05 | Browser 面板半径/边线与 overlay 不一致 | 跟 GraphOverlayFrame |

### M14c Agent Flow

| ID | 问题 | 方案 |
|---|---|---|
| M14c-01 | Pool lane 用 GitHub `#3fb950` / `#f85149` 回退 | 只用 success/error token |
| M14c-02 | Pool header live/pause 同样 neon | token mix，paused 用 warning |
| M14c-03 | Decision tree 展开态仍有 GitHub 回退 | 去掉 hex |
| M14c-04 | 头像缩写 `#fff` | `--tech-accent-foreground` |
| M14c-05 | hover 边回退 `rgba(255,255,255,0.16)` | `--tech-border-strong` |
| M14c-06 | Timeline 用 `#3d9a62` 与未定义 `--color-danger` | success/error token |
| M14c-07 | Chat 活动摘要错误只靠颜色点 | token + 图标/文字 |
| M14c-08 | Workforce Assembly Tailwind hex | `--tech-*` |
| M14c-09 | Draft 主按钮字 `#111` | `--tech-accent-foreground` |
| M14c-10 | Jump menu 被 row `overflow: hidden` 裁切 | portal 或 overflow visible |
| M14c-11 | Running 也显示 Done | 仅 `awaiting_user_done` 显示 Done |
| M14c-12 | History “current” 永远画成 running 绿 | 跟真实 `task.status` |
| M14c-13 | complete 时头像状态点隐藏 | 完成也保留形状信号 |
| M14c-14 | 已下线 waterfall 仍带 hex 与纯色 kind | 删除或 token 化 |
| M14c-15 | Span inspector 原始英文状态 | 若恢复则 i18n + token |
| M14c-16 | Policy “Needs approval” 画成 failed 红 | ask 用 warning |
| M14c-17 | retry 次数用 error 红 | retry 用 warning |
| M14c-18 | queued 与 running 同一色 | 分状态 token + 文字 |

### M14d Marketplace / M14e Settings

| ID | 问题 | 方案 |
|---|---|---|
| M14d-01 | 目录是 SaaS 商店网格 | 改成密集列表 |
| M14d-02 | 卡片是商品砖 | 工具行 |
| M14d-03 | 发布者首字母彩虹砖 | 单色图标 |
| M14d-04 | 每个 tab 都有 intro/helper | 删教学段 |
| M14e-01 | DeskDive 金 `#d3a76a` 回退 | token |
| M14e-02 | Settings 默认堆 helper | 只留标签 |
| M14e-03 | Settings 侧栏 inset 14/12/8 混用 | 统一 12px |
| M14e-31 | ProductLab 借用 2px mode 边的 refinement 卡 | 安静 1px 卡 |

### M15 文案与横切

| ID | 问题 | 方案 |
|---|---|---|
| M15a-01 | Overlay / Spatial 画布硬编码英文教学句 | i18n + 减到动作本身 |
| M15a-02 | Loop SaaS 徽章仅中文 | i18n |
| M15b-08 | 部分 `×` 无 aria-label | 补 label，换成 Lucide X |
| M15b-09 | 多处硬编码深色画布，浅色无覆盖 | 改 token，浅色 QA |

---

## 6. 模块正文

以下各章是对应审查的完整结果。每一条都有位置、问题和优化方案。实现时以这些正文为准。



---

# M0 — 设计系统与原语

# M0 — Design System & Primitives audit

Read-only. Scope: `tokens.css`, `global.css`, `motion.css`, `theme.ts`, every `components/ui/**` source, and `.cursor/rules/{architecture,liquid-glass-ui,coding-standard}.mdc`. Quiet Precision is the standard.

## Inventory (counts + samples)

**M0-01** · P2 · `projectos/workbench/src/components/ui/**/*.module.css`  
**Problem:** Hardcoded hex is rare in UI modules but still present. Count: **2 lines / 2 files**. Samples: `WorkbenchErrorBoundary.module.css:50` `color: #fff`; `tabStrip/TabStrip.module.css:105` `#d4a017`. Workbench-wide `*.module.css`: **455 hex lines / 71 of 237 files** (out of M0, shows token leakage). `tokens.css` itself has **110** hex literals (allowed at the token source, but many duplicate `--tech-*`).  
**Plan:** Replace the two UI fallbacks with tokens. Later sweep feature modules; keep hex only in `tokens.css`.

**M0-02** · P1 · `projectos/workbench/src/components/ui/**/*.module.css`  
**Problem:** Padding almost never uses `--space-*`. UI non-zero padding without `--space-*`: **20 declarations**. `--space-*` appears in only **5 / 20** UI CSS files (`EmptyState`, `Skeleton`, `ToastContainer`, `AgentActivityIndicator`, `WorkbenchErrorBoundary`). Workbench-wide non-token padding: **1215**. Samples: `Button.module.css:25,30`; `Chip.module.css:7` `3px 10px`; `TextInput.module.css:23` `7px 10px`; `Toast.module.css:17` `10px 10px 10px 12px`; `WorkbenchErrorDialog.module.css:50` `14px 16px 0`.  
**Plan:** Map control padding to `--space-xs/sm/md` (and new `--inset-panel`). Ban 3/7/9/10/14px in primitives.

**M0-03** · P1 · UI `border-radius`  
**Problem:** Off-scale literal in UI: **`Checkbox.module.css:73` `5px`**. `--radius-sm` is **6px**, so Chip/Skeleton/ErrorBoundary “small” radius is control radius, not 4px. `--radius-lg` is **12px**. Workbench `*.module.css` literals outside 0/4/6/8: **213** (includes 999px pills). UI also uses `50%` circles and Switch `999px` (allowed).  
**Plan:** Add `--radius-xs: 4px`. Point Chip/small chrome at 4px. Cap overlays at 8px. Stop shipping `--radius-lg: 12px` as a default.

**M0-04** · P2 · UI `font-size`  
**Problem:** Hardcoded sizes on the allowed scale: EmptyState `16px`/`13px`, Switch `13px`/`12px`, Toast dismiss `14px`. Off-scale: Avatar `calc(var(--avatar-size) * 0.4)`. Token `--font-size-2xl: 28px` sits outside 11/12/13/14/16/20. Workbench literal font-sizes outside that scale: **387** (e.g. 9px, 10px, 12.5px).  
**Plan:** Use `--font-size-*` only. Delete or quarantine `--font-size-2xl`. Clamp Avatar type to the scale.

**M0-05** · P0 · `--glass-*` in UI  
**Problem:** **3 UI files** still read glass tokens: `Chip.module.css:9` `--glass-border`; `Skeleton.module.css:19` `--glass-border-subtle`; `WorkbenchErrorBoundary.module.css:46` `--glass-border`. `tokens.css` still defines **46** `--glass-*` lines, including live blur bleed `52px` / saturate `220%`. Workbench-wide `--glass-*` still appears in **~40 CSS files**.  
**Plan:** Retarget those three primitives to `--tech-border*`. Then delete unused `--glass-*` after a workbench sweep.

**M0-06** · P0 · `--color-*` vs `--tech-*` in UI modules  
**Problem:** `--tech-*` usage: Button 17, Toast 16, TextInput 13, TabBar 12, ErrorDialog 11, Checkbox 11, Switch 11, TextArea 10, Select 8, Avatar 7, TabStrip 3. `--color-*` usage: TabStrip 16, Chip 7, ThinkingOrb 5, ErrorBoundary 5, Skeleton 4, EmptyState 3, AgentActivityIndicator 3. Mix in one primitive: TabStrip uses `--color-*` plus `--tech-shadow-*`.  
**Plan:** One surface language: `--tech-*` for chrome/text/border/shadow. Keep `--color-*` only as private aliases inside `tokens.css` until removed.

---

## Tokens — `projectos/workbench/src/styles/tokens.css`

**M0-07** · P0 · `tokens.css:1–197` and `:199–363`  
**Problem:** Two parallel palettes (`--color-*` and `--tech-*`) describe the same layers. Reviewers cannot tell which is canonical. Light `--tech-bg-elevated: #ffffff` (`:299`) diverges from `--color-bg-elevated: rgba(255,255,255,0.95)` (`:207`); light muted is `#ececee` (`:300`) vs translucent `--color-bg-muted` (`:208`).  
**Plan:** Make `--tech-*` the only public names. Alias or delete `--color-*`. Solid fills in both themes.

**M0-08** · P0 · `tokens.css:34–57, 206, 226–244`  
**Problem:** Glass stack remains the compatibility layer. Blur radii are `0px`, but `--glass-blur-bleed: 52px` and `--glass-saturate-bleed: 220%` are still live. Light `--glass-panel-surface: rgba(255,255,255,0.36)` (`:206`) is a translucent frost fill; dark maps it to solid chrome (`:12`).  
**Plan:** Remove bleed tokens. Make light panel surface solid `--tech-bg-chrome`. After consumers migrate, drop `--glass-*`.

**M0-09** · P0 · `tokens.css:373–381`  
**Problem:** Radius contract disagrees with Quiet Precision. `--radius-sm: 6px`, `--radius-md: 8px`, `--radius-lg: 12px`. No `--radius-xs: 4px`. `--radius-pill` aliases `--radius-sm` (6px), so “pill” is a rounded rect. `--radius-glass-*` still exist; `--radius-glass-xl` equals `lg`. `liquid-glass-ui.mdc:76` still says glass radii were 14–34px.  
**Plan:** Publish `--radius-none: 0`, `--radius-xs: 4px`, `--radius-sm: 6px`, `--radius-md: 8px`, `--radius-pill: 999px`. Delete `--radius-lg` / `--radius-glass-*` from new UI.

**M0-10** · P0 · `tokens.css` (missing)  
**Problem:** Quiet Precision tokens are absent: `--icon-size` (14/16), `--control-height` (sm/md), `--overlay-header-height: 36px`, `--inset-panel: 12px`. Primitives invent 22px, 28px, 7px, 10px, 14px instead.  
**Plan:** Add those four tokens and bind Button, inputs, Toast dismiss, TabBar, overlay headers, panel padding to them.

**M0-11** · P1 · `tokens.css:366–371`  
**Problem:** Space scale is named `xs/sm/md/lg/xl/2xl` (4/8/12/16/24/32). Shared inset 12px exists as `--space-md` but is not named as panel inset. No `--space-0`. `--space-2xl` is unused.  
**Plan:** Keep 4px base. Add `--inset-panel: var(--space-md)`. Document that 6/10/14px are off-grid.

**M0-12** · P1 · `tokens.css:386–392`  
**Problem:** Type scale includes `--font-size-2xl: 28px`, outside the allowed 11–20 set. No line-height tokens, so primitives use 1.4 / 1.45 / 1.5 ad hoc.  
**Plan:** Remove 28px from UI tokens. Add `--line-height-ui: 1.4` and `--line-height-body: 1.5`.

**M0-13** · P1 · `tokens.css:394–397`  
**Problem:** Four weights (400/500/600/700). Quiet Precision wants at most two weights per surface. Primitives mix 500, 550, 600. `--font-weight-bold` invites a third weight.  
**Plan:** Keep 400 + 500 as UI defaults; 600 only for selected/emphasis. Drop 700 from workbench UI.

**M0-14** · P0 · `tokens.css:199–264` vs dark `:19–77`  
**Problem:** Light/dark semantic parity is broken. Light error/warning/success subtles and diff gutters still use iOS values (`#34c759`, `#ff3b30`, `rgba(255,59,48,…)`) while dark uses muted `#c94f47` / `#3a9a58`. Same status reads as a different product.  
**Plan:** Derive light subtles from the same `--tech-error/warning/success` hues as dark.

**M0-15** · P1 · `tokens.css:104–114` (dark only)  
**Problem:** `--map3d-*` is defined only on the dark/root block. Light theme inherits dark 3D greys (`#94a3b8`, `#475569`, …).  
**Plan:** Add a full light `--map3d-*` set, or move map tokens out of the shared chrome file.

**M0-16** · P1 · `tokens.css:75, 261`  
**Problem:** Dark `--color-code-bg: #0d0d14` is a blue-black leftover beside neutral `#181818` editor chrome.  
**Plan:** Set code bg from `--tech-bg-*` neutrals in both themes.

**M0-17** · P1 · `tokens.css:55, 242`  
**Problem:** `--glass-bg-bleed` still uses `rgba(18, 18, 30, 0.03)` (purple-tinted) in dark.  
**Plan:** Delete bleed tokens with the glass stack.

**M0-18** · P1 · `tokens.css` missing `--tech-*` semantics  
**Problem:** No `--tech-error-subtle`, `--tech-warning-subtle`, `--tech-success-subtle`, `--tech-hover`, `--tech-shimmer`, `--tech-scrim`, `--tech-violet`, `--tech-code-bg`. Primitives and TabStrip keep using `--color-hover-overlay`, `--color-shimmer-mid`, `--color-error-subtle`.  
**Plan:** Add the `--tech-*` semantic set and migrate UI.

**M0-19** · P2 · `tokens.css:32, 224`  
**Problem:** `--color-violet` has no `--tech-violet`. Map edges still consume the legacy name.  
**Plan:** Add `--tech-violet` or fold violet into a documented non-chrome palette.

**M0-20** · P2 · `tokens.css:459`  
**Problem:** `--chat-mode-plan: #c98518` is a raw hex beside tokenized ask/debug.  
**Plan:** Point plan mode at `--tech-warning` or a named `--tech-mode-plan`.

**M0-21** · P2 · `tokens.css:403–417`  
**Problem:** Markdown preview padding `26px` / `20px` and heading border `--glass-border-subtle` sit off the 4px/12px grid and glass-free rule.  
**Plan:** Use `--inset-panel` / `--space-*` and `--tech-border-subtle`.

**M0-22** · P2 · `tokens.css:419–429`  
**Problem:** `--duration-fast: 120ms` vs many primitives falling back to `150ms`. `--ease-spring` is a renamed `--ease-out`. `--duration-slow` equals panel 200ms, so “slow” is not slower.  
**Plan:** One duration table. Delete the spring alias or give it a real curve. Align primitive fallbacks to `--duration-fast`.

**M0-23** · P2 · `tokens.css:431–432`  
**Problem:** `--titlebar-height: 28px` and `--topbar-height: 48px` have no relation to overlay header 36px. Chrome heights feel like three products.  
**Plan:** Document chrome vs overlay heights; set `--overlay-header-height: 36px`.

**M0-24** · P2 · `tokens.css:173–176`  
**Problem:** `--tech-shadow-sm` is a 1px highlight, not a drop shadow. Callers treat it as elevation.  
**Plan:** Rename to `--tech-hairline-highlight` or set `none` for in-flow panels.

**M0-25** · P2 · `tokens.css:154–164, 328–337`  
**Problem:** Neon live-graph / pool-kind hues live in the core token file next to Quiet Precision neutrals.  
**Plan:** Move feature palettes to a scoped token sheet so chrome stays grey/semantic only.

**M0-26** · P2 · `tokens.css:22, 214`  
**Problem:** Muted text alpha is `0.46` dark vs `0.40` light. Small contrast drift across themes.  
**Plan:** Tune both to the same contrast target on `--tech-bg-chrome`.

**M0-27** · P2 · `tokens.css:1–5, 91–94`  
**Problem:** Comments still document hex identity (`#141414`, `#181818`) as the source of truth.  
**Plan:** Comment token names, not hex, so modules never copy the literals.

---

## Global + motion

**M0-28** · P0 · `global.css:227–254` vs `components/ui/Button.tsx`  
**Problem:** `.tech-button-primary/secondary` duplicate `ui/Button` with hardcoded `padding: 8px 16px`, `font-weight: 500`, `150ms`, radius `6px`. `liquid-glass-ui.mdc:70` still recommends the utility classes. Two button systems.  
**Plan:** Make `ui/Button` the only button. Delete or alias `.tech-button-*` to Button styles. Update the rule.

**M0-29** · P0 · `global.css:262–320` vs `TextInput` / `TextArea`  
**Problem:** `.tech-field` duplicates field primitives (`padding: 8px 10px`, `:focus` rings). `C4NodeDetailDrawer.tsx:934` still applies `tech-field` on a raw textarea, so one composer is a third field look.  
**Plan:** Route all fields through `TextInput`/`TextArea`. Keep `.tech-field` only as a temporary alias of the primitive CSS.

**M0-30** · P0 · `global.css:56–135`  
**Problem:** `.glass-nav`, `.glass-overlay`, `.glass-panel-edge-*` still ship. Layout still applies them: `LeftPanel.tsx:94`, `RightPanel.tsx:52`, `BottomDockPanel.tsx:82`, `TerminalPanel.tsx:68`. `liquid-glass-ui.mdc:96` claims they are unused.  
**Plan:** Rename to tech panel classes. Update layout call sites. Then delete `.glass-*`.

**M0-31** · P1 · `global.css:31–36`  
**Problem:** Every `button`/`input`/`textarea` gets a global `:focus-visible` ring. Checkbox then adds a second ring on `.box` (`Checkbox.module.css:24–29`). Select is omitted from the global list (`select` never appears).  
**Plan:** One focus recipe on primitives. Include `select`. Stop double rings.

**M0-32** · P1 · `global.css:31–35, 299–304`  
**Problem:** Fields and `.tech-field` style `:focus` as well as `:focus-visible`, so mouse click shows the keyboard ring. Coding standard asks for `:focus-visible` only.  
**Plan:** Drop `:focus` ring rules; keep `:focus-visible`.

**M0-33** · P1 · `global.css:221–224, 227–248, 262–271`  
**Problem:** `.tech-card`, buttons, and fields hardcode radius/padding/duration instead of tokens. `.tech-surface-hover` uses `200ms` (`:208`) beside `--duration-normal: 180ms`.  
**Plan:** Bind utilities to radius/space/duration tokens or delete utilities that duplicate primitives.

**M0-34** · P2 · `global.css:42–50`  
**Problem:** Scrollbar thumb radius `4px` is hardcoded; width `8px` is hardcoded.  
**Plan:** Use `--radius-xs` and a space token.

**M0-35** · P2 · `global.css:137–154`  
**Problem:** `.map-artifact-tab-ghost` uses `padding: 4px 10px`, `z-index: 1000`, radius `6px 6px 0 0`. Off-grid 10px; z-index bypasses `--z-*`.  
**Plan:** Tokenize padding and z-index; 8px or 12px horizontal pad.

**M0-36** · P2 · `global.css:91, 125–135`  
**Problem:** Chrome comment still cites `#141414`. `prefers-reduced-transparency` still resets `backdrop-filter` on already-solid panels.  
**Plan:** Drop glass media-query branches. Comment with token names.

**M0-37** · P2 · `global.css:322–327`  
**Problem:** `.tech-no-glass` is a migration hammer (`!important`) still documented as a utility.  
**Plan:** Remove after glass class deletion.

**M0-38** · P2 · `global.css:38–40`  
**Problem:** All anchors are `--tech-accent`. In dark, accent is grey; links lose a distinct affordance and collide with selected text.  
**Plan:** Use `--tech-text-primary` + underline, or a dedicated link token.

**M0-39** · P2 · `global.css:18–24`  
**Problem:** `background-attachment: fixed` on a solid canvas is leftover mesh behavior.  
**Plan:** Drop fixed attachment.

**M0-40** · P1 · `motion.css:12–20, 123–140`  
**Problem:** Animations are still named `glassEnter` / `.glass-enter` / `.glass-overlay-enter` / `.glass-slide-*` and are still applied (`CommandPalette.tsx:395`, `LeftPanel.tsx:104`, `RightPanel.tsx:64`, `WorkbenchTopBar.tsx:39`, composer menus). Identity still says glass.  
**Plan:** Rename to `overlayEnter` / `panelSlide*`. Update call sites.

**M0-41** · P1 · `motion.css:66–68`  
**Problem:** `nodeErrorPulse` hardcodes `rgba(255, 69, 58, 0.4)` (iOS red), not `--tech-error`.  
**Plan:** Use `color-mix` on `--tech-error`.

**M0-42** · P1 · `motion.css:103–110`  
**Problem:** `satelliteEnterBottom` uses `scale(0.96)`, a layout-shifting press-like motion.  
**Plan:** Opacity + translate only.

**M0-43** · P2 · `motion.css:76–77, 148–161`  
**Problem:** `flashHighlight` uses `--color-accent-subtle`. Pulse/flash durations are raw `1.2s` / `0.6s` / `0.4s` / `0.3s`.  
**Plan:** `--tech-accent-subtle` and duration tokens (or documented exceptions).

**M0-44** · P2 · `motion.css:1–9`  
**Problem:** `fadeSlideUp` translates `8px` (OK) but is unnamed as a primitive enter; overlays invent their own 16px/220ms motion (`Toast.module.css:1–9`).  
**Plan:** One enter recipe for overlays.

---

## Cursor rules (stale glass)

**M0-45** · P0 · `.cursor/rules/architecture.mdc:32–33, 40–42, 57`  
**Problem:** Architecture still orders frost glass Tier A on `layout/`, Tier B `GlassLens` refraction, `apple-inspired-ui` recipes, and “extend glass surface patterns.” Agents following this rule rebuild the deprecated identity.  
**Plan:** Rewrite layer rules to solid `--tech-*` chrome, `ui/` primitives, no Glass tier.

**M0-46** · P0 · `.cursor/rules/liquid-glass-ui.mdc:1, 26–27, 70, 76, 96`  
**Problem:** File is still named liquid-glass. Token table is stale: text `rgba(255,255,255,0.92)` vs actual `rgba(220,220,222,0.92)`; accent `#ececec` vs actual `#c4c4c8`. Utility table promotes `.tech-button-*`. Radius note still cites 14–34px glass. Legacy section says glass classes are unused (false). Rule `alwaysApply: false`.  
**Plan:** Rename to `tech-theme-ui.mdc`. Sync the table to `tokens.css`. Point buttons/fields at `ui/` primitives. Set always-apply for workbench UI.

**M0-47** · P1 · `.cursor/rules/liquid-glass-ui.mdc:74–76`  
**Problem:** Radius rule says `4px` controls / `6px` cards, but tokens set `--radius-sm` to 6px and UI buttons use 6px. Implementers cannot satisfy both.  
**Plan:** Align the rule, tokens, and primitives to 4/6/8.

**M0-48** · P1 · `.cursor/rules/liquid-glass-ui.mdc:82–85`  
**Problem:** Motion rule says 150–300ms; tokens use 120/180/200ms. Infinite decorative motion is banned, but Skeleton shimmer and live pulses are infinite (status, but undocumented).  
**Plan:** Cite token durations. Allow infinite motion only for live status, with reduced-motion.

**M0-49** · P1 · `.cursor/rules/coding-standard.mdc:40–41, 4`  
**Problem:** A11y still says “Glass overlays” and `--color-text-primary`. Glob is `*.{ts,tsx}` only, so CSS module violations are outside the coding-standard rule.  
**Plan:** Tech-theme wording. Extend glob to `css`. Require `--tech-*` and `--space-*`.

**M0-50** · P1 · `.cursor/rules/architecture.mdc:4`, `liquid-glass-ui.mdc:4`, `coding-standard.mdc:4`  
**Problem:** UI rules are not always applied. Stale glass guidance wins whenever a glob misses.  
**Plan:** `alwaysApply: true` for workbench UI rules, or a single Quiet Precision rule.

**M0-51** · P2 · `.cursor/rules/architecture.mdc:42` + `.cursor/skills/apple-inspired-ui/SKILL.md`  
**Problem:** Architecture still points new surfaces at the deprecated Apple skill, which still documents Tier B `GlassLens` recipes after a deprecation banner.  
**Plan:** Remove the skill pointer. Keep the skill archived, not referenced.

**M0-52** · P2 · `liquid-glass-ui.mdc:78–80`  
**Problem:** Shadows guidance puts `--tech-shadow-sm` on panels. Quiet Precision chrome is hairline + tone, not panel drop shadow.  
**Plan:** Shadows only on floating overlays (`md`/`lg`). Panels use border/tone.

---

## Button

**M0-53** · P0 · `Button.module.css:45–47, 64–66, 102–104`  
**Problem:** Primary, secondary, and mode scale to `0.98` on press. Quiet Precision forbids layout-shifting press. Danger/ghost do not scale, so press behavior is inconsistent.  
**Plan:** Delete `transform: scale`. Pressed = darker/muted fill only.

**M0-54** · P1 · `Button.module.css:107–114`  
**Problem:** Reduced-motion only clears transform on `.primary:hover`, not `:active`, and not secondary/mode. Scale still runs for those variants. Hover never set transform anyway.  
**Plan:** After removing scale, drop the dead media query or use it for transitions only.

**M0-55** · P1 · `Button.module.css:17–21`  
**Problem:** Disabled still sets `backdrop-filter: none`. Glass leftover on a solid button.  
**Plan:** Opacity + `cursor` only.

**M0-56** · P1 · `Button.module.css:4, 24–31`  
**Problem:** Radius `6px` and padding `4px 12px` / `8px 16px` are hardcoded. No `--control-height`, so Button md, TabBar tab, and TextInput do not share a height.  
**Plan:** Height tokens + `--space-*` padding. Icon-only size using `--icon-size`.

**M0-57** · P1 · `Button.module.css:68–88`  
**Problem:** Danger and ghost have hover but no `:active` fill. Pressed state is missing.  
**Plan:** Add pressed backgrounds for every variant.

**M0-58** · P2 · `Button.module.css:55–57`  
**Problem:** `[data-theme='light'] .secondary { background: transparent; }` repeats the base rule. Dead override.  
**Plan:** Delete.

**M0-59** · P2 · `Button.module.css:98–105`  
**Problem:** Mode hover/active uses `filter: brightness()`, which muddies light theme and is not a token state.  
**Plan:** `color-mix` on `--mode-color`.

**M0-60** · P2 · `Button.tsx:5–8`  
**Problem:** No `iconOnly`, `loading`, or `aria-busy`. Icon-only usage depends on callers remembering `aria-label`. No min-width for square icon buttons.  
**Plan:** Add `iconOnly` + required label; loading disables and keeps width.

**M0-61** · P2 · `Button.module.css:31` vs fields `font-size-sm`  
**Problem:** Button md is 13px; TextInput/Select md is 12px. Adjacent toolbar controls disagree.  
**Plan:** One control type size (12px) for md; 11px for sm.

**M0-62** · P2 · `Button.tsx:22`  
**Problem:** `styles[variant]` / `styles[size]` can yield `undefined` if a bad prop slips through.  
**Plan:** Explicit class maps.

---

## Chip

**M0-63** · P0 · `Chip.module.css:8–11, 21–28`  
**Problem:** Chip still paints with `--glass-border` and `--color-bg-muted` / `--color-accent*`. This is the primitive named in the brief: glass identity on a core control.  
**Plan:** `--tech-bg-muted`, `--tech-border`, `--tech-accent`, `--tech-text-*`.

**M0-64** · P1 · `Chip.module.css:7`  
**Problem:** `padding: 3px 10px` is off the 4px grid. Chip height will not match Button sm.  
**Plan:** `padding: var(--space-xs) var(--space-sm)` and a control height.

**M0-65** · P1 · `Chip.module.css:6`  
**Problem:** All chips are `font-family: var(--font-mono)`, including human labels (mode, route, stereotype). Looks like code tags everywhere.  
**Plan:** Sans by default; `mono` prop for file/id chips.

**M0-66** · P1 · `Chip.module.css` (no `:focus-visible`, `:disabled`, `:active`)  
**Problem:** Keyboard focus relies on the global button ring only. `ComposerControlBar.tsx:195–198` and `ComposerModeSwitch.tsx:171–178` pass `disabled`, but Chip CSS never styles disabled. Hover still runs (`button.chip:hover` without `:not(:disabled)`), so disabled chips still flash accent.  
**Plan:** Add focus-visible, disabled opacity, pressed fill, hover gated on enabled.

**M0-67** · P1 · `Chip.tsx:10–31`  
**Problem:** `asButton` defaults true, but a button renders only when `onClick` is set. Otherwise a `<span>` receives `ButtonHTMLAttributes` (`disabled`, `aria-*`). Toggle chips do not set `aria-pressed`. `active` is visual only.  
**Plan:** Explicit `as="button" | "span"`. Set `aria-pressed` when used as a toggle.

**M0-68** · P2 · `Chip.module.css:10`  
**Problem:** `border-radius: var(--radius-sm)` is 6px. Small chips should be 4px or true 999px pills.  
**Plan:** `--radius-xs` or `--radius-pill: 999px`.

**M0-69** · P2 · `Chip.module.css:13`  
**Problem:** Single-line `transition` dump; no reduced-motion guard (global reduce exists, but primitive should own it).  
**Plan:** Match Button’s reduced-motion block.

**M0-70** · P2 · `Chip.module.css:20–23` vs `:25–28`  
**Problem:** Hover and active share the same accent wash. Hovered inactive chips look selected.  
**Plan:** Hover = muted fill; selected = accent border + accent-subtle.

---

## TabBar

**M0-71** · P1 · `TabBar.module.css:7–8, 19–20, 86–101`  
**Problem:** `backdrop-filter: none` and a reduced-transparency block remain on a solid bar. Dead glass plumbing.  
**Plan:** Delete filter properties and the transparency query.

**M0-72** · P1 · `TabBar.tsx:16`  
**Problem:** Comment still says “frosted panel shell.”  
**Plan:** “nested = inside an existing panel surface.”

**M0-73** · P0 · `TabBar.tsx:55–87` + unused `rovingTabKeyboard.ts`  
**Problem:** Tabs have `role="tab"` but no arrow/Home/End handling, no roving `tabIndex`, no `aria-controls`. `rovingTabKeyboard.ts` and its test exist and are unused. Keyboard users tab through every tab.  
**Plan:** Wire `nextRovingTabIndex` / `focusTabAtIndex`. `tabIndex={selected ? 0 : -1}`.

**M0-74** · P1 · `TabBar.module.css:70–84`  
**Problem:** `.tab:hover` (0,2,1) beats `.active` (0,1,0), so the selected tab paints the same muted fill as hover and covers the indicator. Selected and hovered look alike.  
**Plan:** `.tab:hover:not(.active)` and keep selected on the indicator only.

**M0-75** · P1 · `TabBar.module.css:24, 53, 66`  
**Problem:** Nested pad `2px`, tab gap `6px`, sm pad `6px 12px` break 4/8 rhythm.  
**Plan:** 4px nested pad; 4px or 8px gaps; sm pad `4px 8px` or `4px 12px`.

**M0-76** · P2 · `TabBar.module.css:44–47, 75–77`  
**Problem:** Light-theme overrides repeat the same `--tech-bg-muted` as dark. Dead CSS.  
**Plan:** Delete.

**M0-77** · P2 · `TabBar.module.css:40`  
**Problem:** Indicator animates width/transform with no `prefers-reduced-motion` (global kill exists).  
**Plan:** Local reduced-motion: `transition: none`.

**M0-78** · P2 · `TabBar.tsx:56–59`  
**Problem:** `tablist` has no accessible name. Center/left panels with multiple TabBars are unnamed.  
**Plan:** Required `aria-label` or `aria-labelledby`.

**M0-79** · P2 · `TabBar.module.css:14`  
**Problem:** `overflow: hidden` clips tab focus rings.  
**Plan:** `overflow: visible` or inset rings.

**M0-80** · P2 · `TabBar.tsx:4–8`  
**Problem:** No disabled tab, no icon slot, badge is an unstyled `ReactNode`.  
**Plan:** Optional `disabled`, icon (14/16), badge styled as Chip.

**M0-81** · P2 · `TabBar.module.css:81`  
**Problem:** Selected weight is 600 while Button uses 500. Two emphasis weights in one toolbar.  
**Plan:** Selected = 500 + indicator; reserve 600 for titles.

---

## TextInput / TextArea / Select

**M0-82** · P1 · `TextInput.module.css:23` vs `TextArea.module.css:24` vs `Select.module.css:24` vs `global.css:270`  
**Problem:** Control padding is `7px 10px`, `8px 10px`, `7px 28px 7px 10px`, and `.tech-field` `8px 10px`. Stacked fields misalign by 1px.  
**Plan:** One `--control-height` and shared padding (`8px 10px` or token equivalent).

**M0-83** · P1 · `TextInput.module.css:75`, `TextArea.module.css:69`  
**Problem:** sm padding `6px 9px` is off-grid.  
**Plan:** `4px 8px` or `8px` with smaller height token.

**M0-84** · P2 · `TextInput.module.css:4`, `TextArea.module.css:4`, `Select.module.css:4`  
**Problem:** Label gap `6px` hardcoded, not `--space-*`.  
**Plan:** `--space-xs` (4) or `--space-sm` (8).

**M0-85** · P1 · `TextInput.module.css:51–56`, `TextArea.module.css:54–58`, `Select.module.css:45–49`  
**Problem:** `:focus` draws the ring on mouse click.  
**Plan:** `:focus-visible` only; keep border-strong on focus if needed without the ring.

**M0-86** · P2 · `TextInput.module.css:37–39` (and TextArea/Select/Checkbox/Switch)  
**Problem:** Fallbacks `--duration-fast, 150ms` disagree with the real token `120ms`. Copy-paste from `.tech-field`.  
**Plan:** `var(--duration-fast)` with no fallback.

**M0-87** · P1 · TextInput / TextArea / Select  
**Problem:** No `invalid` / error border, no helper/error slot. Forms cannot show field errors with the primitive.  
**Plan:** `aria-invalid` styles using `--tech-error` / `--tech-error-border`. Optional error text that does not repeat the label.

**M0-88** · P1 · `TextInput.tsx:14`, `TextArea.tsx:24`, `Select.tsx:15`  
**Problem:** Ids from `label.toLowerCase().replace(/\s+/g, '-')` collide when two fields share a label (“Name”).  
**Plan:** `useId()`.

**M0-89** · P1 · `Select.tsx`  
**Problem:** No `forwardRef`, no `size="sm"`, no `mono`. Select cannot match TextInput toolbars.  
**Plan:** Align the Select API with TextInput.

**M0-90** · P1 · `Select.module.css:58–75`  
**Problem:** Chevron is an inline SVG data-URI mask, 10×10, not lucide. Architecture: lucide-react only, no ad-hoc SVG. Size is outside 14/16.  
**Plan:** Absolutely positioned `ChevronDown` at 14px, `aria-hidden`.

**M0-91** · P2 · `Select.module.css:61–62`  
**Problem:** Chevron `bottom: 12px` is magic and assumes unlabeled/labeled geometry.  
**Plan:** Center on the select box, not the field wrapper.

**M0-92** · P1 · `TextInput.module.css`, `TextArea.module.css`, `Select.module.css`, `global.css:.tech-field`  
**Problem:** Four copies of the same field chrome. Drift (padding, line-height 1.4 vs 1.45) is already visible.  
**Plan:** One shared field class or CSS module partial.

**M0-93** · P2 · `TextInput.tsx:25`, `TextArea.tsx:28`, `Select.tsx:17`  
**Problem:** Wrapper is always `<label>`, even with no label. Unlabeled fields become empty labels.  
**Plan:** Use `<div>` when `label` is absent; `htmlFor` only when labeled.

**M0-94** · P2 · `TextInput.module.css:10–12` (and siblings)  
**Problem:** Labels use hardcoded `font-weight: 500` and `letter-spacing: 0.01em`.  
**Plan:** `--font-weight-medium`; drop tracking.

**M0-95** · P2 · `TextArea.module.css:33, 71`  
**Problem:** md line-height 1.45, sm 1.4; TextInput is 1.4.  
**Plan:** One `--line-height-ui`.

---

## Checkbox / Switch

**M0-96** · P1 · `Checkbox.tsx:21, 34`  
**Problem:** Check icon is 10px / 12px with `strokeWidth={3}`. Standard is lucide 14/16. The mark looks heavy and undersized.  
**Plan:** 14px icon in a 16px box; stroke 2.

**M0-97** · P1 · `Checkbox.module.css:73`  
**Problem:** md box radius `5px` is off the 0/4/6/8 set.  
**Plan:** 4px.

**M0-98** · P1 · `Checkbox.tsx:23–37`  
**Problem:** Unlabeled checkbox has no accessible name. Primitive does not require `aria-label`.  
**Plan:** Require `label` or `aria-label`.

**M0-99** · P1 · `Checkbox.module.css:24–29` + `global.css:31–35`  
**Problem:** Root `:focus-visible` clears outline but not the global `box-shadow`, then `.box` adds another ring. Double focus halo.  
**Plan:** `box-shadow: none` on the root; ring the box only.

**M0-100** · P2 · `Checkbox.module.css`  
**Problem:** No pressed state. Hover ignores checked boxes except border. `margin-top: 1px/2px` optical hacks.  
**Plan:** Pressed fill; align with `align-items: center` and control line-height.

**M0-101** · P2 · `Checkbox.module.css:6`  
**Problem:** `gap: 8px` hardcoded.  
**Plan:** `var(--space-sm)`.

**M0-102** · P1 · `Switch.module.css:16–17, 23`  
**Problem:** Label `font-size: 13px; font-weight: 550`; description `12px`; `margin-top: 3px`. Weight 550 is not in the token set.  
**Plan:** `--font-size-md` / `--font-size-sm`, weight 500/400, `--space-xs`.

**M0-103** · P1 · `Switch.tsx:20–45`  
**Problem:** With a visible label, the `role="switch"` button has no `aria-labelledby` / `aria-label`. Screen readers get an unnamed switch. `className` lands on the row, not the control. `...rest` (including `id`) also lands on the inner button, splitting the public API.  
**Plan:** `aria-labelledby={labelId}`. Put `className` on the row always. Document rest targeting.

**M0-104** · P2 · `Switch.module.css:8, 75`  
**Problem:** Description is a second line under the label (OK if additive). Thumb shadow `rgba(0,0,0,0.35)` is hardcoded and dark-only; light thumb still uses a heavy black shadow.  
**Plan:** `--tech-shadow-sm` or no thumb shadow. Tune light.

**M0-105** · P2 · `Switch.module.css:47–50, 62–65`  
**Problem:** Hover on the on-track does not change fill. No `:active`. Off-track hover uses `color-mix` instead of a token.  
**Plan:** `--tech-bg-muted` hover; pressed inset; on-track hover `--tech-accent-strong`.

**M0-106** · P2 · `Switch.module.css:5`  
**Problem:** Row gap `16px` hardcoded.  
**Plan:** `var(--space-lg)`.

---

## EmptyState / Toast / Skeleton

**M0-107** · P1 · `EmptyState.module.css:23–26`  
**Problem:** Title is hardcoded `16px` / `600`. Quiet Precision panel titles should sit at 13–14px. 16px reads as a page heading inside a side pane.  
**Plan:** `--font-size-base` (14) or `--font-size-md` (13), weight 500.

**M0-108** · P1 · `EmptyState.module.css:13, 26, 33`  
**Problem:** Colors are `--color-text-*`, not `--tech-text-*`.  
**Plan:** Switch to `--tech-text-*`.

**M0-109** · P2 · `EmptyState.module.css:7`  
**Problem:** Padding `--space-lg` (16px) vs shared inset 12px.  
**Plan:** `--inset-panel`.

**M0-110** · P2 · `EmptyState.tsx:15`  
**Problem:** Title is a `<p>`, not a heading. Empty panes have no outline heading.  
**Plan:** `<h2>` or `role="heading"` at the compact size.

**M0-111** · P2 · `EmptyState.tsx:16`  
**Problem:** Description is optional; callers usually pass a second sentence. Fine when it adds the next action. If description restates the title, that is copy duplication at call sites.  
**Plan:** Document: description = why + next step, never a repeat of `title`.

**M0-112** · P2 · `EmptyState.module.css:17–20`  
**Problem:** Icon box forces `svg { 16px }` but callers pass lucide without `aria-hidden` in several places (`CenterPanel.tsx:141`). Decorative icons can leak into the accessibility tree.  
**Plan:** EmptyState wraps `icon` in `aria-hidden`.

**M0-113** · P1 · `Toast.tsx:4–5, 37–38` + `ToastContainer.tsx:1–7`  
**Problem:** Toast primitives import the workbench store, swipe hook, and i18n. Architecture: `ui/` has no business logic.  
**Plan:** Presentational Toast; container/store wiring stays in layout/notifications.

**M0-114** · P1 · `Toast.module.css:15–17`  
**Problem:** `gap: 10px`, `padding: 10px 10px 10px 12px` off-grid.  
**Plan:** `--space-sm` / `--inset-panel`.

**M0-115** · P1 · `Toast.tsx:27–32`  
**Problem:** `warning` and `error` share `AlertTriangle`. Users cannot tell severity from the icon. Icon color stays muted for all types (`Toast.module.css:101`).  
**Plan:** Distinct lucide icons; tint with `--tech-warning` / `--tech-error` (plus text, not color alone).

**M0-116** · P1 · `Toast.tsx:128, 137`  
**Problem:** Chevron and dismiss `X` are 12px, below 14/16.  
**Plan:** 14px icons. Dismiss hit target `--control-height` sm (keep 22px only if height token says so; prefer 24px).

**M0-117** · P2 · `Toast.module.css:150–153`  
**Problem:** Dismiss hover changes color only; background stays transparent. Weak hover.  
**Plan:** `--tech-bg-muted` hover fill.

**M0-118** · P2 · `Toast.module.css:26–32, 70–73, 90–96`  
**Problem:** Motion uses raw `220ms` / `380ms` / `323ms` and custom cubics, not duration/ease tokens.  
**Plan:** `--duration-*` + `--ease-out`. Keep swipe physics in the hook, named.

**M0-119** · P2 · `Toast.module.css:119, 145`  
**Problem:** Action `font-weight: 600`; dismiss `font-size: 14px` leftover on a button that only shows an icon.  
**Plan:** Weight 500; drop unused font-size.

**M0-120** · P2 · `Toast.tsx:99`  
**Problem:** `role="status"` for error toasts is polite, not assertive. Errors can be missed.  
**Plan:** `role="alert"` for `error`.

**M0-121** · P2 · `Toast.module.css:32`  
**Problem:** `will-change: transform, opacity` is always on.  
**Plan:** Set only while swiping.

**M0-122** · P1 · `Skeleton.module.css:3–6, 18–19`  
**Problem:** Skeleton uses `--color-bg-muted`, `--color-shimmer-mid`, `--color-bg-elevated`, `--glass-border-subtle`. Glass + legacy colors on a listed primitive.  
**Plan:** `--tech-bg-muted`, `--tech-shimmer`, `--tech-bg-elevated`, `--tech-border-subtle`.

**M0-123** · P2 · `Skeleton.tsx:9, 22–24`  
**Problem:** Default bar 16px; card title bar 20px; lines 14px. Off the type scale as layout metrics, and 20px matches `--font-size-xl`.  
**Plan:** Heights 12 / 16 from space/type tokens.

**M0-124** · P2 · `Skeleton.module.css:9, 23–26`  
**Problem:** Shimmer is infinite 1.2s. Reduced-motion is handled. No `role="status"` / visually hidden “Loading”.  
**Plan:** Parent loading region owns the live text; keep skeleton `aria-hidden`.

**M0-125** · P2 · `Skeleton.module.css:10, 20`  
**Problem:** `--radius-sm` (6) and `--radius-md` (8) — card 8px is overlay-scale, OK-ish; bone 6px is chunky for a 12px bar.  
**Plan:** Bones `--radius-xs` 4px.

---

## Other `ui/` surfaces

**M0-126** · P2 · `Icon.tsx` + `Icon.module.css`  
**Problem:** `Icon` is unused anywhere in `src`. Default size 16 is correct, but there is no 14/16 clamp and no `aria-hidden` default. Dead primitive.  
**Plan:** Either adopt it as the only lucide wrapper (clamp 14|16, decorative by default) or delete it.

**M0-127** · P1 · `Avatar.module.css:34–45`  
**Problem:** Fallback fill/text are hardcoded `hsl(...)`, not tokens. Type is `calc(size * 0.4)`, off-scale. Default size 28.  
**Plan:** Tokenized neutral fallback or a documented identity palette. Clamp initials to 11/12px. Size from a small set (16/20/24/32).

**M0-128** · P2 · `Avatar.tsx:38, 75`  
**Problem:** `name.slice(0, 2)` breaks on non-BMP / combining characters. Status dot has no text alternative (parent is `aria-hidden` by default).  
**Plan:** Grapheme-safe initials. If not decorative, include status in `aria-label`.

**M0-129** · P1 · `ThinkingOrb.tsx:1–18, 21–24`  
**Problem:** Still typed from `thinking-orbs` (`OrbSize`, `OrbTheme`, `speed`, `paused`) but the component ignores size/theme/speed and draws a dot. `package.json` still depends on `thinking-orbs`. Dead API.  
**Plan:** Local state union. Drop the dependency. Rename toward `StatusDot` if the orb is gone.

**M0-130** · P1 · `ThinkingOrb.module.css:3–16` vs `LiveStatusPulse.module.css:3–4`  
**Problem:** Static/live thinking dots are 8px; `LiveStatusPulse` default is 6px. `AgentActivityIndicator` still computes unused `size` 20 / 64 (`ThinkingOrb.tsx` drops `size`). Pill variant used to be a 64px orb.  
**Plan:** One 8px status dot. Remove unused size props.

**M0-131** · P1 · `ThinkingOrb.tsx:26–30` + `ThinkingOrb.module.css:19–21`  
**Problem:** `listening` is treated as live, so it renders the breathing accent pulse and never shows the warning fill. Listening state is dead CSS.  
**Plan:** Treat listening as its own static/warning marker, or map it in the live palette on purpose.

**M0-132** · P1 · `ThinkingOrb.module.css` + `AgentActivityIndicator.module.css`  
**Problem:** `--color-accent/warning/error/text-*` instead of `--tech-*`.  
**Plan:** Retokenize.

**M0-133** · P2 · `AgentActivityIndicator.tsx:31–41`  
**Problem:** Root `aria-label={label}` plus inner orb `aria-label={label}` plus visible `LiveStatusPulse` text triples the same string.  
**Plan:** Visible text is the name; hide decorative dots.

**M0-134** · P2 · `LiveStatusPulse.module.css:11, 23–24`  
**Problem:** Breath cycles `1.4s` / `1.5s` and `--ease-out` fallback. Infinite, which is OK for live status, but durations are not tokens.  
**Plan:** Document live-status exception; use `--ease-out` without fallback.

**M0-135** · P1 · `WorkbenchErrorDialog.module.css:45–51`  
**Problem:** Overlay header is `padding: 14px 16px 0`, not a 36px header. Quiet Precision overlay header is 36px.  
**Plan:** `height: var(--overlay-header-height)` (36), inset 12px, vertically centered.

**M0-136** · P1 · `WorkbenchErrorDialog.module.css:4, 8, 50, 102`  
**Problem:** `z-index: 2200` bypasses `--z-*`. Overlay pad 24px; body pad `10px 16px 16px`. Off-grid 10/14/24.  
**Plan:** `--z-notification-overlay` or a dialog z token. Padding 12/16/24 from space tokens; 12px inset preferred.

**M0-137** · P2 · `WorkbenchErrorDialog.tsx:65–72`  
**Problem:** Close control is a one-off 28×28 button, not `Button` ghost iconOnly. No pressed state.  
**Plan:** Shared icon button primitive, 14/16 icon, `aria-label`.

**M0-138** · P2 · `WorkbenchErrorDialog.tsx`  
**Problem:** Initial focus on the dialog; no focus trap. Escape is handled. Tab can leave the modal.  
**Plan:** Focus trap or native `<dialog>`.

**M0-139** · P0 · `WorkbenchErrorBoundary.tsx:38–46`  
**Problem:** Crash UI is hardcoded English (“Workbench hit a rendering error”, “Try again”, “Reload app”), against i18n rules. Class component vs coding standard.  
**Plan:** i18n strings. Functional boundary wrapper if required; copy through `useI18n` in the fallback.

**M0-140** · P1 · `WorkbenchErrorBoundary.module.css:10–11, 24, 37–52`  
**Problem:** `--color-*`, `--glass-border`, `#fff` on primary, custom buttons `padding: 8px 14px`. Does not use `ui/Button`.  
**Plan:** `--tech-*`, `Button` primary/secondary, `--tech-accent-foreground` instead of `#fff`.

**M0-141** · P1 · `tabStrip/TabStrip.module.css`  
**Problem:** Editor tab chrome is `--color-*` throughout, plus `--tech-shadow-md`. Dirty dot `#d4a017` fallback. Gap/margin 6px and 2px. Close hover uses error subtle (destructive cue on a close that is not delete-confirm).  
**Plan:** `--tech-*`. `--space-*`. Close hover = muted, not error, unless confirming delete.

**M0-142** · P2 · `TabStrip.module.css:157–178`  
**Problem:** Close is opacity 0 until hover/active/focus. Keyboard users who land on the tab may not see close until they tab again. `tabCloseReserved` avoids layout shift (good).  
**Plan:** Keep reserved space; show close at reduced opacity always, full on hover/focus.

**M0-143** · P2 · `TabStrip.module.css:164`  
**Problem:** Close radius `--radius-sm` (6px) on a 22px hit target.  
**Plan:** 4px; 24px target.

**M0-144** · P2 · `tabStrip/` missing `TabStrip.tsx`  
**Problem:** CSS module + drag hook live in `ui/tabStrip` without a component. `CodeEditorTabBar` imports the CSS directly. Primitive boundary is incomplete.  
**Plan:** Export a `TabStrip` component from `ui/`.

**M0-145** · P2 · `rovingTabKeyboard.ts`  
**Problem:** Helper is tested and unused by `TabBar`. Dead a11y infrastructure.  
**Plan:** Use it in TabBar (M0-73) and TabStrip.

**M0-146** · P1 · `components/ui` architecture  
**Problem:** Listed primitives omit Tooltip, Menu, Dialog, IconButton. Features invent overlay chrome (`WorkbenchErrorDialog`, `GlassLens radius={12}` at `RightPanelTabSelect.tsx:58`). 12px overlay radius violates 8px overlays.  
**Plan:** Add Dialog (header 36px, radius 8, inset 12) and IconButton. Cap GlassLens default/call sites at 8.

**M0-147** · P1 · `theme.ts` + tokens  
**Problem:** Theme switch only sets `data-theme`. Light token gaps (map3d, translucent elevated, iOS semantics, glass panel frost) become visible bugs, not just CSS debt.  
**Plan:** Treat light theme as a full token column; visual QA both themes on every primitive.

**M0-148** · P2 · `global.css:329–337`  
**Problem:** Reduced-motion globally nukes all animation, including live status, to `0.01ms`. LiveStatusPulse also sets `animation: none`. Double policy, OK, but Skeleton/status lose the documented reduced treatment if global already wins.  
**Plan:** Keep global kill; primitives still declare intent.

**M0-149** · P2 · Field / Button / TabBar heights (cross-cut)  
**Problem:** No shared control height: Button md ~ padding 8+13px type; input ~7px pad + 12px type; TabBar tab pad 8×16; Chip pad 3×10; Toast action height 22; ErrorDialog close 28. A settings row of mixed primitives will stair-step.  
**Plan:** `--control-height-sm: 24px`, `--control-height-md: 28px` (or 32). Bind all controls.

**M0-150** · P1 · Copy subtraction on primitives  
**Problem:** Switch `description` and EmptyState `description` are the only helper slots. Field primitives have label only (good). `description` on Switch is easy to misuse as a restated label. EmptyState callers always pass both title and description.  
**Plan:** Helper text only when it adds a constraint or next step. Primitive docs should say so.

**M0-151** · P2 · `Button.module.css:3` / fields  
**Problem:** `font: inherit` then override `font-size`. Inherited line-height from `body` is unspecified in `global.css`, so control height depends on UA.  
**Plan:** Set `--line-height-ui` on `body` and controls.

**M0-152** · P2 · `tokens.css:118–148`  
**Problem:** `--tech-*` mostly aliases `--color-*`, so “tech tokens only” still resolves through the legacy palette. Changing one side without the other is a silent theme bug (already true for light elevated/muted).  
**Plan:** Invert: `--tech-*` own the values; `--color-*` alias `--tech-*` until deleted.

**M0-153** · P2 · `WorkbenchErrorDialog.module.css:67–69`  
**Problem:** Dialog title is 13px/600. EmptyState title is 16px/600. Error boundary title is 16px/600. Three empty/error titles, two sizes.  
**Plan:** Overlay titles 13px/500 or 14px/500; empty states match.

**M0-154** · P2 · `Checkbox.tsx` vs native forms  
**Problem:** Button-based checkbox does not participate in native form submit/`name`. Same for Switch.  
**Plan:** Hidden native input or document that these are not form controls.

**M0-155** · P2 · `Select.module.css:18`  
**Problem:** `appearance: none` without a custom listbox means the OS dropdown remains. Acceptable for v1; chevron mismatch (M0-90) is the visible defect.  
**Plan:** Keep native menu; fix chevron and height.

**M0-156** · P2 · `global.css:26–28`  
**Problem:** `button { cursor: pointer }` applies to disabled buttons unless primitives override. Button/Chip set `not-allowed` only on Button disabled; Chip does not.  
**Plan:** `button:disabled { cursor: not-allowed }` globally.

**M0-157** · P1 · `Chip.module.css:16–17` + disabled callers  
**Problem:** `cursor: pointer` on `button.chip` stays pointer when disabled because Chip never sets disabled cursor.  
**Plan:** `button.chip:disabled { cursor: not-allowed; opacity: 0.45; }`.

**M0-158** · P2 · `TabBar.module.css:54`  
**Problem:** Tab pad `8px 16px` matches Button md, but tab radius is 4px while Button is 6px. Segmented tabs vs buttons disagree.  
**Plan:** Tabs 4px; buttons 6px — document that split. Keep it consistent.

**M0-159** · P2 · `EmptyState.module.css:34`  
**Problem:** Description `max-width: 320px` hardcoded.  
**Plan:** Token or `40ch`.

**M0-160** · P2 · `Skeleton.tsx:13–14`  
**Problem:** Width/height via inline style. Necessary for dynamic size, but bypasses tokens.  
**Plan:** Accept inline for runtime size; default height from tokens.

---

Highest-leverage P0 cluster: collapse to `--tech-*`; delete live `--glass-*` (Chip/Skeleton/ErrorBoundary first); stop Button press-scale; rewrite architecture/liquid-glass rules so they stop teaching frost glass; add `--icon-size`, `--control-height`, `--overlay-header-height`, `--inset-panel`, and a real 4px radius token.


---

# M1 — App Shell 与 Chrome

# M1 — App Shell & Chrome audit (Quiet Precision)

Read-only. Every file under `projectos/workbench/src/layout/**` plus `WelcomeScreen.tsx`, `WelcomeScreen.module.css`, `welcomeDialog.ts`. Standard: 12px inset, titlebar 28px, topbar 48px, `--tech-*` only, radius 0 on chrome, no glass, complete hover/focus/disabled, icon-only `aria-label`, lucide-react, one OS.

---

## P0

### M1-01
- **Severity:** P0
- **Location:** `RightPanel.module.css:93-103`; `RightPanelTabSelect.tsx:56-82`; `RightPanelTabSelect.module.css:55-60`
- **Problem:** `.header { overflow: hidden }` clips the absolutely positioned tab list (`top: calc(100% + 4px)`). Chat / Harness switching is visually broken.
- **Optimization plan:** Set `.header { overflow: visible }`. Keep clip on `.body` only. Raise menu `z-index` above panel chrome. Confirm the list paints fully at 253–480px widths.

### M1-02
- **Severity:** P0
- **Location:** `DesktopTitleBar.module.css:10-12`; `AppShell.module.css:18-21`; `AccountMenu.module.css:38-42`; `WorkbenchSidePanels.module.css:3-8`; `tokens.css:436-441`
- **Problem:** Account menu is `z-index: 80` inside titlebar/topbar stacking contexts (`z-index: 21` / `20`). Side panels are `z-index: 90` on `workbenchBody`. The open menu paints under the chat sidebar.
- **Optimization plan:** Portal the menu to `document.body` (or raise chrome stacking above `--z-workbench-side-panel`). Give the menu a token above 90 and below `--z-notification-rail` (120). Re-test with the right panel open.

### M1-03
- **Severity:** P0
- **Location:** `WorkbenchStageRail.module.css:51-66`; `WorkbenchStageRail.tsx:102-108`; `DesktopTitleBar.tsx:29-36`
- **Problem:** `.reach` is a 240×28px `no-drag` hit strip over the Mac titlebar center. That kills window drag and double-click zoom on the only remaining centered drag zone. The strip is also too short to cover a 48px non-Mac topbar.
- **Optimization plan:** Reveal the rail from a peep/hover zone *below* chrome, or a 4–6px lip that keeps `-webkit-app-region: drag` on the titlebar. If a reach strip stays, exclude it from double-click targets and size it with `--topbar-height` on non-Mac.

### M1-04
- **Severity:** P0
- **Location:** `WorkbenchTopBar.tsx:8,30-33,39`; `DesktopTitleBar.tsx:15-56`; `AppShell.tsx:157-158`; `tokens.css:431-432`
- **Problem:** Mac mounts only the 28px titlebar and `WorkbenchTopBar` returns `null`. Non-Mac mounts only the 48px topbar. Surfaces, heights, and action placement no longer form one OS grid.
- **Optimization plan:** Always mount a 48px topbar with the same 12px inset, project context, and actions. Keep the 28px Mac strip as drag + traffic lights only. Match Windows/Linux the same way under the native frame.

---

## P1 — Chrome grid, Mac drift, Stage Rail

### M1-05
- **Severity:** P1
- **Location:** `DesktopTitleBar.module.css:2-16`; `WorkbenchChromeActions.module.css:9-17`
- **Problem:** Titlebar is `height: 28px` with `box-sizing: border-box` and a 1px bottom border (inner ~27px). Compact settings/pin/account buttons are 28×28 and collide with the border.
- **Optimization plan:** Use `height: var(--titlebar-height)` with `border-bottom` outside the content box, or size compact controls to 22–24px so they sit inside 28px with even padding.

### M1-06
- **Severity:** P1
- **Location:** `DesktopTitleBar.module.css:19-21`; `macTitleBarChrome.ts:5-21`
- **Problem:** Windowed left pad is a hard `78px`. Traffic lights start at `x: 14`. Fullscreen drops to `12px`. The 78px value is not on the 12px grid and will drift if cluster metrics change.
- **Optimization plan:** Tokenize `--mac-traffic-light-inset` from `MAC_TRAFFIC_LIGHT_X_PX` + cluster width + 12px gap. Apply the same inset to the 48px topbar leading edge when the strip is lights-only.

### M1-07
- **Severity:** P1
- **Location:** `createWindow.ts:72-88`; `WorkbenchTopBar.tsx:30-68`; `DesktopTitleBar.tsx:24`
- **Problem:** Non-Mac Electron keeps the native frame *and* a 48px workbench topbar. Mac hides the native bar. Window chrome, drag, and min/max/close do not match across platforms.
- **Optimization plan:** Document the intended split: Mac 28+48, others native+48. Align topbar padding, context, and actions so only the OS frame differs. Do not hide project context on Mac.

### M1-08
- **Severity:** P1
- **Location:** `WorkbenchTopBar.tsx:31-61`; `DesktopTitleBarLabel.tsx:15-30`; `resolveDesktopTitleBarLabel.ts:52-65`
- **Problem:** Mac titlebar shows folder / node / artifact / “Global / whole project”. Non-Mac topbar shows `displayName`, node, and file crumbs. Selection context diverges by platform.
- **Optimization plan:** One context resolver for both bars. Prefer the same trail: project → node/file. Keep the 28px strip to a short window title.

### M1-09
- **Severity:** P1
- **Location:** `useSyncDesktopWindowTitle.ts:20-23`; `DesktopTitleBar.tsx:24-26`; `DesktopTitleBarLabel.tsx:26-30`
- **Problem:** In fullscreen the native title becomes the folder name while the custom bar still shows the in-app label. Welcome Mac bar is an empty drag strip with no wordmark.
- **Optimization plan:** Keep native title as `Project OS` always, or hide the custom center label in fullscreen. On welcome, put the wordmark in the 28px strip, centered, without stealing lights.

### M1-10
- **Severity:** P1
- **Location:** `WorkbenchStageRail.module.css:16-34,68-78,102-114`
- **Problem:** Collapsed `.float` is a 40px-tall, ~560px-wide `pointer-events: auto` slab over the canvas. Clicks on the top-center of the map/editor hit the rail, not the surface. The 40×4 peep is always visible chrome.
- **Optimization plan:** Collapsed hit area = peep only (`pointer-events` on `.peep` / a 8px lip). `.float` `pointer-events: none` until `.revealed`. Drop the decorative peep or match a 1px token hairline.

### M1-11
- **Severity:** P1
- **Location:** `WorkbenchStageRail.module.css:16-24,50-52`
- **Problem:** Float width is `max(min(560px, 100vw - 48px), max-content)`. On ~1280px with both panels open, the rail overlaps side-panel inner edges (close / + / history). `overlayArmed` only shrinks height to 14px.
- **Optimization plan:** Width = `min(max-content, center column)`. Publish center insets from panel widths. Keep z-index below `--z-workbench-side-panel`.

### M1-12
- **Severity:** P1
- **Location:** `WorkbenchStageRail.tsx:127-136` (and sibling `Button`s); `Button.module.css:24-27`; `WorkbenchStageRail.module.css:139-142`
- **Problem:** Stage buttons are `size="sm"` with `padding: 4px 12px`, not square icon hits. Pressed state uses `!important`. Icon row is not on the same 26–28px grid as chrome toggles.
- **Optimization plan:** Add a square `icon` size (28×28, radius 0 on chrome). Replace `!important` with a dedicated pressed class. Align 16px lucide icons.

### M1-13
- **Severity:** P1
- **Location:** `WorkbenchStageRail.tsx:190-192`; `WorkbenchStageRail.module.css:130-137`
- **Problem:** Group separator is a literal `|` character, not a 1px grid rule.
- **Optimization plan:** Use a 1px × 16px `var(--tech-border)` rule, `aria-hidden` on the visual, keep `role="separator"`.

### M1-14
- **Severity:** P1
- **Location:** `WorkbenchStageRail.module.css:102-106`
- **Problem:** Stack radius is `0 0 var(--radius-md) var(--radius-md)` (8px). Chrome must be radius 0.
- **Optimization plan:** `border-radius: 0`. Keep the hairline; drop the floating-card silhouette.

### M1-15
- **Severity:** P1
- **Location:** `stageManagerHover.ts:6`; `WorkbenchStageRail.tsx:68-69,83-88`
- **Problem:** 600ms collapse delay plus hover-only reveal makes the rail feel sticky and undiscoverable from the keyboard until focus lands on the hidden stack.
- **Optimization plan:** Collapse ~180–220ms. Add a visible keyboard entry (toolbar in tab order even when tucked, or a chrome control). Keep overlay-armed shrink.

### M1-16
- **Severity:** P1
- **Location:** `AppShell.module.css:18-32`; `WorkbenchTopBar.tsx:39`
- **Problem:** Topbar uses `min-height: 48px` (can grow), `border-bottom: 1px solid var(--tech-border)` instead of `--tech-edge`, plus `box-shadow: var(--tech-shadow-sm)`. Extra line + shadow vs Quiet Precision seams.
- **Optimization plan:** Lock `height: var(--topbar-height)`. Seam with `1px solid var(--tech-edge)`. Remove the chrome shadow.

---

## P1 — Glass leftovers, tokens, radius

### M1-17
- **Severity:** P1
- **Location:** `LeftPanel.tsx:94,104,119`; `RightPanel.tsx:52,64,70`; `WorkbenchTopBar.tsx:39`; `RightPanelTabSelect.tsx:3,58`
- **Problem:** Live class names still say `glass-panel-edge-*`, `glass-slide-*`, `glass-overlay-enter`, `GlassLens`, `GlassPanelShell`. Surfaces read as a leftover glass kit.
- **Optimization plan:** Rename to `tech-panel-edge-*` / `chrome-slide-*`. Replace `GlassLens` with a solid elevated menu. Keep `GlassPanelShell` only if renamed and used as a tech shell.

### M1-18
- **Severity:** P1
- **Location:** `LeftPanel.tsx:261-269`; `RightPanel.tsx:121-129`; `WorkbenchSidePanels.tsx:101-121`
- **Problem:** Overlay drawers never pass `graphBleed`, so the `GlassPanelShell` branch is dead. Shell + `glass-panel-edge-*` still double-wrap conceptually.
- **Optimization plan:** Delete unused bleed wrappers from panel shells, or pass a real bleed flag from AppShell. One chrome surface per edge.

### M1-19
- **Severity:** P1
- **Location:** `WorkbenchChromeActions.module.css:34,61,65,76,86`; `AccountMenu.module.css:14,25`; `EdgeRails.module.css:23,36,54,61`; `AppShell.module.css:88,101,109,114`; `RightPanel.module.css:146`; `CenterPanel.module.css:49,57,78`
- **Problem:** Chrome still paints with `--color-text-*`, `--color-accent`, `--color-bg-base`, `--color-bg-side-panel` instead of `--tech-*`.
- **Optimization plan:** Replace every `--color-*` in this module with the matching `--tech-*` token. Center body uses `--tech-bg-canvas` / `--tech-bg-base`.

### M1-20
- **Severity:** P1
- **Location:** `WorkbenchChromeActions.module.css:50-52,93`; `AccountMenu.module.css:30`; `WorkbenchStageRail.module.css:106,133`
- **Problem:** Token fallbacks hardcode hex (`#222`, `rgba(255,255,255,0.16)`) and `--glass-focus-ring`. Light theme would flash dark fallbacks if a token failed.
- **Optimization plan:** Use bare `--tech-*` tokens only. Focus ring = `var(--tech-shadow-focus)`.

### M1-21
- **Severity:** P1
- **Location:** `WorkbenchChromeActions.module.css:37,49,79`; `AccountMenu.module.css:17,46,116`; `EdgeRails.module.css:44,50`; `WelcomeScreen.module.css:20,110,182,244`; `RightPanelTabSelect.module.css:13,79`; `RightPanel.module.css:115`; `AccountAvatar.module.css:4,13,28,34`
- **Problem:** Chrome and welcome use 4/6/8/10px radii and a 7px pill badge. Spec: radius 0 on chrome.
- **Optimization plan:** Chrome buttons, edge rails, titlebar hits, rails, welcome tiles/dialogs: `border-radius: 0`. Keep 0 on panel shells (already partly there).

### M1-22
- **Severity:** P1
- **Location:** `WorkbenchChromeActions.module.css:20-24,60-66,84-87`
- **Problem:** Panel toggles lost the grouped pill that still lives unused in `AppShell.module.css:128-136`. Hover only changes icon color — no fill. Active state is accent-colored icon only. Incomplete hover/active vs Quiet Precision.
- **Optimization plan:** One 28px square hit per icon, hover `--tech-bg-muted`, pressed `--tech-accent-subtle` or muted fill, `:focus-visible` ring, disabled opacity. Same states on pin, settings, account.

### M1-23
- **Severity:** P1
- **Location:** `WorkbenchChromeActions.module.css:13-17` vs `9-12`; `AccountMenu.module.css:33-36`
- **Problem:** Compact toggles are 26×22; compact settings/account are 28×28. Icon row is not one height.
- **Optimization plan:** All compact chrome hits = 24×24 (or 22×22) inside the 28px bar. Same width/height for pin, toggles, account, settings.

### M1-24
- **Severity:** P1
- **Location:** `AppShell.module.css:128-212,316-360`
- **Problem:** Dead chrome CSS remains: `.panelToggles`, `.settingsBtn`, `.demoMenu`, `.terminalBar`, `.terminalBtn`, `.topBarPrimary`, `.mapChrome`. Future edits will restyle ghosts instead of live components.
- **Optimization plan:** Delete unused selectors. Keep only live AppShell layout (`.shell`, `.welcomeHost`, `.topBar*` used by WorkbenchTopBar, `.workbenchBody*`, bleed rules).

### M1-25
- **Severity:** P1
- **Location:** `AppShell.module.css:12-16,305-314,362-376`
- **Problem:** Repeated `backdrop-filter: none` and `prefers-reduced-transparency` blocks are glass-era residue. They advertise blur that is no longer the system.
- **Optimization plan:** Remove backdrop-filter rules. Keep solid `--tech-bg-chrome` only.

---

## P1 — Panels, rails, resize

### M1-26
- **Severity:** P1
- **Location:** `LeftPanel.module.css:69-78,87-93`; `RightPanel.module.css:93-103`
- **Problem:** Headers use `padding: 8px 12px 4px`, uppercase 12px titles, and `box-shadow: inset 0 -1px 0`. Left code header adds TabBar, so left/right header heights and baselines do not match. Titles shout; Quiet Precision wants quiet labels.
- **Optimization plan:** Shared header: height 32 or 36, `padding: 0 12px`, sentence-case 12px `--tech-text-secondary`, seam `--tech-edge`. Align close / history / tab-select on one 12px right inset.

### M1-27
- **Severity:** P1
- **Location:** `LeftPanel.tsx:129-131` (repeated 6×); `ChatHistoryActions.tsx:55-64`
- **Problem:** Left close is a `×` character. Right close is lucide `X`. Architecture requires lucide-react only.
- **Optimization plan:** One shared `PanelCloseButton` with `<X size={16} aria-hidden />` and `aria-label={ts('common.close')}`.

### M1-28
- **Severity:** P1
- **Location:** `LeftPanel.module.css:16-32` vs `RightPanel.module.css:15-34`; `WorkbenchSidePanels.module.css:80-114`
- **Problem:** Shell motion already slides drawers. Right panel CSS still defines a scale/fade (`translateX(28px) scale(0.985)`). Left is a full slide. Two motion languages.
- **Optimization plan:** Delete unused panel-level drawer keyframes (`shellMotion` is always true from WorkbenchSidePanels). One 200ms translate, no scale.

### M1-29
- **Severity:** P1
- **Location:** `WorkbenchSidePanels.module.css:28-44,41-44`
- **Problem:** Left shell `overflow: hidden`, right shell `overflow: visible` for the conversation capsule. Seams and resize hits differ. Right content can paint outside the 12px column.
- **Optimization plan:** Clip panel fill; portal only the nav capsule. Shared `overflow: hidden` on both shells.

### M1-30
- **Severity:** P1
- **Location:** `components/layout/PanelResizeHandle.module.css:17-26`; `WorkbenchSidePanels.tsx:61-69`
- **Problem:** Handle uses `--color-accent`, 8px hit, 2px accent line. No rest hairline, so the seam is invisible until hover. Right handle sits on the conversation-nav edge and can steal those clicks. Disabled (settings open) unmounts the handle with no reserved hit strip.
- **Optimization plan:** Tokenize `--tech-accent`. Rest: 1px `--tech-edge`. Hover/focus: 2px muted, not a loud accent bar. Inset handle  from nav capsule. When disabled, keep a non-interactive 1px seam.

### M1-31
- **Severity:** P1
- **Location:** `EdgeRails.module.css:1-51`; `EdgeRails.tsx:12-48`
- **Problem:** Rails use magic `z-index: 48`, inner radius 8px, 28×56 hits, 18px icons vs 16px chrome. No `:focus-visible`. Terminal dock recenters only the left rail. Comment cites glass stacking.
- **Optimization plan:** Radius 0. Token z-index between graph and terminal. Same 16px icons. Add focus ring. Recenter both rails when the dock is open. Hover fill `--tech-bg-muted`.

### M1-32
- **Severity:** P1
- **Location:** `AppShell.tsx:115-120,185-186`; `WorkbenchSidePanels.tsx:86,96,111`
- **Problem:** `centerSideInset` is true for every current `centerTab`, so `yieldTerminal` is always false. Left panel never yields the dock. EdgeRails still accepts `terminalDocked`. Dead layout path.
- **Optimization plan:** Either restore yield for tabs that overlay the map, or delete yield/terminalDocked branches and keep one full-height column rule.

### M1-33
- **Severity:** P1
- **Location:** `global.css:91-103`; `LeftPanel.module.css` / `RightPanel.module.css` via `glass-panel-edge-*`
- **Problem:** Panel rim is `inset 0 0 0 1px var(--tech-border)` plus header inset hairline. Dark `--tech-edge` is transparent; panels still draw full boxes. Looks like assembled cards, not one chrome.
- **Optimization plan:** Use `--tech-edge` (or a single shared seam) between panel and canvas. One vertical seam per side, no double inset rings.

### M1-34
- **Severity:** P1
- **Location:** `CenterPanel.module.css:52-67,65-67,73-84`
- **Problem:** Center panes use `--window-rim-center` shadows. Function-map pane has `border-radius: 8px 8px 0 0`. Other tabs are square. Center chrome is not one grid.
- **Optimization plan:** Radius 0 on all center panes. Drop window-rim shadows; rely on surface tone + `--tech-edge`.

---

## P1 — Welcome, theme, language, empty/loading/error

### M1-35
- **Severity:** P1
- **Location:** `WelcomeScreen.tsx:121-136`; `WelcomeScreen.module.css:10-26`; `en.ts:53`; `zh.ts:55`
- **Problem:** Language and theme are text chips. `.langBtn { right: 92px }` is a magic offset. “跟随系统” / “System” widths differ, so chips collide or gap unevenly. Welcome is the only place for language; workbench chrome has theme in AccountMenu and no language.
- **Optimization plan:** Flex-row at `top/right: 12px`, `gap: 8px`, no magic `right`. After a workspace opens, put language next to appearance in AccountMenu. Use lucide `Languages` / `Sun`/`Moon`/`Monitor` icon buttons with aria-labels.

### M1-36
- **Severity:** P1
- **Location:** `WelcomeScreen.tsx:186-191`; `en.ts:37`; `WelcomeScreen.module.css:142-154`
- **Problem:** Empty recents copy “Open a project and it will be listed here.” repeats the section label. `.viewAll` CSS is unused while `welcome.viewAll` still exists. Recent list is read once per render with no loading/error if storage fails.
- **Optimization plan:** Empty: one quiet line, or hide the section until a recent exists. Delete unused `.viewAll`. If storage throws, show a one-line error, not a blank list.

### M1-37
- **Severity:** P1
- **Location:** `WelcomeScreen.tsx:150-154,174-183`; `WelcomeScreen.module.css:90-94,156-161`
- **Problem:** Sample tile has no icon and sits alone on row 2 of a 2-col grid. Loading is a text line only. Opening a recent while `busy` disables rows but shows no row-level pending state.
- **Optimization plan:** Give sample a lucide icon (`Sparkles` or `FolderGit2`). Full-width third tile or a text button under the pair. Loading: disable chrome + status with `aria-busy`. Mark the activating recent row.

### M1-38
- **Severity:** P1
- **Location:** `WelcomeScreen.tsx:144-148,264-268`; `WelcomeScreen.module.css:70-88,258-263`
- **Problem:** Workspace error is a bordered card. Clone error is unstyled hint text using `--tech-text-secondary`, not `--tech-error`. Two error languages. No retry control.
- **Optimization plan:** One error row: icon + message + optional Retry. Clone failures use the same `--tech-error` treatment. Keep `role="alert"`.

### M1-39
- **Severity:** P1
- **Location:** `WelcomeScreen.tsx:238-241,270-272`; `en.ts:11,14`
- **Problem:** Dialog dismiss is `common.close` (“Close”), not Cancel. Path submit stays enabled with an empty path (`submitPath` returns silently).
- **Optimization plan:** Secondary = Cancel. Disable Open until `workspacePath.trim()`. Keep Clone disabled until URL trim (already done).

### M1-40
- **Severity:** P1
- **Location:** `WelcomeScreen.tsx:161-172,84-88`; `en.ts:43-44`
- **Problem:** Clone is offered in the browser, then fails with a long helper. Tile is not disabled up front.
- **Optimization plan:** Disable Clone when `!desktopApp`, title/aria explains desktop-only. Do not open a dialog that cannot succeed.

### M1-41
- **Severity:** P1
- **Location:** `WelcomeScreen.tsx:219-228`; `WelcomeScreen.module.css:249-252`
- **Problem:** Dialog `h2` repeats the tile label (“Open project” / “Clone repo”) and the field already has a label. Helper/title stack is redundant.
- **Optimization plan:** One title or one field label, not both saying the same action. Placeholder is enough for path/URL.

### M1-42
- **Severity:** P1
- **Location:** `AppShell.tsx:132-148`; `WelcomeScreen.tsx:120-136`
- **Problem:** Welcome has no AccountMenu, Settings, or 48px topbar. Theme/language float over the canvas. Mac welcome titlebar is blank. Gate and workbench do not feel like one OS.
- **Optimization plan:** Same 28px Mac strip + 48px bar on welcome: wordmark, language, theme, account. Remove absolute chips.

### M1-43
- **Severity:** P1
- **Location:** `en.ts:19,26-30`; `WelcomeScreen.tsx:141`
- **Problem:** Unused welcome strings (`subtitle`, `hint`, `importRealHint`) describe a marketing paragraph the UI no longer shows. If reintroduced they violate minimal copy.
- **Optimization plan:** Delete unused strings. Wordmark only: “Project OS”.

---

## P1 — Account, a11y, i18n

### M1-44
- **Severity:** P1
- **Location:** `WorkbenchChromeActions.tsx:57,64-67,91-95`; `EdgeRails.tsx:31-32,44-45`; `en.ts:57-58`; `zh.ts:59-60`
- **Problem:** Toggles always say “Open file tree” / “Open chat” even when the panel is open. `title` uses a different string (`tree.title` / `rightTabs.chat`) than `aria-label`. ZH tree title is “语义文件树” vs aria “打开语义树”.
- **Optimization plan:** `aria-pressed` already exists; switch labels to Close when open. Make `title` === `aria-label`. Align ZH tree wording.

### M1-45
- **Severity:** P1
- **Location:** `RightPanelTabSelect.tsx:47`; `RightPanelTabSelect.module.css:70-96`
- **Problem:** Trigger `aria-label` is always `rightTabs.chat`, including on Harness. Options have hover/active but no `:focus-visible`. Listbox has no labelled-by link to the current value.
- **Optimization plan:** `aria-label` = current tab name. Add `:focus-visible` on `.option`. Keyboard: arrows + Enter. `aria-activedescendant` or roving tabindex.

### M1-46
- **Severity:** P1
- **Location:** `AccountMenu.tsx:166-175,200-207,314-323`; `AccountMenu.module.css:107-136`
- **Problem:** `role="menu"` but back rows, signed-out header, profile block, and disabled Profile lack correct menuitem semantics. Appearance items are `menuitemradio` without a labelled group. No arrow-key menu support. Back uses `←` not lucide.
- **Optimization plan:** Full menu keyboard pattern. `ChevronLeft` for back. Profile disabled: `aria-disabled`. Focus first item on open; restore focus to trigger on close.

### M1-47
- **Severity:** P1
- **Location:** `AccountMenu.tsx:19-20,301-306`
- **Problem:** GitHub sign-in uses lucide `GitBranch`, not a GitHub mark. Help opens a hardcoded GitHub blob URL.
- **Optimization plan:** Use a lucide-equivalent or official mark consistent with other brand buttons. Move help URL to config. Keep `openExternal`.

### M1-48
- **Severity:** P1
- **Location:** `AccountMenu.module.css:38-50`; `RightPanelTabSelect.module.css:55-68`
- **Problem:** Menus use radius 10 / 12 (`GlassLens radius={12}`) and `z-index: 80`, colliding with stage rail (80) and conversation nav (95).
- **Optimization plan:** Overlay radius 0 or 6 max. Shared overlay z-index token above panels, below notifications. Solid `--tech-bg-elevated` + `--tech-shadow-md`.

### M1-49
- **Severity:** P1
- **Location:** `WorkbenchTopBar.tsx:55`
- **Problem:** Breadcrumb `aria-label="Breadcrumb"` is hardcoded English.
- **Optimization plan:** `ts('topBar.breadcrumb')` in en/zh.

### M1-50
- **Severity:** P1
- **Location:** `EdgeRails.module.css:35-55`; `WelcomeScreen.module.css:10-33`
- **Problem:** Edge rails and welcome theme chips have hover but no `:focus-visible`. Global `button:focus-visible` helps, except EdgeRails also animate `box-shadow` on hover and can fight the ring.
- **Optimization plan:** Explicit `:focus-visible { box-shadow: var(--tech-shadow-focus) }` on rails and `.themeBtn`. Do not clear the ring on hover.

---

## P2 — Tiny alignment, dead code, polish

### M1-51
- **Severity:** P2
- **Location:** `AppShell.tsx:93-100,167`; `ThreeZoneLayout.tsx:6,19-25`; `en.ts:4672`
- **Problem:** `narrow` is computed at 1280 and passed in, then ignored. `responsive.narrowWarning` is unused. `.shell { min-width: 1024px }` disagrees with Electron `minWidth: 1280`.
- **Optimization plan:** Remove dead `narrow` plumbing or show the warning. Align shell min-width with the desktop minimum.

### M1-52
- **Severity:** P2
- **Location:** `ThreeZoneLayout.tsx:1,32-40`; `ThreeZoneLayout.module.css:37-39,47-52`
- **Problem:** `PanelGroup` with a single 100% panel is leftover three-zone machinery. Unused `.groupPassThrough`.
- **Optimization plan:** Replace with a plain center column. Delete unused CSS.

### M1-53
- **Severity:** P2
- **Location:** `AppShell.module.css:272-275`; `AppShell.tsx:155`
- **Problem:** `.shellCenterCapturesInput` is never applied. Comment describes non-map click routing that the class list does not enable.
- **Optimization plan:** Either wire the class when bleed + non-map, or delete the selector and comment.

### M1-54
- **Severity:** P2
- **Location:** `AppShell.module.css:64-75`; `DesktopTitleBar.module.css:31-42`
- **Problem:** Centered context `max-width: min(42vw, 360px)` can overlap leading navigator or trailing actions on a 1280 window with DEV launchers.
- **Optimization plan:** Constrain with `left/right` insets from measured chrome widths, not 42vw. Truncate earlier.

### M1-55
- **Severity:** P2
- **Location:** `AppShell.module.css:86-93`
- **Problem:** `.projectName { max-width: 160px }` uses `--color-text-secondary`. Long names ellipsis without a tooltip.
- **Optimization plan:** `title={projectName}`. Token `--tech-text-secondary`.

### M1-56
- **Severity:** P2
- **Location:** `WorkbenchChromeActions.tsx:43-47`
- **Problem:** Five DEV launchers sit in the production chrome row and shove settings/account. Titlebar 28px cannot hold them on a quiet grid.
- **Optimization plan:** Move DEV launchers to Command Palette or a DEV overflow. Production row: pin, panel toggles, account, settings only.

### M1-57
- **Severity:** P2
- **Location:** `WorkbenchChromeActions.module.css:42-58`
- **Problem:** Lab badge uses `font-size: 9px`, `font-weight: 600`, radius 7, offsets `-2px`. Off the type scale (`--font-size-xs` is 11).
- **Optimization plan:** 10–11px, radius 0, token colors, place inside the 24px hit without overflowing the titlebar.

### M1-58
- **Severity:** P2
- **Location:** `AccountAvatar.module.css:1-8`; `AccountAvatar.tsx:36,49-50`; `WorkbenchChromeActions.tsx` via `AccountMenu.tsx:157-158`
- **Problem:** Chrome `<img>` is hard-locked to 18×18. Compact passes `size={16}` but the image ignores it. Fallback respects `size`.
- **Optimization plan:** Drive width/height from the `size` prop (inline or CSS variables). Compact 16, regular 18.

### M1-59
- **Severity:** P2
- **Location:** `AccountMenu.module.css:52-56,118`
- **Problem:** Identity padding `10px`, item font `12.5px`, gaps `10px`/`6px` are off the 4/8/12 scale.
- **Optimization plan:** Padding 8/12, font `--font-size-sm` (12) or `--font-size-md` (13).

### M1-60
- **Severity:** P2
- **Location:** `AccountMenu.tsx:227-228`
- **Problem:** `toLocaleString()` ignores the app locale store; follows OS only.
- **Optimization plan:** Format with `locale === 'zh' ? 'zh-CN' : 'en-US'`.

### M1-61
- **Severity:** P2
- **Location:** `AccountMenu.tsx:31-55`; `WelcomeScreen.tsx:286-295`
- **Problem:** Custom SVGs (`GoogleGlyph`, `ProjectMark`) sit in chrome/welcome. Rule is lucide-react for feature icons; brand marks are the exception but should be one shared mark component.
- **Optimization plan:** Extract `ProjectOsMark` and `GoogleMark`. Do not inline path soup in layout files.

### M1-62
- **Severity:** P2
- **Location:** `RightPanel.module.css:66-76,81-83`
- **Problem:** `.inner` is unused. Nav host `z-index: 30` is a magic number vs conversation-nav 95.
- **Optimization plan:** Delete `.inner`. Tokenize nav host z-index.

### M1-63
- **Severity:** P2
- **Location:** `RightPanel.module.css:111-119,143-148`
- **Problem:** Mock badge is 10px / 4px radius. Harness empty uses `--color-text-secondary` and undefined `--line-height-relaxed`.
- **Optimization plan:** Badge radius 0, `--font-size-xs`, `--tech-*`. Define a line-height token or use `1.5`.

### M1-64
- **Severity:** P2
- **Location:** `RightPanel.tsx:17`
- **Problem:** `isDemoMode` is computed at module load. Mock badge can be stale if mode changes without reload.
- **Optimization plan:** Resolve mode in render or from the store.

### M1-65
- **Severity:** P2
- **Location:** `LeftPanel.module.css:130-138`
- **Problem:** `.sessionsRailHost` is unused; hosts use `.graphRailHost`.
- **Optimization plan:** Delete the unused selector.

### M1-66
- **Severity:** P2
- **Location:** `LeftPanel.tsx:93-121`
- **Problem:** `glass-slide-left` still applies when `drawer` is false. Current shell always passes `drawer`. Dead motion path.
- **Optimization plan:** Remove non-drawer motion classes from these shells.

### M1-67
- **Severity:** P2
- **Location:** `CenterPanel.module.css:9-12,33-37`
- **Problem:** `.labDock` and `.mapBleedViewport` are unused.
- **Optimization plan:** Delete dead rules.

### M1-68
- **Severity:** P2
- **Location:** `CenterPanel.tsx:108-122`; `CenterPanel.module.css:73-87`
- **Problem:** Code/Diff `TabBar` sits in a rimmed pane with no shared 12px header matching side panels. Tab bar height will not meet left-panel header baseline.
- **Optimization plan:** Same 32/36px header strip, 12px inset, radius 0.

### M1-69
- **Severity:** P2
- **Location:** `WelcomeScreen.module.css:22,42-48,92,106,130,176,188`
- **Problem:** Hardcoded 16/28/10/14/6/5px instead of `--space-*`. Gate width 360 and `calc(100% - 48px)` ignore the 12px chrome inset.
- **Optimization plan:** Map to `--space-sm/md/lg/xl`. Screen padding 12px. Theme row uses the same 12px as chrome.

### M1-70
- **Severity:** P2
- **Location:** `WelcomeScreen.module.css:169-184`
- **Problem:** Recent rows have `padding: 5px 0` — hover fill kisses the gate edge with no 12px inner pad. Name hover rule is a no-op (already primary).
- **Optimization plan:** `padding: 6px 12px`; hover fill full row; drop the useless name color rule.

### M1-71
- **Severity:** P2
- **Location:** `WelcomeScreen.module.css:222-237`
- **Problem:** Dialog uses `--scrim`, `z-index: 100` (notifications are 120–130). `::backdrop` is transparent, so the dialog fill *is* the scrim.
- **Optimization plan:** Token `--tech-drop-scrim`. `z-index` above chrome, below or equal to dialogs. Native `::backdrop` for the dim.

### M1-72
- **Severity:** P2
- **Location:** `welcomeDialog.ts:1-15`; `WelcomeScreen.tsx:213-217`
- **Problem:** Cancel `preventDefault` + close is correct, but cloning does not block Escape, so a clone can be abandoned mid-flight with no confirm.
- **Optimization plan:** While `cloning`, ignore cancel or confirm. Keep focus trap of `showModal`.

### M1-73
- **Severity:** P2
- **Location:** `WelcomeScreen.tsx:49`
- **Problem:** `readRecentWorkspaces()` during render is not subscribed. Recents stay stale if another window updates storage.
- **Optimization plan:** `storage` listener or store subscription; re-read on focus.

### M1-74
- **Severity:** P2
- **Location:** `DesktopTitleBar.tsx:39-43`
- **Problem:** `<header>` has no accessible name. Welcome variant is an empty landmark.
- **Optimization plan:** `aria-label` for window chrome. Welcome: visually hidden “Project OS”.

### M1-75
- **Severity:** P2
- **Location:** `DesktopTitleBar.module.css:31-42`
- **Problem:** Center label `pointer-events: none` is correct for drag, but the Stage Rail reach then covers that zone (see M1-03). Label `max-width: min(42vw, 360px)` can collide with navigator + compact actions.
- **Optimization plan:** After M1-03, keep the label non-interactive. Measure remaining width between leading and actions.

### M1-76
- **Severity:** P2
- **Location:** `FunctionMapLevelNavigator.tsx` hosted in `DesktopTitleBar.tsx:45-47` and `WorkbenchTopBar.tsx:40-43`; `FunctionMap.module.css:189-202,229-242`
- **Problem:** Level back is 28×28 in a 28px bar (same overflow as M1-05). Level chips use `--color-text-*` and 10px type. Mac vs non-Mac host the same control in different bars.
- **Optimization plan:** After M1-04, host the navigator only in the 48px topbar. Tokens `--tech-*`. Hit size 24px on a 28px strip if it must stay.

### M1-77
- **Severity:** P2
- **Location:** `WorkbenchStageRail.module.css:96-101,149-157`
- **Problem:** Horizontal scrollbar on the rail (`scrollbar-width: thin`) plus 6px live dots. Dots have no accessible text (buttons already have `aria-pressed` / attention only via title).
- **Optimization plan:** Hide scrollbar if overflow is rare; otherwise keep. Add visually hidden “needs review” / “running” text on dotted buttons.

### M1-78
- **Severity:** P2
- **Location:** `WorkbenchStageRail.module.css:71-74,155`
- **Problem:** Peep and dots use `border-radius: 999px`. Chrome radius 0; pills are a different language.
- **Optimization plan:** If a peep stays, use a 24×2 rectangle, radius 0. Dots can stay circular (status, not chrome).

### M1-79
- **Severity:** P2
- **Location:** `persistentPanelInert.ts:5-10`; `WorkbenchSidePanels.tsx`
- **Problem:** Side panels unmount rather than going inert. Helper is unused by this module. Exit animation already sets `pointer-events: none` but not `inert`, so focus can remain in a sliding-out panel.
- **Optimization plan:** Set `inert` on the exiting shell for the 200ms exit.

### M1-80
- **Severity:** P2
- **Location:** `panelLayout.ts:25-27`; `WorkbenchSidePanels.tsx:66`
- **Problem:** `max` uses `window.innerWidth` at render, not a resize subscription inside SidePanel. AppShell reclamps on resize, but the handle’s `aria-valuemax` can lag one frame.
- **Optimization plan:** Pass `maxPanelWidth` from store dimensions already reclamped.

### M1-81
- **Severity:** P2
- **Location:** `EdgeRails.module.css:9-11`
- **Problem:** Docked left rail uses `top: calc((100% - var(--terminal-dock-height)) / 2)` but `transform: translateY(-50%)` still applies — correct, yet the right rail ignores the dock and sits on the terminal.
- **Optimization plan:** Apply the same dock offset to `.edgeRailRight`.

### M1-82
- **Severity:** P2
- **Location:** `AppShell.module.css:6`
- **Problem:** `min-width: 1024px` forces horizontal scroll in a narrower browser preview; desktop min is 1280.
- **Optimization plan:** `min-width: 0` in the renderer; let Electron enforce 1280. Browser preview can stay fluid.

### M1-83
- **Severity:** P2
- **Location:** `tokens.css:436-449` vs `EdgeRails.module.css:4`; `AccountMenu.module.css:41`
- **Problem:** Several chrome z-indexes are literals (`20` fallback, `48`, `80`, `100`) instead of tokens. Collisions are hard to audit.
- **Optimization plan:** Add `--z-account-menu`, `--z-edge-rail`, `--z-welcome-dialog`. Ban raw z-index in this module.

### M1-84
- **Severity:** P2
- **Location:** `LeftPanel.module.css:86-93`; `RightPanel.module.css:110-118`
- **Problem:** Header titles are uppercase + `letter-spacing: 0.04em`. Quiet Precision is sentence case, no tracking tricks.
- **Optimization plan:** `text-transform: none`; `letter-spacing: 0`; weight 500.

### M1-85
- **Severity:** P2
- **Location:** `WelcomeScreen.tsx:286-294`
- **Problem:** Wordmark mark uses `rx="4"` rounded rect. Welcome brand is not chrome, but the rest of the gate uses 8px cards; pick one language.
- **Optimization plan:** Square mark (`rx="0"`) to match Quiet Precision, or keep a 2px radius if the mark is treated as a logo.

### M1-86
- **Severity:** P2
- **Location:** `AppShell.tsx:132-148`
- **Problem:** Error phase still shows WelcomeScreen. Loading and error share the same gate. No distinct error layout (retry / pick another).
- **Optimization plan:** Keep the gate, but pair error with Retry + Open. Do not leave tiles enabled in a way that hides the error (tiles stay enabled today unless `busy`).

### M1-87
- **Severity:** P2
- **Location:** `WorkbenchChromeActions.module.css:59-66` vs `AppShell.module.css:159-167`
- **Problem:** Two competing toggle styles exist. Live one has no hover fill; dead one has a muted group well. Easy to “fix” the wrong file.
- **Optimization plan:** Delete AppShell toggle CSS (M1-24) and implement states only in `WorkbenchChromeActions.module.css`.

### M1-88
- **Severity:** P2
- **Location:** `RightPanelTabSelect.module.css:90-92`
- **Problem:** Option hover uses `--color-hover-overlay` instead of `--tech-bg-muted`.
- **Optimization plan:** `--tech-bg-muted`.

### M1-89
- **Severity:** P2
- **Location:** `Glass.module.css:18-25`; `GlassPanelShell.tsx:37-39`
- **Problem:** Shell still stamps `data-glass-panel`. Bleed map path would apply this if `graphBleed` were passed.
- **Optimization plan:** Rename data attribute to `data-tech-panel`. Keep solid fill.

### M1-90
- **Severity:** P2
- **Location:** `useDesktopWindowChrome.ts:28-29`
- **Problem:** Fullscreen read failure only `console.warn`s. Titlebar padding can stay windowed (78px) in fullscreen, leaving a hole where lights were.
- **Optimization plan:** On failure, assume windowed. Retry on next `onFullScreenChange`. No user-facing toast required.

---

## Coverage notes

| Area | Result |
|---|---|
| Misaligned seams / header heights | M1-04, M1-05, M1-16, M1-26, M1-34, M1-68 |
| Titlebar 28 / topbar 48 | M1-04, M1-05, M1-07 |
| 12px inset | M1-06, M1-26, M1-69 |
| Leftover glass names | M1-17, M1-18, M1-25, M1-89 |
| Hardcoded color/spacing | M1-19, M1-20, M1-69, M1-83 |
| Redundant welcome/recent copy | M1-36, M1-41, M1-43 |
| Stage Rail clicks / visual mismatch | M1-03, M1-10–M1-15, M1-77 |
| Mac vs non-Mac / traffic lights | M1-04, M1-06–M1-09, M1-76 |
| Resize handles | M1-30, M1-80 |
| z-index | M1-02, M1-11, M1-31, M1-48, M1-71, M1-83 |
| Welcome empty/loading/error | M1-36–M1-40, M1-86 |
| Theme / language | M1-35, M1-42 |
| Hover/focus/disabled / aria / lucide | M1-22, M1-27, M1-44–M1-50 |

**Fix order:** M1-01 → M1-02 → M1-03 → M1-04, then token/glass cleanup, then welcome and panel headers.


---

# M2 — Overlay 共享骨架

# M2 — Overlay Frame shared chrome

**Standard:** Quiet Precision — GraphOverlayFrame, 8px radius, shared gap, 36px single-row header, `--tech-*` only, no glass, minimal copy. Header controls stay out of the Stage Rail center band (~560×40 collapsed; overlay-armed collapsed hit strip 14px).

**Scope:** `components/GraphOverlay/**` and header / close / rail consumption for Settings, DiagramGraph, ReminderGraph, GithubGraph, Marketplace, AgentFlow, SpatialCapture, Browser, SessionGraph, LoopGraph.

**Consumer snapshot**

| Surface | Frame | Header row | Close | Left chrome |
|---|---|---|---|---|
| Settings | GraphOverlayFrame | title + trailing | 28×28 / r6 | 240px sidebar |
| DiagramGraph | GraphOverlayFrame | leading + title + trailing | 26×26 / r4 | shared 40/220 rail |
| ReminderGraph | GraphOverlayFrame | leading + title + trailing | 26×26 / r4 | 240px calendar sidebar |
| GithubGraph | GraphOverlayFrame | leading + title + trailing | 26×26 / r4 | none |
| Marketplace | GraphOverlayFrame | title + trailing | `Button` ghost sm | 44px kind rail |
| AgentFlow | GraphOverlayFrame | title + trailing | 26×26 / r4 | none |
| SpatialCapture | GraphOverlayFrame | title + trailing | labeled Exit pill | none |
| Browser | GraphOverlayFrame | title + trailing | 26×26 / r4 | shared 40/220 rail |
| SessionGraph | embedded center tab | leading + title, no close | none | shared rail, sidebar dock |
| LoopGraph | embedded center tab | leading (incl. rename) + actions, no close | none | shared rail, sidebar dock |

---

## Shared chrome

### M2-01 — P0
**File:** `projectos/workbench/src/components/GraphOverlay/graphOverlayHeader.module.css:15-19`

**Problem:** Shared chrome is `min-height: 36px` plus `padding: 6px 12px`. Content taller than 24px grows the row, so the “36px single-row header” is a floor, not a lock. Almost every overlay puts a 26px control in that row, which yields **38px**. Settings 28px close yields **40px**. Spatial Capture Exit is taller still. Hover scrollbar (`height: 4px` at lines 57-60) can add more.

**Optimization plan:** Lock `.chrome` to `height: 36px; max-height: 36px`. Reduce vertical padding so a 24px control fits, or shrink header controls to ≤24px. Keep overflow clipped so wrap cannot open a second row.

### M2-02 — P0
**File:** `projectos/workbench/src/components/GraphOverlay/graphOverlayHeader.module.css:1-8, 23-29, 76-82`  
**Also:** `layout/WorkbenchStageRail.module.css:22-24, 46-48`

**Problem:** The CSS comment says interactive controls belong on the left and/or far right, outside the Stage Rail band. `.leading { max-width: 62% }` still lets Diagram / Reminder / Github / Loop clusters run into the centered ~560px band. `.trailing` has no max-width, so Github actions and DEV sample toolbars grow leftward into the same band. Session / Loop center tabs never arm the 14px overlay strip, so they sit under the full 40px Stage Rail hit strip.

**Optimization plan:** Cap leading/trailing so their outer edges stay outside the Stage Rail band at the smallest overlay width. Overflow leading into a compact menu. Arm Stage Rail for Session and Loop the same way overlays do. Keep title/status in the middle as read-only.

### M2-03 — P1
**File:** `projectos/workbench/src/components/GraphOverlay/GraphOverlayFrame.tsx:1-46`  
**Also:** `GraphOverlayFrame.module.css:22-35`

**Problem:** The frame owns only shield + card. Header, close, and rail are copy-pasted by each overlay. That is the source of height, close, rail, padding, and landmark drift. Card gap is inline `SESSION_GRAPH_GAP_PX` (12), not a CSS token.

**Optimization plan:** Add a shared overlay shell: Frame + Header (leading / title / trailing) + shared icon-close. Publish gap/radius/header height as CSS variables. Consumers only fill slots.

### M2-04 — P1
**File:** `projectos/workbench/src/components/GraphOverlay/GraphOverlayFrame.module.css:31`  
**Also:** `styles/tokens.css:373-374`

**Problem:** Card radius is hardcoded `8px` while the token is `--radius-md: 8px`. Quiet Precision wants token-driven chrome.

**Optimization plan:** Use `border-radius: var(--radius-md)`.

### M2-05 — P1
**File:** `projectos/workbench/src/components/GraphOverlay/GraphOverlayFrame.module.css:29-32`

**Problem:** Overlay card fill is `--tech-bg-side-panel`, while several canvases paint `--tech-bg-canvas` / `--tech-bg-map`. Header and card therefore disagree on surface, and overlay identity is not one chrome tone.

**Optimization plan:** Pick one overlay chrome fill for card + header + left rail. Keep canvas fills on the graph body only.

### M2-06 — P1
**File:** `projectos/workbench/src/components/GraphOverlay/graphOverlayHeader.module.css:16`

**Problem:** Header seam uses `--tech-border`. Shared rails use `--tech-edge` (`graphOverlayRail.module.css:31`), which is `transparent` in dark (`tokens.css:182`). Dark overlays show a header hairline and no rail seam.

**Optimization plan:** Use one seam token for header bottom and rail right. If `--tech-edge` is the tech-theme seam, apply it to both; if overlays need a visible divider, use `--tech-border` on both.

### M2-07 — P1
**File:** `projectos/workbench/src/components/GraphOverlay/graphOverlayHeader.module.css:10-20`

**Problem:** Header chrome has no own background. Session sets `--tech-bg-map` (`SessionGraphOverlay.module.css:50-54`); others inherit the card. Header tone therefore changes by surface.

**Optimization plan:** Give `.chrome` the same fill as the overlay card so the 36px row is one strip on every overlay.

### M2-08 — P1
**File:** `projectos/workbench/src/components/GraphOverlay/GraphOverlayHeaderTitle.tsx:50-58`

**Problem:** `aria-label` sits on a plain `div` with no role, so the accessible name is unreliable. Keyboard users cannot focus the title scroller (`title:focus-within` in CSS is unused). `scrollTo({ behavior: 'smooth' })` ignores `prefers-reduced-motion`. The leave timer is not cleared on unmount.

**Optimization plan:** Make the title a named, focusable overflow region (`tabIndex={0}` or a labelled group). Honor reduced motion in JS. Clear the timer on unmount.

### M2-09 — P1
**File:** `projectos/workbench/src/components/GraphOverlay/graphOverlayHeader.module.css:33-44, 68-74`

**Problem:** Overflow strategy is hover-scroll of a `flex-shrink: 0` inner row. Spatial Capture and Settings also set `text-overflow: ellipsis` on the `h2`, which never engages because the inner row does not shrink. Long Github chip rows can still wrap inside the title slot (`GithubGraphOverlay.module.css:46-51`) and break the single row.

**Optimization plan:** One overflow rule: nowrap + ellipsis, or nowrap + hover scroll. Disallow wrap on title children. Drop competing ellipsis on inner headings.

### M2-10 — P2
**File:** `projectos/workbench/src/components/GraphOverlay/graphOverlayHeader.module.css:15`

**Problem:** Header padding `6px 12px` is hardcoded. Settings then overrides horizontal padding to 18px. Session / Loop / overlays do not share one inset.

**Optimization plan:** Tokenize header padding (`--space-sm` / `--space-md`) and remove per-overlay horizontal overrides.

### M2-11 — P2
**File:** `projectos/workbench/src/components/GraphOverlay/GraphOverlayFrame.tsx:24-38`

**Problem:** Every overlay still stamps `data-session-graph-shield` / `data-session-graph-card`. The frame is no longer Session-specific.

**Optimization plan:** Keep the graph-overlay attributes; retire session-only aliases after tests move.

### M2-12 — P2
**File:** `projectos/workbench/src/components/GraphOverlay/GraphOverlayFrame.module.css:32`

**Problem:** Overlay cards use `--tech-shadow-lg` (modal elevation). Quiet Precision prefers hairline + small radius over heavy float.

**Optimization plan:** Step overlay cards to `--tech-shadow-md` unless a modal scrim is actually present.

---

## Shared rail

### M2-13 — P1
**File:** `projectos/workbench/src/components/GraphOverlay/graphOverlayRail.module.css:283-329`

**Problem:** Domain accents are hardcoded hex, including light and dark pairs, which violates tech-token-only chrome:

- tasks: `#0f766e #4338ca #15803d #c2410c #be185d #3d5270 #44403c` and dark `#5eead4 #a5b4fc #6ee7b7 #fdba74 #f9a8d4 #9bb0c7 #d6d3d1`
- loop status: `#64748b #a16207 #15803d #0f766e #c2410c` and dark `#94a3b8 #fbbf24 #6ee7b7 #5eead4 #fdba74`
- diagram types: same family of hex values

**Optimization plan:** Move rail accents to `--tech-*` (or a dedicated `--rail-accent-*` set) in `tokens.css`, with dark/light defined there. CSS modules only reference the tokens.

### M2-14 — P1
**File:** `projectos/workbench/src/components/GraphOverlay/graphOverlayRail.module.css:191-193, 467`

**Problem:** Delete hover falls back to `--color-error-subtle`. Folder badge uses hardcoded `font-size: 9px` / `line-height: 12px`. Mixed token families and magic type sizes.

**Optimization plan:** Use `--tech-error` + a tech subtle token. Map badge type to `--font-size-xs` or a named micro token.

### M2-15 — P1
**File:** `projectos/workbench/src/components/GraphOverlay/graphOverlayRail.module.css:1-3, 20-36, 39-44`

**Problem:** Comment still says the rail is for Session / Loop / Diagram overlays. Production Session and Loop dock the rail into the left panel (`railSidebar`); Diagram and Browser keep the 40→220 hover rail inside the overlay. Shared CSS now serves two layouts without a documented overlay vs dock contract.

**Optimization plan:** Document overlay hover rail vs docked sidebar as two variants of one primitive. Keep widths, padding, and seam aligned across both.

### M2-16 — P1
**File:** `projectos/workbench/src/components/GraphOverlay/graphOverlayRail.module.css:20-36`  
**Compared with:** `MarketplaceKindRail.module.css:1-15` · `SettingsPanel.module.css:15-23` · `ReminderSidebar.module.css:1-10`

**Problem:** Left chrome widths do not match: shared rail **40px** (expanded **220px**), Marketplace kind rail **44px**, Settings / Reminder **240px**. Icon cells are 32px in all, but the column gutter changes.

**Optimization plan:** One collapsed rail width (40px) and one expanded/docked width. Marketplace should reuse `graphOverlayRail` slot/rail classes.

### M2-17 — P2
**File:** `projectos/workbench/src/components/GraphOverlay/graphOverlayRail.module.css:207-221`

**Problem:** Collapsed items use transparent 1px borders and tinted fills; expanded items drop the fill (`238-247`). Browser mode items never set `--rail-accent`, so they stay default grey while Diagram / Session / Loop items are colored. Same primitive, different identity.

**Optimization plan:** Give Browser modes a token accent via `data-*`, or drop domain color from the shared rail so all collapsed icons read the same.

### M2-18 — P2
**File:** `projectos/workbench/src/components/GraphOverlay/graphOverlayRail.module.css:137-184`

**Problem:** Collapsed delete is a 16px corner chip; expanded delete is a 26px full-height strip. Hit target and style jump on hover-expand.

**Optimization plan:** Keep one delete affordance (icon button) in both states, or expand the collapsed chip to the 24px header-control size.

### M2-19 — P2
**File:** `projectos/workbench/src/components/Browser/BrowserSidebar.module.css:7-9, 11-21`

**Problem:** Browser reuses the shared rail, then adds `z-index: 3` and a `modeBar` with `--tech-border`. Shared rail seam is `--tech-edge`. Extra divider + stacking tweak.

**Optimization plan:** Drop the local z-index unless a measured paint bug remains. Use the same seam token as `.rail`.

---

## Close controls (cross-overlay)

### M2-20 — P0
**File:** `projectos/workbench/src/components/SpatialCaptures/SpatialCaptureOverlay.tsx:85-95`  
**Also:** `SpatialCaptureOverlay.module.css:33-50`

**Problem:** Close is a labeled **Exit** pill: 8px radius, `--color-*` tokens, `--color-surface` (undefined), hardcoded English `"Exit"` and `title="Exit (Esc)"`. Icon is 14px. Other overlays use a 26×26 X. The pill also inflates the header past 36px.

**Optimization plan:** Replace with the shared 24–26px icon close. i18n the label. Tokens only: `--tech-*`, 4px control radius.

### M2-21 — P1
**File:** `projectos/workbench/src/components/Settings/SettingsPanel.module.css:208-217`  
**Compared with:** `DiagramGraphOverlay.module.css:36-48` · `BrowserOverlay.module.css:43-55` · `AgentFlowOverlay.module.css:21-33` · `ReminderGraphOverlay.module.css:84-97` · `GithubGraphOverlay.module.css:185-193`

**Problem:** Settings close is **28×28**, radius **6px**, `border: 0`. The common overlay close is **26×26**, radius **4px**, `border: 1px solid transparent`. Settings also misses the shared hover/focus geometry.

**Optimization plan:** One close primitive: 26×26 (or 24×24 to fit a locked 36px row), 4px radius, transparent border, muted icon, shared hover/focus.

### M2-22 — P1
**File:** `projectos/workbench/src/components/Marketplace/MarketplaceOverlay.tsx:1710-1739`  
**Also:** `components/ui/Button.module.css:24-27, 79-88`

**Problem:** Marketplace close/refresh are `Button` ghost `sm`: padding `4px 12px`, radius 6px, not a square icon button. Hit box is wider and visually heavier than every other overlay X.

**Optimization plan:** Use the shared square icon close (and matching refresh). Keep `Button` for labeled actions only.

### M2-23 — P1
**File:** `projectos/workbench/src/components/SessionGraph/SessionGraphOverlay.tsx:1353-1386`  
**Also:** `LoopGraphOverlay.tsx:1618-1782`

**Problem:** Session and Loop reuse overlay header CSS but have **no close**. That is acceptable for center tabs, yet they still look like overlay cards. Session also has no trailing cluster, so the header is title-left / empty-right rather than title-middle / close-right.

**Optimization plan:** Treat Session / Loop as center-tab chrome: same 36px row and title slot, no fake overlay close. If they keep the overlay header, reserve the trailing slot for real actions so the row still balances.

### M2-24 — P2
**File:** multiple close styles listed in M2-21–M2-22

**Problem:** Close icons are 16px on most overlays and 14px on Spatial Capture. Github refresh/open-remote icons are 14px beside a 16px close (`GithubGraphOverlay.tsx:2354-2371`).

**Optimization plan:** One header icon size (14 or 16) for close and sibling icon buttons.

---

## Per overlay: header / close / rail

### M2-25 — P1
**File:** `projectos/workbench/src/components/Settings/SettingsPanel.tsx:221-282`  
**Also:** `SettingsPanel.module.css:15-37, 193-206`

**Problem:** Settings is a two-column overlay, but the 36px header exists only on the detail pane. The sidebar has its own “Settings” title (`padding: 14px 14px 8px`) that does not align with the detail header. Detail title is **16px** vs overlay **12px**. Detail header padding is 18px vs shared 12px. Sidebar seam is `--tech-border`; rails use `--tech-edge`.

**Optimization plan:** One 36px header spanning the card, or align sidebar header height/padding to that row. Title 12px / 600. Shared close. Sidebar width from the shared rail/sidebar scale.

### M2-26 — P1
**File:** `projectos/workbench/src/components/DiagramGraph/DiagramGraphOverlay.tsx:193-271`

**Problem:** Leading holds Diagram / Wireframe `Button`s (and a Back button). Those labeled `sm` buttons sit on the left and can cross the Stage Rail band, especially with Back visible. Title slot also stacks many status chips, so overflow is likely. Header is a `div`, not `<header>`.

**Optimization plan:** Keep mode switch compact and inside the left safe zone. Collapse extra chips. Landmark `<header>`. Shared close.

### M2-27 — P1
**File:** `projectos/workbench/src/components/ReminderGraph/ReminderGraphOverlay.tsx:171-242`  
**Also:** `ReminderGraphOverlay.module.css:18-27, 111-117` · `ReminderSidebar.module.css:1-10`

**Problem:** Leading page tabs are a bordered segmented control that can enter the Stage Rail band. Timeline adds a second filter row under the header (padding 8×12, extra `border-bottom`). Calendar sidebar is 240px, not the shared 40px rail. Header is a `div`.

**Optimization plan:** Compact the page switch; keep it in the left safe zone. Decide whether filters belong in the header or as body chrome, but do not grow the header. Align the calendar column with Settings 240px or the shared rail.

### M2-28 — P0
**File:** `projectos/workbench/src/components/GithubGraph/GithubGraphOverlay.tsx:2198-2373`  
**Also:** `GithubGraphOverlay.module.css:11-16, 46-51, 135-161, 326-333`

**Problem:** Trailing packs sample toolbar + Fetch / Features / History + refresh + remote + close. That cluster is the widest header in the set and sits in the Stage Rail band on typical overlay widths. Title + repo subtitle + wrapping status chips overload the middle. `headerLeft` still has `flex-wrap: wrap` (dead leftover). Breadcrumb max is `min(420px, 46vw)`. Action buttons are bordered text chips unlike other overlay icon rows. Header chips use hex `#34d399`, `#f59e0b`, `#ef4444`, `#fca5a5` (lines 74-81, 164-171).

**Optimization plan:** Keep only icon actions + close on the trailing edge. Move text actions into a left or overflow menu. One-line title; chips nowrap or in the body. Replace header hex with `--tech-success` / `--tech-warning` / `--tech-error`.

### M2-29 — P1
**File:** `projectos/workbench/src/components/Marketplace/MarketplaceOverlay.tsx:1689-1741`  
**Also:** `MarketplaceOverlay.module.css:1-9` · `MarketplaceKindRail.module.css:1-15`

**Problem:** No leading cluster; title starts at the left, then trailing Buttons. Kind rail is a one-off 44px column, always collapsed, no hover expand, unlike Diagram / Browser. Close style already covered in M2-22.

**Optimization plan:** Shared header slots. Reuse `graphOverlayRail` for the kind rail (40px, optional expand). Shared icon close.

### M2-30 — P1
**File:** `projectos/workbench/src/components/AgentFlow/AgentFlowOverlay.tsx:67-86`  
**Also:** `AgentFlowOverlay.module.css:10-13` · `AgentFlowPanel.module.css:202, 347, 479`

**Problem:** `.toolbar` repeats `border-bottom` already on `.chrome` → double header seam. Gap override uses `--space-sm`. Overlay root has no fill, so the card shows through. Nested AgentFlow panel still uses `--glass-border-subtle` on internal seams (no blur, but glass tokens on an overlay).

**Optimization plan:** Drop the extra toolbar border. Fill the overlay with the shared card surface. Replace remaining `--glass-*` seams with `--tech-edge` / `--tech-border`.

### M2-31 — P1
**File:** `projectos/workbench/src/components/SpatialCaptures/SpatialCaptureOverlay.tsx:73-96`  
**Also:** `SpatialCaptureOverlay.module.css:11-31`

**Problem:** `.toolbar` repeats the header border (double seam). Title is 13px; frozen tag uses `--color-*` and pill radius 999. Header is a `div`. Close issues in M2-20.

**Optimization plan:** Shared 12px title, tech tokens, 4px chips, single header seam, shared close.

### M2-32 — P1
**File:** `projectos/workbench/src/components/Browser/BrowserOverlay.tsx:27-48`  
**Also:** `BrowserOverlay.module.css:9-17` · `BrowserPanel.module.css:1-5, 17-28`

**Problem:** Overlay header is sparse (title left, close right) and is the only consumer that uses `<header>`. Body has no fill. BrowserPanel then paints `--browser-chrome-surface: #1c1c24` / `#ffffff` and a second 38px tab bar, so the overlay has two chrome rows and a hardcoded surface. Header + rail consistency is broken as soon as the panel starts.

**Optimization plan:** Overlay header stays the only 36px row, or the panel tab bar is restyled as body chrome with `--tech-*` and no second title. Remove hardcoded browser chrome hex from the overlay stack.

### M2-33 — P1
**File:** `projectos/workbench/src/components/SessionGraph/SessionGraphOverlay.tsx:76, 190-206, 1344-1386`  
**Also:** `SessionGraphOverlay.module.css:1-27, 50-63, 165-171`

**Problem:** Production Session graph no longer mounts GraphOverlayFrame; it is an embedded center surface. `SessionGraphFrame` remains a deprecated wrapper. Leftover `.shield` / `.card` CSS still sets `pointer-events: auto` (opposite of the real shield). Header background is `--tech-bg-map`. Leading max-width is overridden to `min(48%, 420px)`. Workspace crumbs `flex-wrap: wrap` can open a second header row. Rail is sidebar-docked, not the overlay hover rail.

**Optimization plan:** Keep Session on center-tab chrome, but share the same 36px header contract. Delete dead shield/card CSS. Nowrap crumbs. Align header fill and leading cap with the shared header.

### M2-34 — P0
**File:** `projectos/workbench/src/components/LoopGraph/LoopGraphOverlay.tsx:1616-1681, 1693-1694`  
**Also:** `LoopGraphOverlay.module.css:23-29, 74-83` · `LoopOfflineAutoSettleBar.tsx:25-50` · `LoopOfflineAutoSettleBar.module.css:1-8, 27-38`

**Problem:** Loop does not use GraphOverlayFrame. The settle bar mounts **above** the header and contains a full-width message button plus a 28px dismiss — interactive controls in the Stage Rail band, and they shift the header down. The 36px row then puts a rename `<input>` in `.leading` (interactive, in/near the band). Default phases hide `GraphOverlayHeaderTitle` and insert an empty `.title` spacer. Review/Run actions stack bordered text buttons on the trailing edge. No close. Rail is sidebar-docked.

**Optimization plan:** Put the settle bar below the header or as a canvas toast. Move rename into the read-only title slot or keep it left of the Stage Rail band. Always use `GraphOverlayHeaderTitle`. Compact trailing actions. Same 36px contract as other graphs.

### M2-35 — P1
**File:** `projectos/workbench/src/components/LoopGraph/LoopGraphOverlay.module.css:112-127, 170-173`  
**Also:** `GithubGraphOverlay.module.css:156-161`

**Problem:** Loop / Github header action buttons are bordered text chips (4×10 padding). Other overlays use ghost icon buttons. `--tech-danger` is referenced with hex fallback `#ef4444` but is not defined in `tokens.css`.

**Optimization plan:** Header actions: icon buttons + at most one labeled primary. Define `--tech-danger` or use `--tech-error`.

### M2-36 — P1
**File:** sample toolbars in trailing headers, e.g.  
`DiagramGraph/sample/DiagramGraphSampleToolbar.tsx:26-61` · matching Github / AgentFlow / Browser / Reminder files  
**Also:** `ui/TabBar.module.css:48-68`

**Problem:** DEV sample chrome lives in the overlay header trailing slot: 26px labeled toggle, hint, badge, and when enabled a TabBar (`sm` tabs `padding: 6px 12px`). Max widths go to 70–82vw. This is the main way trailing controls invade the Stage Rail band and the 36px row.

**Optimization plan:** Keep sample UI out of the overlay header (corner chip / body). If it must stay, collapse to one 24px icon toggle.

### M2-37 — P2
**File:** header landmarks  
- `<header>`: Settings `SettingsPanel.tsx:265`, Github `GithubGraphOverlay.tsx:2198`, Marketplace `MarketplaceOverlay.tsx:1689`, Browser `BrowserOverlay.tsx:32`, Session `SessionGraphOverlay.tsx:1353`, Loop `LoopGraphOverlay.tsx:1618`  
- `<div>`: Diagram `DiagramGraphOverlay.tsx:193`, Reminder `ReminderGraphOverlay.tsx:171`, AgentFlow `AgentFlowOverlay.tsx:67`, SpatialCapture `SpatialCaptureOverlay.tsx:73`

**Problem:** Same chrome, mixed landmarks.

**Optimization plan:** Shared header component always renders `<header>`.

### M2-38 — P2
**File:** `projectos/workbench/src/components/DiagramGraph/DiagramGraphOverlay.module.css:8-9`  
**Compared with:** Github `main` side-panel, Marketplace side-panel, SpatialCapture side-panel, Reminder canvas, Settings side-panel, Browser body unset, AgentFlow unset, Session/Loop `--tech-bg-map`

**Problem:** Overlay body fill is not one system. Quiet Precision chrome should not change canvas/chrome pairing per overlay without a reason.

**Optimization plan:** Card + header + rail = chrome token. Graph body = canvas/map token. Document the pair.

### M2-39 — P2
**File:** `projectos/workbench/src/components/ReminderGraph/ReminderGraphOverlay.module.css:111-117`  
**Also:** `MarketplaceOverlay.module.css:55-58, 80-85` · `GithubGraphOverlay.module.css:217-222`

**Problem:** After the shared header, several overlays add another padded strip (filters, view toggle, dirty banner) with its own 8×12 padding and `--tech-border`. Acceptable as body toolbars, but padding does not always match the 12px header inset, and Github banners repeat warning hex fallbacks.

**Optimization plan:** Body toolbars use the same 12px horizontal inset as the header. Banner colors from `--tech-warning` / `--tech-error` only.

### M2-40 — P2
**File:** `projectos/workbench/src/components/GraphOverlay/graphOverlayHeader.module.css:4-5`

**Problem:** Comment still describes a collapsed Stage Rail of ~560×40. Overlay-armed collapsed strip is 14px (`WorkbenchStageRail.module.css:46-48`). Layout rules written against the stale 40px band will miss the real hit area.

**Optimization plan:** Update the header comment and any safe-zone math to the overlay-armed 14px strip plus the revealed stack.

---

## What already matches

- GraphOverlayFrame card: 8px radius, 12px gap, `--tech-border-strong`, no glass, `overflow: hidden`.
- Shield `pointer-events: none` so Stage Rail / edge chrome stay clickable.
- Most graph overlays import `graphOverlayHeader.module.css` and `GraphOverlayHeaderTitle`.
- Diagram and Browser use the shared 40/220 hover rail.
- Session and Loop rails reuse the same module in sidebar variant.
- Frame and header respect `prefers-reduced-motion` in CSS.

The remaining work is to make that shared contract actually bind: locked 36px row, one close, one rail scale, token-only accents, and header controls that stay out of the Stage Rail band.


---

# M3 — 反馈层

# M3 — Feedback Layer UI/UX Audit

**Standard:** Quiet Precision · minimal copy · tech tokens · overlay elevation · focus/keyboard · short actionable errors · no giant spinners  
**Scope:** `projectos/workbench/src`  
**Mode:** read-only

Surfaces reviewed: `Toast*`, `WorkbenchErrorDialog*`, `WorkbenchErrorBoundary*`, `NotificationStack/**`, `CommandPalette/**`, `VoiceAssistant/**`, `DiffReadyBanner/**`, `PendingChangesDrawer/**`, `appMenu/KeyboardShortcutsDialog*`.

---

## Summary

| Severity | Count |
|----------|------:|
| P0 | 8 |
| P1 | 34 |
| P2 | 41 |
| **Total** | **83** |

**P0 theme:** stacking traps, missing modal semantics, error toasts that vanish, welcome-shell Notification Center shortcut black-hole, error-boundary contrast.

---

## Cross-cutting

### M3-01 · P0 · stacking
**Files:** `components/CommandPalette/CommandPalette.tsx` (not portaled); `components/CommandPalette/CommandPalette.module.css:1–7`; `components/VoiceAssistant/VoiceAssistantOverlay.module.css:1–6`; `components/VoiceAssistant/VoiceListeningBadge.module.css:1–6`; `layout/AppShell.module.css:260–265`; `components/NotificationStack/NotificationHost.tsx:53–69`; `styles/tokens.css:454–455`

**Problem:** Command palette (`z-index: 2000`) and voice overlay/badge (`2400` / `2300`) mount **inside** `.shell`. On Function Map bleed, `.shellChromeBleed { z-index: 3 }` traps them. `NotificationHost` portals to `document.body` at `--z-notification-rail: 120`. Body-level 120 beats shell-level 3, so banners/toasts paint **over** the palette and voice panel on the map tab. Error dialog / shortcuts / storage center are portaled and stay above.

**Plan:** Portal palette + voice surfaces to `document.body`. Add `--z-*` tokens for palette / dialog / voice instead of raw `2000`/`2100`/`2200`/`2300`/`2400`. Keep notifications below those overlays.

---

### M3-02 · P0 · z-index tokens
**Files:** `CommandPalette.module.css:7`; `KeyboardShortcutsDialog.module.css:4`; `WorkbenchErrorDialog.module.css:4`; `VoiceListeningBadge.module.css:6`; `VoiceAssistantOverlay.module.css:6`; `DiffReadyBanner.module.css:5`; `NotificationStack.module.css:8,127`; `NotificationStorageCenter.module.css:4`

**Problem:** Feedback overlays use an undocumented ladder (`30`, `2000`, `2100`, `2200`, `2300`, `2400`) while chrome uses `--z-*`. `MarketplacePackImportDialog` also uses `2200`, same as the error dialog. No single source of truth; future overlays will collide.

**Plan:** Publish tokens, e.g. `--z-command-palette`, `--z-shortcuts-dialog`, `--z-error-dialog`, `--z-voice-badge`, `--z-voice-overlay`. Error dialogs sit above palettes; voice above workbench chrome and below blocking errors, or the reverse if voice must confirm during an error — pick one and document it.

---

### M3-03 · P1 · overlay chrome height
**Files:** `NotificationStack.module.css:6`; `NotificationStorageCenter.module.css:36`

**Problem:** Rail/storage use `top` / `padding-top: 52px`. Mac Electron hides `WorkbenchTopBar` (`layout/WorkbenchTopBar.tsx:31–33`), so chrome is title bar `28px` and 52px is a 24px gap. Non-Mac shows title bar + `min-height: 48px` top bar (`AppShell.module.css:24`) ≈ 76px; the rail starts **inside** the top bar.

**Plan:** `top: calc(var(--titlebar-height) + var(--workbench-chrome-below-titlebar) + var(--space-sm))`, with `--workbench-chrome-below-titlebar` = `0` on Mac and `--topbar-height` otherwise.

---

## Toast (`components/ui/Toast*`)

### M3-04 · P0 · error toasts auto-dismiss
**Files:** `state/workbenchStore.ts:2589–2607`; `components/ui/Toast.tsx:99`

**Problem:** Default `autoDismiss = 5000` applies to `type: 'error'`. Errors leave the rail after 5s. A durable copy is archived (`archiveImmediately`) under title `Project OS`, so the live error is easy to miss. Quiet Precision: errors stay until dismissed or acted on.

**Plan:** `autoDismiss: 0` for `error` (and blocking `warning`). Keep 5s for `success`/`info`. Announce errors with `role="alert"`.

---

### M3-05 · P1 · type not visually distinct
**Files:** `Toast.tsx:27–32,112`; `Toast.module.css:98–102`

**Problem:** `warning` and `error` share `AlertTriangle`. All icons use `--tech-text-muted`. Success/info/warning/error look the same except the glyph. State should be readable at a glance.

**Plan:** Map icons: success `Check`, info `Info`, warning `AlertTriangle`, error `CircleAlert` (or keep triangle only for warning). Tint icon with `--tech-success` / `--tech-warning` / `--tech-error`; keep the card surface neutral.

---

### M3-06 · P1 · `role="status"` for errors
**File:** `Toast.tsx:99`

**Problem:** Errors use `role="status"` (polite). Screen readers may not interrupt. Container also sets `aria-live="polite"` (`ToastContainer.tsx:12`), so announcements can double.

**Plan:** `role={toast.type === 'error' ? 'alert' : 'status'}`. Live region on the rail only, `aria-live="assertive"` when any error is present; drop per-toast live roles or the rail live region, not both.

---

### M3-07 · P1 · message not selectable
**File:** `Toast.module.css:33–34,105–108`

**Problem:** `user-select: none` on the whole toast. Users cannot copy error text.

**Plan:** Allow selection on `.message`; keep `none` only while dragging (`.following`).

---

### M3-08 · P1 · hit targets 22px
**Files:** `Toast.module.css:110–121,132–148`; same pattern on `NotificationStack.module.css:279–289`

**Problem:** Dismiss and action chips are `22×22` / height `22`. WCAG 2.2 target size is 24px; IDE chrome usually uses 24–28.

**Plan:** `24×24` minimum, or `28×28` to match `WorkbenchErrorDialog` close.

---

### M3-09 · P2 · pressure hint always in flex flow
**Files:** `Toast.tsx:127–129`; `Toast.module.css:80–88`

**Problem:** `.pressureHint` is always in the flex row. At rest it still consumes ~12px + gap, squeezing the message. Notification cards keep the hint `position: absolute`.

**Plan:** Absolute-position the toast hint the same way as notification cards; toggle opacity only.

---

### M3-10 · P2 · off-token spacing and motion
**Files:** `Toast.module.css:12–32,70–73,90–96`

**Problem:** `gap: 10px`, `padding: 10px 10px 10px 12px`, snap `380ms` / `323ms`, dismiss `240ms` — not `--space-*` / `--duration-*`. Hardcoded `font-weight: 600` instead of `--font-weight-semibold`.

**Plan:** Map to tokens. Keep swipe timings in one motion constant file if they must stay custom.

---

### M3-11 · P2 · hover fill vs notification cards
**Files:** `Toast.module.css:75–78`; `NotificationStack.module.css:275–277`

**Problem:** Toast hover changes fill to `--tech-bg-muted`; notification cards only strengthen the border. Same rail, two hover languages.

**Plan:** Shared hover: border `--tech-border-strong`, no fill change (or both fill).

---

### M3-12 · P2 · dismiss hover has no fill
**File:** `Toast.module.css:150–153`

**Problem:** Close hover only changes color; notification `.closeButton:hover` adds `--tech-bg-muted`.

**Plan:** Match notification close hover.

---

### M3-13 · P2 · unbounded toast stack
**Files:** `ToastContainer.tsx:11–16`; `NotificationStack.module.css:10–18`

**Problem:** No cap. Many toasts grow the rail past the viewport; host `overflow-y: visible` so they clip off-screen.

**Plan:** Cap visible toasts (e.g. 3) and fold the rest into Notification Center; or make the host scroll.

---

### M3-14 · P2 · container has no landmark
**File:** `ToastContainer.tsx:12`

**Problem:** Rail is a plain `div` with `aria-live` and no label.

**Plan:** `aria-label` from i18n (`Toasts` / `状态提示`).

---

## WorkbenchErrorDialog

### M3-15 · P0 · no focus trap; backdrop is first tab stop
**Files:** `WorkbenchErrorDialog.tsx:42–56`; `WorkbenchErrorDialog.module.css:12–19`; `KeyboardShortcutsDialog.tsx:45–58` (same pattern)

**Problem:** `aria-modal="true"` but Tab can leave the dialog. Full-screen backdrop `<button>` is the first tabbable node, so keyboard users land on an unlabeled-feeling scrim before the dialog. Initial focus is the dialog `div`, not the close control.

**Plan:** `tabIndex={-1}` on backdrop (or `div` + click). Trap Tab inside the dialog. Restore previous focus on close. Focus the close button or a primary action, not the shell.

---

### M3-16 · P1 · generic, non-actionable title
**Files:** `i18n/locales/en.ts:1253`; `zh.ts:1250`; `WorkbenchErrorDialog.tsx:61–76`

**Problem:** Title is `Something went wrong` / `出现错误`. Dialog body is often already specific (`modelNotConfigured`, etc.) but there is no next-step control (Open Settings, Retry). Footer is only × and backdrop dismiss.

**Plan:** Short title (`Error`). Optional primary: action derived from error kind. Keep body to one sentence + next step.

---

### M3-17 · P1 · close copy inconsistency
**File:** `WorkbenchErrorDialog.tsx:46,68`

**Problem:** Backdrop `aria-label` is `common.close`; header × is `common.dismiss`. Same action, two verbs.

**Plan:** One verb (`Dismiss` or `Close`) on both.

---

### M3-18 · P2 · header padding incomplete
**File:** `WorkbenchErrorDialog.module.css:45–51,100–108`

**Problem:** Header `padding: 14px 16px 0`; message carries the bottom pad. Header/body split looks unfinished vs shortcuts dialog (`14px 16px` + border).

**Plan:** Align with shortcuts: header padding + optional hairline; body `12px 16px 16px`.

---

### M3-19 · P2 · hardcoded geometry
**File:** `WorkbenchErrorDialog.module.css:8,25,30`

**Problem:** `padding: 24px`, `width: min(440px, 100%)`, `border-radius: 8px` bypass `--space-xl` / `--radius-md`.

**Plan:** Tokens only.

---

### M3-20 · P2 · long messages in 440px
**File:** `WorkbenchErrorDialog.module.css:25–26,100–108`

**Problem:** Several `errors.*` strings are multi-sentence. 440px + `pre-wrap` is cramped; no Copy.

**Plan:** Slightly wider max (`min(520px, 100%)`) and a quiet Copy control for the message.

---

## WorkbenchErrorBoundary

### M3-21 · P0 · primary button contrast (dark)
**File:** `WorkbenchErrorBoundary.module.css:49–53`

**Problem:** `.btnPrimary { color: #fff; background: var(--color-accent); }`. Dark accent is `#c4c4c8`. White on light grey fails 4.5:1. Design system primary uses `--tech-accent-foreground` (`#141414` dark).

**Plan:** Reuse `ui/Button` primary/secondary. Never hardcode `#fff`.

---

### M3-22 · P1 · hardcoded English
**File:** `WorkbenchErrorBoundary.tsx:38–45`

**Problem:** `Workbench hit a rendering error`, `Try again`, `Reload app` skip i18n. Architecture: no inline user-facing English.

**Plan:** `useI18n` is unavailable in a class component — pass strings via a wrapper, or `getStoreMessage` from the store locale.

---

### M3-23 · P1 · raw exception text as the only explanation
**File:** `WorkbenchErrorBoundary.tsx:38–39`

**Problem:** Body is `this.state.error.message` (stack-ish, untranslated). No “what to do” beyond Try again / Reload.

**Plan:** Short lead (`This view failed to render.`) + muted technical detail + those two actions.

---

### M3-24 · P1 · no focus styles on fallback buttons
**File:** `WorkbenchErrorBoundary.module.css:35–53`

**Problem:** Custom `.btn` / `.btnPrimary` omit `:focus-visible`. Global `button:focus-visible` still applies, but these buttons are outside the `Button` primitive.

**Plan:** Use `ui/Button`.

---

### M3-25 · P2 · glass token
**File:** `WorkbenchErrorBoundary.module.css:47`

**Problem:** `border: 1px solid var(--glass-border)` on the tech theme.

**Plan:** `--tech-border`.

---

### M3-26 · P2 · `h1` on a fallback
**File:** `WorkbenchErrorBoundary.tsx:38`

**Problem:** Full-app fallback uses `h1`. Acceptable, but title is 16px (`--font-size-lg`) — fine for Quiet Precision; keep it, don’t enlarge.

**Plan:** Keep compact; don’t promote to display type.

---

## NotificationStack

### M3-27 · P0 · welcome ⌘⇧N hides toasts with no center
**Files:** `layout/AppShell.tsx:144`; `NotificationHost.tsx:49–67`; `hooks/useNotificationStorageShortcut.ts:8–20`

**Problem:** Welcome mounts `<NotificationHost showStack={false} />`. Shortcut still toggles `storageCenterOpen`. `showInstantRail = !storageOpen` unmounts toasts. Storage center is not mounted (`showStack` false). Result: toasts disappear; nothing replaces them until the shortcut is pressed again.

**Plan:** On welcome, either ignore the shortcut or still mount storage center. Never hide the instant rail unless the center is visible.

---

### M3-28 · P0 · storage center is not a modal
**Files:** `NotificationStorageCenter.tsx:27–46,47–52`; overlay stack unused

**Problem:** `role="dialog"` without `aria-modal`, no `registerOverlay`, no focus move/trap, Escape on `window` (not topmost-aware). Command palette / error dialog can be open; Escape may close the wrong surface. Instant rail (including toasts) unmounts while the center is open (`NotificationHost.tsx:51–66`), so live errors vanish during review.

**Plan:** Register overlay, trap focus, `aria-modal="true"`, Escape via `handleTopmostOverlayEscape`. Keep toasts visible (or pin errors) while the center is open. Focus the close button on open; restore focus on close.

---

### M3-29 · P1 · tucked cards activate the wrong item
**File:** `NotificationCard.tsx:119–126,295–296`

**Problem:** Collapsed stack: only index 0 is “interactive” for swipe/×, but tucked cards still render a content `<button>`. `handlePrimaryClick` on `stackIndex !== 0` calls `onActivate(notification.id)` — opening a card the user cannot fully see. Shell click also expands, so the gesture is ambiguous.

**Plan:** Any click on a collapsed pile only expands. Activate only after expand.

---

### M3-30 · P1 · error/warning kinds look like generic bells
**File:** `NotificationCard.tsx:27–33,365–366`

**Problem:** `toast_error` / `toast_info` fall through to `Bell`. Icon stays muted. Archived errors in the center are indistinguishable from info.

**Plan:** Same icon/color map as toasts. Alert group can keep a restrained error tint on the icon only.

---

### M3-31 · P1 · rail has no live region
**File:** `NotificationStack.tsx:18–23`

**Problem:** `aria-label` only. New banners are not announced. Cards use `role="status"` (`NotificationCard.tsx:215`), so N cards = N status nodes.

**Plan:** One `aria-live="polite"` on the rail; cards as articles/list items, not live regions.

---

### M3-32 · P1 · keyboard: swipe-only archive
**Files:** `NotificationCard.tsx:37–42`; comment “No left Clear rail”

**Problem:** Archive/shelve is pointer/trackpad swipe. Keyboard has × (delete) and click (open). There is no Shelve key or button. Storage empty copy still says “swipe right to dismiss” (`en.ts:5183`).

**Plan:** Add a visible Shelve control on focus (or document × as the keyboard path and rewrite empty copy). Don’t rely on swipe alone.

---

### M3-33 · P1 · header title is a span
**File:** `NotificationStorageCenter.tsx:56–59`

**Problem:** Dialog name is `aria-label` on the root; visible title is a `<span>`, not a heading.

**Plan:** `<h2>` + `aria-labelledby`.

---

### M3-34 · P1 · scrim color hardcoded
**File:** `NotificationStorageCenter.module.css:18`

**Problem:** `background: rgba(0, 0, 0, 0.46)` instead of `--scrim` / `--scrim-heavy`. Light theme scrim is `0.2`.

**Plan:** `--scrim` or `--scrim-heavy`.

---

### M3-35 · P1 · close button pill + translucent fill
**File:** `NotificationStorageCenter.module.css:124–137`

**Problem:** `border-radius: 999px` and `color-mix(..., 72%, transparent)` — pill/glass-adjacent, against 4–8px radius and solid surfaces.

**Plan:** `border-radius: 6px`; solid `--tech-bg-elevated` or transparent like other icon buttons.

---

### M3-36 · P2 · dead CSS
**File:** `NotificationStack.module.css:148–200,534–541`

**Problem:** `.clearRail`, `.clearOpen`, `.clearButton`, `.clearLabel`, `.archivedDivider` are unused in TSX (left-swipe Clear rail removed). Dead 10px “Clear” type.

**Plan:** Delete unused rules.

---

### M3-37 · P2 · type header micro-contrast
**File:** `NotificationStack.module.css:61–65`

**Problem:** `.typeCount` is muted text at `opacity: 0.8`. Contrast drops further on elevated cards.

**Plan:** Drop extra opacity; use `--tech-text-muted` only.

---

### M3-38 · P2 · collapse chip radius 999px
**File:** `NotificationStack.module.css:487–489`

**Problem:** Expanded “Show less” is a pill.

**Plan:** `--radius-sm` (6px).

---

### M3-39 · P2 · hardcoded type
**File:** `NotificationStack.module.css:54–65,196–199,384–389,438–439`

**Problem:** `11px`, `10px`, `12px` instead of `--font-size-xs/sm`.

**Plan:** Tokens.

---

### M3-40 · P2 · expand control copy is cryptic
**File:** `i18n/locales/en.ts:5203`

**Problem:** `expandStack: '{count} — expand'` is not a sentence. Collapse is `Show less`.

**Plan:** `Expand {count}` / `Collapse`.

---

### M3-41 · P2 · archived toast title is product name
**Files:** `workbenchStore.ts:2599`; `en.ts:5219`

**Problem:** Every archived toast is titled `Project OS`. The body is the real message. Center rows all look the same.

**Plan:** Title by type: `Error` / `Warning` / `Info`, or first line of the message.

---

### M3-42 · P2 · empty storage copy is long
**File:** `en.ts:5183`

**Problem:** Two clauses explaining auto-shelve and swipe. Quiet Precision: one line.

**Plan:** `No shelved notifications.`

---

### M3-43 · P2 · host gutter is a large hit/clip region
**File:** `NotificationStack.module.css:3–18`

**Problem:** 256px left gutter for swipe travel. Necessary for clip, but the host is `fixed` and wide; on narrow widths it can cover a lot of the window even with `pointer-events: none` on the host.

**Plan:** Keep pointer-events split; verify the gutter does not extend under the left edge of the window on `min-width: 1024`.

---

### M3-44 · P2 · pressure hint vs close collision
**Files:** `NotificationCard.tsx:246–253`; `NotificationStack.module.css:279–282,311–323`

**Problem:** Close is `top: 6px; right: 6px`; hint is `right: 10px; top: 50%`. On short toasts they can overlap during swipe.

**Plan:** Offset hint left of the close control, or hide × while following.

---

### M3-45 · P2 · `user-select: none` on cards
**File:** `NotificationStack.module.css:233`

**Problem:** Same as toasts — cannot copy notification body.

**Plan:** Selectable text at rest.

---

### M3-46 · P2 · section has no list semantics
**File:** `NotificationTypeStack.tsx:78–98`

**Problem:** Stack is a `section` of cards; expand is a text button without a labelled relationship to the list.

**Plan:** `aria-controls` on the expand button pointing at the list id.

---

### M3-47 · P2 · storage body not a live/empty landmark
**File:** `NotificationStorageCenter.tsx:84–86`; `NotificationStorageCenter.module.css:171–176`

**Problem:** Empty state is a muted `<p>` with long copy. Fine visually if copy is shortened (M3-42).

**Plan:** Keep one line; optional next action is unnecessary here.

---

## CommandPalette

### M3-48 · P0 · not a dialog; no focus trap
**File:** `CommandPalette.tsx:392–468`

**Problem:** Overlay has no `role="dialog"`, no `aria-modal`, no labelled title. Click-outside closes. Tab can leave the palette into the workbench. Options are `<button role="option">` inside a listbox — mixed listbox/button model. Combobox has no `aria-label`.

**Plan:** Portal + `role="dialog"` + `aria-modal` + `aria-label` (i18n). Trap focus in the input (list stays `aria-activedescendant`). Restore focus on close. Prefer listbox `div` options, or drop listbox and use a menu — pick one ARIA pattern.

---

### M3-49 · P1 · group labels hardcoded English
**Files:** `CommandPalette.tsx:118,127,133,138,142,347,357`; `commandPaletteFilter.ts:1`

**Problem:** Groups `Navigation`, `Settings`, `Map`, `Terminal`, `Features`, `Files` are literals. Chinese UI still shows English group chips. Filter is label-only, which is fine; labels are not.

**Plan:** i18n keys for every group.

---

### M3-50 · P1 · shortcut baked into one locale string
**Files:** `en.ts:4575`; `zh.ts:4525`

**Problem:** `Toggle Notification Center (⌘⇧N)` hardcodes Mac glyphs. Windows/Linux users see ⌘. Catalog already splits `mac` / `other`.

**Plan:** Label without chord; append platform chord in the palette row (same helper as shortcuts dialog).

---

### M3-51 · P1 · empty state is generic
**Files:** `CommandPalette.tsx:438–439`; `CommandPalette.module.css:101–106`; `en.ts:4567`

**Problem:** Centered `No results`. Skill empty-state rule: say what this surface is and what to try.

**Plan:** `No matching commands` + one muted hint (`Try a file name or “map”`). Left-align with the list, not centered marketing empty.

---

### M3-52 · P1 · files mode has no chrome
**File:** `CommandPalette.tsx:91–98,428–430`

**Problem:** `mode === 'files'` only changes placeholder. No title, no “Esc to close”, no visual that you are in Go to File.

**Plan:** Compact mode label or distinct placeholder is enough; keep it one line.

---

### M3-53 · P1 · no keyboard hint for arrows / Esc
**File:** `CommandPalette.tsx:458–464`

**Problem:** Footer only shows Enter + `Confirm`. Palette is keyboard-first; arrows and Esc are undiscoverable here (shortcuts dialog lists ⌘K only).

**Plan:** Quiet footer: `↑↓` navigate · `↵` run · `esc` close. Hide if it feels noisy; at least `aria` is not a substitute for first-run.

---

### M3-54 · P1 · Home/End/Page not handled
**File:** `commandPaletteKeyboard.ts:14–29`

**Problem:** Only ArrowUp/Down and Enter. Long file lists need Home/End.

**Plan:** Home → 0, End → last, optional PageUp/Down.

---

### M3-55 · P2 · stagger delay on every row
**File:** `CommandPalette.tsx:451`; `CommandPalette.module.css:58–65`

**Problem:** `animationDelay: index * 28ms`. A file list of 80 rows waits ~2s to finish fading. Decorative, not state. Reduced-motion disables it (`:132–134`) — good — but default is slow.

**Plan:** No per-row delay. Palette should appear instant.

---

### M3-56 · P2 · inline layout style
**File:** `CommandPalette.tsx:396`

**Problem:** `style={{ width: '100%', maxWidth: 480 }}` belongs in CSS.

**Plan:** `.palette { width: min(480px, 100%); }`.

---

### M3-57 · P2 · scrim heavier than other dialogs
**File:** `CommandPalette.module.css:4`

**Problem:** Uses `--scrim-heavy` (`0.6` dark); error/shortcuts use `--scrim` (`0.35`). Palette feels more “blocked” than a search overlay needs.

**Plan:** `--scrim` unless the palette must fully modalize the map.

---

### M3-58 · P2 · item radius vs list edges
**File:** `CommandPalette.module.css:67–80`

**Problem:** Rows are `border-radius: 4px` full-bleed; first/last highlights square off against `overflow: hidden` palette.

**Plan:** List padding `4px`; rows inset, radius 6px.

---

### M3-59 · P2 · no shortcut column
**File:** `CommandPalette.tsx:452–455`

**Problem:** Rows show label + group only. Cursor/Linear palettes show the chord on the right. Groups already occupy that slot.

**Plan:** Optional third column for chords on commands that have them; keep group as muted prefix.

---

### M3-60 · P2 · Demo group always in ready workbench
**File:** `CommandPalette.tsx:322–341`

**Problem:** Google login / trigger error / reset demo ship in the production palette. Noise for daily use.

**Plan:** Gate behind `import.meta.env.DEV` or a demo flag.

---

### M3-61 · P2 · overlay click target is the scrim
**File:** `CommandPalette.tsx:393`

**Problem:** Click-to-close is on the overlay `div`, not a button. Pointer OK; keyboard/AT less so (ties to M3-48).

**Plan:** Same backdrop-button pattern as other dialogs, `tabIndex={-1}`.

---

## VoiceAssistant

### M3-62 · P1 · overlay not portaled (see M3-01)
Covered by M3-01. Additional: voice is **not** in the notification stacking exception list in `AppShell.module.css:277–287`.

---

### M3-63 · P1 · `aria-modal="false"` with no background policy
**File:** `VoiceAssistantOverlay.tsx:133–138`

**Problem:** Dialog is non-modal, Escape closes (`capture: true`), but focus is forced into the textarea. Workbench stays clickable; Tab can leave the panel while it remains open. Listening badge hides while overlay is open. Users can lose the panel behind other chrome.

**Plan:** Either true modal with trap, or non-modal with a visible “docked” treatment and no focus steal except on open. Document the choice.

---

### M3-64 · P1 · send icon lies in organize mode
**Files:** `VoiceAssistantOverlay.tsx:115–119,329–335`; `ComposerSendStopButton.tsx:52–62`

**Problem:** Primary action label can be `Organize` / `Update card`, but the control is still `ArrowUp` with that string only as `aria-label` / `title`. Sighted users see Send.

**Plan:** When organize mode, show a text button (`Organize`) instead of the chat send icon.

---

### M3-65 · P1 · “I’m done” always visible
**File:** `VoiceAssistantOverlay.tsx:321–327`

**Problem:** Button shows even when `dictationPhase` is idle. Looks like a persistent action with no listening state.

**Plan:** Show only while `starting` / `listening`.

---

### M3-66 · P1 · permission errors not actionable in-panel
**Files:** `VoiceAssistantOverlay.tsx:90–91`; `VoiceListeningBadge.tsx:25–26`; `en.ts:5628–5629`

**Problem:** Mic/unavailable copy tells the user to grant permission in System Settings, but the overlay/badge have no “Open Settings” / “Allow microphone” action (settings section has `requestMic`; these surfaces do not).

**Plan:** Badge and footer: short status + button that calls `requestMicAccess`.

---

### M3-67 · P1 · turns not distinguished for AT
**File:** `VoiceAssistantOverlay.tsx:196–209`

**Problem:** User/assistant/system are only CSS. No `aria` role or visually hidden speaker label.

**Plan:** Visually hidden `You` / `Pure` prefixes, or `aria-label` on each turn.

---

### M3-68 · P1 · infinite pulse
**Files:** `VoiceAssistantOverlay.module.css:64–78`; `VoiceListeningBadge.module.css:20–41`

**Problem:** 1.6s infinite pulse on brand mark and badge dot. Reduced-motion is handled. Token `--ease-in-out` **is not defined** in `tokens.css` (`--ease-out` / `--ease-in` only). Invalid `animation` timing can drop the pulse entirely.

**Plan:** Define `--ease-in-out` or use `ease-in-out`. Prefer a static listening dot; pulse is decorative.

---

### M3-69 · P2 · radius 14px / 10px
**Files:** `VoiceAssistantOverlay.module.css:17,151,174,196`

**Problem:** Panel `14px`, turns/pending `10px`. Tech rule: overlays `8px`, cards `6px`. `--radius-glass-*` is deprecated.

**Plan:** Panel `--radius-md` (8px); inner `--radius-sm` (6px).

---

### M3-70 · P2 · badge pill
**File:** `VoiceListeningBadge.module.css:11,56`

**Problem:** `border-radius: 999px` on badge and stop buttons.

**Plan:** 6px badge, 4–6px icon buttons.

---

### M3-71 · P2 · textarea `:focus` not `:focus-visible`
**File:** `VoiceAssistantOverlay.module.css:248–252`

**Problem:** Mouse click shows the focus ring. Standard wants `:focus-visible`.

**Plan:** `:focus-visible` + `--tech-shadow-focus`.

---

### M3-72 · P2 · unused `.subtitle`
**File:** `VoiceAssistantOverlay.module.css:100–107`

**Problem:** Subtitle styles exist; TSX never renders a subtitle (`wakeHint` unused in overlay).

**Plan:** Remove CSS, or show a one-line wake hint in empty state only.

---

### M3-73 · P2 · composer crowding
**File:** `VoiceAssistantOverlay.module.css:222–226`; width `min(420px, …)`

**Problem:** Textarea + “I’m done” + send on one row at 420px. Long localized labels wrap poorly (`align-items: flex-end`).

**Plan:** Icon-only “done” with `aria-label`, or stack the done control on the footer row.

---

### M3-74 · P2 · badge vs left edge rail
**Files:** `VoiceListeningBadge.module.css:2–6`; `layout/EdgeRails.module.css:1–6`

**Problem:** Badge is `left: 16px; bottom: 16px`. Left edge rail is 28px wide. Badge can cover the rail hit target.

**Plan:** Offset `left` by rail width + gap, or sit above the rail.

---

### M3-75 · P2 · preparing uses listening green
**File:** `VoiceListeningBadge.tsx:36–40`

**Problem:** `preparing` keeps the green pulsing dot. Only muted / unavailable / permission_needed switch to warning.

**Plan:** Neutral or warning dot while preparing; pulse only when actually listening.

---

### M3-76 · P2 · overlay `bottom: 28px` vs terminal dock
**File:** `VoiceAssistantOverlay.module.css:2–4`

**Problem:** Centered bottom overlay ignores `--terminal-dock-height`. Open terminal can sit under or collide with the 420px panel.

**Plan:** `bottom: calc(max(28px, env(safe-area-inset-bottom)) + var(--terminal-open-offset, 0px))`.

---

### M3-77 · P2 · generating organize is text-only
**File:** `VoiceAssistantOverlay.tsx:215–216`

**Problem:** `Organizing your request…` with no progress. Not a giant spinner (good). Still no cancel while generating except waiting for `busy`.

**Plan:** Keep text; ensure Dismiss remains available during generate.

---

### M3-78 · P2 · header icon buttons 32px / radius 8 vs overlay 14
**File:** `VoiceAssistantOverlay.module.css:116–123`

**Problem:** Fine size; radius 8 vs panel 14 is mixed.

**Plan:** Align with 6px control radius.

---

## DiffReadyBanner

### M3-79 · P1 · component is unmounted; store still tracks it
**Files:** `DiffReadyBanner.tsx` (no JSX import anywhere); `layout/AppShell.tsx` (not mounted); `workbenchStore.ts:649,2411`

**Problem:** Grep shows the banner is never rendered. Completions now go through Notification Center. Dead UI still has interaction/a11y debt if someone remounts it.

**Plan:** Delete or remount intentionally. If kept, fix M3-80–M3-86 first.

---

### M3-80 · P0 (latent) · auto-dismiss is 300ms
**Files:** `DiffReadyBanner.tsx:31–35`; `diffReadyNotification.ts:49–50`; `notificationCenterTypes.ts:100`

**Problem:** `DIFF_READY_BANNER_AUTO_DISMISS_MS` aliases `NOTIFICATION_MIN_LINGER_MS` (**300ms**), with comment “Auto-dismiss removed”. If remounted, the banner vanishes almost immediately.

**Plan:** Do not remount until linger is the real instant-shelve window (`8_000`) or hover-paused like toasts.

---

### M3-81 · P1 · z-index 30
**File:** `DiffReadyBanner.module.css:5`

**Problem:** `position: absolute; z-index: 30` sits under side panels (`90`) and notifications (`120`).

**Plan:** If remounted, portal into the notification rail or use `--z-notification-rail`.

---

### M3-82 · P1 · dismiss is a text `×`, not lucide
**File:** `DiffReadyBanner.tsx:108–114`

**Problem:** Architecture: lucide only. `×` also has no focus-visible rule in the module (global button ring still applies).

**Plan:** `X` icon + `aria-label`.

---

### M3-83 · P1 · pointer capture on whole banner
**File:** `DiffReadyBanner.tsx:51–74,81–91`

**Problem:** `setPointerCapture` on the banner includes the dismiss button. Clicking × can start a drag.

**Plan:** Ignore pointer-down on `button`; share `useNotificationSwipe`.

---

### M3-84 · P2 · no reduced-motion / no hover pause
**Files:** `DiffReadyBanner.module.css` (no `@media`); `DiffReadyBanner.tsx:31–35`

**Problem:** Dismiss transform always runs. Timer does not pause on hover (toasts do).

**Plan:** Match toast hover-pause and `prefers-reduced-motion`.

---

### M3-85 · P2 · leftover backdrop-filter
**File:** `DiffReadyBanner.module.css:13–14,89–93`

**Problem:** `backdrop-filter: none` and a reduced-transparency block — glass leftovers.

**Plan:** Remove.

---

### M3-86 · P2 · icon/action use accent, not type color
**File:** `DiffReadyBanner.module.css:40–44,65–70`

**Problem:** Accent on a review banner is louder than notification cards (muted icons, secondary action text).

**Plan:** Align with `NotificationCard` hierarchy.

---

## PendingChangesDrawer

### M3-87 · P1 · glass / legacy color tokens
**File:** `PendingChangesDrawer.module.css:2–3,18,44,69,97–111`

**Problem:** `--glass-border-subtle`, `--color-bg-elevated`, `--color-text-*` instead of `--tech-*`. Hover uses `--color-bg-subtle`, **which is not in `tokens.css`**. Hover fill may compute to invalid and fall back to transparent.

**Plan:** `--tech-border-subtle`, `--tech-bg-elevated`, `--tech-text-*`, `--tech-bg-muted`.

---

### M3-88 · P1 · no local focus-visible
**File:** `PendingChangesDrawer.module.css` (none)

**Problem:** Relies entirely on global `button:focus-visible`. File rows are full-width; a 2px ring is easy to clip because the drawer is `overflow: hidden`.

**Plan:** Inset `box-shadow` focus on rows; `overflow: visible` on the header row or pad the ring.

---

### M3-89 · P1 · undo loading is only `disabled`
**Files:** `PendingChangesDrawer.tsx:66–75`; test expects `全部撤销` + `disabled`

**Problem:** No “Undoing…” label, no `aria-busy`. Button just goes 45% opacity.

**Plan:** Swap label to a short busy string; `aria-busy={undoLoading}`.

---

### M3-90 · P2 · unicode chevron, inverted
**File:** `PendingChangesDrawer.tsx:58–60`

**Problem:** `▾` expanded / `▴` collapsed. Common disclosure: collapsed points down (content below) or right. Lucide `ChevronUp`/`ChevronDown` required.

**Plan:** Lucide chevron; collapsed = down, expanded = up.

---

### M3-91 · P2 · “1 Files”
**File:** `en.ts:5413`

**Problem:** `filesButton: '{count} Files'` is wrong for count 1. Chinese `{count} 个文件` is fine.

**Plan:** ICU plural or `{count} files` with a singular key.

---

### M3-92 · P2 · `undoRestore` equals `undoAll`
**Files:** `en.ts:5415–5416`; `zh.ts:5357–5358`

**Problem:** Restore mode still says Undo All. The mode exists in state but not in UI copy.

**Plan:** Distinct restore label if the behavior differs; otherwise drop the branch.

---

### M3-93 · P2 · A/D/M badges not localized
**File:** `PendingChangesDrawer.tsx:20–28,92–94`

**Problem:** Letters are English git shorthand, `aria-hidden`. Screen readers hear filename and stats only.

**Plan:** Visually hidden `Added` / `Deleted` / `Modified` (i18n). Optional color: success/error/muted.

---

### M3-94 · P2 · stats `0`
**File:** `PendingChangesDrawer.tsx:107–110`

**Problem:** Binary/rename with 0/0 shows a red `0` (`statsRemoved`). Reads as deletions.

**Plan:** Show an em dash or `binary` / `no line stats`.

---

### M3-95 · P2 · expand animation without reduced-motion
**File:** `PendingChangesDrawer.module.css:51–55`

**Problem:** `max-height 220ms` always animates. `hidden={!expanded}` also removes the list from the a11y tree — good — but `max-height: 0` and `hidden` together is redundant.

**Plan:** Honor `prefers-reduced-motion`; keep `hidden` or inert when collapsed.

---

### M3-96 · P2 · Title Case actions
**File:** `en.ts:5413–5415`

**Problem:** `Files`, `Undo All` vs Quiet Precision sentence case (`2 files`, `Undo all`).

**Plan:** Sentence case.

---

### M3-97 · P2 · change badge width 14px
**File:** `PendingChangesDrawer.module.css:129–137`

**Problem:** 10px type in 14px column can clip bold `M`.

**Plan:** `min-width: 16px`.

---

## KeyboardShortcutsDialog

### M3-98 · P1 · no focus trap; backdrop tabbable
**Files:** `KeyboardShortcutsDialog.tsx:45–58`; same as M3-15

**Problem:** Modal dialog; Tab escapes; first stop is the full-screen backdrop.

**Plan:** Same trap/restore pattern as a corrected error dialog.

---

### M3-99 · P1 · feedback shortcuts missing
**Files:** `keyboardShortcutCatalog.ts:18–89`; i18n already has `keyboardShortcuts.toggleNotificationCenter`

**Problem:** Dialog lists ⌘K, ⌘P, terminal, chat turns. It omits Notification Center (⌘⇧N) and the voice invoke shortcut. Those are the feedback-layer chords.

**Plan:** Add a Feedback / Notifications group: Notification Center, voice overlay (from prefs), Esc to dismiss overlays.

---

### M3-100 · P1 · keys are not `<kbd>`
**File:** `KeyboardShortcutsDialog.tsx:74–75`; `KeyboardShortcutsDialog.module.css:79–84`

**Problem:** Chord is a muted `<span>`. No mono, no keycap. Hard to scan.

**Plan:** `<kbd>` with `--font-mono`, `--font-size-xs`, hairline border, 4px radius. Quiet, not glossy.

---

### M3-101 · P2 · dialog shell not focus-visible
**File:** `KeyboardShortcutsDialog.module.css:19–31`

**Problem:** Dialog is focused programmatically (`tabIndex={-1}`) but has no `:focus-visible` (error dialog does). Opening dumps focus on an invisible ring-less box.

**Plan:** Don’t focus the shell; focus Close. If the shell must be focused, skip a ring (`:focus { outline: none }`) and move to Close.

---

### M3-102 · P2 · Close is a text ghost button
**File:** `KeyboardShortcutsDialog.tsx:64–66`

**Problem:** Error dialog uses an icon ×; this uses the word Close. Inconsistent overlay chrome. Text Close is clearer; pick one pattern for all dialogs.

**Plan:** Icon × + `aria-label` everywhere, or Close on both. Prefer icon for density, with label.

---

### M3-103 · P2 · no reduced-motion / hardcoded padding
**File:** `KeyboardShortcutsDialog.module.css:1–8,27,38`

**Problem:** No enter motion (fine). `padding: 24px`, radius `8px` hardcoded.

**Plan:** Tokens.

---

### M3-104 · P2 · Escape listener on `document` without capture
**File:** `KeyboardShortcutsDialog.tsx:33–36`

**Problem:** Error dialog uses `document`; palette/voice use `window`. Overlay stack still serializes Escape if all register. Storage center does **not** register (M3-28), so ordering is fragile.

**Plan:** One listener policy: capture + overlay stack for every feedback overlay.

---

### M3-105 · P2 · Title Case shortcut labels
**File:** `en.ts:4579–4611`

**Problem:** `Keyboard Shortcuts`, `Open Folder`, `Command Palette` vs sentence case elsewhere in the workbench.

**Plan:** Sentence case labels.

---

## Loading / error / empty (module-wide)

### M3-106 · P2 · no giant spinners (pass, with gaps)
**Finding:** No spinners in M3 surfaces. Voice model load uses percent text (`statusDictationModelLoading`). Organize uses `Organizing…`. Undo uses disabled button only (M3-89).

**Plan:** Keep text progress; add busy labels where a control is disabled.

---

### M3-107 · P1 · error copy length vs dialog/toast
**Files:** `en.ts:1254–1264`; `Toast.tsx:113`; `WorkbenchErrorDialog.tsx:74–76`

**Problem:** Store errors are often 2–4 sentences. Toast shows the full string with no clamp; dialog shows the full string. Quiet Precision wants short title + next step; long guidance can live in the dialog, not a 5s toast (M3-04).

**Plan:** Toast: first sentence. Dialog: full message + action.

---

### M3-108 · P2 · command palette empty vs notification empty vs voice empty
**Files:** `en.ts:4567,5183,5607`

**Problem:** Three empty voices: `No results`, a long shelve tutorial, and a useful voice hint. Inconsistent.

**Plan:** One line each; voice hint is the right density.

---

## Suggested fix order

1. **M3-01 / M3-02 / M3-27** — portal + z-index + welcome NC shortcut  
2. **M3-04 / M3-06 / M3-15 / M3-21 / M3-28 / M3-48** — errors stay, modals trap focus, palette is a dialog, contrast  
3. **M3-29 / M3-32 / M3-64 / M3-66 / M3-87–M3-89 / M3-98–M3-100** — activation, keyboard, voice actions, drawer tokens  
4. Token/copy/radius/pill cleanup (P2)

No files were edited.


---

# M4 — Bottom Dock 与 Terminal

# M4 — Bottom Dock & Terminal UI/UX Audit

**Standard:** Quiet Precision — tech tokens, 12px insets, 4/6/8 radius, minimal copy, dock aligned to the shell bottom edge.  
**Scope:** `components/BottomDock/**`, `components/Terminal/**`, plus the workbench seams those surfaces depend on.  
**Method:** Read-only code audit. Live Electron visual QA was blocked (Computer Use needs Accessibility + Screen Recording). Findings below are from source, tokens, and shell layout.

**Counts:** P0 × 0 · P1 × 22 · P2 × 24

---

## What already holds

- Dock is `position: absolute; bottom: 0` on `--tech-bg-chrome`, yields left/right with side panels, and yields the center via `--terminal-dock-height`.
- View tabs are real `role="tablist"` buttons with lucide icons and i18n labels.
- Activity, Services, and Diagnostics are implemented; Coming Soon is leftover.
- Terminal tabs support roving keyboard, unread dots, split, and `⌘\`` / palette toggle.
- Reduced-motion disables dock slide.
- Global `button:focus-visible` covers most dock buttons.

---

## Findings

### Shell alignment & layout

#### M4-01 · P1 · Function Map bleed still targets the retired terminal dock
**File:** `projectos/workbench/src/layout/AppShell.module.css:277-280`  
**Also:** `BottomDockPanel.tsx:79` (`data-bottom-dock`) vs retired `TerminalPanel.tsx:66` (`data-terminal-dock`)

**Problem:** Map bleed sets the shell to `pointer-events: none` and re-enables hits only on `[data-terminal-dock]`. The live dock is `data-bottom-dock`. Child `pointer-events: auto` currently restores hits, but the allowlist is stale and the next bleed tweak can swallow dock clicks.

**Optimization plan:** Replace `[data-terminal-dock]` with `[data-bottom-dock]`. Keep `data-terminal-dock` only if `TerminalPanel` is remounted.

---

#### M4-02 · P1 · Right edge rail ignores the dock
**File:** `projectos/workbench/src/layout/EdgeRails.module.css:9-11`

**Problem:** When the dock is open, only the left reopen rail recenters above the dock. The right rail stays at `top: 50%` of the full body and can sit on the dock’s right edge.

**Optimization plan:** Apply the same `calc((100% - var(--terminal-dock-height)) / 2)` to `.edgeRailRight` when the dock is open.

---

#### M4-03 · P1 · Minimum dock height is shorter than stacked chrome
**File:** `projectos/workbench/src/layout/panelLayout.ts:11`  
**Also:** `BottomDockPanel.module.css:90`; `TerminalPanel.module.css:137-138`

**Problem:** `TERMINAL_MIN_HEIGHT` is 120px. Native Terminal stacks a 32px view bar and a 32px pane bar, leaving ~56px for xterm. Quiet Precision density still needs a usable terminal body.

**Optimization plan:** Raise the min height so the body keeps at least ~8–10 rows after chrome, or collapse the second bar (see M4-06).

---

#### M4-04 · P2 · Dock rim draws a hairline on the shell bottom edge
**File:** `projectos/workbench/src/styles/global.css:96-103`  
**Also:** `BottomDockPanel.tsx:82`

**Problem:** `.glass-panel-edge-bottom` uses `inset 0 0 0 1px`. The dock sits flush at `bottom: 0`, so a 1px rim paints along the window bottom. Side panels share this rim; the bottom edge reads as a boxed frame.

**Optimization plan:** For the bottom dock, keep a top seam only (`inset 0 1px 0` or `--tech-edge`) so the shell bottom stays clean.

---

#### M4-05 · P2 · Center yield class name is still “terminal”
**File:** `projectos/workbench/src/layout/ThreeZoneLayout.module.css:41-45`

**Problem:** Layout yield works, but the class `wrapperCenterYieldTerminal` hides that the whole bottom dock (Activity / Services / Diagnostics) owns that space.

**Optimization plan:** Rename to a dock-height yield token/class in a later layout pass. Behavior can stay.

---

### Tab bars & chrome stacking

#### M4-06 · P1 · Terminal view stacks two 32px tab bars
**File:** `BottomDockPanel.tsx:83-86`  
**Also:** `TerminalPaneView.tsx:38-45`; `BottomDockPanel.module.css:86-94`; `TerminalPanel.module.css:137-144`

**Problem:** Native Terminal shows dock view tabs, then a second pane tab bar with `border-top`. Two chrome rows, two hairlines, and a second close control. Editor chrome is a single 35px strip.

**Optimization plan:** Put terminal session tabs in the dock bar when Terminal is active, or merge tools into the 32px view row. Keep one close control. Drop the extra `border-top` on `.paneBar`.

---

#### M4-07 · P1 · Duplicate close controls on Terminal
**File:** `BottomDockViewTabs.tsx:51-59`  
**Also:** `TerminalTabBar.tsx:148-151`; `BottomDockPanel.tsx:97-99`

**Problem:** The view bar has `×`. The first pane also mounts `Button` ghost `×` labeled `terminal.closePanel`. Two closes, two labels (“Close bottom dock” vs “Close terminal panel”).

**Optimization plan:** Keep the view-bar close. Stop passing `onClosePanel` into `TerminalTabBar`. Use one i18n string for the dock.

---

#### M4-08 · P1 · Demo “Simulate Auth Error” lives in production chrome
**File:** `TerminalTabBar.tsx:141-147`  
**Also:** `BottomDockPanel.tsx:107-116`; `TerminalTabBar.module.css:128-137`; `en.ts:121`

**Problem:** Every native Terminal pane-0 bar shows a yellow demo button. Web fallback repeats it. Quiet Precision chrome is session tools only.

**Optimization plan:** Move the control behind `import.meta.env.DEV` or Demo menu. Leave the pane bar as +, split, kill.

---

#### M4-09 · P1 · Terminal session tabs do not match editor tab chrome
**File:** `TerminalTabBar.module.css:1-87`  
**Also:** `ui/tabStrip/TabStrip.module.css:28-75`; `CodeEditorTabBar.module.css:1-10`

**Problem:** Editor tabs are a full-height strip, 13px type, 1px accent top, lucide `X` on hover. Terminal tabs are 11px pills, 6px radius, hardcoded white overlays, always-visible `×`, 32px bar vs editor 35px.

**Optimization plan:** Reuse the tab-strip primitive or match height, type, active accent, and hover-close. Keep pill only if the dock bar stays a view switcher above a quieter session row.

---

#### M4-10 · P1 · Dock view tabs miss 12px inset and keyboard tab pattern
**File:** `BottomDockPanel.module.css:86-94`  
**Also:** `BottomDockViewTabs.tsx:27-48`

**Problem:** View bar padding is `0 4px`. Title bar and side-panel headers use 12px. Tabs have no arrow-key roving, `aria-controls`, or `id`. Terminal session tabs already use `rovingTabKeyboard`.

**Optimization plan:** Inset the bar with `--space-md` (12px). Add roving tabindex and `aria-controls` pointing at the tabpanel. Give the tabpanel an `id`.

---

#### M4-11 · P2 · View bar height/type do not match editor strip
**File:** `BottomDockPanel.module.css:90`  
**Also:** `CodeEditorTabBar.module.css:5-6`

**Problem:** Dock views are 32px / 11px. Editor strip is 35px / 13px. The two chromes feel like different products.

**Optimization plan:** Pick one chrome height (32 or 35) and one UI size (`--font-size-xs` or `--font-size-sm`) for both strips.

---

#### M4-12 · P2 · Pane close uses oversized ghost Button
**File:** `TerminalTabBar.tsx:149-151`  
**Also:** `ui/Button.module.css:24-27`

**Problem:** Ghost `size="sm"` is `4px 12px` padding around `×`, taller and wider than the 24px view-bar close.

**Optimization plan:** Use the same 24×24 icon close as `BottomDockViewTabs`, with lucide `X`.

---

#### M4-13 · P2 · Split placeholder is a zero-width fake tool button
**File:** `TerminalTabBar.tsx:156-158`

**Problem:** Second pane injects an inline-styled empty span to fake alignment. Layout hack, not chrome.

**Optimization plan:** Reserve the tools cluster with a flex spacer class, or right-align tools per pane without a dummy node.

---

### Terminal vs editor chrome

#### M4-14 · P1 · xterm theme is hardcoded and dark-only
**File:** `useTerminalView.ts:119-129`

**Problem:** Theme is `#141414` / `#F0F0F0`. Light theme chrome is `#fbfbfc`. Theme switches do not update an open terminal. Font family is a CSS `var()` string inside xterm options.

**Optimization plan:** Read computed `--tech-bg-chrome` and `--tech-text-primary` (and ANSI colors). Recreate or `terminal.options.theme = …` on `data-theme` change. Pass a resolved mono family.

---

#### M4-15 · P1 · Terminal hover fills are light-theme unsafe
**File:** `TerminalTabBar.module.css:40-46, 85-86, 112-113`

**Problem:** Hover/active use `rgba(255, 255, 255, 0.08/0.10/0.12)`. On light chrome those fills vanish.

**Optimization plan:** Use `--tech-bg-muted` / `--color-hover-overlay`.

---

#### M4-16 · P1 · Focused terminal pane has no visible state
**File:** `TerminalPanel.module.css:133-135`  
**Also:** `TerminalTabView.tsx:55-64`; `TerminalPanel.module.css:163-165`

**Problem:** `.paneFocused { outline: none }`. Split focus is only a 35% accent inset on the xterm host, plus a duplicate 10px title when more than one tab exists.

**Optimization plan:** Mark the focused pane with a 1px `--tech-accent` top edge, matching editor `.tabActive::before`. Drop the extra `.tabViewLabel` if the tab strip already shows the title.

---

#### M4-17 · P1 · Switching dock views unmounts xterm
**File:** `BottomDockPanel.tsx:85-126`  
**Also:** `useTerminalView.ts:197-210`

**Problem:** Activity / Services / Diagnostics replace the terminal tree. Each xterm disposes and later remounts from the buffer. Scroll, selection, and fit reset. PTYs keep running.

**Optimization plan:** Keep the terminal host mounted and hide it (`hidden` / `visibility`) when another view is active. Fit on show.

---

#### M4-18 · P1 · Closing the last session leaves a blank pane
**File:** `TerminalPaneView.tsx:47-58`  
**Also:** `terminalStore.ts:263-269`

**Problem:** Last tab close on a single pane leaves `activeTabId: null`. The body is empty: no title, no hint, no “New terminal” action.

**Optimization plan:** Show a compact empty state with New terminal, or auto-create a session / close the dock.

---

#### M4-19 · P2 · Kill and close both terminate the PTY
**File:** `TerminalTabBar.tsx:78-86, 129-137`  
**Also:** `terminalStore.ts:236-243`

**Problem:** Tab `×` and Trash both call close/kill. The pair reads as two ways to do the same thing. Editor close is hover-only lucide `X`.

**Optimization plan:** Keep `×` as close. Make Trash “kill process” only while the session is live, or drop Trash and keep `⌘⌫`.

---

#### M4-20 · P2 · xterm host inset is 8px, not 12px
**File:** `TerminalPanel.module.css:175-178, 244-248`

**Problem:** Terminal body padding is `4px 8px 8px`. Dock lists and title bar use 12px. The prompt sits left of list text.

**Optimization plan:** Use `8px 12px 12px` (`--space-sm` / `--space-md`) so the host lines up with Activity/Diagnostics rows.

---

#### M4-21 · P2 · `cursorBlink` ignores reduced motion
**File:** `useTerminalView.ts:120`

**Problem:** Cursor always blinks. Motion rules ask to respect `prefers-reduced-motion`.

**Optimization plan:** Set `cursorBlink: false` when reduced motion is on.

---

#### M4-22 · P2 · Spawn failure is raw text; i18n `terminal.spawnFailed` is unused
**File:** `terminalStore.ts:106-112`  
**Also:** `en.ts:4615`

**Problem:** PTY errors write `error.message` into the buffer. The localized spawn hint never appears. `noWorkspace` does write into xterm when cwd is empty.

**Optimization plan:** Prefix the buffer with `terminal.spawnFailed`, then the detail.

---

### Empty states & coming-soon copy

#### M4-23 · P1 · Empty states are italic one-liners
**File:** `ActivityView.module.css:51-60`; `DiagnosticsView.module.css:39-48`; `ServicesView.module.css:30-39`; `BottomDockPanel.module.css:259-263`; `TerminalPanel.module.css:259-262`  
**Also:** `en.ts:4614, 4639, 4654, 4658`

**Problem:** Empties are centered, muted, italic. Copy is a single sentence. `ui/EmptyState` exists but is 16px and left-aligned — too large for a 32px dock, and unused here. Quiet Precision wants a short title plus the next action, without italic decoration.

**Optimization plan:** Add a compact dock empty: 12px title, 11px hint, optional action (New terminal / Open a file). Drop `font-style: italic`.

---

#### M4-24 · P1 · Diagnostics empty copy lies when LSP is down or a filter hides hits
**File:** `DiagnosticsView.tsx:45-47`  
**Also:** `diagnosticsStore.ts:81-89`; `en.ts:4658`

**Problem:** LSP failure still sets `items: []`. The view says “No problems have been detected.” The same string shows when Errors is selected and only warnings exist.

**Optimization plan:** Track `initialized` + `lspAvailable`. Empty copy: unavailable / no problems / no matches for this filter.

---

#### M4-25 · P2 · Coming Soon UI is dead; strings remain
**File:** `BottomDockComingSoon.tsx:9-19`  
**Also:** `BottomDockPanel.module.css:265-287`; `en.ts:4630`; `en.ts:123`

**Problem:** Activity / Services / Diagnostics are live. `BottomDockComingSoon` is never imported. `bottomDock.comingSoon` and `demo.terminalComingSoon` remain.

**Optimization plan:** Delete the unused component and CSS. Remove unused coming-soon strings after confirming no other callers.

---

#### M4-26 · P2 · Activity empty copy ignores the channel filter
**File:** `ActivityView.tsx:49-50`  
**Also:** `en.ts:4639`

**Problem:** Filtered-empty and globally-empty share “Activity logs … will appear here.”

**Optimization plan:** If the channel has no rows, say that channel is empty and offer All channels.

---

#### M4-27 · P2 · Web terminal empty is a system log, not a terminal
**File:** `BottomDockPanel.tsx:106-123`  
**Also:** `en.ts:4614`

**Problem:** Non-desktop Terminal dumps `system` activity titles into a `<pre>`, with italic `terminal.empty`. Map mock at least says to open the desktop app.

**Optimization plan:** Use `mapArtifacts.terminalMockHint` (or equivalent) plus the same compact empty as M4-23.

---

### Activity

#### M4-28 · P1 · Channel filter is a raw native `<select>`
**File:** `ActivityView.tsx:32-43`  
**Also:** `ActivityView.module.css:19-27`

**Problem:** Diagnostics uses chips. Activity uses an unstyled OS select on `--glass-surface`. `ui/Select` exists and is unused.

**Optimization plan:** Use chip filters like Diagnostics, or `ui/Select` with tech tokens. Toolbar inset 12px.

---

#### M4-29 · P1 · Status is color-only on the title
**File:** `ActivityView.module.css:97-111`  
**Also:** `ActivityEntryRow.tsx:25-31`

**Problem:** Success/warning/error recolor the title. No label or icon. Color-only status fails Quiet Precision and a11y.

**Optimization plan:** Keep title in `--tech-text-secondary`. Add a small status word or lucide mark with an accessible name.

---

#### M4-30 · P2 · Activity rows hide channel, use 10px meta, and do not follow new events
**File:** `ActivityEntryRow.tsx:28-36`; `ActivityView.module.css:62-78`; `ActivityView.tsx:48-52`

**Problem:** On All, channel is invisible. Time is 10px (scale starts at 11px). The list does not stick to the latest entry. `activity.viewFullLog` is unused in this view.

**Optimization plan:** Show a muted channel label on All. Use `--font-size-xs`. Follow tail when the user is already at the bottom. Wire or drop `viewFullLog`.

---

#### M4-31 · P2 · Time column is 72px with locale seconds
**File:** `ActivityView.module.css:63-64`  
**Also:** `ActivityEntryRow.tsx:10-14`

**Problem:** `toLocaleTimeString` can include AM/PM and overflow 72px.

**Optimization plan:** Use 24h `HH:MM:SS` mono, or widen the column with `minmax`.

---

### Diagnostics

#### M4-32 · P1 · Severity is a color dot only
**File:** `DiagnosticsView.tsx:59-62`; `DiagnosticsView.module.css:63-84`

**Problem:** Error/warning is an 8px circle with `aria-hidden`. Rows have no severity text.

**Optimization plan:** Put a visually hidden or visible “Error” / “Warning” in the row name. Keep the dot as reinforcement.

---

#### M4-33 · P2 · Filter chips have no `aria-pressed` and no counts
**File:** `DiagnosticsView.tsx:28-43`; `DiagnosticsView.module.css:17-31`

**Problem:** Active filter is visual only. Counts are missing, so Errors vs Warnings is a guess until the list is read.

**Optimization plan:** `aria-pressed` on each filter. Append counts (`Errors 3`). Toolbar inset 12px.

---

#### M4-34 · P2 · Diagnostics / Activity / Services toolbars use 8px inset
**File:** `ActivityView.module.css:9-16`; `DiagnosticsView.module.css:9-15`; `ServicesView.module.css:9-15`

**Problem:** Toolbars pad `4px 8px`. Quiet Precision inset is 12px. Rows already use `--space-md`.

**Optimization plan:** `padding: 4px var(--space-md)` (or 8px 12px) on all three toolbars.

---

### Services

#### M4-35 · P1 · Leaving Services stops the port watch
**File:** `ServicesView.tsx:15-20`  
**Also:** `servicesStore.ts:49-56`

**Problem:** Unmount calls `stopWatch()`. Switching to Terminal clears live ports and stops detection until Services is opened again.

**Optimization plan:** Start the watch with the workspace. Keep Services as a subscriber.

---

#### M4-36 · P1 · Status is always green and untranslated
**File:** `ServicesView.tsx:36-38`; `ServicesView.module.css:89-93`

**Problem:** `port.status` is raw (`running`) and always `--color-success`. Stopped/error would still look healthy.

**Optimization plan:** Map status to i18n and token color (`success` / `muted` / `error`).

---

#### M4-37 · P2 · Services has leftover toolbar CSS and no watch state
**File:** `ServicesView.module.css:9-22`; `ServicesView.tsx:28-31`

**Problem:** `.toolbar` / `.hint` are unused. Empty appears immediately; there is no “watching…” or watch-error state.

**Optimization plan:** Delete unused CSS or add a one-line watch hint. Show a quiet pending line while the first scan runs.

---

#### M4-38 · P2 · Open-in-browser uses accent as decoration
**File:** `ServicesView.module.css:75-83`

**Problem:** The action is `--color-accent` on every row. Accent in this system is selection.

**Optimization plan:** Use `--tech-text-secondary` and a hairline or ghost hover, matching dock close/tools.

---

### Resize handle

#### M4-39 · P1 · North handle overlaps the 32px view bar
**File:** `BottomDockPanel.tsx:138-147`  
**Also:** `PanelResizeHandle.module.css:58-64`; `BottomDockPanel.module.css:90`

**Problem:** The 8px north hit target sits on top of the view tabs. The first 8px of each tab is resize, not click.

**Optimization plan:** Place the handle above the dock (`top: -4px` or a dedicated 4–6px seam) so tabs keep their full hit area. Keep keyboard resize.

---

#### M4-40 · P2 · Resize label always says terminal
**File:** `BottomDockPanel.tsx:145`; `en.ts:4668`

**Problem:** `resize.terminal` is “Resize terminal panel” on Activity / Services / Diagnostics too.

**Optimization plan:** `resize.bottomDock`: “Resize bottom dock”.

---

#### M4-41 · P2 · Settings unmounts the resize handle
**File:** `PanelResizeHandle.tsx:45-46`; `BottomDockPanel.tsx:146`

**Problem:** `disabled={settingsOpen}` returns `null`. The dock cannot be resized while Settings is open, with no explanation.

**Optimization plan:** Keep the handle and ignore pointer/keyboard while Settings is open, or leave resize enabled if Settings is a side overlay.

---

### Tokens, hardcoded styles, leftover surfaces

#### M4-42 · P1 · Dock and terminal CSS still speak glass / legacy color
**File:** `BottomDockPanel.module.css` (e.g. 93, 126-132, 198, 233); `ActivityView.module.css`; `DiagnosticsView.module.css`; `ServicesView.module.css`; `TerminalPanel.module.css`; `TerminalTabBar.module.css`

**Problem:** Surfaces use `--glass-*` and `--color-*` instead of `--tech-*`. Architecture and tech-theme rules require tech tokens in modules. Hardcoded `10px`, `8px` badge radius, `16px` close glyph, and `rgba(255,255,255,…)` sit beside tokens.

**Optimization plan:** Map `--glass-border*` → `--tech-border*`, `--glass-surface*` → `--tech-bg-*`, `--color-text-*` → `--tech-text-*`. Replace 10px with `--font-size-xs`. Badge radius `4px`.

---

#### M4-43 · P1 · Error badge color token does not exist
**File:** `BottomDockPanel.module.css:135-146`

**Problem:** Badge text is `var(--color-text-on-accent)`. That token is not in `tokens.css`. Count color falls through to inheritance on a red pill.

**Optimization plan:** Use `--tech-accent-foreground` or a dedicated on-error foreground with ≥4.5:1 contrast.

---

#### M4-44 · P2 · Radius scale is 6/8, while Quiet Precision asks 4/6/8
**File:** `tokens.css:373-375`; dock modules use `--radius-sm` (6px) on tabs and 8px on the badge

**Problem:** Controls in the top bar already use 4px. Dock tabs/buttons are 6px pills. Badge `border-radius: 8px` on a 16px chip is a capsule.

**Optimization plan:** 4px on dock tabs, tool buttons, and chips. 6px on the badge. Keep 8px for overlays only.

---

#### M4-45 · P2 · Retired `TerminalPanel` still duplicates the dock shell
**File:** `TerminalPanel.tsx` (entire); `TerminalPanel.module.css:1-86, 189-242`

**Problem:** AppShell mounts `BottomDockPanel` only. `TerminalPanel` is unused and still carries `data-terminal-dock`, demo bar, and web fallback. Drift already caused M4-01.

**Optimization plan:** Delete or archive `TerminalPanel.tsx`. Keep pane/tab/xterm modules.

---

#### M4-46 · P2 · Hairlines slice the dock into boxes
**File:** `BottomDockPanel.module.css:93`; `TerminalPanel.module.css:142, 159`; view toolbars

**Problem:** View bar, pane bar, tab view, and list toolbars each add a 1px rule. Tech theme asks to separate by tone where possible.

**Optimization plan:** One top seam on the dock, one seam under the active chrome row. Drop stacked inner rules.

---

#### M4-47 · P2 · Native Terminal tab `div` has no focus ring
**File:** `TerminalTabBar.tsx:49-74`; `TerminalTabBar.module.css:23-37`

**Problem:** Session tabs are `div[role=tab]`. Global `button:focus-visible` does not apply. Keyboard focus is invisible.

**Optimization plan:** Add `:focus-visible { box-shadow: var(--tech-shadow-focus); }` on `.tab`.

---

#### M4-48 · P2 · Top bar has no dock toggle
**File:** `WorkbenchChromeActions.tsx:59-99`; `en.ts:59`

**Problem:** Tree and chat have chrome toggles. Terminal/dock is `⌘\``, palette, or voice. `topBar.toggleTerminal` is unused in the top bar.

**Optimization plan:** Add a third panel toggle in the same cluster, pressed when the dock is open.

---

### Workbench discoverability & state

#### M4-49 · P1 · Terminal unread is suppressed while another dock view is open
**File:** `terminalStore.ts:86-97, 365-376`

**Problem:** `isTabVisible` is true whenever the dock is open and the tab is active, even on Activity. Background output does not set `hasUnread`. The Terminal view tab also has no unread badge (`badgeCounts` is diagnostics-only).

**Optimization plan:** Treat a tab as visible only when the dock is open **and** `activeView === 'terminal'`. Drive a Terminal view badge from unread sessions.

---

#### M4-50 · P2 · View tab badges are diagnostics-only
**File:** `bottomDockStore.ts`; `diagnosticsStore.ts:36-40`; `BottomDockViewTabs.tsx:42-46`

**Problem:** Only errors badge Diagnostics. Activity, Services, and Terminal stay quiet. Badge `aria-label` is the bare number.

**Optimization plan:** Badge Terminal on unread, Services on running ports if useful. Label badges as “3 errors”.

---

## Hardcoded style inventory

| Location | Hardcoded value | Replace with |
|---|---|---|
| `useTerminalView.ts:126-128` | `#141414`, `#F0F0F0` | computed tech tokens |
| `TerminalTabBar.module.css:41, 46, 86, 113` | `rgba(255,255,255,0.08/0.10/0.12)` | `--tech-bg-muted` / `--color-hover-overlay` |
| Dock/terminal modules | `--glass-*`, `--color-text-*` | `--tech-*` |
| Multiple | `font-size: 10px` | `--font-size-xs` (11px) |
| `BottomDockPanel.module.css:145` | `border-radius: 8px` | 4px or 6px |
| `BottomDockPanel.module.css:143` | `--color-text-on-accent` | real foreground token |
| `TerminalTabBar.tsx:157` | inline `width: 0; padding: 0` | spacer class |
| `BottomDockPanel.module.css:92` | `padding: 0 4px` | `0 12px` |
| View/pane bars | `height: 32px` | align with editor 35px or document 32px as dock chrome |

---

## Alignment with workbench

| Seam | Current | Target |
|---|---|---|
| Shell bottom | Dock `bottom: 0`; inset rim on all four edges | Flush bottom; top seam only |
| Side panels | Dock yields L/R; panels run full height | Keep; fix right edge rail |
| Center | `padding-bottom: var(--terminal-dock-height)` | Keep |
| 12px inset | Title/side headers 12px; dock bar 4px; toolbars 8px | 12px on dock chrome and lists |
| Editor vs terminal tabs | 35px strip vs 32px pills + second bar | One chrome language |
| Map bleed hits | Allowlist still `data-terminal-dock` | `data-bottom-dock` |

---

## Suggested fix order

1. **Chrome honesty:** M4-07, M4-08, M4-01, M4-06  
2. **Terminal continuity:** M4-17, M4-18, M4-49, M4-14  
3. **Tokens + insets:** M4-42, M4-43, M4-10, M4-34, M4-20  
4. **Empty / diagnostics / services truth:** M4-23, M4-24, M4-35, M4-36  
5. **Resize + rails + a11y:** M4-39, M4-02, M4-32, M4-47  

No files were edited. Open Workbench → Function Map is unrelated; this module is the bottom dock (`⌘\``).


---

# M5 — 左栏与树

# M5 — Left Rail & Trees

**Standard:** Quiet Precision · dense but quiet · minimal copy · 12px inset (`--space-md`) · consistent row height · tokens · lucide · distinct selected / hover / focus  
**Scope:** `layout/LeftPanel*`, `components/SemanticFileTree/**`, `components/LeftSidebar/**`, Function Map left surfaces, `CaptureMiscSidebar`, docked `WorkingSessionRail` / Organization loop rail  
**Method:** Read-only source audit. Live workbench UI was not inspectable (browser preview cannot open a local project).

**Reference metrics (from code):**

| Surface | Inset | Row height | Indent / depth |
|---|---|---|---|
| LeftPanel header | 12px H (`--space-md`) | title + optional TabBar | — |
| Semantic / Directory tree | 8px base (`paddingLeft: 8 + depth * 14`) | ~26px (5+5 pad, 16px chevron) | 14px |
| Outline | 8px (`--space-sm` + depth × 12) | ~20px (2+2 pad) | 12px |
| Timeline | 12px | ~31px (two-line + 4px pad) | — |
| Capture misc | 8px nav pad | 30px | — |
| Docked session / loop rail | 8px | ≥32px, two-line ~36–40px | folder 10px, workspace 10px |
| Agents HUD | 12px left / 8px right | two-line ~32px | child 16px |

---

## Summary

The left rail is one shell with six zone layouts. Chrome header inset is close to 12px. List surfaces below it use 8px, 10px, 12px, and 14px steps, and row heights from ~20px to ~40px. Selected vs hover on the file tree share the same fill. Organization folders in the docked rail expand on hover only. Function Map detail `height: 100%` plus the agents HUD can clip the HUD.

---

## Findings

### M5-01 · P0 · Organization docked folders expand on hover only

**Files:** `components/LoopGraph/LoopGraphRail.tsx:210-211, 309, 325-326, 378-386` · `components/GraphOverlay/graphOverlayRail.module.css:46-67`

**Problem:** Docked Organization rail sets `isExpanded` true, then `isRevealed` only from `revealedIds` / rename. Folder headers have drag handlers and no click-to-toggle. Children appear after pointer enter (40ms) and collapse on leave (90ms). Keyboard and click do not open folders. Sessions docked rail uses `isRevealed = docked || …` (`WorkingSessionRail.tsx:256-257`).

**Optimization:** When `variant="sidebar"`, treat folders as always revealed (or click/Enter toggle with a lucide chevron). Keep hover-reveal on the canvas Stage Manager rail only.

---

### M5-02 · P0 · Function Map detail host `height: 100%` fights the agents HUD

**Files:** `layout/LeftPanel.tsx:151-157` · `layout/LeftPanel.module.css:95-101, 111-115` · `components/FunctionMap/FunctionMapNodeDetailSidebar.module.css:1-8` · `components/FunctionMap/LiveGraphAgentsHud.module.css:2-8`

**Problem:** Map body is a column with `overflow: hidden`. Detail `.host` is `flex: 1` **and** `height: 100%`. HUD sits in `.codeSections` below. With active runs, the host claims the full body height and the HUD is clipped or pushed out.

**Optimization:** Drop `height: 100%` on `.host`. Give the body a `flex: 1; min-height: 0` scroller for detail, and pin HUD as `flex-shrink: 0` with its own `max-height`.

---

### M5-03 · P0 · Tree selected fill equals hover fill

**Files:** `components/SemanticFileTree/SemanticFileTree.module.css:57-64` · `SemanticFileTree.tsx:109` · `DirectoryTree.tsx:63`

**Problem:** `.row:hover` and `.rowSelected` both use `background: var(--color-accent-subtle)` and the same text color. Selected and hovered rows read as the same state. `.rowHighlighted` (success wash) is a third, louder fill.

**Optimization:** Hover = `--tech-bg-muted` (or `--color-hover-overlay`). Selected = `--tech-accent-subtle` plus a quiet left edge or slightly stronger text. Keep highlight distinct and brief.

---

### M5-04 · P1 · Indent and inset drift across the rail

**Files:**
- `SemanticFileTree.tsx:110` · `DirectoryTree.tsx:64, 92, 125-133` — `8 + depth * 14`
- `OutlinePanel.tsx:44` — `calc(var(--space-sm) + ${depth} * 12px)`
- `LeftPanel.module.css:73` — header 12px
- `CaptureMiscSidebar.module.css:5, 24` — 8px
- `graphOverlayRail.module.css:62, 542` — rail 8px, folder children 10px
- `WorkingSessionRail.tsx:480` — `depth * 10`
- `LiveGraphAgentsHud.module.css:19, 130` — 12px / child 16px
- `SemanticFileTree.module.css:1-2` — tree pad `4px 0 12px` (12px bottom, 0 horizontal)

**Problem:** Depth step is 14px in the file tree, 12px in Outline, 10px in session/loop folders. First-level content starts at 8px while chrome uses 12px. Nested labels do not share one guide column.

**Optimization:** One rail token: `--rail-inset: var(--space-md)` (12px) and `--rail-indent: 12px`. Tree, Outline, Capture, rails, HUD all start at 12px; depth `n` adds `n * 12px`. Align chevron + icon columns.

---

### M5-05 · P1 · Row height is not one system

**Files:**
- Tree `SemanticFileTree.module.css:41-46` — 5px vertical, no `min-height`
- Outline `OutlinePanel.module.css:1-7` — 2px vertical
- Timeline `TimelinePanel.module.css:8-14` — 4px + two lines
- Capture `CaptureMiscSidebar.module.css:22-23` — `height: 30px`
- HUD `LiveGraphAgentsHud.module.css:145-151` — 5px + two lines
- Rails `graphOverlayRail.module.css:207-247` — `min-height: 32px` + 28px icon tile
- Section header `LeftSidebarSection.module.css:9-14` — 4px pad
- Attention `SemanticFileTree.module.css:22-28` — 6px 8px

**Problem:** File tree ~26px, Outline ~20px, Capture 30px, docked rails 32px+, Timeline/HUD two-line. Scanning Code vs Sessions vs Captures feels like different products. Outline is tight enough that 16px chevrons dominate the row.

**Optimization:** Token `--rail-row-h: 24px` (or 22px) for single-line lists. Two-line rows only when meta is required, with a shared `--rail-row-h-meta`. Apply to tree, outline, capture, docked rails.

---

### M5-06 · P1 · Outline / Timeline hover and muted color tokens are undefined

**Files:** `OutlinePanel.module.css:15-16, 20-21, 32-33` · `TimelinePanel.module.css:16-17, 28-29, 44-45, 75-76` · `styles/tokens.css` (no `--color-bg-hover`, no `--color-text-tertiary`)

**Problem:** Hover background and tertiary/muted icon color reference tokens that do not exist. Hover may be invisible; icons/empty/time fall back to inherited color and lose Quiet Precision mute.

**Optimization:** Hover `--tech-bg-muted`; icons/meta/empty `--tech-text-muted`. Selected outline row needs a selected class (see M5-15).

---

### M5-07 · P1 · Tree scroll-into-view targets a non-scrolling node

**Files:** `treeScroll.ts:12-14` · `LeftPanel.module.css:103-109` · `SemanticFileTree.tsx:203` · `DirectoryTree.tsx:187`

**Problem:** `scrollTreeRowIntoView` scrolls `closest('[role="tree"]')`. Overflow lives on `.treeLayout`. Highlighted / flashed rows can stay off-screen.

**Optimization:** Scroll the nearest overflow ancestor (`.treeLayout` or `[data-tree-scroll]`). Keep `role="tree"` on the list.

---

### M5-08 · P1 · Truncated tree / outline / capture labels have no full-name affordance

**Files:** `SemanticFileTree.module.css:120-127` · `OutlinePanel.module.css:24-28` · `CaptureMiscSidebar.module.css:60-66` · `SemanticFileTree.tsx:131` · `DirectoryTree.tsx:78, 120` · `OutlinePanel.tsx:54` · `CaptureMiscSidebar.tsx:101, 192` · attention `SemanticFileTree.tsx:171` (no ellipsis)

**Problem:** Labels ellipsize in a ~253px rail. Rows have no `title`. Attention labels can overflow the card. Session/loop rails already set `title` (`WorkingSessionRail.tsx:560`, `LoopGraphRail.tsx:263`).

**Optimization:** `title={label}` (or path) on truncated rows. Attention row: same ellipsis + title as tree labels.

---

### M5-09 · P1 · Function Map stacks two headers and two close controls

**Files:** `LeftPanel.tsx:141-150` · `FunctionMapNodeDetailSidebar.tsx:46-54` · `C4NodeDetailDrawer.tsx:370-392` · `C4NodeDetailDrawer.module.css:36-43`

**Problem:** LeftPanel already shows “Architecture node details” and a drawer close. Sidebar layout still renders the overlay drawer header: 14px node title, meta, chips, and an X that `clearSelection`. Vertical chrome is doubled in a 253px column. Empty state then uses a third centered prompt (`FunctionMapNodeDetailSidebar.tsx:36-40`).

**Optimization:** Sidebar layout: panel header = node title (or one quiet line). Drawer header without a second close when the panel already closes. Empty: one line, 12px inset, no 16px hero icon.

---

### M5-10 · P1 · Docked rails keep Stage Manager chrome (always-on delete, 28px tiles, two-line meta)

**Files:** `graphOverlayRail.module.css:168-184, 236-247, 344-350, 370-399` · `WorkingSessionRail.tsx:567-578, 433-457` · `LoopGraphRail.tsx:267-280, 518-540` · `LeftPanel.tsx:163, 183`

**Problem:** Sidebar variant still uses expanded overlay styles: 28×28 tinted icon wells, 16–18px icons, two-line labels (`N sessions`, status · revision), and always-visible 26px delete strips. LeftPanel already titles “Session graphs” / “Loops”, then the rail footer repeats “New folder” / “New chat”. Density is Stage Manager, not a quiet IDE list.

**Optimization:** Docked variant: 24px rows, 12–14px lucide, one line + muted trailing count, delete on hover/focus, footer icon buttons with `aria-label` only. Drop duplicate panel title or drop footer labels.

---

### M5-11 · P1 · Hardcoded CSS and mixed token families

**Files:**
- `CaptureMiscSidebar.module.css:5-6, 22-31, 107-111, 139-140` — `8px`, `30px`, `12px`, `11px`, `500/600` literals
- `SemanticFileTree.module.css:2, 14, 27, 44, 76, 130-141` — `4px`, `10px`, `9px`, `6px`
- `LiveGraphAgentsHud.module.css:18, 29, 152, 315-316` — `30px`, `4px`, `6px`, gradient
- `C4NodeDetailDrawer.module.css:11, 124, 152, 237-244, 415` — `8px`, `10px`, hex fallbacks
- Trees / Outline / Timeline / sections still use `--color-*` and `--glass-border-subtle` (`LeftSidebarSection.module.css:6`)
- Capture working dots `--color-success` (`CaptureMiscSidebar.module.css:89`)

**Problem:** Quiet Precision is token-driven `--tech-*`. This module mixes `--color-*`, `--glass-*`, raw px, and hex fallbacks (`#22c55e`, `#eab308`, `#ef4444`, `#141414`). Light/dark and future token edits will drift.

**Optimization:** Map every color to `--tech-*`. Spacing to `--space-*`. Type to `--font-size-*` / `--font-weight-*`. Radius to `--radius-sm` (6px) / 4px controls.

---

### M5-12 · P1 · Glass leftovers on LeftPanel shell

**Files:** `LeftPanel.tsx:17, 92-104, 119, 261-268` · `LeftPanel.module.css:61-67, 141-144` · `TabBar.tsx:16-17` · `GlassPanelShell.tsx` · `global.css:91-104` · `motion.css:131-132`

**Problem:** Panel still applies `glass-panel-edge-right(-drawer)`, `glass-slide-left`, `GlassPanelShell`, `data-glass-panel`, and `backdrop-filter: none`. Surfaces are solid now, but class names and TabBar `chrome="nested"` comments keep the old glass contract. Graph-bleed uses transparent panel + reduced-transparency chrome fallback.

**Optimization:** LeftPanel classes: `tech-nav` / solid chrome. Motion: `slide-left` without `glass-`. TabBar comment: nested in solid panel.

---

### M5-13 · P1 · Icon size mix

**Files:**
- Tree kind icons `size={12}` (`SemanticFileTree.tsx:130`, `DirectoryTree.tsx:77, 119`)
- Chevron `size={14}` (`TreeRowChevron.tsx:27`)
- Section chevrons `14` (`LeftSidebarSection.tsx:30-32`)
- HUD chevron `13`, status `11` (`LiveGraphAgentsHud.tsx:106-108, 264-266`)
- Capture nav `14`, more `13` (`CaptureMiscSidebar.tsx:99, 210`)
- Docked rails `18` / nested `16`, CSS then forces 18→16 (`graphOverlayRail.module.css:357-368`)
- Map empty `16` (`FunctionMapNodeDetailSidebar.tsx:23`)
- C4 close `16` (`C4NodeDetailDrawer.tsx:391`)
- LeftPanel close is the character `×`, not lucide (`LeftPanel.tsx:131` and repeated)

**Problem:** 11 / 12 / 13 / 14 / 16 / 18 plus a text `×` in one column. Chevron is larger than the file/folder glyph beside it.

**Optimization:** List glyphs 12px, section/rail chevrons 12px, icon buttons 12–14px. Panel close: lucide `X` 14px. Rails docked: 14px icons, no 28px wells.

---

### M5-14 · P1 · Empty and helper copy is long for a 253px rail

**Files / copy:**
- `i18n/locales/en.ts:3854-3862` — “Semantic File Tree”, “No semantic tree data.”, “The file tree is available in Code / Diff.”
- `:3864-3873` — “Open a file to view its outline.” / timeline equivalents
- `:3940-3942` — “Select a node on the Function Map to inspect its details here.”
- `:3956-3962` — description/role empty paragraphs in C4 inspect
- `LeftPanel.module.css:118-128` — unavailable centered, `--space-lg` pad
- `FunctionMapNodeDetailSidebar.module.css:10-20` — centered empty, `--space-xl`
- `CaptureMiscSidebar.tsx:150` — “No folders yet”
- Session rail `WorkingSessionRail.tsx:366-380` — empty list, no empty line; copy exists at `en.ts:1923` unused in the rail
- Loop rail `LoopGraphRail.tsx:514-516` — empty list; `railEmpty: 'No loops yet.'` (`en.ts:2199`) unused
- HUD meta concatenates title · progress (`LiveGraphAgentsHud.tsx:216-226, 291-295`)

**Problem:** Quiet Precision empty states are one short line. Several strings are sentences. Session/loop rails go blank except footer buttons. Map empty is a centered illustration block.

**Optimization:** One muted line, 12px inset, left-aligned: “No files”, “Open a file”, “Select a node”, “No graphs”, “No loops”. Drop unused sentence helpers. HUD: one line label; progress in tooltip.

---

### M5-15 · P1 · Outline and Timeline lack selected / distinct focus; tree focus relies on global button ring only

**Files:** `OutlinePanel.tsx:41-55` · `OutlinePanel.module.css:1-17` · `TimelinePanel.tsx:53-81` · `TimelinePanel.module.css:8-18` · `LeftSidebarSection.module.css:9-27` · `SemanticFileTree.module.css:41-64` · `global.css:31-35`

**Problem:** Outline rows jump to a symbol with no selected/current style. Timeline rows are not selectable. Section headers change text color only. Tree rows have hover/selected (same fill) and inherit global `:focus-visible` ring, which can clip in `overflow: hidden` panel. No `:focus-visible` in these modules.

**Optimization:** Outline: selected row when cursor is on that symbol. Timeline: selected compare target. Section/tree: hover fill + visible focus ring that is not clipped (`outline-offset` or inset shadow).

---

### M5-16 · P1 · TreeRowChevron is not a real control; expand copy is hardcoded English

**Files:** `TreeRowChevron.tsx:17-24` · `SemanticFileTree.tsx:107, 124` · `OutlinePanel.tsx:47-51`

**Problem:** Chevron is a `<span>` with `onClick`, `aria-hidden="true"`, `title={`Collapse ${label}`}`. Screen readers skip it; the row button owns expand. `title` is English-only. Nested click inside the row button is fragile.

**Optimization:** Decorative chevron (`aria-hidden`) is fine if the row exposes `aria-expanded`. Tooltips via i18n, or drop titles (row already has the name). Keep stopPropagation if the span stays clickable.

---

### M5-17 · P1 · Needs Attention is a bordered error card inside a quiet tree

**Files:** `SemanticFileTree.tsx:204-210` · `SemanticFileTree.module.css:5-38` · `en.ts:3855`

**Problem:** Error nodes render a padded card (`margin`, `border`, `radius`, 10px uppercase bold label) above the tree. Breaks list rhythm and 12px inset. Rows are 6px padded vs tree 5px.

**Optimization:** Quiet section: 11px muted “Attention” header, same row height as the tree, error as a 6px dot or muted error text. No card.

---

### M5-18 · P2 · Tree label column uses 12px mono; row font is 13px

**Files:** `SemanticFileTree.module.css:47-48, 120-127`

**Problem:** Row `font-size: var(--font-size-md)` (13px); `.label` overrides to 12px mono. Mixed metrics on one row. Directory names as mono is IDE-like; semantic feature names as mono is noisier.

**Optimization:** One 12px size. Directory: mono. Semantic: sans for features, mono for file kinds.

---

### M5-19 · P2 · Status dots always occupy 6px on every semantic row

**Files:** `SemanticFileTree.tsx:135` · `SemanticFileTree.module.css:148-154`

**Problem:** Every row renders `.status`, including transparent. Trailing space stays reserved; badges sit left of an empty slot.

**Optimization:** Render the dot only when status is meaningful (`active`, `in_progress`, `error`, `suggested`).

---

### M5-20 · P2 · Badges / role chips are 9px

**Files:** `SemanticFileTree.module.css:129-146` · `.role` unused in TSX

**Problem:** 9px type is below `--font-size-xs` (11px). `.role` is dead CSS.

**Optimization:** Badges at 11px, quieter fill. Remove `.role`.

---

### M5-21 · P2 · Folder hints and tree empty padding break row rhythm

**Files:** `DirectoryTree.tsx:124-134` · `SemanticFileTree.module.css:173-182, 173-176`

**Problem:** Loading / error / empty-folder hints are 4px 8px, not row height. Tree empty uses 16px pad and 13px type. Directory root loading uses the same `.empty` block.

**Optimization:** Hints as 24px rows, 12px inset + child indent, muted 12px. Empty: left, 12px, one line.

---

### M5-22 · P2 · Uppercase tracked titles on header and sections

**Files:** `LeftPanel.module.css:87-93` · `LeftSidebarSection.module.css:18-22` · `LiveGraphAgentsHud.module.css:46-51` · `C4NodeDetailDrawer.module.css:149-155, 211-217`

**Problem:** 11–12px uppercase + `0.04em` on “SEMANTIC FILE TREE”, “OUTLINE”, “ACTIVE AGENTS” is louder than Quiet Precision chrome. Cursor-like sidebars use sentence case, muted, 11px.

**Optimization:** Sentence case, `--tech-text-muted`, no extra tracking. Keep 12px inset.

---

### M5-23 · P2 · Header + TabBar stack is taller than the lists

**Files:** `LeftPanel.module.css:69-77` · `TabBar.module.css:23-25, 65-67` · `LeftPanel.tsx:210-216`

**Problem:** Header pad `8px 12px 4px`, then nested TabBar with `6px 12px` tabs. Chrome consumes more height than two tree rows. Tab hover fill is a second selected language vs tree rows.

**Optimization:** One 28–32px header row: title or tabs, not both stacked if title repeats “Semantic File Tree” while tabs say Semantic / Directory. Title can be the zone name only.

---

### M5-24 · P2 · Capture misc: 8px inset, hover-hide count, 2px drop ring

**Files:** `CaptureMiscSidebar.module.css:1-8, 17-52, 165-193` · `CaptureFolderDnD.module.css:59-63` · `LeftPanel.tsx:126-137`

**Problem:** Nav pad 8px vs 12px standard. Active = same muted fill as hover, weight 600. Folder count fades to 0 on hover so the more button can appear — count disappears. Drop target uses 2px accent outline. Working row uses a 6px dot in a 14px well instead of a lucide icon, so the icon column shifts.

**Optimization:** 12px inset, 24px rows, 12px icons. Count stays; more button overlays with a quiet scrim or sits after the count. Drop: 1px ring. Working: lucide activity icon aligned to 12px column.

---

### M5-25 · P2 · HUD action reveal uses a gradient; list inset 8px

**Files:** `LiveGraphAgentsHud.module.css:97-99, 305-319, 128-131`

**Problem:** Hover actions fade in over `linear-gradient(…, var(--tech-bg-muted))`. List pad `2px 8px 8px`. Child indent 16px. Header actions opacity 0 until hover — refresh is undiscoverable.

**Optimization:** Solid muted action cluster, no gradient. 12px list inset. Header actions always visible at muted opacity, stronger on hover.

---

### M5-26 · P2 · C4 sidebar still uses overlay card internals (chips, fact cards, sticky composer)

**Files:** `C4NodeDetailDrawer.module.css:92-97, 193-234, 248-259, 407-417` · `C4NodeDetailDrawer.tsx:374-383`

**Problem:** In a 253px rail, inspect uses 2-col fact cards, bordered path blocks, 10px uppercase section labels, and a composer footer up to 42% height. Helper lines: impact summary, `sourceKind`, rolled-up scope hint. Dense inspector, not a quiet rail.

**Optimization:** Sidebar density pass: facts as label/value rows, 12px inset, composer collapsed until focus, helpers in title tooltips.

---

### M5-27 · P2 · Outline / Timeline sections cap at 180px and use glass hairline

**Files:** `LeftSidebarSection.module.css:5-6, 29-34`

**Problem:** `max-height: 180px` is a magic number. `border-top: var(--glass-border-subtle)`. Outline and file tree then scroll independently inside one panel.

**Optimization:** `--tech-border-subtle` (or tone only). Height: remaining space or a token. One scroll owner where possible.

---

### M5-28 · P2 · Directory folder rows never show selected; files and folders share click model poorly

**Files:** `DirectoryTree.tsx:86-93` · `semanticTreeRowInteraction.ts:16-28`

**Problem:** Folder row click only toggles. No `rowSelected` when the open file lives under that folder. Semantic non-file non-feature rows toggle; features select the map node — two mental models in one tree.

**Optimization:** Ancestor folders of `selectedFilePath`: quiet ancestor style. Keep folder click = toggle; add chevron-only vs row semantics consistently with Semantic.

---

### M5-29 · P2 · Tree keyboard rows omit `aria-level`

**Files:** `SemanticFileTree.tsx:104-108` · `DirectoryTree.tsx:61-64, 88-91`

**Problem:** `role="treeitem"` without `aria-level` / `aria-setsize`. Keyboard nav works via `data-tree-row-id`, but AT hierarchy is weak.

**Optimization:** `aria-level={depth + 1}` on each item.

---

### M5-30 · P2 · Timeline labels do not truncate; row is not a single hit target

**Files:** `TimelinePanel.module.css:32-46` · `TimelinePanel.tsx:53-81`

**Problem:** `.meta` has `min-width: 0` but label/time have no ellipsis. Long kind strings wrap or overflow. Compare/restore are the only buttons; the row itself is inert.

**Optimization:** Ellipsis + title. Optional row click = compare. Action buttons 22px stay.

---

### M5-31 · P2 · Docked rail list still `align-items: center` until expanded rules apply

**Files:** `graphOverlayRail.module.css:77-83, 203-205` · sidebar always `railExpanded`

**Problem:** Sidebar always adds `railExpanded`, so list stretch applies. Base `.list` remains `align-items: center` — a future docked change could shrink items to 32px tiles. Fragile.

**Optimization:** `.railSidebar .list { align-items: stretch; }` explicitly.

---

### M5-32 · P2 · Session / loop folder headers are not buttons for expand

**Files:** `WorkingSessionRail.tsx:658-670` · `LoopGraphRail.tsx:379-386`

**Problem:** Folder header is a button with `aria-expanded`, drag pointer handlers, and no `onClick` to toggle. Sessions docked: always expanded, so `aria-expanded` is always true. Organization docked: expanded false until hover.

**Optimization:** Docked: click toggles; `aria-expanded` matches. Overlay: keep hover reveal.

---

### M5-33 · P2 · LeftPanel close control and header duplication

**Files:** `LeftPanel.tsx:126-134` (same block copied at 142-149, 161-168, 181-188, 201-208, 242-249)

**Problem:** Six copies of title + `×` close. `Button size="sm"` is `4px 12px` with an 11px font around `×`, taller than the 12px title. Inconsistent with lucide-only icon rule.

**Optimization:** One `LeftPanelHeader` with lucide `X` 14px, 22–24px hit target, 12px inset.

---

### M5-34 · P2 · Dead / unused LeftPanel CSS

**Files:** `LeftPanel.module.css:130-139` (`.sessionsRailHost` unused) · `SemanticFileTree.module.css:74-79, 129-137` (`.chevron`, `.role` unused)

**Problem:** Dead selectors hide the real row contract and invite drift.

**Optimization:** Remove unused rules after the row system is unified.

---

### M5-35 · P2 · `scrollTreeRowIntoView` uses smooth scroll

**Files:** `treeScroll.ts:23`

**Problem:** Smooth scroll on every highlight flash adds motion in a dense tree. Reduced-motion is not checked here.

**Optimization:** `behavior: 'auto'`, or honor `prefers-reduced-motion`.

---

### M5-36 · P2 · Capture / rail / tree hover and selected timing differ

**Files:** Tree `120ms` (`--duration-fast`) · Capture `150ms` · HUD `140ms` · rails `--duration-fast`

**Problem:** Micro-interaction cadence is not one system.

**Optimization:** All rail hover/selected: `var(--duration-fast) var(--ease-out)`.

---

## Cross-cut optimization plan

1. **One list primitive** for tree, outline, capture nav, docked rails: 12px inset, 24px row, 12px lucide, 12px indent, hover / selected / focus distinct.  
2. **Docked graph rails:** sidebar CSS variant, not expanded Stage Manager. Organization folders click-toggle. Empty one-liner.  
3. **Function Map left column:** flex layout without `height: 100%`; one header; HUD pinned.  
4. **Tokens:** `--tech-*` only; fix missing `--color-bg-hover` / `--color-text-tertiary`.  
5. **Copy:** sentence-case zone titles; one-line empties; `title` on truncated labels.  
6. **Shell:** drop glass class names; lucide close; shared header.

---

## Out of scope / not counted as defects

- `LeftPanel.browserSidebar.test.tsx` — SSR ownership test only.  
- Overlay (non-docked) Stage Manager rails — audited only where docked into LeftPanel.  
- Full C4 inspect content beyond left-rail density.  
- Live pixel QA — workbench browser session could not open a project.


---

# M6 — Chat 与 Composer

# M6 — AI Chat & Composer · Quiet Precision Audit

Read-only audit of `/Users/terran/Projects/Project_OS_pure/projectos/workbench/src`. Chat is one workbench surface. Findings below are ordered for implementation, not by file.

**What already works:** assistant bubbles are plain text; composer pill uses `--tech-float-surface` + `--tech-float-shadow`; conversation nav is bare bars with no capsule; history drawer is a real overlay; voice mic has `aria-label`; mode dropdown rows stay uncolored.

---

## P0 — structural / broken

### M6-01 · P0 · Composer is a footer row, not a floating dock

```334:340:projectos/workbench/src/components/ChatPanel/ChatPanel.module.css
.inputArea {
  padding: var(--space-sm) var(--space-md) var(--space-md);
  display: flex;
  flex-direction: column;
  gap: var(--space-sm);
  flex-shrink: 0;
}
```

```983:983:projectos/workbench/src/components/ChatPanel/ChatPanel.tsx
      <form className={styles.inputArea} onSubmit={handleSubmit}>
```

```16:20:projectos/workbench/src/components/ChatPanel/ChatPanel.module.css
.messages {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: var(--space-md);
```

**Problem:** The pill already has elevation, but the form sits in document flow under the scroller. Transcript never runs under the composer. Collaboration chat already uses the Quiet Precision dock: absolute bottom, click-through gutters, `--chat-dock-h` padding.

**Plan:** Make `.messagesShell` `position: relative`. Dock the form `position: absolute; bottom: 0; left: 0; right: 0; pointer-events: none` with children `pointer-events: auto`. Publish `--chat-dock-h` from a `ResizeObserver` and set scroller `padding-bottom: calc(var(--chat-dock-h) + gap)`. Drop the form as a second region.

### M6-02 · P0 · Session load blanks the transcript with no state

```585:586:projectos/workbench/src/components/ChatPanel/ChatPanel.tsx
        {sessionsLoading ? null : (
        <>
```

```13:16:projectos/workbench/src/components/ChatSessionTitle/ChatSessionTitle.tsx
  const title = useMemo(() => {
    if (sessionsLoading) return ''
```

**Problem:** While sessions load, the thread is empty, title is blank, and there is no contextual loading. Empty state “what this space is / why empty / next action” is also missing once loaded — the welcome bubble is an assistant message instead.

**Plan:** Keep chrome visible. Show a one-line status (`context.loading` style, or a quiet pulse + “Loading chat…”). After load with no turns, render a compact empty block: select a node/file, then type. Do not inject a tutorial assistant message.

### M6-03 · P0 · Debug CTAs have no styles and duplicate the session panel

```866:872:projectos/workbench/src/components/ChatPanel/ChatPanel.tsx
        {chatMode === 'debug' && debugSession && !refineLoading && flowStatus !== 'running' ? (
          <div className={styles.debugChatCta}>
            {debugSession.phase === 'hypothesize' ? (
              <button
                type="button"
                className={styles.debugCtaButton}
```

`debugChatCta` / `debugCtaButton` are absent from `ChatPanel.module.css`. The same actions already live on `DebugSessionPanel` (`debug.continueToReproduce`, `debug.reproduced`, …).

**Plan:** Remove the unstyled duplicate row. Keep one CTA set on the debug card. If a sticky action is needed after scroll, put it on the floating dock, not as a second unstyled bar.

### M6-04 · P0 · Context loading uses a full card skeleton inside a trigger

```256:258:projectos/workbench/src/components/ChatContextHeader/ChatContextHeader.tsx
        {contextLoading ? (
          <span className={styles.triggerSkeleton}>
            <SkeletonCard lines={1} />
```

```13:26:projectos/workbench/src/components/ui/Skeleton.module.css
.card {
  display: flex;
  flex-direction: column;
  gap: var(--space-sm);
  padding: var(--space-md);
  background: var(--color-bg-elevated);
  border: 1px solid var(--glass-border-subtle);
  border-radius: var(--radius-md);
}
```

**Problem:** `SkeletonCard` is a bordered elevated card (padding + two bars). Dropped into the 12px context trigger it inflates the chrome and adds a nested container.

**Plan:** Use a single 12px-high `Skeleton` bar, no card chrome. `context.loading` can be `aria-busy` on the trigger.

---

## P1 — Quiet Precision misses

### M6-05 · P1 · Shared decision card is a 2px mode-colored container

```1:8:projectos/workbench/src/components/ChatPanel/PromptRefinementCard.module.css
.card {
  background: var(--color-bg-elevated);
  border: 2px solid color-mix(in srgb, var(--mode-color, var(--color-accent)) 72%, var(--tech-border, var(--color-border)));
  border-radius: var(--radius-md);
  padding: 14px;
```

Used by Plan, Alignment, Intent, Routing, First Principles, Thesis, Conflict, Product Lab. Debug and pool acceptance repeat the same 2px recipe with a different radius.

**Problem:** Mode is shouted as a thick colored frame. Hierarchy should come from position and type, not brand rails. Radius also splits: `--radius-md` vs 6px.

**Plan:** One transcript card: `--tech-bg-elevated`, 1px `--tech-border`, radius 6px. Mode color only on the primary CTA and a 6px status mark. Title in `--tech-text-primary`, not mode hue.

### M6-06 · P1 · Nested cards inside decision cards

| Outer | Inner |
|---|---|
| Alignment / debug align | `itemRow` / `bugRow` bordered muted boxes |
| Plan / FP / alignment | `optionCard` bordered muted boxes |
| Specialist panel | `.card` rows inside `.panel` |
| Debug session | `HypothesisCard` elevated cards |
| Harness | `summaryCard` + error `<pre>` + hypothesis cards |
| Product Lab | refinement card + checklist blocks |
| Context header | `ownerChoice` card inside header |

**Problem:** Box-in-a-box. One container, one elevation.

**Plan:** Inner items become rows (hairline or spacing only). Options as radio rows. Hypothesis as a list with a chosen mark. Owner choice as buttons without a second fill.

### M6-07 · P1 · Control bar heights and glyphs do not share a rail

```1:6:projectos/workbench/src/components/ChatPanel/composer/ComposerControlBar.module.css
.footer {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  min-height: var(--chat-composer-footer-height);
```

| Control | Size | Extra |
|---|---|---|
| Chip (mode / model / route) | ~22px, 11px **mono** | `▾` / `▾` unicode |
| Ring | 32×32, `margin-top: 2px` | |
| Mic | 32×32, `margin-top: 2px`, radius 0 | |
| Send/Stop | 28×28, `margin-top: 2px`, pill | |

```6:6:projectos/workbench/src/components/ui/Chip.module.css
  font-family: var(--font-mono);
```

**Problem:** Footer `align-items: center` fights leftover `margin-top: 2px` from the old absolute dock. Mixed 22 / 28 / 32. Chips use monospace; send is a 999px pill while chips are 6px. Unicode chevrons vs Lucide elsewhere.

**Plan:** One 28px control height, no `margin-top`. Icon-only 28×28, radius 6px (send can stay filled). Chips `font-family: inherit`. Replace `▾` / `›` with Lucide `ChevronDown` / `ChevronRight`.

### M6-08 · P1 · Mode colors are success / amber / error / neon blue

```457:460:projectos/workbench/src/styles/tokens.css
  /* Chat mode brand colors — muted, restrained (selected chip + markers + mode cards). */
  --chat-mode-ask: var(--color-success);
  --chat-mode-plan: #c98518;
  --chat-mode-debug: var(--color-error);
```

`--chat-mode-deeptalk` is **undefined**. Fallbacks are `#6ea8fe`:

- `ComposerControlBar.module.css:381`
- `chatModeTone.module.css:30`
- `ConversationNavRail.module.css:109`

Pin rail tints Answer green and Plan amber. Selected mode chip paints **icon and label** in mode color. Debug progress fills completed steps with error red. `Button` variant `mode` fills the CTA with `--mode-color`.

**Plan:** Define muted `--chat-mode-*` neutrals (or drop chroma entirely). Chip: icon only, label stays primary text. Nav bars: one muted accent, not four semantic hues. Debug stepper: current step only, no filled red trail. CTA: `--tech-accent`, not mode fill.

### M6-09 · P1 · Welcome / helper copy treats chat as the product

| Key | en.ts | Used |
|---|---|---|
| `chat.welcomeMessage` | 1368–1369 | injected as assistant (`chatSessionSync.ts:179–187`) |
| zh | 1358–1359 | 「你好！请选择节点…」 |
| `chat.placeholder` | 1278 | composer |
| `context.globalAgentEmptyHint` | 1127–1128 | banner in transcript |
| `specialist.ctaTitle` | 3121 | empty Agent CTA |
| `refinement.explanation` | 3092 | unused by current alignment card, still verbose |
| `alignment.explanation` / `plan.explanation` | 3106 / 3226 | card subtitles |
| `intent.validatedBy` / `noValidator` / `devStandIn` | 1237–1239 | full sentences on intent card |
| `plan.planClarificationPlaceholder` | 3263 | composer while questions are on a card |
| `chat.debugPlaceholder` | 1353 | explains Lab in the placeholder |
| `chat.deeptalkPlaceholder` | 1296 | “feature impulse” marketing |
| `firstPrinciples.thesis.intro` / `writeFeature` | 3184 / 3196 | path + process lecture |
| `chat.sessionRoute.sendHint` | 2156 | always-on card footer |
| `plan.suggestBanner` | 3245 | above composer |
| `debug.cleanupFixPendingHint` | 3288 | long paragraph on card |
| `automaticApply*` | 1363–1366 | full-sentence system status |

**Plan:** Welcome becomes a quiet empty state, not a message. Placeholders: ≤6 words, mode-specific. Card explanations: drop if the title and buttons already say it. Route hint: omit, or tooltip only.

### M6-10 · P1 · Composer stack piles cards above the pill

Above `PromptComposer` the form can show: pending-diff drawer, loop banner, custom-mode chip, plan-suggest banner, voice error, agent draft, session-route preview, stage dock peep, context-usage card.

**Plan:** One elevated stack. Diff / draft / route stay. Banners become a single 28px status row. Stage dock stays hover-only. Usage card overlays, does not add a second layout row (it currently lives in flow above the pill).

### M6-11 · P1 · Stage dock always consumes a 22px strip

```2:7:projectos/workbench/src/components/ChatPanel/composer/ComposerStageDock.module.css
.dock {
  position: relative;
  z-index: 6;
  height: 22px;
  margin: 0 0 2px;
```

```1189:1190:projectos/workbench/src/i18n/locales/en.ts
    stageDockLabel: 'Compose context',
    stageDockHotZone: 'Hover to show compose context',
```

**Problem:** Permanent peep + helper title. Hover chrome should not reserve a band above the pill.

**Plan:** Zero-height hot zone overlapping the pill top edge. Tooltip on first hover only if needed. No persistent “Hover to show…” title.

### M6-12 · P1 · Context usage card is a second floating surface with rainbow slots

```1:11:projectos/workbench/src/components/ChatPanel/composer/ContextUsageCard.module.css
.card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 0 0 8px;
  padding: 12px 12px 10px;
  border: 1px solid var(--tech-border);
  border-radius: 8px;
```

```23:30:projectos/workbench/src/components/ChatPanel/composer/contextUsageMetrics.ts
export const USAGE_SLOT_COLORS: Record<UsageSlot, string> = {
  instructions: '#8b919a',
  scope: '#5d9b6e',
  pins: '#c4884a',
  retrieval: '#5b8def',
  memory: '#9b6b9e',
  session: '#a66b6b',
```

Title copy: `Context Usage` / `上下文用量` (Title Case).

**Plan:** Neutral segmented bar (one fill + muted remainder). Overlay on the dock like a popover. Sentence-case “Context”. Radius 6–8px, token colors only.

### M6-13 · P1 · Markdown in chat uses document-preview scale

```1:6:projectos/workbench/src/components/ChatPanel/RestrictedMarkdown.tsx
import MarkdownPreview from '../Markdown/MarkdownPreview'
...
  return <MarkdownPreview content={children} />
```

Tokens: 14px body, h1 `2em`, heading margins 24/16, `hr` 24px, pre padding 16px. Assistant bubble is 13px / 1.5. Chat column is ~380px.

**Plan:** Pass a compact class: 13px, h1 ~16px, heading margins ~8px, tighter pre/table. Do not change document preview.

### M6-14 · P1 · Undefined tokens / hardcoded fallbacks

| Location | Issue |
|---|---|
| `PendingRunDecisions.module.css:6,28,61,94` | `--color-bg-panel`, `--color-accent-primary` undefined |
| `ChatContextHeader.module.css:141` | `--color-danger, #d14343` |
| `SpecialistPanel.module.css:246` | `--color-danger, #d9534f` |
| `VoiceInputControls.module.css:182` | `--color-danger, #ff453a` |
| `FirstPrinciplesConflictCard.tsx:36` | `#c9a227` fallback |
| `FirstPrinciplesLayerCard.tsx:51`, `ThesisReviewCard.tsx:65` | `--color-mode-ask` undefined |
| `AttachmentChips.module.css:23,44` | `--color-accent-muted`, `--radius-xs` |
| `ComposerTriggerMenu.module.css:12,25` | `--shadow-overlay`, `--color-text-tertiary` |
| `DebugSessionPanel.module.css:45` | `--color-accent-muted` |
| `ComposerStageDock.module.css:176` | `color: #fff` |
| `DebugHarnessPanel.module.css:124–126` | `#fff`, `rgba(255,255,255,0.15)` |
| `ChatHistoryDrawer.module.css:177,181` | `#c9a227`, `#e57373` |
| `RightPanel.module.css:147` | `--line-height-relaxed` undefined |

**Plan:** Map every fallback to `--tech-*` / `--color-error`. Define DeepTalk muted token or stop using chroma.

### M6-15 · P1 · GlassLens overlay radii 12–16 vs 8px overlay rule

- Mode menus: `radius={16}` (`ComposerModeSwitch.tsx:201,255`)
- Model menu: `radius={16}` (`ComposerModelThinkingMenu.tsx:148`)
- Right-panel tab: `radius={12}`
- History context menu: `radius={12}`
- Composer pill itself: `--radius-lg` (12px)

**Plan:** Overlays 8px. Composer pill can stay 12px as a major floating surface.

### M6-16 · P1 · Header chrome still cuts the column with lines

```93:103:projectos/workbench/src/layout/RightPanel.module.css
.header {
...
  box-shadow: inset 0 -1px 0 var(--tech-border);
}
```

`ChatSessionTitle` and `ChatContextHeader` also draw `border-bottom: 1px solid var(--tech-edge)`. Three stacked seams before the transcript.

**Plan:** Separate by tone. Keep `--tech-edge` only where light theme needs it. One chrome block: tab + title + context, then transcript.

### M6-17 · P1 · Specialist empty CTA is a marketing card on a blank chat

```144:147:projectos/workbench/src/components/ChatPanel/SpecialistPanel.tsx
      <div className={styles.cta} data-testid="specialist-cta">
        <div className={styles.ctaHead}>
          <Sparkles size={14} aria-hidden />
          <span className={styles.ctaText}>{ts('specialist.ctaTitle')}</span>
```

CTA shows when `messageCount === 0`. Combined with the welcome bubble, first paint is two onboarding surfaces.

**Plan:** Hide until the user has sent a turn, or reduce to a single “Add specialist” text button. Drop Sparkles if it is only decoration.

### M6-18 · P1 · Plan card action row is a toolbar, not a decision

```310:331:projectos/workbench/src/components/ChatPanel/PlanReviewCard.tsx
                <>
                  <Button variant="mode" onClick={onBuild} disabled={!canBuild}>
                    {ts('plan.build')}
                  </Button>
                  ...
                    <Button variant="ghost" onClick={onBrowseWorkspacePlans}>
                      {ts('plan.browseWorkspacePlans')}
```

Build / Edit / Revise / Save / Browse in one wrap row. Empty workspace plans then toast.

**Plan:** Primary Build + secondary Edit/Revise. Workspace save/browse in a overflow menu.

### M6-19 · P1 · Intent card dumps every field and uses unstyled radios

`RequestIntentCard` reuses the shared card but has **no** mode tone. Options use `styles.intentOption`, which is **not** in `PromptRefinementCard.module.css` (grep found no rule). Raw radios vs option cards elsewhere.

Validator copy is three long sentences.

**Plan:** Shared option-row pattern. Truncate validator to a status chip. Collapse assumptions / out-of-scope behind disclosure.

### M6-20 · P1 · First Principles cards mix English product jargon and missing tone class

Titles: `First Principles`, `Thesis`, `Layer {n}/5 · {layerId}` (raw id). Chinese still uses `Thesis`, `Plan / Agent`, `Kill / Park`, `Go`. Handoff: `Promote to Plan`, `Switch to Agent`. Cards set `--mode-color` inline instead of `chatModeTone.modeDeepTalk`.

**Plan:** Product name DeepTalk in UI. Localize thesis fields. Apply the shared card + DeepTalk tone class. Layer name, not raw id.

### M6-21 · P1 · Debug session is a 9-step error-colored dashboard in a 380px column

```84:91:projectos/workbench/src/components/ChatPanel/DebugSessionPanel.tsx
      <div className={styles.progress}>
        {PHASES.map((phase, index) => (
          <span
            key={phase}
            className={`${styles.progressStep} ${index <= phaseIndex ? styles.progressActive : ''}`}
```

All nine phase labels wrap as filled red pills. Then bug rows, hypothesis cards, and duplicate CTAs (M6-03).

**Plan:** One current-phase label + quiet stepper dots. Nested hypotheses as list rows.

### M6-22 · P1 · Product Lab reuses the loud refinement card inside chat

```67:68:projectos/workbench/src/components/ProductLab/ProductLabCard.tsx
    <aside
      className={`${refinementStyles.card} ${styles.labCard} fade-slide-up`}
```

Phase hints live in `title` only. Checklist + jump + capabilities stack inside the same 2px card.

**Plan:** Same quiet card as M6-05. One primary next action per phase.

### M6-23 · P1 · Harness tab: hardcoded English + dead `.fixBtn`

```74:76:projectos/workbench/src/components/DebugHarness/DebugHarnessPanel.tsx
        <p className={styles.verification}>
          Status: <strong>{record.verification.status}</strong>
        </p>
```

`HypothesisCard.tsx:26–29`: `Rejected:` / `Chosen root cause` untranslated. `.fixBtn` is unused (panel uses `Button`) but still hardcoded `#fff`. Empty state is two sentences of helper copy. Chinese empty string mentions 运行项目, which is a different story than English.

**Plan:** i18n all labels. Empty: title + one next action. Drop unused `.fixBtn`.

### M6-24 · P1 · Voice: leftover absolute dock CSS, infinite motion, verbose errors

Idle styles still position the mic `absolute; right: 6px; bottom: 6px` even though the bar uses `inline`. Listening bars animate infinitely (reduced-motion is handled). `title` is only start/stop, not `chat.voice.help`. Errors are full troubleshooting paragraphs (`missingModelProfile`, `modelLoadFailed` “developer console”). Dismiss is `×` with no `aria-label`.

**Plan:** Drop unused absolute rules. Keep compact recording state. Shorten errors to one clause + Settings. i18n + label the dismiss control.

### M6-25 · P1 · Conversation nav hides until scrub and uses mode rainbow bars

Eligible only after ≥3 user turns **and** overflow (`conversationNavTurns.ts:189–195`). Rail starts `opacity: 0` until scrub / hover / focus. Markers use Ask green / Plan amber / DeepTalk blue / Debug red.

**Plan:** Quiet single-tone bars. Keep progressive reveal, but make keyboard discovery obvious (visible hairline hit target or focus ring on the edge).

### M6-26 · P1 · History empty / loading / confirm patterns

Empty: `No chats yet` / `暂无对话` — generic. No loading skeleton in the drawer. Delete uses `window.confirm`. Debug cleanup also uses `window.confirm`. Hover-only row actions (`opacity: 0`). Find-with-Agent is a secondary button row, not a list action.

**Plan:** Empty: “Start a chat” + New. Loading rows. In-app confirm. Show actions on focus-visible, not only hover. Search empty: one line + Find.

### M6-27 · P1 · Transcript banners compete with messages

Global-agent hint and plan-suggest use `.suggestPlanBanner` (bordered muted card) inside the message list / composer stack. `gap: 10px` on messages plus card `margin-top: 4px` plus pending-decisions `margin: 10px 12px` (double inset). Diagram summaries add extra `margin: 8px 12px`.

**Plan:** One inset (scroller padding). Banners as unboxed status text. Cards flush to the same 12px gutter.

### M6-28 · P1 · `RequestIntent` / thesis / routing helper paragraphs

`routingConfirmBody`, `alignment.questionsHelp`, `refinement.affectedFilesHelp`, `specialist.reviewHelp`, `specialist.agentDefaultsHelp`, `specialist.autonomy*Hint` (first-person “I”). Thesis `writeFeature` exposes `.projectos/features.json`.

**Plan:** Tooltips or omit. Product copy should not address the user as “I”. Paths only in developer details.

### M6-29 · P1 · User bubble vs assistant is fine; source chip is a 999px pill

User bubble is a hairline box; assistant is plain. Acceptable. `sourceChip` uses `border-radius: 999px` while the rest of chat is 4–6px.

**Plan:** Chip radius `--radius-sm`.

### M6-30 · P1 · Pending decisions card is off-token and double-margined

```1:7:projectos/workbench/src/components/ChatPanel/PendingRunDecisions.module.css
.card {
  margin: 10px 12px;
  padding: 12px;
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-md);
  background: var(--color-bg-panel);
}
```

Header shows raw run id (`forRun`). Optional note is always visible. Decisions are nested articles with a top rule.

**Plan:** Shared quiet card, tech tokens, drop run id or put it in a tooltip. Note behind “Add note”.

### M6-31 · P1 · `/` mode menu still lists Ask / Plan as first-class slashes

`useComposerContextItems.ts:182–185` still offers `/ask` `/plan` while the picker is Agent / DeepTalk / Debug. Descriptions are “Switch to Ask mode” etc.

**Plan:** Slash modes match the three picker stances, or drop mode slashes and keep pin/mode on the bar.

### M6-32 · P1 · Agent flyout can overflow the chat column

Mode menu 132px + agent flyout 212px ≈ 344px. Right panel min width is 280px. Dual menu + pin rail will clip.

**Plan:** Stack pin + agents in one 240px overlay inside the panel, or open agents as a full-width second page.

---

## P2 — consistency / polish

### M6-33 · P2 · Dead CSS and leftover composer rules in `ChatPanel.module.css`

`.modeToggle`, `.inputComposer`, `.input`, `.inputFooter` (lines 342–422) are unused by current `PromptComposer`. `.explorationTrace` exists; ChatPanel no longer renders it.

**Plan:** Delete unused rules after the dock refactor so future edits do not restyle the old footer.

### M6-34 · P2 · Radius inventory

6px cards, 8px (`--radius-md`) cards, 8px usage/stage, 12px composer, 16px menus, 999 pills (send, source chip, branch pill, peep, usage bar). `--radius-pill` already aliases `--radius-sm`.

**Plan:** 4px controls, 6px cards/buttons, 8px overlays, 12px only for the composer pill.

### M6-35 · P2 · Mixed token families

Chat CSS mixes `--tech-*`, `--color-*`, `--glass-*`. Attachment chips use `--color-bg-elevated` on the float surface (should be `--tech-float-inset`).

**Plan:** New/edited rules use `--tech-*` only. Float subtree remaps muted fills.

### M6-36 · P2 · History drawer overlay weight

Strong border + `--tech-shadow-lg` + 8px left radius. Acceptable for a drawer; animation matches the panel (opacity 0.55 + scale). Fine unless it fights reduced-motion (drawer CSS does handle that).

### M6-37 · P2 · Session title hover-scroll

`ChatHistoryScrollingTitle` animates overflow titles after 400ms hover. Quiet, but marquee is extra motion in chrome.

**Plan:** Ellipsis + tooltip; skip marquee in the chat title row.

### M6-38 · P2 · Context header badges

Uppercase 10px scope chip + warning handoff chip on a collapsed row. Expanded scope repeats “Node agent scope” / “File agent scope” with extra strong labels.

**Plan:** One truncated label. Scope as muted text, not a chip. Handoff as a dot + tooltip.

### M6-39 · P2 · `Skeleton` shimmer is a 1.2s infinite gradient

Header loading uses it. Reduced-motion is handled.

**Plan:** Keep, but not inside a card (see M6-04).

### M6-40 · P2 · Message actions only on hover

Copy / branch / restore hide until hover (`opacity: 0`). Touch has a `@media (hover: none)` override.

**Plan:** Keep hover, ensure keyboard focus reveals (already `:focus-within`).

### M6-41 · P2 · Restore checkpoint repeats the same string as visible label and title

Icon + “Restore checkpoint” in a 26px chip. Acceptable density; could be icon-only with the string as `aria-label`.

### M6-42 · P2 · Failure strings use emoji

`chat.askFailure`, `chat.modelFallbackFailure`, `chat.runFailure`, `plan.failure` start with `⚠️`.

**Plan:** Semantic error color + text. No emoji in chat.

### M6-43 · P2 · `chat.sendHint` unused in UI

Key exists in en/zh; composer never shows it. Fine — do not add it.

### M6-44 · P2 · Mode help keys unused on the current picker

`askModeHelp`, `changeModeHelp`, `planModeHelp`, `debugModeHelp`, `firstPrinciplesModeHelp`, `deeptalkModeHelp` are not referenced from ChatPanel. `ChatModeSelector.module.css` still has `.help`. Dead verbose copy.

**Plan:** Leave unused, or delete with the old selector.

### M6-45 · P2 · `chat.voice.help` unused

Not shown on the mic. Do not surface it as helper text under the composer.

### M6-46 · P2 · Attachment remove labels are hardcoded English

```30:30:projectos/workbench/src/components/ChatPanel/composer/AttachmentChips.tsx
              aria-label="Remove skill"
```

```46:46:projectos/workbench/src/components/ChatPanel/composer/AttachmentChips.tsx
              aria-label={`Remove ${attachment.label}`}
```

### M6-47 · P2 · Trigger menu descriptions repeat group names

Chats/terminals descriptions reuse `composer.groups.*`. Node description is “Functional node context”. Fine density, but tertiary token is undefined so description color may fall through.

### M6-48 · P2 · Model chip appends thinking with `·` and unicode caret

`GPT-4o · Medium ▾` plus runtime help “Agent mode only” inside the menu. Slightly verbose, acceptable if the caret is Lucide.

### M6-49 · P2 · Route chip is visually “on” when enabled

Enabled route chip gets accent border/fill even when idle. Competes with mode chip.

**Plan:** Ghost chip; accent only while matching.

### M6-50 · P2 · Custom mode uses skill color as inline border

```1003:1006:projectos/workbench/src/components/ChatPanel/ChatPanel.tsx
              style={
                customModeMeta?.color
                  ? { borderColor: customModeMeta.color, ['--custom-mode-accent' as string]: customModeMeta.color }
```

User skill colors can be loud. **Plan:** Icon tint only; border stays `--tech-border`.

### M6-51 · P2 · Inherited session card is the quieter card model

Hairline, 6px, muted fill, details collapsed. **Use this as the transcript card baseline**, not the 2px refinement card.

### M6-52 · P2 · Session route preview is a dense form

Action badge, confidence, LLM badge, title, rationale, workspace chip, reason chips, two selects, three buttons, send hint. Necessary for routing, but too much for a 380px dock.

**Plan:** Title + one confirm. Details behind disclosure. Drop send hint.

### M6-53 · P2 · `AgentActivityIndicator` pill variant still computes size 64

ThinkingOrb ignores `size` and draws an 8px pulse. Label breath is infinite (reduced-motion handled). Labels `Refining prompt…` / `Analysing this idea…` are fine.

### M6-54 · P2 · Nav flash uses a 2px accent ring on bubbles

Acceptable feedback. Prefer the same focus token as the rest of the workbench.

### M6-55 · P2 · Right panel still uses glass class names

`glass-panel-edge-left` is now solid chrome. Harmless, but `panelBleed` still mentions backdrop-filter. Mock badge in header is extra chrome.

### M6-56 · P2 · Diagram / wireframe / agent-draft cards add more gutters

`DiagramSummaryCard` `margin: 8px 12px` inside an already padded scroller. `AgentDraftCard` same. Align to the shared 12px inset.

### M6-57 · P2 · Thesis / conflict textareas and FP meta buttons

Meta actions are dashed 6px buttons (good). Thesis form is long; necessary for the workflow. Keep, but drop the intro paragraph.

### M6-58 · P2 · `plan.questionNumber` vs First Principles index 0

Layer card passes `index={0}`, so the question is labeled `Q1.` even when it is not a numbered list. Minor.

### M6-59 · P2 · Native `<select>` in plan workspace picker and route preview

Unstyled-enough, but route uses two full selects. Prefer a compact list.

### M6-60 · P2 · Chinese specialist / DeepTalk tone

Specialist copy is first-person and long (same as English). DeepTalk zh still mixes English product terms. Align both locales to the same short labels.

### M6-61 · P2 · `RightPanel` header `overflow: hidden` vs nav host `overflow: visible`

Panel forces visible overflow for the rail; header clips. Usually OK. After dock work, recheck rail vs composer hit targets.

### M6-62 · P2 · Composer textarea `outline: none` with focus only on the pill shadow

Acceptable if the pill always shows `--tech-float-shadow-focus` on `:focus-within`. Verify light theme ring contrast.

### M6-63 · P2 · History listbox contains buttons with nested actions

`role="listbox"` on a list of rows that also contain pin/archive buttons. Keyboard model is messy.

**Plan:** `role="list"` / rows as options; actions outside the option.

### M6-64 · P2 · Debug harness summary card is a green success panel

Green fill + green heading for root cause. Semantic, but heavy. Neutral card + one success mark.

### M6-65 · P2 · Markdown tables/code in a 380px rail

Tables use 13px cell padding; code blocks 16px pad. Horizontal scroll will appear often.

**Plan:** Compact chat markdown (M6-13) with smaller table padding.

---

## Card inventory (transcript + dock)

| Surface | File | Elevation today | Nested? |
|---|---|---|---|
| Global agent hint | ChatPanel banner | bordered muted | no |
| Inherited session | InheritedSessionCard | quiet muted | no |
| Product Lab | ProductLabCard | 2px refinement card | yes |
| Pending decisions | PendingRunDecisions | off-token card | nested decisions |
| Request intent | RequestIntentCard | 2px card, no tone | lists |
| Specialist CTA/panel | SpecialistPanel | elevated + inner cards | yes |
| Alignment | PromptRefinementCard | 2px + item rows | yes |
| Routing confirm | RoutingConfirmCard | 2px | no |
| Pool acceptance | AgentPoolAcceptanceCard | 2px debug tone | no |
| Diagram/wireframe summaries | external cards | elevated | no |
| Plan review | PlanReviewCard | 2px plan tone | option cards |
| Diagram refs | DiagramRefCard | elevated 6px | no |
| Debug session | DebugSessionPanel | 2px + 6px radius | bug rows + hypotheses |
| Debug CTA duplicate | ChatPanel | unstyled | — |
| FP layer / conflict / thesis | FirstPrinciples/* | 2px card | option cards |
| Thesis handoff | ThesisHandoffBar | buttons only | no |
| Refining / FP starting | AgentActivityIndicator | inline | no |
| Pending changes | PendingChangesDrawer | above composer | yes if expanded |
| Loop banner | LoopAuthoringBanner | muted bar | no |
| Custom mode | ChatPanel | bordered banner | no |
| Plan suggest | ChatPanel | bordered banner | no |
| Voice error | VoiceInputControls | danger wash | no |
| Agent draft | AgentDraftCard | elevated | yes |
| Session route | SessionRoutePreview | elevated | chips |
| Stage dock panel | ComposerStageDock | elevated overlay | rows |
| Context usage | ContextUsageCard | bordered + shadow | legend |
| Composer pill | PromptComposer | float surface | chips inside — OK |

---

## Verbose i18n map (en / zh) used or injected on this surface

Shorten first:

1. `chat.welcomeMessage` — replace with empty state  
2. `chat.placeholder` / `deeptalkPlaceholder` / `debugPlaceholder` / `plan.planClarificationPlaceholder`  
3. `context.globalAgentEmptyHint`  
4. `specialist.ctaTitle` + help/hints  
5. Card explanations: `alignment.explanation`, `plan.explanation`, `intent.*` validator paragraphs, `routingConfirmBody`, `firstPrinciples.thesis.intro`  
6. `chat.sessionRoute.sendHint` + `buttonTitle`  
7. `plan.suggestBanner`  
8. `debug.cleanupFixPendingHint` / confirm  
9. `automaticApplyNotRun` and sibling status sentences  
10. `chat.voice.*` long errors  
11. `harness.empty`  
12. `firstPrinciples.fromMemoIntro` (if shown in-thread)  
13. Unused but still shipping: mode `*Help`, `chat.voice.help`, `chat.sendHint`, `refinement.explanation`

---

## Suggested fix order

1. **M6-01** floating dock (unblocks transcript + stacked chrome).  
2. **M6-02 / M6-04** loading and empty.  
3. **M6-03** debug CTA.  
4. **M6-05 / M6-06 / M6-51** one card recipe; inherited card as model.  
5. **M6-07** control rail.  
6. **M6-08** restrained mode.  
7. **M6-09** copy.  
8. Remaining P1 tokens, markdown, nav, history, voice.

No files were edited.


---

# M7 — Function Map

# M7 — Function Map UI/UX Audit (Quiet Precision)

**Scope:** `projectos/workbench/src/components/FunctionMap/**` (tsx + css), including `c4/shapes`, note editor, artifacts, toolbar, live HUD, story/architecture layers, context menus, snap guides. Read-only. Shell alignment also checked against `layout/DesktopTitleBar`, `CenterPanel`, `LeftPanel`, and `tokens.css`.

**Standard:** Architecture visualization + IDE. Minimal nodes, subtle states, tokens only, no giant shadows, no rainbow. Tech theme: `--tech-*`, radius 4/6/8, `--tech-shadow-sm/md/lg`.

**How the map is actually shown:** Populated graphs use `FunctionMapBleedLayer` → `FunctionMapView bleed` with a corner toolbar. C4 shapes are the primary node language; FeatureNode cards still appear in layer-focus animation and when no C4 diagram exists.

---

## Severity rollup

| Severity | Count | Theme |
|---|---|---|
| **P0** | 8 | Light-theme breakage, rainbow graph, live glow, chrome collision, node-state override |
| **P1** | 28 | Hardcoded colors, glass leftovers, crowding, dual node languages, decorative C4, extra labels |
| **P2** | 18 | Radius drift, dead CSS, a11y leftovers, i18n strings, unused helpers |

---

## P0

### M7-01 — Relation edges are a rainbow graph
- **File:** `edgePresentation.ts:3–14`, `edgePresentation.ts:18–29`, `FunctionMapCanvas.tsx:3210–3292`
- **Problem:** `EDGE_COLORS` maps relations to accent / warning / success / muted / violet. Markers and React Flow label chips inherit the same stroke. Quiet Precision wants architecture wires, not a five-hue legend.
- **Plan:** Draw structure edges in one muted token (`--tech-text-muted` or `--tech-border-strong`). Encode relation with dash/weight only. Reserve color for live/error. Keep `EDGE_COLORS_HEX` in lockstep for any WebGL path, still token-derived.

### M7-02 — Live nodes glow, pulse, and tint the whole shape
- **File:** `LiveNodeBadge.module.css:109–168`, `LiveNodeBadge.module.css:213–367`, `LiveNodeBadge.tsx:285–313`
- **Problem:** Host rings mix 14–24% semantic color into the node fill, then add `drop-shadow` halos (4–12px) and 2.4s breathing. Badges themselves are yellow/purple/orange/green/red chips. This is the opposite of subtle state.
- **Plan:** Keep a 1px semantic border + a 6–8px status dot. Drop fill tints, halo filters, breathing, and complete/alert pulse rings. Badge: elevated surface, muted text, one status color on the icon only.

### M7-03 — Live badges collide with node titles and drill buttons
- **File:** `LiveNodeBadge.module.css:1–12`, `LiveNodeBadge.tsx:208–226`, `C4FlowNode.tsx:72–90`, `FeatureNode.module.css:285–314`
- **Problem:** Badge straddles `top: -12px` and carries kind label, progress, up to three agent dots, and an agent name. Combined with the corner OpenGraph button and C4 stereotype, the top of the node becomes a second toolbar.
- **Plan:** One compact status chip inside the node chrome (icon + short kind). Agent identity belongs in the HUD / quick card. Reserve `top` only if the chip cannot fit; do not straddle the border.

### M7-04 — Selection overwrites live (and error) borders
- **File:** `c4/shapes/C4ShapeShell.module.css:3–19`, `FeatureNode.module.css:42–56`
- **Problem:** C4 `.root` uses `--live-node-border`, then `.selected` forces `--shape-border` to accent. Feature `.selected` sets `border-color: accent` after live CSS variables. A running/failed node that is selected looks merely selected.
- **Plan:** Layer states: live/error own the border; selection is an outer 1px `--tech-shadow-focus` or a left accent tick. Never replace live color with selection color.

### M7-05 — Structure scan card uses Tailwind fallbacks and fails light theme
- **File:** `StructureScanProgressCard.module.css:24`, `89`, `101`, `134`, `142`
- **Problem:** Hardcoded `#ef4444`, `#fca5a5`, `#94a3b8`, `#64748b`. `--tech-text-tertiary` is not in `tokens.css`. `#fca5a5` on light elevated white is below 4.5:1. Success uses accent, not `--tech-success`.
- **Plan:** `--tech-error` / `--color-error` / `--tech-text-secondary` / `--tech-text-muted` only. Success border: `--tech-success`. Remove all hex fallbacks.

### M7-06 — Corner toolbar, focus chip, and scan card share the top band
- **File:** `FunctionMap.module.css:88–107`, `LiveGraphFocusChip.module.css:1–8`, `StructureScanProgressCard.module.css:3–8`, `FunctionMapView.tsx:36–42`
- **Problem:** Toolbar is top-left (inset+10), focus chip is top-center (inset+12, max 420px), scan card is top-right (inset+12, 320px). On a laptop canvas with both side panels open, these three floats collide. Toolbar z-index 6 sits under the chip (15) and scan card (20).
- **Plan:** One top chrome row: toolbar left, chip as an inline status in that row (not a second float), scan as a compact toast docked under the toolbar or in the left rail. Shared offset `12px` and a single stacking band.

### M7-07 — Unmapped rail and zoom controls do not share a baseline
- **File:** `FunctionMap.module.css:463–468`, `LiveGraphUnmappedRail.module.css:1–16`
- **Problem:** Controls sit at `bottom: 10px` / left inset+12. Unmapped rail sits at `bottom: inset+12` / right inset+12, width up to 296px, height 200px, z-index 10. Galaxy camera overlay CSS still claims the same bottom-right (`FunctionMap.module.css:681–691`) even though galaxy is not mounted.
- **Plan:** One bottom inset (`12px`). Controls stay left. Unmapped rail docks above the terminal, not over the zoom cluster. Delete unused galaxy overlay rules or park them behind a real view.

### M7-08 — Feature-card status language vs C4 shape language
- **File:** `FunctionMapCanvas.tsx:1386–1388`, `1951–2010`, `FeatureNodeCard.tsx:130–199`
- **Problem:** Default C4 is pictogram + label. Layer-focus animation and missing C4 diagrams flip to 220px dashboard cards (eyebrow, purpose, name, nameEn, technology, file count, owner, collab). The same node can change species mid-session.
- **Plan:** One node primitive for both modes: title, type, status. Feature cards may keep a one-line purpose; drop the rest from the canvas (inspector owns it). Layer-focus must not swap in the card language.

---

## P1

### M7-09 — Light-theme leftovers in map chrome CSS
- **File:** `FunctionMap.module.css:10–57`
- **Problem:** `--surface-muted`, `--text-secondary` `#666`, `--surface-elevated` `#fff`, `--text-primary` `#111`, amber `#f59e0b` / `#7a4b00`. Tokens do not exist; fallbacks are a white segmented control. Classes look unused in TSX but remain a landmine.
- **Plan:** Delete unused `.layerSwitch` / `.staleChip` / `.legend*`, or retokenize to `--tech-*`. No light hex fallbacks.

### M7-10 — Scan / drawer fallbacks use retired Tailwind hues
- **File:** `C4NodeDetailDrawer.module.css:236–244`, `347–351`, `415`, `492–509`
- **Problem:** Fallbacks `#22c55e`, `#eab308`, `#ef4444`, `#141414` diverge from tokens (`#3a9a58`, `#c99214`, `#c94f47`). Approval/conflict mix those fallbacks in.
- **Plan:** Use `--tech-success/warning/error` and `--tech-bg-chrome` with no hex fallbacks.

### M7-11 — Glass tokens still style artifacts, menus, notes, work groups
- **File:** `mapArtifactNodes.module.css:14–41`, `69`, `94`, `681–753`; `FunctionMapContextMenu.module.css:7–26`; `MapWorkGroupNode.module.css:21`, `38`; `MapArtifactTabStrip.module.css:48`, `75`; `noteEditor.module.css:14`, `28`, `127–132`; `FeatureNode.module.css:142`; `MapWorkGroupCreateDialog.module.css:67`; `MapArtifactTitleDialog.module.css:56`
- **Problem:** `--glass-border`, `--glass-shadow-regular`, `--glass-focus-ring` remain the artifact/menu system. Tech rule: `--tech-*` only.
- **Plan:** Replace with `--tech-border` / `--tech-border-subtle` / `--tech-shadow-focus`. Menus: elevated surface + hairline, `--radius-md` (8px).

### M7-12 — Dialogs still mount GlassLens at 20px radius
- **File:** `MapArtifactTitleDialog.tsx:65`, `MapWorkGroupCreateDialog.tsx:249`, `NoteFontColorDialog.tsx:68`
- **Problem:** Overlay radius 20px vs tech overlay 8px. Component name still advertises glass.
- **Plan:** `GlassLens radius={8}` or a real tech dialog primitive. Padding can stay; radius must match shell dialogs.

### M7-13 — Corner toolbar is a labeled pill, not IDE chrome
- **File:** `FunctionMapToolbar.tsx:243–373`, `564–573`; `FunctionMap.module.css:88–127`
- **Problem:** Search + “Display” text button + “Notes/Artifacts” text button sit in a max-720px floating card over the canvas. Level navigation is correctly in the title bar; this second bar duplicates chrome and covers nodes.
- **Plan:** Icon-only Display and Artifacts (`aria-label` + tooltip). Search ~160px. No floating card: dock into the title/top bar next to `FunctionMapLevelNavigator`, or a 28px canvas strip with no shadow.

### M7-14 — Display menu is a long mixed action dump
- **File:** `FunctionMapToolbar.tsx:385–562`
- **Problem:** One menu mixes detail mode, translate, rewrite connections, regenerate, refine, deepen, reset layout, confidence, hide heuristic, and five live toggles. Checkmarks are literal `✓ ` prefixes (`401–403`) beside icon checks elsewhere.
- **Plan:** Split View / Structure / Live. Use `menuItemCheck` for all radios. Destructive regenerate stays last, visually separated.

### M7-15 — Level navigator overflows the 28px macOS title bar
- **File:** `FunctionMap.module.css:189–201`, `268–275`; `DesktopTitleBar.module.css:2–4`; `DesktopTitleBar.tsx:46`
- **Problem:** `.levelBack` is 28×28 and `.viewSelect` is 26px inside a 28px title bar. Back button fills the bar; select nearly fills it. Separators are raw `>`.
- **Plan:** Fit title-bar density: 20–22px controls, 11px type, chevron separators, no native select chrome. Same control on the 48px Windows top bar.

### M7-16 — Bleed insets and float offsets are inconsistent
- **File:** `FunctionMap.module.css:91–92`, `465–466`; `LiveGraphFocusChip.module.css:3`; `StructureScanProgressCard.module.css:4–5`; `LiveGraphUnmappedRail.module.css:4–5`
- **Problem:** Top offsets mix 10px and 12px; bottom mix 10px and 12px. Map chrome does not optically align with shell 12px gutters.
- **Plan:** `--map-chrome-gap: 12px` everywhere. Publish insets from `MapChromeAnchor` and consume the same gap.

### M7-17 — Function Map pane radius does not match other center tabs
- **File:** `CenterPanel.module.css:52–67`
- **Problem:** `.tabPane` is radius 0 with `--window-rim-center`. `[data-tour='function-map']` adds `--radius-md` top corners only. In bleed mode the pane is transparent, so the radius is a leftover frame language.
- **Plan:** Same rim/radius as Code, or none. Do not special-case Function Map with a card corner.

### M7-18 — Feature cards carry inspector copy on the canvas
- **File:** `FeatureNodeCard.tsx:130–199`; `FeatureNode.module.css:77–87`, `191–259`
- **Problem:** Eyebrow type, layer in accent, purpose label, purpose body, English name, responsibility label, technology label, file-count evidence, owner initials, collab badge, SUGGESTED badge. Quiet Precision node = title + type + status.
- **Plan:** Canvas: title, muted type, one status mark. Purpose/tech/files/collab go to hover preview or the left inspector. Drop uppercase 9px badges.

### M7-19 — Purpose-first inverts hierarchy
- **File:** `FeatureNodeCard.tsx:67–68`, `152–178`; `FunctionMapCanvas.tsx:2038`
- **Problem:** Context/container/component cards lead with a 9.5px “Responsibility” caption, then the purpose, then the name. Architecture maps should lead with the name.
- **Plan:** Name first. Optional one-line purpose in secondary text. No caption labels on the node.

### M7-20 — C4 shapes are decorative device illustrations
- **File:** `C4ShapeShell.module.css:113–479`; `WebAppShape.tsx`; `MobileAppShape.tsx`; `ServerShape.tsx`; `DesktopAppShape.tsx`; `PersonShape.tsx`
- **Problem:** Traffic-light dots, phone notch/home bar, server LEDs, desktop stand, person silhouette, queue pipe, UML tabs, file-fold. Borders are 1.5px/2px vs 1px elsewhere. Mobile radius 14px. System box adds an inset accent ring (`164`).
- **Plan:** Keep C4 *semantics* (person, cylinder, dashed external) as quiet silhouettes. Drop chrome dots, LEDs, notch, fold, inner ring. 1px hairline, `--radius-sm`. Type via a 12px lucide icon + stereotype, not a gadget drawing.

### M7-21 — C4 nodes have no hover; Feature cards do
- **File:** `C4ShapeShell.module.css` (no `:hover`); `FeatureNode.module.css:36–40`
- **Problem:** Feature hover fills muted. C4 selected only swaps border to accent. Keyboard focus on C4 shapes is missing (`:focus-visible` absent on shapes).
- **Plan:** Shared hover: border `--tech-border-strong`. Shared selected: 1px accent, no fill rainbow. `:focus-visible` → `--tech-shadow-focus`.

### M7-22 — C4 still prints files, description, and technology on the node
- **File:** `c4/shapes/shared.tsx:20–54`; `FunctionMapCanvas.tsx:1993–1997`; `C4ShapeShell.module.css:64–102`
- **Problem:** Simple map hides technology/stereotype but still passes `files`. Nodes become file lists. Description clamps to 2 lines plus technology.
- **Plan:** Canvas shows label (+ stereotype in technical mode). Files/description live in inspector/preview. Gate `files` with `simpleMap` or drop from canvas entirely.

### M7-23 — Architecture layer bands use accent gradient chrome
- **File:** `ArchitectureLayerNode.module.css:3–31`; `FunctionMapCanvas.tsx:1953`
- **Problem:** Band border and header are accent-tinted, with a horizontal accent wash. Shown only when C4 visuals are off, so the fallback map looks like a colored swimlane dashboard.
- **Plan:** Neutral `--tech-bg-muted` wash at ~4% , `--tech-border` hairline, muted 11px header. Accent only if the band is focused.

### M7-24 — Artifact cards are a different product
- **File:** `mapArtifactNodes.module.css:10–48`, `64–101`; `MapArtifactChrome.tsx:204–227`
- **Problem:** Glass borders, focus ring on select, muted header bar, scope chip, always-visible trash, tab strip with glass borders. Dimmed artifacts stay at opacity 0.72 while C4/feature dim to 0.35.
- **Plan:** Same 1px `--tech-border` / 6px radius as nodes. Dim to 0.35. Trash on hover/selection. Scope as muted text, not a chip, unless needed.

### M7-25 — Artifact link edges are violet and animated
- **File:** `FunctionMapCanvas.tsx:216`, `3344–3388`
- **Problem:** `ARTIFACT_LINK_EDGE_COLOR = var(--color-violet)` plus `animated: true` and dash. Notes linking to nodes read as a second rainbow graph.
- **Plan:** `--tech-border-strong`, no animation, optional dash. Violet is not a map relation color.

### M7-26 — Live execution edges add four more hues and motion
- **File:** `FunctionMapCanvas.tsx:218–288`
- **Problem:** Muted / warning / approval orange / delegation teal, plus agent palette tint, animated dashes, colored label chips. Combined with M7-01 the canvas can show structure colors + live colors + agent colors at once.
- **Plan:** Live overlay: one muted stroke, dash by kind, animation only on the hovered/focused edge. Agent tint on the node badge/HUD, not on every wire.

### M7-27 — Six-color agent palette paints the graph
- **File:** `tokens.css:155–162`; `liveAgentColor.ts`; `LiveNodeBadge.tsx:211–216`; `LiveNodeQuickCard.tsx:345`; `FunctionMapCanvas.tsx:233–235`
- **Problem:** Identity hues (blue, teal, purple, yellow, rose, indigo) appear as dots on badges, quick cards, and edges. Necessary in the HUD; noisy on every node.
- **Plan:** Keep palette in the HUD list. On-node: at most one muted identity tick, or rely on the HUD focus.

### M7-28 — Work group frame uses an undefined token
- **File:** `MapWorkGroupNode.module.css:11–16`, `21`, `38`
- **Problem:** `--color-border-muted` is not defined in `tokens.css`, so the dashed frame border is invalid/empty. Selection uses `--glass-focus-ring`. Accent inset ring duplicates the dash.
- **Plan:** `border: 1px dashed var(--tech-border-strong)`. Selected: accent hairline, no glass ring. Drop the extra inset accent.

### M7-29 — Context menus are glass-era and under-stacked
- **File:** `FunctionMapContextMenu.module.css:1–10`; `mapArtifactNodes.module.css:676–687`
- **Problem:** Glass border/shadow. Menu z-index 30 vs search results 80 and bleed chrome. URL context menu is a second menu skin (`urlContextMenu`).
- **Plan:** One menu primitive: `--tech-bg-elevated`, `--tech-border`, `--tech-shadow-md`, z-index above map chrome (~80). Reuse for artifact header, note selection, URL actions.

### M7-30 — Note editor highlight and focus are off-token
- **File:** `noteEditor.module.css:13–28`, `47–51`
- **Problem:** Highlight mixes elevated with `white 30%`. Focus uses accent border + glass ring. On dark theme this is a pale wash; on light theme it disappears.
- **Plan:** Highlight: `--tech-accent-subtle`. Focus: `--tech-shadow-focus`. Border: `--tech-border`.

### M7-31 — URL color picker is a rainbow swatch well
- **File:** `mapArtifactNodes.module.css:749–772`; `MapArtifactBody.tsx:357–401`
- **Problem:** Circular 28px swatches, 2px glass rings, `#ccc` diagonal “default” hatch, hardcoded `aria-label="Default"`, `#ffffff` fallback.
- **Plan:** Square 16px token swatches, `--radius-sm`. i18n Default. Fallback `--tech-text-primary`. Hatch via tokens, not `#ccc`.

### M7-32 — Hover preview repeats node copy and uses glass-enter
- **File:** `FunctionMapNodePreview.tsx:46`, `72`; `FunctionMap.module.css:492–559`
- **Problem:** 240px card with title, subtitle, summary, type, layer, file count, tags, drill hint — the Feature card again. `glass-enter` is a leftover motion class.
- **Plan:** Preview = title + one-line purpose + type. Drop tags and persistent hint, or show hint only when drillable. Use `--duration-fast` opacity, not `glass-enter`.

### M7-33 — Inspector chrome is doubled
- **File:** `LeftPanel.tsx:140–151`; `C4NodeDetailDrawer.tsx:370–392`; `C4NodeDetailDrawer.module.css:114–128`, `586–596`
- **Problem:** Left panel header already has title + `×`. Sidebar drawer repeats title and X. Tab badges and phase steps are 999px pills. Overlay drawer CSS (floating 320px card) is still in the module though layout is sidebar.
- **Plan:** Sidebar: one header (panel or drawer, not both). Pills → `--radius-sm` chips. Remove unused overlay positioning or keep it only if overlay layout returns.

### M7-34 — Live HUD uppercase title vs map chrome
- **File:** `LiveGraphAgentsHud.module.css:46–51`, `8–10`
- **Problem:** HUD title is 11px uppercase tracking. Map uses sentence-case 11–12px. Hairline `border-top` on a transparent dock is fine; the label treatment is a different system.
- **Plan:** Match left-panel section labels: 11px medium, no uppercase, `--tech-text-secondary`.

### M7-35 — Open-graph control is always on drillable nodes
- **File:** `OpenGraphButton.tsx`; `C4FlowNode.tsx:84–90`; `FeatureNode.module.css:285–327`
- **Problem:** 24px bordered button on every drillable node, with per-shape top offsets. Focus uses `outline: 2px solid accent` instead of `--tech-shadow-focus`.
- **Plan:** Show on hover/selection/focus. Shared focus ring. One offset for rectangular shapes; keep person/database exceptions only if the silhouette still needs them.

### M7-36 — Edge labels are heavy chips
- **File:** `FloatingStraightEdge.module.css:1–59`; `FunctionMapCanvas.tsx:3286–3295`
- **Problem:** Weight 650/680, 11px, bordered elevated chips, hover detail 8px radius and hardcoded `#000` shadow. RF `labelBgStyle` also strokes the relation color. Dense maps become a field of labels.
- **Plan:** 10px medium, muted text, no colored stroke. Hover detail uses `--tech-shadow-md`. Default C4 labels to hover when edge count > ~6.

### M7-37 — Snap guides are loud accent dashes
- **File:** `MapSnapGuides.module.css:10–24`
- **Problem:** Accent stroke, 0.75–1 opacity, dash 6/4. On dark theme accent is light grey, so guides read as selection, not alignment.
- **Plan:** `--tech-border-strong`, 1px, lower opacity. Emphasis: still hairline, not a thicker accent.

### M7-38 — C4 boundary is heavier than nodes
- **File:** `C4ShapeShell.module.css:652–661`; `C4BoundaryFlowNode.tsx:32–56`
- **Problem:** 2px dashed mix, 10px radius, 4% text wash. Collapse control uses inline styles and English `aria-label`. Boundary header `left: 36px` is a magic offset for that button.
- **Plan:** 1px dashed `--tech-border-strong`, `--radius-md`, no fill. Tokenized collapse button in CSS. i18n labels. Header padding derived from the control size.

---

## P2

### M7-39 — Radius token drift
- **File:** `LiveNodeBadge.module.css:12` (5px); `C4ShapeShell.module.css:240` (14px), `655` (10px); `LiveExecutionEdgePopover.module.css:178` (3px); `LiveGraphUnmappedRail.module.css:120`, `211` (3px); `C4NodeDetailDrawer.module.css:121`, `591` (999px)
- **Problem:** Tech radius is 4 / 6 / 8. Map uses 1, 2, 3, 5, 10, 14, 999.
- **Plan:** Controls 4px, chips/nodes 6px, overlays 8px. Pills only for true status dots.

### M7-40 — Hardcoded `#c4c4c8` accent helper
- **File:** `FeatureNodeCard.tsx:71–74`
- **Problem:** `featureNodeAccent` returns a hex and ignores element type. Unused by the card chrome; still a token leak if revived for 3D/branch.
- **Plan:** Return `var(--tech-accent)` or delete.

### M7-41 — Map canvas fallback is a light lilac
- **File:** `mapCanvasBackground.ts:5–6`
- **Problem:** Fallback `#ebebf0` if `--color-bg-map` is missing. Dark map would flash light.
- **Plan:** Fallback `#181818` or read `--tech-bg-map`.

### M7-42 — Note/URL color resolution falls back to white
- **File:** `noteFontColors.ts:30–32`; `MapArtifactBody.tsx:366–368`
- **Problem:** Missing token → `#ffffff` text/swatch.
- **Plan:** Fallback to computed `--tech-text-primary`.

### M7-43 — EDGE_COLORS_HEX is a second hardcoded palette
- **File:** `edgePresentation.ts:18–29`, `99–103`
- **Problem:** WebGL hexes include slate `#94a3b8` for trunk/branch, distinct from CSS tokens. Comment says “dark theme tokens” but values are not read from CSS.
- **Plan:** Resolve tokens at runtime, or keep hex only if they exactly match current token values and are theme-switched.

### M7-44 — Feature error pulse uses iOS red
- **File:** `motion.css:65–68`; `FeatureNodeCard.tsx:102`
- **Problem:** `node-error-pulse` keyframes use `rgba(255, 69, 58, 0.4)`, not `--color-error`.
- **Plan:** `color-mix(in srgb, var(--color-error) 40%, transparent)`.

### M7-45 — `--node-accent` is unused decoration API
- **File:** `FeatureNode.module.css:8`, `202`, `233`
- **Problem:** Purpose labels bind to `--node-accent`, which is always `--color-text-secondary`. Dead theming hook.
- **Plan:** Use `--tech-text-muted` directly.

### M7-46 — Dead galaxy / view-mode / legend CSS
- **File:** `FunctionMap.module.css:60`, `79–165`, `425–448`, `634–949`
- **Problem:** Large unused blocks (galaxy camera, orbit, edge labels, view mode switch, inline toolbar legend). Comment still says “flat / galaxy / branch”. Dead CSS hides real chrome rules.
- **Plan:** Delete unused selectors after confirming no runtime class names. Keep `.mapCanvasBg` and live chrome.

### M7-47 — Non-bleed Function Map has no toolbar
- **File:** `FunctionMapView.tsx:36`; `CenterPanel.tsx:85–105`; `FunctionMap.tsx:35–37`
- **Problem:** Toolbar mounts only when `bleed`. Empty-graph path uses `FunctionMap` without bleed. Search/Display/Artifacts disappear on that path.
- **Plan:** If empty maps should still be searchable, mount the same chrome; otherwise document that empty state is intentional.

### M7-48 — Completed live stack is a decorative card deck
- **File:** `CompletedAgentActivityStack.module.css:74–108`; `CompletedLiveStack.tsx:67–86`
- **Problem:** Scaled stacked layers with opacity falloff. Fine as a count affordance; slightly “app card” in an IDE sidebar.
- **Plan:** Single row + count. Expand to a list. No deck illusion.

### M7-49 — Live quick card is a colored-stripe popover
- **File:** `LiveNodeQuickCard.module.css:5–21`
- **Problem:** 8px radius, strong border, 2px status stripe, md shadow. Acceptable for a popover, but the stripe plus live node glow doubles the state.
- **Plan:** After M7-02, keep a quiet popover: hairline, no stripe, `--tech-shadow-md`.

### M7-50 — Unmapped rail uses 3px buttons and 8–9px type
- **File:** `LiveGraphUnmappedRail.module.css:113–121`, `207–224`
- **Problem:** 8px selected tag, 9px action, 3px radius. Below comfortable IDE density and the 4px control radius.
- **Plan:** 10–11px type, 4px radius, 22px hit targets.

### M7-51 — Hardcoded user-facing English
- **File:** `C4BoundaryFlowNode.tsx:34`, `65`; `C4FlowNode.tsx:86`; `FeatureNodeCard.tsx:124–127`; `MapArtifactBody.tsx:397–400`; `c4/shapes/shared.tsx:42`
- **Problem:** “Expand boundary”, “Open”, “Lab N”, “Default”, `aria-label="files"`. Breaks i18n rule.
- **Plan:** `ts(...)` for all of these.

### M7-52 — Boundary collapsed suffix is English
- **File:** `C4BoundaryFlowNode.tsx:65`
- **Problem:** `` `${data.label} (collapsed)` `` is not localized.
- **Plan:** i18n template.

### M7-53 — Search results overlay radius/shadow vs menus
- **File:** `FunctionMap.module.css:362–371`
- **Problem:** Search menu is 8px + `--tech-shadow-lg`. Context menus are 6px + glass shadow none. Two overlay languages.
- **Plan:** Shared overlay: 8px, `--tech-shadow-md`.

### M7-54 — Map canvas dot grid uses border token at 0.5px
- **File:** `FunctionMap.module.css:61–64`
- **Problem:** `--tech-border` dots are acceptable, but 0.5px dots at 20px read as a React Flow default. Comment still references React Flow Background.
- **Plan:** Optional: lower contrast (`--tech-border-subtle`) or drop the grid. Architecture maps often use a plain canvas.

### M7-55 — `backdrop-filter: none` spam
- **File:** `FunctionMap.module.css:311–312`, `703–954`
- **Problem:** Many rules exist only to disable glass. Noise, and they signal unfinished theme migration.
- **Plan:** Remove once no ancestor sets blur.

### M7-56 — Drawer composer footer uses translucent chrome
- **File:** `C4NodeDetailDrawer.module.css:407–418`
- **Problem:** `color-mix(... side-panel 92%, transparent)` on a sidebar footer. Tech rule: opaque surfaces.
- **Plan:** Solid `--tech-bg-chrome` or `--tech-bg-side-panel`.

---

## Chrome alignment with the shell

| Surface | Current | Issue | Target |
|---|---|---|---|
| Level navigator | Mac 28px title bar / Win 48px top bar | 28px back + 26px select | 20–22px controls, 11px type |
| Map toolbar | Canvas float, inset+10 | Second chrome, collides with chip/scan | Title/top bar or 28px strip |
| Focus chip | Top center inset+12 | Overlaps toolbar | Inline status in the same row |
| Scan card | Top right inset+12 | Overlaps chip; hardcoded colors | Left rail or under toolbar |
| Zoom controls | Bottom left inset+12 / bottom 10 | Baseline mismatch with rail | Shared 12px gap |
| Unmapped rail | Bottom right | Collides with retired galaxy overlay slot | Dock above terminal |
| Inspector | Left panel | Duplicate close + title | Single header |
| Live HUD | Bottom of left panel | Uppercase vs map | Match panel section labels |
| Center pane | Map-only top radius | Other tabs square | Same rim as Code |

Bleed inset publishing (`MapChromeAnchor` → `--map-inset-*`) is the right model. The defects are mixed offsets, competing top floats, and a toolbar that never joined the title bar.

---

## Node state matrix (current confusion)

| State | Feature card | C4 shape | Artifact | Desired |
|---|---|---|---|---|
| Default | 1px border, elevated | 1.5px pictogram | glass border | 1px hairline, title |
| Hover | muted fill, border unchanged | none | glass highlight border | stronger hairline |
| Selected | accent border; overrides live | accent `--shape-border`; overrides live | accent + glass ring | selection ring; keep live/error color |
| Live | fill tint + glow + badge | same via CSS vars | n/a | dot + 1px semantic border |
| Error | 2px error + subtle ring | none unless live | n/a | 1px error border |
| Dimmed | 0.35 | 0.35 | 0.72 | 0.35 everywhere |
| Suggested | 2px dashed | n/a | n/a | 1px dashed muted |

---

## File coverage

Audited CSS modules (24): all `FunctionMap/**/*.module.css` listed in inventory, including `c4/shapes/C4ShapeShell.module.css`, `noteEditor.module.css`, `MapSnapGuides.module.css`.

Audited visual TSX: toolbar, level navigator, bleed/view/canvas chrome, FeatureNode/Card, C4FlowNode + all shape components, boundary, edges, live badge/quick card/HUD/rail/focus chip/edge popover, artifacts/chrome/tabs/work groups, note editor/dialogs, context menus, snap guides, preview, scan card, detail sidebar/drawer, OpenGraphButton.

Logic-only files (`layoutWithElk`, tests, snap math) were not treated as visual surfaces unless they inject colors or inline styles.

---

## Recommended fix order

1. **P0 graph language:** monochrome structure edges; live state without glow; selection that does not erase live/error.
2. **P0 chrome:** one top row, one bottom gap, tokenized scan card.
3. **P1 tokens:** purge glass + Tailwind fallbacks; dialogs at 8px; artifacts match nodes.
4. **P1 nodes:** collapse Feature/C4 to one quiet primitive; drop device chrome and canvas file lists.
5. **P2:** radius, dead galaxy CSS, i18n, snap/preview polish.

Open **Workbench → Function Map → Story** after any later implementation pass; this audit did not change files.


---

# M8 — Code / Diff / 编辑器

# M8 — Code, Diff & Editor Chrome

**Standard:** Quiet Precision. Editor is native to the workspace, not wrapped in extra cards. Tokens. Minimal chrome.  
**Scope:** `components/CodeEditor/**`, `components/DiffReview/**`, `layout/CenterPanel*`, `components/Markdown/**`  
**Method:** Source audit (read-only). Vite `:5173` was down; Electron was not in the running-app list, so this is a code/chrome audit, not a live screenshot pass.

**Intent of the surface:** Code/Diff is an IDE workspace. File tabs, gutter, and review actions should sit on one canvas (`#181818` content / `#141414` chrome). Diff should read as a review of files, not a stack of cards.

---

## Summary

| Severity | Count | Theme |
|---|---|---|
| P0 | 4 | Tab-bar mismatch, diff card nest, apply/undo bar, save chrome missing |
| P1 | 14 | Tokens, gutter, empty copy, file-view chrome, markdown chrome |
| P2 | 12 | Dead UI, a11y, leftover glass, polish |

---

## P0

### M8-01 — P0 — Editor / Diff sub-tabs vs file tab strip mismatch
**File:** `layout/CenterPanel.tsx:114-120` · `components/ui/TabBar.module.css:1-15, 48-68` · `components/CodeEditor/CodeEditorTabBar.module.css:1-10` · `components/ui/tabStrip/TabStrip.module.css:28-75`

**Problem:** When a diff exists, CenterPanel mounts `TabBar` (Editor | Diff) **above** the Monaco file tabs. Those two bars speak different languages:

| | Code sub-tab (`TabBar` sm) | File tab (`CodeEditorTabBar`) |
|---|---|---|
| Height | Unlocked: 4px pad + 6px tab pad ≈ 32–36px | Locked `35px` |
| Surface | `--tech-bg-side-panel` | `--color-bg-side-panel` |
| Active cue | Sliding muted pill, radius 4px | Flush editor fill + 1px accent cap |
| Type | 12px, pill padding 6×12 | 13px, full-bleed IDE tabs |
| Border | Real `border-bottom: 1px --tech-border` | `inset` hairline |

Stacked, the workspace gets a segmented control sitting on an IDE tab strip. Heights, radii, and active states do not line up. `TabBar` also keeps leftover `backdrop-filter: none` from glass.

**Optimization:** One chrome row for Code. Put Editor | Diff as compact text tabs (same 35px, same chrome tone, no pill) **or** fold them into the file-tab trailing tools. Match file-tab metrics: 35px, `--tech-bg-chrome`, `--tech-edge`/`--tech-border`, no radius on the strip. Drop glass `backdrop-filter` leftovers.

---

### M8-02 — P0 — Diff review wraps files in nested cards
**File:** `components/DiffReview/DiffReviewPanel.module.css:111-123` · `components/DiffReview/DiffFileView.module.css:1-7` · `components/DiffReview/DiffReviewPanel.tsx:196-227`

**Problem:** Each changed file is a rounded card (`border` + `--radius-md`) with `gap: var(--space-md)` and `padding: 16px 20px` on the list. Inside that, `DiffFileView` draws **another** bordered, elevated card (`--color-bg-elevated`, `--glass-border`). The editor is supposed to be native; here the diff is a card inside a card on a padded page. Quiet Precision / Codex: code is a workspace surface, not a card in a list.

**Optimization:** Flatten to a file list on `--tech-bg-canvas`. Rows: hairline or tone only, no radius, no 20px page inset. Expanded body is full-bleed Monaco on `--color-bg-editor`. One container, one elevation.

---

### M8-03 — P0 — Apply / Undo bar is a page header, not a review toolbar
**File:** `components/DiffReview/DiffReviewPanel.tsx:108-188` · `components/DiffReview/DiffReviewPanel.module.css:1-6, 9-36` · `components/ui/Button.tsx:11-12`

**Problem:**
- Panel is `overflow: auto`, header is **not sticky**. Apply / Undo / Verify scroll away while reading a long diff.
- Actions are a **right-aligned column** (`flex-direction: column; align-items: flex-end`), so count, Apply, badges, and approval stack vertically. That is a settings-page header, not an IDE review bar.
- `Button` defaults to `primary` + `md`. Apply, Verify, Undo, and Approve all render as the same filled accent control. Undo is not secondary.
- Title is `h2` at 16px (“Diff Review”) plus summary, unmet list, and review-only copy — verbose chrome above the files.
- Padding `16px 20px` plus `--glass-border-subtle` hairline.

**Optimization:** Sticky 32–35px toolbar: left = file count / short status; right = one row of actions. Apply = primary sm; Undo / Verify = secondary or ghost. Keep unmet/approval as a compact note under the bar, not a 420px card in the action column. Make `.files` the scroller; pin the toolbar.

---

### M8-04 — P0 — Save / unsaved chrome is hidden in the live editor
**File:** `components/CodeEditor/CodeEditorWorkspace.tsx:47-52` · `components/CodeEditor/FileEditorPanel.tsx:42, 231-240` · `components/CodeEditor/useEditorShortcuts.ts:17-73` · `appMenu/menuCommands.ts:209-215`

**Problem:** Workspace mounts `FileEditorPanel` with `showHeader={false}`. The path + Unsaved + Save header never appears. `useEditorShortcuts` only handles markdown chords, not save. Save lives on the desktop app menu (`saveActiveEditor`). In-panel, the only dirty cue is a 6px warning dot on the tab. Browser/non-menu use has no Save control. The leftover header still uses a primary-looking Save button and `--tech-accent` path — dead chrome that is also the wrong weight.

**Optimization:** Do not restore the full header bar. Put a quiet dirty/save affordance in the file-tab trailing tools (or a 22px icon), wire ⌘S in `useEditorShortcuts`, keep the dirty dot. Delete or gate the unused header so it cannot reappear as extra chrome.

---

## P1

### M8-05 — P1 — Empty editor copy is product-speak, not a workspace empty state
**File:** `layout/CenterPanel.tsx:140-144` · `i18n/locales/en.ts:3794-3795` · `i18n/locales/zh.ts:3747-3748` · `components/ui/EmptyState.module.css:1-35`

**Problem:** EN: title “Code Editor”, body “Select a file in the Semantic File Tree to edit in memory.” ZH is shorter (“在左侧文件树中选择一个文件开始编辑。”) so locales disagree. “in memory” is implementation. Title restates the stage-rail label. EmptyState title is 16px/600, top-left — closer to a page empty than an IDE void. Left panel is Semantic **and** Directory; EN names only Semantic File Tree.

**Optimization:** Title: “No file open”. Body: “Select a file from the tree.” Drop “in memory” and the product noun. Keep 13px body, 13px/500 title, muted 16px icon. Match ZH/EN.

---

### M8-06 — P1 — Diff file chrome repeats path, stats, and change type
**File:** `components/DiffReview/DiffReviewPanel.tsx:197-214` · `components/DiffReview/DiffFileView.tsx:134-183` · `components/DiffReview/DiffFileView.module.css:13-40, 77-84`

**Problem:** Expanded file shows:
1. List header: chevron, icon, basename, dirname, `+N −N`
2. Inner header: full mono path (`--color-accent`), raw `changeType` (`modify`/`create`), change nav, markdown toggle, stats again as `+{added} −{removed}`

Two headers, two stat treatments, path twice. `changeType` is an untranslated enum.

**Optimization:** One 28–32px file row. Expanded: keep change nav + markdown toggle; drop the second path and the second stats. Map `changeType` through i18n or a 1-letter status, not a raw token.

---

### M8-07 — P1 — Diff gutter is a 3px decoration, not a review gutter
**File:** `components/DiffReview/DiffFileView.module.css:162-174` · `components/DiffReview/DiffMonacoSideBySide.tsx:71-86, 103-118, 137-143` · `components/CodeEditor/editorPresentation.ts:5-19`

**Problem:** Added/removed marks use `linesDecorationsClassName` with `width: 3px !important; margin-left: 3px`. Monaco still reserves the default line-decorations column (~10px), so the bar sits in a padded slot, not on the line-number edge. Diff editors inherit full `codeEditorOptions` (folding, indent guides, 12px top pad, bracket guides) — extra gutter chrome in a 50/50 review split. Overview ruler colors are hardcoded `#c94f47` / `#3a9a58` (dark tokens) and do not follow light theme (`#ff3b30` / `#34c759`). Active change uses a yellow inset ring (`--color-diff-line-active`), louder than Quiet Precision.

**Optimization:** Diff-specific Monaco options: `folding: false`, `glyphMargin: false`, tighter `lineDecorationsWidth`, `padding.top` ~4–8, no bracket guides. Drive overview-ruler colors from theme tokens (read CSS vars or pass light/dark). Paint the change bar on the gutter edge at 2–3px without `!important` fights. Soften active change to a 1px `--tech-border-strong` or a slightly stronger line tint.

---

### M8-08 — P1 — Hardcoded colors in editor, diff, markdown, tabs
**File:** see table

| Location | Value | Issue |
|---|---|---|
| `CodeEditor/editorTheme.ts:10-46, 55-81` | Monaco hex rules + `'#181818'`, `'#fcfcfc'`, … | Token rule: CSS modules use vars. Monaco needs hex, but values are duplicated, not read from tokens. Light editor bg `#fcfcfc` ≠ `--color-bg-editor: #ffffff`. |
| `tabStrip/TabStrip.module.css:105` | `var(--color-warning, #d4a017)` | Fallback `#d4a017` ≠ token `--color-warning` (`#c99214` / `#d4890a`) |
| `FileEditorPanel.module.css:36` | same `#d4a017` | Same drift |
| `DiffMonacoSideBySide.tsx:79, 114` | `#c94f47`, `#3a9a58` | Ignores `--color-diff-gutter-*` and light theme |
| `MarkdownViewToggle.module.css:33` | `rgba(0, 0, 0, 0.08)` | Hardcoded shadow |
| `MarkdownPreview.module.css:156` | SVG stroke `%23141414` | Check fails on light accent (`#ffffff` tick on near-white) |
| `tokens.css:74` | `--color-code-bg: #0d0d14` | Navy well vs canvas `#181818`; markdown `pre`/`code` and diff column labels sit on a different surface |

**Optimization:** Resolve Monaco colors from computed token values at theme register time. Drop hex fallbacks. Toggle shadow → `--tech-shadow-sm` or none. Checkbox tick → `--tech-accent-foreground`. Align `--color-code-bg` to editor/canvas in both themes. Light Monaco bg must match markdown preview bg.

---

### M8-09 — P1 — Glass tokens still drive diff, markdown, split, preview
**File:** `DiffReviewPanel.module.css:15, 119` · `DiffFileView.module.css:2, 20, 100, 110, 201, 216` · `MarkdownPreview.module.css:213, 241` · `MarkdownViewToggle.module.css:8, 27` · `CodeEditorWorkspace.module.css:32` · `tokens.css:413`

**Problem:** Tech theme says `--tech-*` only. These modules still use `--glass-border`, `--glass-border-subtle`, `--glass-bg-clear`. Dark aliases currently map to `--color-border*`, so the leak is mostly hygiene — except markdown heading rules bind `--markdown-preview-heading-border` to `--glass-border-subtle`. Split divider uses `--glass-border-subtle` instead of `--tech-border`.

**Optimization:** Replace with `--tech-border` / `--tech-border-subtle` / `--tech-bg-elevated`. Point markdown heading border at `--tech-border`.

---

### M8-10 — P1 — Markdown toolbar is a full extra chrome strip
**File:** `components/CodeEditor/FileEditorPanel.tsx:243-251` · `FileEditorPanel.module.css:48-56` · `MarkdownViewToggle.module.css:1-34`

**Problem:** For `.md` files the editor grows a third bar: file tabs (35px) + markdown toolbar (`6px 10px` pad, side-panel fill, bottom border, toggle flushed right). Toggle is a bordered segmented control with drop shadow. On Code tab with a pending diff, stack is: Editor|Diff bar + file tabs + markdown toolbar. Three chromes before source.

**Optimization:** Dock Source | Preview | Split into the file-tab trailing tools (icon-only, 26px). No full-width toolbar, no shadow, no glass border. Same for diff text/preview on the file header row.

---

### M8-11 — P1 — Markdown preview syntax does not match the editor
**File:** `styles/tokens.css:79-92` · `MarkdownPreview.module.css:162-169, 255-347` · `CodeEditor/editorTheme.ts:9-27`

**Problem:** Monaco uses a quiet custom palette (`keyword #7aa2ff`, `string #9dcf8a`, `variable #e8e8ec`). Markdown preview uses VS Code Dark+ (`#569cd6`, `#ce9178`, `#9cdcfe`). Inline `code` colors **all** inline code as `--markdown-syntax-string`. Split view: source and preview disagree. `h1` is `2em` (~28px) with GitHub heading rules — loud for an IDE preview pane.

**Optimization:** Point `--markdown-syntax-*` at the same hues as `editorTheme`. Inline code: foreground, not string color. Preview headings: 1.35 / 1.2 / 1.05 em, hairline optional.

---

### M8-12 — P1 — Diff body is a nested 420px scroller inside a scrolling page
**File:** `diffViewLayout.ts:1-2` · `DiffFileView.tsx:196-237` · `DiffReviewPanel.module.css:1-6, 111-116`

**Problem:** Each file body is a fixed 420px (min 240, max 80vh) with a south resize handle. The panel itself scrolls. Nested scroll + per-file resize is dashboard chrome. Resize handle is invisible until hover.

**Optimization:** One expanded file fills remaining viewport (flex). Collapse others. If multiple stay open, give the list a single scroll; let Monaco fill. Resize is optional, not the default.

---

### M8-13 — P1 — Center code pane is rim-boxed
**File:** `layout/CenterPanel.module.css:52-63, 73-84` · `CenterPanel.tsx:108-112`

**Problem:** Active code panel applies both `.codePanel` and `.tabPane`. Both set `box-shadow: var(--window-rim-center)` — an inset 1px window rim (`rgba(255,255,255,0.14)` dark). Combined with file-tab and TabBar hairlines, the editor reads as a framed window, not native workspace. Rule: separate regions by surface tone; rims are for window chrome.

**Optimization:** Drop the inset rim on the code pane. Let left/right panels and the tab-strip hairline define the region. Keep rim on map bleed only if needed.

---

### M8-14 — P1 — Split panes have no focused-pane chrome
**File:** `CodeEditorWorkspace.tsx:40-42` · `CodeEditorWorkspace.module.css:26-32`

**Problem:** `.paneFocused { outline: none; }` and nothing else. After split, both panes look equal. Divider is 1px `--glass-border-subtle`. Users cannot see which pane owns tabs/shortcuts.

**Optimization:** Focused pane: 1px accent cap on **its** tab strip, or a 1px `--tech-border-strong` on the pane. Unfocused tabs slightly muted. Divider: `--tech-border`.

---

### M8-15 — P1 — Diff Monaco does not use editor canvas tokens consistently
**File:** `DiffFileView.module.css:18-21, 208-216` · `editorTheme.ts:55, 72` · `tokens.css:74-75`

**Problem:** Column labels use `--color-code-bg` (`#0d0d14`). File card uses `--color-bg-elevated`. Monaco uses `#181818` / `#fcfcfc`. Three surfaces in one file view. BEFORE/AFTER labels are 10px uppercase on the navy well — extra chrome band.

**Optimization:** Labels: 11px, `--tech-text-muted`, background = editor background, no extra fill. Entire diff body = `--color-bg-editor`.

---

### M8-16 — P1 — Verification approval is a warning card inside the action column
**File:** `DiffReviewPanel.tsx:168-184` · `DiffReviewPanel.module.css:76-88`

**Problem:** Approval UI is `width: min(420px, 45vw)`, warning-tinted card, nested command `<code>` blocks, primary Approve button — all inside the stacked header actions. It blows the header height and fights M8-03.

**Optimization:** Full-width note under the sticky toolbar, not in the action stack. Commands as a compact mono list. Approve = primary sm on the toolbar.

---

### M8-17 — P1 — Empty split / missing buffer is a blank void
**File:** `CodeEditorWorkspace.tsx:54-59` · `CodeEditorWorkspace.module.css:45-49`

**Problem:** If a pane has no files, or `activeFilePath` is set but the buffer is missing, the pane is an empty `--color-bg-editor` rectangle with no copy. Split can create a second pane; if the focused pane had no active file, the new pane is blank.

**Optimization:** Same terse empty as M8-05, scoped to the pane: “No file in this pane.”

---

### M8-18 — P1 — File tabs are not keyboard tabs
**File:** `CodeEditorTabItem.tsx:51-58` · `CodeEditorTabBar.tsx:137-141`

**Problem:** Tabs are `<div role="tab">` with `onClick` only. No `tabIndex={0}`, no Arrow/Enter/Space, no `aria-controls`. Close is a nested button. Middle-click does not close. Architecture wants keyboard-first IDE chrome.

**Optimization:** Roving tabindex, arrows, Enter/Space, middle-click close, `aria-controls` to the editor pane.

---

## P2

### M8-19 — P2 — Unicode chevrons instead of lucide
**File:** `DiffReviewPanel.tsx:198` · architecture rule: lucide only  
**Problem:** `▾` / `▸` text glyphs. Inconsistent with file icons and change-nav chevrons.  
**Optimization:** `ChevronDown` / `ChevronRight` at 14px, muted.

---

### M8-20 — P2 — Generic FileCode icon on every tab
**File:** `CodeEditorTabItem.tsx:59` · `CodeEditorTabBar.tsx:209`  
**Problem:** Every tab uses the same `FileCode` mark. Diff list already uses `resolveFileTypeIcon`.  
**Optimization:** Reuse file-type icons; 14px to match 35px density.

---

### M8-21 — P2 — Tab titles never ellipsize
**File:** `tabStrip/TabStrip.module.css:84-91`  
**Problem:** `min-width: max-content` + no max width. Long names force horizontal scroll with no truncated label.  
**Optimization:** `max-width: 160–200px`, `text-overflow: ellipsis`; full path stays in `title`.

---

### M8-22 — P2 — Dead DiffHighlightedColumn path and leftover line CSS
**File:** `DiffHighlightedColumn.tsx` (no importers) · `DiffFileView.module.css:218-300`  
**Problem:** HTML side-by-side renderer is unused; Monaco is the live path. CSS still carries line/gutter-less HTML diff styles. Dead chrome makes gutter work harder to reason about.  
**Optimization:** Remove unused column + unused CSS, or keep one fallback and wire a real gutter there too.

---

### M8-23 — P2 — Hardcoded English in Markdown UI
**File:** `MarkdownPreview.tsx:71` · `MarkdownWorkspaceImage.tsx:63, 67`  
**Problem:** `Reveal source for ${text}`, `'Loading image…'`, `'Image'`. Locales already have `mapArtifacts.imageLoading`.  
**Optimization:** Route through `useI18n`. Pass `documentPath` into diff markdown preview (`DiffMarkdownPreviewColumn.tsx:35`) so workspace images resolve.

---

### M8-24 — P2 — Markdown toggle hover uses glass fill + 150ms hardcoded motion
**File:** `MarkdownViewToggle.module.css:22-27`  
**Problem:** `transition: background 0.15s` ignores `--duration-fast` / `--ease-out`. Hover fill is `--glass-bg-clear`.  
**Optimization:** Tokens only; hover `--tech-bg-muted` or `--color-hover-overlay`.

---

### M8-25 — P2 — Applied / verification badges are pill chips
**File:** `DiffReviewPanel.module.css:43-74`  
**Problem:** Applied status is a padded, bordered, success-tinted chip. Verification badges similar. Quiet Precision: status as text + small color, not badges.  
**Optimization:** Inline 12px status text; color only. Keep a border only for failed verification.

---

### M8-26 — P2 — Loading editor is a centered sentence
**File:** `FileEditorPanel.module.css:39-46` · `DiffFileView.module.css:132-140`  
**Problem:** Full-pane “Loading editor…” centered. Fine as fallback, but 13px secondary on empty canvas is a bit page-like.  
**Optimization:** 12px muted, top-left or inline in the tab strip; no large empty center.

---

### M8-27 — P2 — FileEditorPanel leftover header + reduced-transparency block
**File:** `FileEditorPanel.module.css:8-20, 101-107`  
**Problem:** Header still documents `backdrop-filter: none` and a reduced-transparency media query. Path uses `--tech-accent` (selection color) for a file path. Unsaved is 10px. Dead surface that can return if `showHeader` defaults true.  
**Optimization:** Delete header styles with the header, or restyle to 12px mono muted path if a path bar is ever needed.

---

### M8-28 — P2 — Diff file view `outline: none` on the root
**File:** `DiffFileView.module.css:6-11`  
**Problem:** Root is `tabIndex={0}` for Alt+Arrow nav; `outline: none` with focus-visible shadow is OK, but the focus ring wraps the whole card.  
**Optimization:** After flattening cards (M8-02), put focus on the file header / change-nav group.

---

### M8-29 — P2 — Markdown tables/images still glass-bordered cards
**File:** `MarkdownPreview.module.css:211-216, 237-242`  
**Problem:** Tables and images use `--glass-border-subtle` and `--radius-sm`. Images read as cards.  
**Optimization:** `--tech-border`; images no radius or 4px; tables hairline only.

---

### M8-30 — P2 — `willChange: transform` on tab drag ghost
**File:** `tabStrip/TabStrip.module.css:136`  
**Problem:** Permanent `will-change` on the ghost. Minor; drag ghost also uses `--tech-shadow-md`, which is fine for a floating layer.  
**Optimization:** Set `will-change` only while dragging.

---

## Chrome stack (current vs target)

**Current (Code tab, files open, diff pending, markdown file):**
```
[ Editor | Diff ]   pill TabBar
[ file.js × ]       IDE tabs 35px
[ Source | Preview | Split ]   markdown toolbar
Monaco / preview
```

**Current (Diff tab):**
```
[ Editor | Diff ]
Diff Review          h2 + summary
              Will change N
              [ Apply ]
+ padded file cards
  + inner path header
    + BEFORE | AFTER
      Monaco 420px
```

**Target:**
```
[ file.js ×          Source Preview Split  ⤓ ]   one 35px chrome row
Monaco edge-to-edge on --color-bg-editor
```
```
[ 3 files    Review    Apply  Undo ]   sticky 35px
file row (no card)
BEFORE | AFTER     full remaining height
```

---

## Token / chrome checklist (M8)

| Rule | Status |
|---|---|
| Editor native, no extra cards | Fail — diff cards, rim, toolbars |
| `--tech-*` / no hardcoded hex in modules | Fail — several modules + Monaco JS |
| Tab metrics consistent | Fail — TabBar vs file tabs |
| Empty copy terse | Fail — EN verbose |
| Apply/Undo alignment | Fail — stacked, scrolls away |
| Diff gutter readable, themed | Fail — 3px decoration + hardcoded ruler |
| File view one header | Fail — duplicate path/stats |
| Markdown chrome minimal | Fail — extra toolbar + syntax mismatch |

---

## Suggested fix order (do not implement in this pass)

1. **M8-01, M8-03, M8-04** — chrome rows and review actions (highest daily impact).  
2. **M8-02, M8-06, M8-12, M8-15** — flatten diff to workspace.  
3. **M8-07, M8-08, M8-09** — gutter + tokens.  
4. **M8-05, M8-10, M8-11, M8-14** — empty, markdown, split focus.  
5. P2 cleanup.

No files were edited.


---

# M9 — Spatial Captures

# M9 — Spatial Captures UI/UX Audit

**Standard:** Quiet Precision — minimal copy, tokens, alignment, consistent cards.  
**Scope:** `components/SpatialCaptures/**`, `components/SpatialComposeHub/**` (plus i18n `spatialCaptures` strings and shared `EmptyState`).  
**Mode:** read-only. No files edited.

**Scoreboard:** 6 P0 · 18 P1 · 16 P2 · 40 findings.

---

## What’s already close

- Capture cards use `--tech-bg-elevated`, hairline borders, 8px radius, and a consistent 16:10 thumb.
- Sidebar nav (`CaptureMiscSidebar`) is compact, token-driven, and quieter than the center grid.
- Folder name + confirm dialogs share one chrome recipe (8px, elevated, 12px type).
- `ComposerRepoQuickOps` / `GithubBranchLocator` are mostly token-clean compared with `hubMotion.module.css`.

---

## Empty states & copy subtraction

### M9-01 · P1 · `i18n/locales/en.ts:138-145` · `zh.ts:140-147` · `SpatialCapturesPanel.tsx:723-775`

**Problem:** Library empty copy is tutorial-length. EN `emptyDesc` is two sentences: *“Press ⌘⇧P to capture the desktop. Captures appear here and can be organized into folders.”* ZH is similarly long. `emptyFolderDesc` repeats drag + context-menu instructions. `EmptyState` then renders title at **16px** (`EmptyState.module.css:22-26`) while the panel title is **15px** — empty chrome outweighs the workspace.

**Plan:** Subtract to one line. EN targets:
- `emptyDesc` → `Press ⌘⇧P to capture.`
- `emptyFolderDesc` → `Drop captures here.`
- `emptyUngroupedDesc` → `All captures are in folders.`
- `emptyWorkingDesc` → `Running captures show up here.`
Drop the second sentence everywhere. Align empty title to 13–14px / `--font-size-md`.

### M9-02 · P1 · `en.ts:190-191, 209` · `zh.ts:190-191, 210`

**Problem:** Unused instructional strings: `miscHint` (sidebar never renders it), `dragEmptyHint` duplicates `emptyDesc`. Dead copy invites later UI to grow.

**Plan:** Delete unused keys. Keep one capture hint, owned by the empty state.

### M9-03 · P2 · `SpatialCaptureOverlay.tsx:104-106` · `SpatialCaptureOverlay.module.css:179-183`

**Problem:** Missing session reuses class `loading` and copy `loadError`. No real loading state on the library panel either (`SpatialCapturesPanel.tsx:655` blanks the grid while `loading` is true, then jumps to empty or cards).

**Plan:** Distinct loading vs error. Library: quiet skeleton or a single “Loading captures” line — never a blank canvas, never the empty state during fetch.

### M9-04 · P2 · `en.ts:239-240, 248-253` · `stencilStrings.ts:33-34` · `StencilLibrary.tsx:266-267`

**Problem:** Stencil header stacks title + `libraryHint` subtitle. Overlay fallback still says *“Drag a template onto the capture · motion in Compose.”* Export toast is two clauses. Brief placeholder is instructional.

**Plan:** Drop the subtitle; the right-edge grip + search is enough. Toast: `Copied.` Placeholder: `Brief`.

---

## Folder grid & cards

### M9-05 · P1 · `SpatialCapturesPanel.module.css:169-174, 532-537` · `CaptureFolderStack.module.css:213-217, 399-403`

**Problem:** Capture meta is `padding: 0 10px 10px` (thumb already sits in an 8px-gap card). Folder meta is `8px 10px 10px`. Inner tray grid is `minmax(200px)` vs outer `minmax(220px)`. Cards in an expanded folder are a different size than the same cards on All / Ungrouped.

**Plan:** One card recipe: shared thumb, meta padding `8px 10px 10px`, grid `minmax(220px, 1fr)`, gap 12px. Tray reuses the outer grid, not a second column system.

### M9-06 · P1 · `CaptureFolderStack.module.css:1-16, 244-254` · `SpatialCapturesPanel.module.css:169-178, 789-811`

**Problem:** Collapsed stacks add `margin-bottom: 10/18px` for peek plates, so folder rows sit lower than capture cards in the same grid. Expanded tray is `grid-column: 1 / -1` with side-panel fill — a full-width box inside the card grid. Opening a session drawer adds **320px** grid padding (`gridOpen`) so the whole page jumps.

**Plan:** Reserve peek space with padding on the stack itself (no extra slot margin). Expanded folder: stay in-flow as a quiet section header + the same card grid, no full-bleed tray chrome. Drawer: overlay or a reserved slot under that card only; do not pad the entire grid.

### M9-07 · P1 · `CaptureFolderStack.tsx:272-327, 451-511` · `SpatialCapturesPanel.tsx:457-544`

**Problem:** Folder vs capture cards diverge: folders have no select checkbox; capture thumbs click-open while folder thumbs click-expand; folder title click also expands. Working badge, stack count, more button, and select all overlay the 16:10 thumb at once (left-bottom / right-bottom / top-right / top-left).

**Plan:** Same card anatomy: thumb, title, one meta row, more on hover. Folder click opens the folder; expand is a single chevron. Keep badges to one status chip. Selection on folders is optional; if omitted, do not invent a second card type.

### M9-08 · P2 · `SpatialCapturesPanel.module.css:333-351, 366-383` · `CaptureFolderStack.module.css:123-161, 342-366`

**Problem:** Working badges and Collapse are **999px pills**. Tech radius is 4 / 6 / 8. Collapse is a filled muted pill while “Open view” is a ghost text button.

**Plan:** Status = 6px chip or a 6px dot + label. Collapse matches header ghost buttons (6px, 24px height).

### M9-09 · P2 · `SpatialCapturesPanel.module.css:242-247` · `CaptureFolderStack.module.css:105-109`

**Problem:** Missing thumbs use a 135° accent-subtle gradient. Decorative, not informational.

**Plan:** Flat `--tech-bg-muted` fill.

### M9-10 · P2 · `SpatialCapturesPanel.tsx:534-536` · `en.ts:149, 151`

**Problem:** Card subtitle is `"{count} regions"` next to a medium date. “Regions” is internal vocabulary.

**Plan:** One quiet meta: date only, or `3 marks` if the count must stay.

### M9-11 · P2 · `SpatialCapturesPanel.tsx:720-816`

**Problem:** While `loading && heads.length === 0`, `isCompletelyEmpty` is false, so the All view renders empty Folders/Ungrouped sections instead of a loading state.

**Plan:** `if (loading) return loading line; if (empty) return empty; else grid`.

---

## Selection bar

### M9-12 · P1 · `SpatialCapturesPanel.module.css:562-576` · `SpatialCapturesPanel.tsx:819-917`

**Problem:** Bar uses `border + --tech-shadow-lg` instead of the floating-dock recipe (`--tech-float-surface` + `--tech-float-shadow`, no border). It lives **inside** the scrolling panel (`position: sticky`), so it scrolls with content and can sit under the last row. Labels are long: “New folder with selection”, “Cancel” vs EN `selectionClear: 'Cancel'`.

**Plan:** Pin a float bar to the panel bottom (`position: absolute`). Copy: `New folder` · `Move` · `Ungroup` · `Delete`. Close is icon-only with `aria-label`.

### M9-13 · P1 · `SpatialCapturesPanel.tsx:845-881` · `SpatialCapturesPanel.module.css:657-706`

**Problem:** Move popover has no outside-click dismiss (only Escape / re-toggle). No roving focus. Folder list can overflow 220px with no search.

**Plan:** Click-outside + arrow keys. Cap visible folders; typeahead if >8.

### M9-14 · P2 · `SpatialCapturesPanel.module.css:254-295, 296-321`

**Problem:** Select (20px) and more (24px) differ in size; both hide until hover, including on keyboard-only until `:focus-within`. Select is `opacity: 0` so hit target exists but is invisible.

**Plan:** Same 22×22 control. In selection mode, keep checks visible (already done). Always show more on coarse pointers.

### M9-15 · P2 · `en.ts:183-188`

**Problem:** `selectionNewFolder: 'New folder with selection'` is the longest control on the bar and wraps the dock.

**Plan:** `New folder`.

---

## Context menus

### M9-16 · P0 · `CaptureCardContextMenu.module.css:1-4` · `WorkbenchSidePanels.module.css:7-8` · `tokens.css:441`

**Problem:** Menu is portaled to `document.body` at **z-index 70**. Left/right panels are **90**. Folder right-click in `CaptureMiscSidebar` (and any menu that overlaps a side panel) paints *under* chrome. Dialogs at **80** (`CaptureFolderNameDialog.module.css:4`) have the same stacking bug.

**Plan:** Use a token above side panels and below notifications, e.g. `--z-notification-rail` (120) or a dedicated overlay z. Dialogs same band, above menus.

### M9-17 · P1 · `CaptureCardContextMenu.tsx:94-113, 125-132`

**Problem:** Escape + outside mousedown only. No initial focus, no arrow-key menu, no focus restore. `role="menu"` without keyboard contract.

**Plan:** Focus first item on open; arrows / Home / End; restore focus to the more button.

### M9-18 · P1 · `CaptureCardContextMenu.tsx:188-213, 256-281` · `CaptureCardContextMenu.module.css:75-82`

**Problem:** Submenus expand *inside* the menu (accordion), reflowing height and jumping the clamped position. Sublist uses `--tech-bg-side-panel` as a stripe.

**Plan:** Flyout to the side, same elevated surface, 4px padding, no inner band.

### M9-19 · P2 · `CaptureCardContextMenu.tsx:120-123, 258-261`

**Problem:** Empty move list says `navFoldersEmpty` (“No folders yet”); empty merge list says `noOtherFolders`. Two strings for the same state.

**Plan:** One empty line: `No other folders`.

### M9-20 · P2 · `CaptureCardContextMenu.module.css:44-53` · `SpatialCapturesPanel.module.css:621-629`

**Problem:** Danger color fallbacks `#c44` / `--color-danger`. Tokens already define `--tech-error` / `--color-error`.

**Plan:** `color: var(--tech-error)` only.

---

## Dialogs

### M9-21 · P1 · `CaptureFolderNameDialog.module.css:1-9, 77-80, 113-117` · `CaptureFolderNameDialog.tsx:78-84, 91-94`

**Problem:** Backdrop `rgba(0,0,0,0.45)` instead of `--scrim`. Error uses `#f87171`. Danger confirm is `#ffffff` on red. Field label is the placeholder string `Folder name`. Name dialog is **not** portaled (`CaptureFolderDnDContext.tsx:615-626`) while confirm is. No focus trap.

**Plan:** `--scrim`, `--tech-error`, `--tech-accent-foreground`. Label `Name`. Portal both dialogs. Trap tab; initial focus on the field (name) or Cancel (destructive), not the delete button (`CaptureFolderDnDContext.tsx:145`).

### M9-22 · P1 · `en.ts:199-208` · `CaptureFolderNameDialog.tsx:62-67, 90`

**Problem:** Merge dialogs add hint paragraphs under the title (*“Both captures will move into a new folder.”*). Title already names the action.

**Plan:** Drop hints. Title + name field + confirm.

### M9-23 · P2 · `CaptureFolderNameDialog.tsx:107-134`

**Problem:** Merge presets are extra chips repeating folder names already in the field.

**Plan:** Prefill the target name; skip preset chips unless names collide.

### M9-24 · P2 · `en.ts:154-166` · `CaptureFolderDnDContext.tsx:349-359`

**Problem:** Confirm bodies restate irreversibility at length. Fine for delete; dissolve copy is three clauses.

**Plan:** `Move {count} captures to Ungrouped?` / `Delete {count} captures?`

---

## Stencil library — hardcoded colors

### M9-25 · P0 · `StencilLibrary.module.css:128-142, 161, 368-382, 414`

**Problem:** Category hues hardcoded: `#a78bfa`, `#fbbf24`, `#34d399`. Maps-to copy uses the same mint. Quiet Precision accent is near-white/near-black; these are rainbow badges.

**Plan:** One muted treatment: border `--tech-border`, text `--tech-text-secondary`. If category must show, a 6px dot using existing semantic tokens only (`--tech-text-muted`), not new hues.

### M9-26 · P0 · `StencilLiveStub.module.css:4, 142, 153` · `StencilPreviewVisual.module.css:119-120`

**Problem:** Live stub fallback accent is **`#22c55e` (green)**. Primary button text is `#041016`. Switch knobs are `#fff`. Light theme + current grey accent both look wrong.

**Plan:** `border-color: var(--tech-accent)`, `color: var(--tech-accent-foreground)`, knob `--tech-bg-elevated` or `--tech-text-primary`.

### M9-27 · P1 · `StencilLibrary.module.css:125, 148, 157, 197, 232, 263, 400, 405, 424, 430, 448` · `StencilPreviewVisual.module.css` (many `rgba(248, 250, 252, …)`) · `StencilComposeExtras.module.css:37` · `SpatialCaptureOverlay.module.css:250`

**Problem:** Fallback text `rgba(248, 250, 252, …)` and muted `#272f42` are slate-blue leftovers. If `--tech-*` fails, UI goes cool-white on a different palette. Light theme contrast is accidental.

**Plan:** No hex/rgba fallbacks. Tokens only.

### M9-28 · P1 · `StencilLibrary.tsx:311-331, 443-458` · `StencilLibrary.module.css:324-431`

**Problem:** Each row shows title + description + maps/hint + license. Preview repeats the same. Library is a catalog dump, not a pick list.

**Plan:** Row = 28px mark + title. Description, license, package hint live in the hover preview only.

### M9-29 · P1 · `StencilPreviewVisual.module.css:502-705` · skill motion rule

**Problem:** Hover preview loops fade/slide/shine/glow infinitely. Decorative motion, including a shine sweep.

**Plan:** Static mock. Optional one-shot 180ms on first show. Honor `prefers-reduced-motion` (already present) and default to static.

### M9-30 · P2 · `StencilLibrary.module.css:84-85, 112-123`

**Problem:** Preview card radius **10px**; drawer radius 8px; category chip is uppercase 10px / 700 / 0.04em.

**Plan:** 8px overlays. Category as 11px secondary text, no pill.

### M9-31 · P2 · `StencilPreviewVisual.tsx:53-54, 77` · `StencilLiveStub.tsx:76-78`

**Problem:** Unicode `✦`, `▾`, `⋮⋮` instead of lucide. Architecture rule: lucide only.

**Plan:** `Sparkles` is also too “AI”; use `Plus` / `ChevronDown` / `GripVertical`.

### M9-32 · P2 · `StencilLibrary.module.css:284-310` · unused `.armedBar` / `.motionRow` 284–488

**Problem:** Dead CSS for armed bar and motion chips. Visual debt.

**Plan:** Delete unused rules.

### M9-33 · P2 · `SpatialCaptureOverlay.module.css:156-164, 39, 96` · `SpatialCaptureCanvas.tsx:2382-2388, 2655-2668`

**Problem:** Stage viewport `#0a0a0b`. Overlay Exit / “Arrow prompt” / drag titles hardcoded English. `--color-surface` fallback `rgba(20, 20, 22, 0.92)`.

**Plan:** `--tech-bg-canvas`. All chrome through i18n. Tokens without alpha fallbacks.

---

## Compose hub

### M9-34 · P0 · `hubLayout.ts:27-28, 136-140` · `hubMotion.module.css:177-185` · `ComposerRepoQuickOps.tsx:111-393`

**Problem:** GitHub satellite is **200×86px** with `overflow: hidden` on the body. `ComposerRepoQuickOps` stacks identity, branch, status, and a wrap of Fetch/Pull/Push/New branch/PR/Graph — far taller than 86px. Primary repo actions clip. MCP/Skills at 86px also hide overflow (`slice(0, 4)` / `slice(0, 3)` with no “+N”).

**Plan:** Grow GitHub card like Scope/References (`computeRepoHeight`). Body `overflow: auto` only after a max. Show `+N` when truncating lists.

### M9-35 · P0 · `hubMotion.module.css:23-43, 48-117, 194, 269-339, 379, 416-417, 579, 817-818` · `SatelliteConnector.tsx:54-56` · `ScopeC4Graph.tsx:520`

**Problem:** Hub is a second visual system:
- Rainbow `--sat-accent`: orange folder, mint MCP, purple skills, blue assets, teal references/segments.
- Hardcoded `rgba(255,255,255,…)` text, pills, pickers, connectors — **light theme fails**.
- Success `#3dd68c`, segment glow, gradient card fill, 10px radius, colored left/top bars.
- Scope map uses **`backdrop-filter: blur(6px)`** (glass forbidden) and 14px radius.

**Plan:** One satellite chrome: elevated, 8px, `--tech-border`, no hue bar, no gradient. Status uses `--tech-success` / `--tech-error` only. Connectors: `--tech-border-strong`. Scope map: `--scrim`, no blur, 8px radius. Done button = standard primary, not tinted `--sat-accent`.

### M9-36 · P1 · `SpatialComposeHub.tsx:280-318, 1006-1390, 1609-1645`

**Problem:** Expanding the hub always mounts five left cards (GitHub, Scope, MCP, Skills, Assets), References, and Add subagent — even when empty. Density becomes a dashboard.

**Plan:** Progressive disclosure: show cards that have data or were opened; empty slots collapse to a single “Add” row on the compose card. Keep spatial layout, drop empty chrome.

### M9-37 · P1 · `SpatialComposeHub.tsx:624, 657-680, 1140, 1296, 1369, 1438, 1459, 1663-1676` · `SatelliteCard.tsx:80` · `SatellitePicker.tsx:44, 115, 141-142`

**Problem:** Hardcoded English in the hub path: `No candidates`, `Scan ${folder}`, `Skill /…`, `Reading workspace context…`, `Research lookup failed`, `Remove ${…}`, `title="Remove"`, `Drag to reposition`, `Loading…`, `Nothing found`, `Open folder`, `Refresh research`, `Researching…`. Research refresh uses a **Plus** icon.

**Plan:** All strings via `ComposeHubStrings` / i18n. Research refresh = lucide `RotateCw`. Remove affordance = `X` or context, not click-the-row-to-delete (current row click deletes — M9-38).

### M9-38 · P1 · `SpatialComposeHub.tsx:1137-1156, 1210-1221, 1291-1300, 1368-1377, 1435-1468`

**Problem:** Clicking a scope / MCP / skill / asset / reference **row deletes it**. No confirm, no undo, easy mis-click. Title text says Remove; the row looks like a selection.

**Plan:** Row click inspects or no-ops. Trailing `X` removes. Destructive still quiet, but explicit.

### M9-39 · P1 · `SpatialComposeHub.tsx:1106-1131` · `hubMotion.module.css:778-807`

**Problem:** Scope card filters visible items by Folders vs Map mode. Switching tabs **hides** the other kind of scope already attached. User can think scopes vanished.

**Plan:** List all scopes; tabs only change the add picker. Or show a muted count of the hidden kind.

### M9-40 · P1 · `en.ts:268-269` · `SpatialCaptureCanvas.tsx:2597` · unused expand/collapse

**Problem:** i18n has `Show compose hub` / `Hide compose hub`, but the hub expands automatically when the arrow is focused. No control; strings unused. ZH “配方枢纽” is product jargon.

**Plan:** If auto-expand stays, delete the strings. If a toggle is needed, a 24px ghost on the compose header. EN `Compose` / `Hide`.

### M9-41 · P2 · `hubMotion.module.css:47-72, 128-138, 1018-1022`

**Problem:** Satellite enter 420ms + stagger; connector draw 420ms. Above the 150–300ms micro-interaction budget.

**Plan:** 180ms fade/translate, no scale, no stroke-draw. Reduced motion already gated.

### M9-42 · P2 · `hubMotion.module.css:1099-1117` · `ResearchToggle`

**Problem:** Research / Enabled toggles are pill buttons, not switches. On state uses accent fill.

**Plan:** 6px segmented control or native-looking switch using muted/selected tokens.

### M9-43 · P2 · `ReferenceAddPanel.tsx:267-316` · `hubMotion.module.css:562-580, 623-654`

**Problem:** Add-reference panel: URL row, Finder, 4 tabs, type chips, folder chips, new folder — a mini file manager on a 320px card. Teal `--sat-accent: #5ecfc0`.

**Plan:** Default: URL/file add + current list. Filters behind one “Filter” disclosure. Neutral chrome.

### M9-44 · P2 · `SpatialComposeHub.tsx:1246-1248, 1040`

**Problem:** Skills icon is `Sparkles` (generic AI). GitHub picker trigger is `Plus` with `aria-label={strings.repo}` — not “Choose project”.

**Plan:** `BookMarked` or `ScrollText` for skills. Repo action label `Choose project`.

### M9-45 · P2 · `overlay.css:354` · satellites `border-radius: 10px`

**Problem:** Compose card uses `--radius-lg` (**12px**); satellites 10px; library cards 8px. Three radii on one canvas.

**Plan:** Compose card and satellites **8px** (`--radius-md`), matching capture cards.

### M9-46 · P2 · `SpatialComposeHub.tsx:1187-1188`

**Problem:** MCP loading is the character `…`.

**Plan:** `Loading` from i18n, or skip and keep previous list.

---

## Cross-cutting tokens & type

### M9-47 · P1 · all M9 CSS modules

**Problem:** Almost no `--space-*` / `--font-size-*` / `--radius-*`. Values are raw `16px`, `12px`, `6px`. Drift is guaranteed (15 vs 16 titles, 10 vs 11 vs 12 meta).

**Plan:** Map spacing to `--space-*`, type to `--font-size-xs/sm/md`, radius to `--radius-sm/md`. One pass per module.

### M9-48 · P2 · `SpatialCapturesPanel.module.css:85-90` vs `EmptyState.module.css:22-26`

**Problem:** Panel title 15px/600; empty title 16px/600. Empty state wins the page.

**Plan:** Panel 13–14px; empty 13px title, 12px description.

### M9-49 · P2 · `CaptureMiscSidebar.module.css:165-193`

**Problem:** Folder `…` appears on hover and **hides the count**. Count is the more useful persistent signal.

**Plan:** Keep count; more sits in a reserved 22px slot, or appears without eating the count.

### M9-50 · P2 · `SpatialCapturesPanel.module.css:556-559`

**Problem:** Error line uses `--color-error` with `#c44` fallback.

**Plan:** `--tech-error`.

---

## Suggested execution order

1. **P0 stacking + clipping + theme:** M9-16, M9-25, M9-26, M9-34, M9-35.  
2. **Copy + empty + loading:** M9-01, M9-02, M9-11.  
3. **Grid/card alignment + selection float bar:** M9-05–M9-07, M9-12.  
4. **Menus, dialogs, hub interaction:** M9-17–M9-22, M9-36–M9-39.  
5. **Token/radius/motion cleanup:** remaining P2.

Quiet Precision target for this module: one card, one menu, one dialog, one satellite chrome, one empty line, zero hardcoded hues.


---

# M10 — Sessions Graph

# M10 — Sessions Graph UI/UX audit

**Scope:** `projectos/workbench/src/components/SessionGraph/**` (sheets, rail, nodes, context menu, overlay CSS). Shared rail chrome in `components/GraphOverlay/graphOverlayRail.module.css` is cited only where Sessions consumes it.  
**Standard:** Quiet Precision · shared overlay language · tokens · minimal copy.  
**Mode:** read-only. No files edited.

Sessions is now an **embedded center tab** (`embeddedSurface`), with `WorkingSessionRail` portaled into the left sidebar (`variant="sidebar"`). A large amount of leftover floating-overlay chrome, duplicate palettes, and non-token color remains.

---

## Inventory — hardcoded hex in `SessionGraphOverlay.module.css`

**34 hex literals · 20 unique values.** None of these are `--tech-*` / `--color-*` tokens.

### Task palette (light) — `.node[data-task]`

| Line | Selector | Hex |
|---|---|---|
| 417 | `.node[data-task='explore']` | `#0f766e` |
| 418 | `.node[data-task='plan']` | `#4338ca` |
| 419 | `.node[data-task='build']` | `#15803d` |
| 420 | `.node[data-task='fix']` | `#c2410c` |
| 421 | `.node[data-task='design']` | `#be185d` |
| 422 | `.node[data-task='git']` | `#3d5270` |
| 423 | `.node[data-task='setup']` | `#44403c` |

### Task palette (dark) — `:global([data-theme='dark']) .node[data-task]`

| Line | Selector | Hex |
|---|---|---|
| 425 | explore | `#5eead4` |
| 426 | plan | `#a5b4fc` |
| 427 | build | `#6ee7b7` |
| 428 | fix | `#fdba74` |
| 429 | design | `#f9a8d4` |
| 430 | git | `#9bb0c7` |
| 431 | setup | `#d6d3d1` |

### Live chips

| Line | Rule | Hex |
|---|---|---|
| 457 | `.liveChipWorking` border mix | `#22c55e` |
| 458 | `.liveChipWorking` color | `#16a34a` |
| 462 | `.liveChipNeedsYou` border mix | `#f59e0b` |
| 463 | `.liveChipNeedsYou` color | `#d97706` |
| 482 | dark `.liveChipWorking` | `#86efac` |
| 486 | dark `.liveChipNeedsYou` | `#fcd34d` |

### Drag ghost (duplicate of node task palette)

| Line | Selector | Hex |
|---|---|---|
| 1217–1223 | `.sessionDragGhost[data-task=…]` light | `#0f766e` `#4338ca` `#15803d` `#c2410c` `#be185d` `#3d5270` `#44403c` |
| 1225–1231 | dark ghost | `#5eead4` `#a5b4fc` `#6ee7b7` `#fdba74` `#f9a8d4` `#9bb0c7` `#d6d3d1` |

The same 14 task hexes are copied again in shared rail CSS (`graphOverlayRail.module.css` 283–296) as `--rail-accent`.

### Related SessionGraph hex (not in Overlay CSS, still in this module)

**`SessionWorkspaceSummaryNode.module.css`**

| Line | Rule | Hex |
|---|---|---|
| 70 | `.statusReview` | `#d4a017` |
| 74 | `.statusError` | `#c45c5c` |
| 128 | `.color_coral` | `#d9897a` |
| 132 | `.color_sand` | `#cbb892` |
| 136 | `.color_sage` | `#8eaa8a` |
| 140 | `.color_sky` | `#86a4be` |
| 144 | `.color_lilac` | `#a898b8` |
| 148 | `.color_slate` | `#9aa0a6` |

**`SessionGraphCenterSheet.module.css`**

| Line | Rule | Hex |
|---|---|---|
| 252 | `.dangerButton` background | `#b91c1c` |
| 253 | `.dangerButton` color | `#fff` |

---

## Findings

### P0

#### M10-01 · P0 · Archive control can hard-delete under a Misc label
**File:** `SessionGraphOverlay.tsx:2624–2632`, `563–588`  
**Problem:** The card footer action is labeled `moveToMisc` (“Move to Misc”) and uses an Archive icon, but `demoteToMisc` calls `deleteSession` when `shouldHardDeleteInsteadOfMisc` is true. There is no confirm and no copy change. Misc chip delete (`1898–1899`, `3125–3134`) also deletes with no confirm.  
**Plan:** Split the two outcomes in UI. Keep Archive for Misc demotion. If the session will be hard-deleted, use Trash + `miscDelete` (or a dedicated confirm sheet). Never label a delete as “Move to Misc”.

#### M10-02 · P0 · Shift multi-select has no visible selected state
**File:** `SessionGraphOverlay.tsx:271`, `1686–1693`, `1765–1791`; node render `2534–2546`  
**Problem:** Shift-click toggles `selectedSessionIds`, and dock actions change copy when the set is non-empty, but `SessionNode` never receives `selectedSessionIds`. Cards do not show a selected ring, check, or count. Users cannot see what “Group selected cards” will apply to. i18n key `workspace.selected` exists and is unused.  
**Plan:** Pass selection into the node. Add a quiet selected treatment distinct from `nodeActive` / `nodeFocused`. Show a dock count (`N selected`). Keep sibling cards undimmed (current comment is right; the missing piece is the selected cards themselves).

#### M10-03 · P0 · Card title cannot be opened from the keyboard
**File:** `SessionGraphOverlay.tsx:2562–2579`  
**Problem:** Title open is implemented on `pointerup`. `onClick` only `preventDefault()`. Keyboard Enter/Space on a `<button>` fires `click`, not `pointerup`, so the primary card control does nothing for keyboard users. Footer (`2714–2728`) handles Enter/Space; title does not.  
**Plan:** Open on click for keyboard (detect `event.detail === 0` or handle `keydown`), keep pointerup for pointer. Do not swallow click.

#### M10-04 · P0 · Wheel zoom does not keep the pointer as the origin
**File:** `SessionGraphOverlay.tsx:1205–1209`, `1464`; `SessionGraphOverlay.module.css:347–350`  
**Problem:** `onWheel` only changes `scale`. `world` uses `transform-origin: 0 0` and `translate(x,y) scale(s)`. Zooming walks content away from the cursor. Trackpad two-finger scroll also always zooms; there is no pan-vs-zoom split. Same family bug as Loop, still a Sessions canvas defect.  
**Plan:** Zoom toward pointer (adjust `x/y` with the scale delta). Use wheel/trackpad for pan; pinch or modifier-wheel for zoom. Add visible zoom / fit controls in the shared header trailing slot.

---

### P1 — interaction, overlay language, a11y, destructive flows

#### M10-05 · P1 · Blank-canvas click creates a scratch session
**File:** `SessionGraphOverlay.tsx:1436–1444`, `1163–1199`  
**Problem:** A click on empty canvas (movement &lt; 6px) clears focus and may `createSession`. Easy to fire while intending to pan or deselect. Empty-state copy does not mention this.  
**Plan:** Blank click should only clear selection/focus. New session stays on the rail `+` (and an explicit empty-state action). If scratch-from-canvas stays, require a modifier or a labeled control.

#### M10-06 · P1 · `focusHint` describes a focus model the UI does not use
**File:** `SessionGraphOverlay.tsx:1727`; `i18n/locales/en.ts:1972`, `zh.ts:1944`  
**Problem:** Search `title` is “Click a card to focus; click again to clear”. Title click opens chat. There is no click-again-to-clear.  
**Plan:** Replace with the real gestures (open, Shift-select, filter) or drop the tooltip.

#### M10-07 · P1 · Hover preview is mouse-only
**File:** `SessionGraphOverlay.tsx:2565–2566`, `2674–2679`, `2436–2454`  
**Problem:** Preview opens on `mouseenter` after 500ms. Keyboard focus on title/strip does not open it. Preview is also `aria-live="polite"` (`2759`), so pointer hover can spam AT.  
**Plan:** Open on `:focus-visible` of the same anchors. Drop live-region behavior; keep `aria-label`. Escape should close preview before other handlers.

#### M10-08 · P1 · Context menu is not a real menu
**File:** `SessionNodeContextMenu.tsx:13`, `57–72`, `76–123`  
**Problem:** `restoreFocusTo` is stored and never used. Loop’s menu uses `useRovingMenuFocus`. Sessions menu has no autofocus, no arrow keys, no restore on Escape. Menu items are reachable only by Tab after open.  
**Plan:** Reuse `useRovingMenuFocus` with `menu.restoreFocusTo`. Match Loop menu keyboard behavior. Align item chrome with `LoopGraphContextMenu.module.css` (shared menu primitive if one is extracted).

#### M10-09 · P1 · Center sheets are incomplete dialogs
**File:** `SessionTidyReviewSheet.tsx:68–80`, `SessionSweepReviewSheet.tsx:48–60`, `SessionWorkspaceReviewSheet.tsx:40–52`, `SessionPromptHistorySheet.tsx:65–77`; CSS `SessionGraphCenterSheet.module.css:1–10`  
**Problem:** `role="dialog" aria-modal="true"` but: no initial focus, no focus trap, no restore, no `registerOverlay` / `handleTopmostOverlayEscape`. Backdrop is a tinted canvas mix, not `--scrim`. Click-outside closes immediately, including during tidy absorb. Locate (“Show on graph”) does not close the sheet, so the canvas stays covered.  
**Plan:** One shared Sessions sheet shell: portal, `--scrim`, `registerOverlay`, trap, restore, overlay-stack Escape. Locate should close (or collapse) the sheet and pan to the card. Use `ui/Button` for footer actions.

#### M10-10 · P1 · Escape from sheets also runs canvas Escape
**File:** Sheets `useEffect` Escape handlers; overlay `SessionGraphOverlay.tsx:779–806`  
**Problem:** Sheet Escape closes the sheet. Overlay Escape (window listener) can also pop `focusWorkspaceId`. Neither stops the other. Preview/menu Escape can collide the same way.  
**Plan:** Register sheets/menus on the overlay stack. Overlay Escape should ignore events when a sheet/menu/preview is topmost.

#### M10-11 · P1 · Workspace review sheet auto-opens over the canvas
**File:** `SessionGraphOverlay.tsx:1954–1956`; `sessionWorkspaceStore.ts:130`  
**Problem:** Any `pendingWorkspacePlan` immediately mounts `SessionWorkspaceReviewSheet`. Tidy and sweep wait for a dock badge. Scan can therefore steal the canvas without an explicit open. After dismiss, the pending badge is a non-clickable `<span>` (`1854–1868`), so the plan cannot be reopened except by scanning again (and scan re-opens because pending is set).  
**Plan:** Same pattern as tidy/sweep: pending badge is a button that opens the sheet. Scan should not force-open.

#### M10-12 · P1 · Native `window.prompt` / `window.confirm`
**File:** `SessionGraphOverlay.tsx:1758–1761`, `1810–1814`; `SessionTidyReviewSheet.tsx:262`; `SessionSweepReviewSheet.tsx:193–195`  
**Problem:** Workspace create/rename and destructive tidy/sweep confirms use OS dialogs. They break Quiet Precision, theme, i18n layout, and overlay stacking.  
**Plan:** In-sheet rename/create field (rail already has `FolderRenameField`). Destructive confirm as a Quiet Precision confirm surface using `ui/Button` danger, not `window.confirm`.

#### M10-13 · P1 · Workspace dissolve / rail remove have no confirm
**File:** `SessionGraphOverlay.tsx:1829–1834`, `1311–1323`; `WorkingSessionRail.tsx:582–594`, `705–714`  
**Problem:** Dissolve workspace, remove graph (members go to Misc), remove folder (X on every row) run immediately. Expanded sidebar shows delete on every graph/folder.  
**Plan:** Confirm destructive rail/workspace actions. Keep remove, but require a second step or undo toast.

#### M10-14 · P1 · Nested interactive control inside workspace node button
**File:** `SessionWorkspaceSummaryNode.tsx:39–95`  
**Problem:** The card is a `<button>`. The link handle is `role="button"` inside it. Invalid HTML; keyboard/AT will not treat the handle as a separate control.  
**Plan:** Card as a non-button container (or split hit targets). Link handle as a real sibling button.

#### M10-15 · P1 · Workspace link is a hidden gesture
**File:** `SessionWorkspaceSummaryNode.tsx:76–94`; overlay `1975–1978`  
**Problem:** Linking starts from a 10×10 handle with no visible affordance until hover/focus (and it is inside the card button). Banner copy is the only mode hint. Escape does not cancel `linkFromWorkspaceId` (overlay Escape only pops workspace focus).  
**Plan:** Make link a visible quiet control. Escape cancels link mode. Banner uses tokenized actions.

#### M10-16 · P1 · Locate from tidy/sweep leaves the sheet covering the graph
**File:** `SessionTidyReviewSheet.tsx:161–168`; `SessionSweepReviewSheet.tsx:162–168`; overlay `1936–1948`  
**Problem:** Locate sets `focusedSessionId` and clears filter, but the modal stays open. “Show on graph” cannot show the graph.  
**Plan:** Close or minimize the sheet, pan/zoom to the node, keep a path back to the review.

#### M10-17 · P1 · Session sheets skip the workbench overlay stack
**File:** all four sheets; compare `WorkbenchErrorDialog.tsx:25–38` and `overlays/overlayStack.ts`  
**Problem:** Error dialog registers, focuses, and uses topmost Escape. Session sheets do not. Z-index `20` is local to the Sessions surface; portaled preview/menu use `40` on `document.body`.  
**Plan:** Register every Sessions modal/menu. Unify z-index with the overlay stack.

#### M10-18 · P1 · Active card uses the keyboard focus ring as a selection style
**File:** `SessionGraphOverlay.module.css:402–415`  
**Problem:** `.nodeActive` applies `--tech-shadow-focus` (the 2px focus ring). `.nodeFocused` uses a 1px accent ring. Active session, graph focus, and keyboard focus collapse into similar chrome. Hover also paints the whole card `--tech-bg-muted` (`319`, `398–400`).  
**Plan:** Active = quiet accent border. Focused = same family, slightly stronger. Keyboard = `--tech-shadow-focus` only on `:focus-visible`. Hover = border/background step, not a full muted fill.

#### M10-19 · P1 · Dock bar is a boxed chrome strip, not shared overlay elevation
**File:** `SessionGraphOverlay.module.css:66–76`, `1037–1045`; liquid-glass Rule #3  
**Problem:** Search + 6–8 icon buttons sit in a 40px bar (`--tech-bg-side-panel`) stacked on Misc (`border-top: 1px solid --tech-border`). Regions are cut with lines rather than tone/elevation. Shared overlay header already exists; actions were moved to the dock, leaving the header with an empty leading slot (except breadcrumbs) and no trailing.  
**Plan:** Put filter in the shared header leading/trailing pattern used by Diagram. Treat Misc as one dock. If a floating search remains, use `--tech-float-surface` + `--tech-float-shadow`, no extra hairline stack.

#### M10-20 · P1 · Header is incomplete vs shared overlay language
**File:** `SessionGraphOverlay.tsx:1353–1385`; `graphOverlayHeader.module.css:1–8`; compare `DiagramGraphOverlay.tsx:232–259`  
**Problem:** Uses `headerStyles.chrome` + `GraphOverlayHeaderTitle`, but: empty leading (max 48% vs shared 62%), no trailing cluster, leftover `.headerChrome` background override, leftover unused `.searchInput` / `.closeButton` in overlay CSS. Title still says “Session graph” even though this is a center tab.  
**Plan:** Fill leading with crumbs only when needed. Put filter + overflow actions in trailing. Drop unused overlay header CSS. Align title with the tab name if the graph title is already in the rail.

#### M10-21 · P1 · Working-title letter wave fights Quiet Precision
**File:** `SessionStripWorkingTitle.tsx`; CSS `618–705`  
**Problem:** Infinite 1.55s per-glyph case/color wave on the live strip row. Design system already has `LiveStatusPulse` (opacity breath, reduced-motion safe). Wave is decorative motion on a dense 22px row.  
**Plan:** Use `LiveStatusPulse` (dot or label) on the live row. Keep a static working title. If a wave stays, it must remain reduced-motion safe (already partly true) and quieter than chat chrome.

#### M10-22 · P1 · DeepTalk strip ticks have no mode class
**File:** `chatModeVisuals.ts:46`; overlay CSS `565–583`; `SessionGraphOverlay.tsx:2648–2661`  
**Problem:** `toneClassForChatMode('deeptalk')` returns `modeDeepTalk`. Overlay CSS defines `modeAsk/Plan/Agent/Debug` only. Conversation nav has `.modeDeepTalk`. DeepTalk rows fall back to muted ticks. Overlay also remaps Agent to `--tech-text-muted` instead of the shared mode token.  
**Plan:** Add `.modeDeepTalk` using the same tokens as ConversationNavRail. Align Agent with `--tech-accent` or keep muted consistently across both surfaces.

#### M10-23 · P1 · Rainbow task hues on nodes, ghosts, and rail
**File:** Overlay CSS `417–431`, `1217–1231`; rail CSS `283–296`  
**Problem:** Seven saturated task colors (teal, indigo, green, orange, pink, slate, stone) paint icon wells and ghost text. Quiet Precision asks for restrained semantic accent, not a categorical rainbow. Palette is duplicated three times as raw hex.  
**Plan:** Move a single `--session-task-*` token set into `tokens.css` (light + dark, contrast-checked). Consume via `--task` / `--rail-accent`. Prefer quieter, closer-to-neutral hues; keep icon + sr-only task name as the identity, color as a secondary cue.

#### M10-24 · P1 · Live chip colors bypass semantic tokens
**File:** Overlay CSS `456–486`  
**Problem:** Working/Needs-you use Tailwind-like greens and ambers (`#22c55e`, `#16a34a`, `#f59e0b`, `#d97706`, `#86efac`, `#fcd34d`) instead of `--tech-success` / `--tech-warning`. Dark overrides exist; light uses the darker pair only.  
**Plan:** `color: var(--tech-success)` / `var(--tech-warning)`; border `color-mix` with those tokens. One rule per theme via tokens, not chip-local hex.

#### M10-25 · P1 · Workspace summary colors are a second unofficial palette
**File:** `SessionWorkspaceSummaryNode.module.css:69–75`, `127–148`  
**Problem:** Review/error dots are `#d4a017` / `#c45c5c`, not `--tech-warning` / `--tech-error`. Six workspace hues are hardcoded and not theme-aware. Session cards use `border-strong` + radius 6; workspace cards use `--tech-border` + radius 8. Dim opacity 0.38 vs 0.35.  
**Plan:** Status dots use the same classes/tokens as session cards. Workspace identity can stay, but as tokens with light/dark pairs. Align radius, border, dim.

#### M10-26 · P1 · Sweep rationale chips clip
**File:** `SessionSweepReviewSheet.tsx:155–158`; CSS `175–186`  
**Problem:** `.chip` is `height: 18px` with no wrap/ellipsis. LLM rationale is dumped into the chip (`title` only). Long text clips or blows the 18px row.  
**Plan:** Rationale as `.rowHint` (tidy already does this). Chips stay short labels. Chip height should follow content or use nowrap + ellipsis + max-width.

#### M10-27 · P1 · Tidy action uses a native `<select>` styled as a toolbar button
**File:** `SessionTidyReviewSheet.tsx:201–227`  
**Problem:** `className={styles.toolbarButton}` on `<select>`. Does not use `ui/Select`. Native select chrome will not match Quiet Precision.  
**Plan:** Use `Select` (or a compact menu). Keep the control in `aside` without looking like a primary toolbar button.

#### M10-28 · P1 · Misc tray hover-expand is pointer-primary
**File:** `MiscTray` `3043–3080`; CSS `990–1078`  
**Problem:** Expand on hover after 350ms. Keyboard focus expands, but overflow chips are `display: none` when collapsed. `+N` is `aria-hidden`. Users who cannot hover lose overflow sessions unless they tab into the tray.  
**Plan:** `+N` is a real button that expands. Overflow chips stay in tab order when expanded. Consider click-to-pin expand.

#### M10-29 · P1 · Canvas is not a keyboard surface
**File:** `SessionGraphOverlay.tsx:1387–1453`  
**Problem:** Canvas has no `tabIndex`, no arrow-pan, no zoom keys, no fit. Pan is pointer-drag only.  
**Plan:** Focusable canvas (`tabIndex={0}`) with arrow pan, +/- zoom, 0 fit. Document in a quiet hint, not a paragraph.

#### M10-30 · P1 · Filter dims cards but does not move the viewport
**File:** `SessionGraphOverlay.tsx:1613–1615`; search `1721–1728`  
**Problem:** Non-matching nodes go to `opacity: 0.35`. Matching cards can sit off-screen. No result count. Workspace nodes match title/responsibility only, not strip text.  
**Plan:** After filter, pan to the first match (or fit matches). Show a count. Align session vs workspace match rules, or say so in the placeholder.

---

### P2 — tokens, copy, leftover chrome, density, polish

#### M10-31 · P2 · Overlay CSS still describes a floating window
**File:** `SessionGraphOverlay.module.css:1–40`, `1263–1267`; `SessionGraphOverlay.tsx:190–206`  
**Problem:** `.shield` / `.card` / `.shieldResizing` remain. Live UI uses `.embeddedSurface`. `SessionGraphFrame` is a deprecated wrapper. Shield uses `pointer-events: auto` while shared `GraphOverlayFrame` uses `none` on the shield and `auto` on the card. Tests still mount the floating frame.  
**Plan:** Delete unused shield/card CSS from the Sessions module (keep shared frame for any real overlay). Update tests to the embedded surface.

#### M10-32 · P2 · Dead / duplicate CSS
**File:** Overlay CSS `251–294` `.searchInput`; `296–330` `.closeButton`; `941–947` `.nodeMeta`; `948–974` `.status` still used; duplicate placeholder/focus blocks  
**Problem:** Search moved to `.sessionDockSearch`. Overlay `.searchInput` is unused. `.closeButton` is unused (tab has no close). `.nodeMeta` unused. `.searchInput:focus` and `:focus-visible` are duplicated with conflicting border colors.  
**Plan:** Remove dead rules. One search field style. One focus recipe.

#### M10-33 · P2 · Hardcoded px / radius / type instead of tokens
**File:** Overlay CSS throughout; CenterSheet; SummaryNode  
**Problem:** Repeated `4px`/`6px`/`8px` instead of `--radius-sm/md`. `10px` type is below `--font-size-xs` (11px) on counts, edge labels, chips, times. `--space-sm` used once; most gaps are raw `4/6/8/12`. `font-weight: 550` on sheet titles is not a token (`600` is).  
**Plan:** Map radius/type/space to tokens. Raise 10px metadata to `--font-size-xs` where contrast/readability suffers. Use `--font-weight-semibold`.

#### M10-34 · P2 · `--color-accent-primary` does not exist
**File:** Overlay CSS `476–478`  
**Problem:** `.liveChipButton:focus-visible` uses `outline: 2px solid var(--color-accent-primary, var(--tech-accent))`. Rest of the module uses `--tech-shadow-focus` and `outline: none`.  
**Plan:** Same `:focus-visible` recipe as other controls.

#### M10-35 · P2 · Misc “more” pill uses 999px radius
**File:** Overlay CSS `1157–1171`  
**Problem:** `--radius-pill` is aliased to `--radius-sm` (6px). Misc overflow uses a capsule.  
**Plan:** 6px chip, same as other dock controls.

#### M10-36 · P2 · Match banner buttons are unstyled exceptions
**File:** Overlay CSS `213–240`; TSX `1957–1978`  
**Problem:** Banner is a one-off floating card. Inner buttons are descendant selectors, not `ui/Button`. Link-pick banner reuses the same class with no actions.  
**Plan:** Shared banner/toast primitive. Primary/secondary `Button` sm.

#### M10-37 · P2 · Danger button is a filled marketing red
**File:** `SessionGraphCenterSheet.module.css:251–254`; `ui/Button.module.css:68–77`  
**Problem:** Sheet danger is `#b91c1c` + `#fff`. Workbench danger is outline + `--tech-error`.  
**Plan:** Use `Button variant="danger"`. If a filled confirm is required, token `--tech-error` + `--tech-accent-foreground`.

#### M10-38 · P2 · Sheets do not use `ui/Button` / `ui/EmptyState`
**File:** tidy/sweep/workspace/history footers and empties  
**Problem:** Local `.primaryButton` / `.secondaryButton` / `.empty`. EmptyState primitive is left-aligned professional empty; Sessions empty is centered 280px muted paragraph (`1457`, CSS `981–987`).  
**Plan:** Compose `Button` + `EmptyState`. Empty canvas: what this is, why it is empty, next action (new chat), no extra paragraph.

#### M10-39 · P2 · Context menu CSS is a near-copy of Loop, parked in sheet CSS
**File:** `SessionGraphCenterSheet.module.css:519–556`  
**Problem:** Menu rules live in the sheet module. Session menu imports that file. Loop has a dedicated menu module. Visuals are close but padding differs (7px vs 6px).  
**Plan:** Extract shared graph context-menu CSS, or import Loop’s module. Keep Sessions-specific items only.

#### M10-40 · P2 · Leftover unused i18n in this surface
**File:** `en.ts` `close`, `inherited*`, `decisions`, `openQuestions`, `refs`, `promptPreview`, `folderDismiss`, `workspace.back`, `workspace.selected`, `workspace.nestInto`  
**Problem:** Dead or unused strings. `promptPreview` unused while title hover still says “Description”. History uses “Prompt history” / “Click prompt to show reply”.  
**Plan:** Either wire remaining strings or delete. Align preview label with strip kind / prompt, not a generic Description.

#### M10-41 · P2 · Verbose / instructional copy
**File:** `en.ts:1923`, `1972`, `2002`, `2006–2007`, `2085–2086`; zh counterparts  
**Problem:** Empty, sweep/tidy subtitles, and `tapToExpand` explain the UI. Quiet Precision wants minimal copy. Context menu “View full prompt history” is long for a 3-item menu.  
**Plan:** Empty: one line + action. Sheet subtitle: one short line or none if the title is enough. History: drop `tapToExpand` (chevron already signals expand). Menu: “History” / “Branch” / “Open”.

#### M10-42 · P2 · Relative time is not localized
**File:** `sessionGraphCardMeta.ts:15–29`  
**Problem:** Always `3s` / `4m` / `2h` / `5d`. Fine for EN density; zh UI still shows Latin units.  
**Plan:** i18n compact units, or keep Latin as a deliberate IDE convention and document it.

#### M10-43 · P2 · Breadcrumbs have no separators and no current-state
**File:** `SessionGraphOverlay.tsx:1358–1376`; CSS `165–190`  
**Problem:** Crumb buttons sit in a row with 4px gap, no `/`, last crumb is not marked current.  
**Plan:** Quiet separators. Last crumb `aria-current`. Optional overflow.

#### M10-44 · P2 · Workspace rail rows ignore workspace color
**File:** `WorkingSessionRail.tsx:480–498`  
**Problem:** Every workspace uses the same `Box` icon and default item chrome. Canvas nodes have `colorKey` hues. Rail and canvas identity diverge. Nested indent is inline `depth * 10`. Collapsed overlay indent is 0 (sidebar is always expanded, so OK live). Meta count has no “sessions” label.  
**Plan:** Tint workspace icon with the same token as the canvas node. Indent via CSS. Meta: `N` with accessible name.

#### M10-45 · P2 · Shared rail still carries overlay-era hover expand
**File:** `WorkingSessionRail.tsx:44–47`, `209–222`; used as sidebar  
**Problem:** 350ms hover expand, collapsed 40px rail, folder reveal timers remain in the component. Live Sessions always passes `variant="sidebar"`. Tests still assert collapsed overlay rail. Harmless but the overlay path can surprise if a host forgets `sidebar`.  
**Plan:** Keep overlay path only if a real host needs it; otherwise sidebar-only. Tests should match production variant.

#### M10-46 · P2 · Rail delete is always visible in the expanded sidebar
**File:** `graphOverlayRail.module.css:168–184`; `WorkingSessionRail.tsx:582–594`  
**Problem:** Expanded rail shows a 26px X on every graph and folder. High accidental-hit risk (see M10-13).  
**Plan:** Reveal delete on hover/focus-within, or move remove into a row context menu.

#### M10-47 · P2 · Workspace stub is two unlabeled lines
**File:** `SessionGraphOverlay.tsx:1575–1593`; CSS `192–211`  
**Problem:** Stub shows `Outside · {title}` plus link kind, dashed border. No `aria-label`. Dashed + muted fill is louder than other nodes.  
**Plan:** One title line, kind as quiet meta. `aria-label` including link kind. Align radius with session nodes.

#### M10-48 · P2 · Edge label is uppercase 10px “FORK”
**File:** Overlay CSS `370–376`; TSX `1498–1507`  
**Problem:** Fork edges are dashed (good). Label is uppercase, tracked, 10px, plus a dangling ` ·` when `forkMessageId` exists. Reads as decoration.  
**Plan:** Sentence-case muted “fork” or drop the label and keep dash. Remove the orphan middot.

#### M10-49 · P2 · Strip hover underline
**File:** Overlay CSS `534–540`  
**Problem:** Title underline on hover is a document/link cue, not IDE row hover.  
**Plan:** Row background `--tech-bg-muted` / title to primary. No underline.

#### M10-50 · P2 · Card hover grouped with icon-button hover
**File:** Overlay CSS `316–322`  
**Problem:** `.node:hover` shares the icon-button hover rule and also has its own hover block. Color shift on the whole card is noisy at this density.  
**Plan:** Split selectors. Card hover stays structural.

#### M10-51 · P2 · Node actions always visible
**File:** `SessionGraphOverlay.tsx:2611–2634`  
**Problem:** Branch + Archive sit on every card head. Combined with task mark, live chip, and title, the 34px head is crowded at 252px width.  
**Plan:** Show actions on hover/focus-within/active. Keep Needs-you visible (it is a state, not chrome).

#### M10-52 · P2 · Preview branch uses pointerdown, not click
**File:** `SessionGraphOverlay.tsx:2807–2834`  
**Problem:** Intentional workaround for remount, but keyboard activation of the Branch button may not run the pointerdown handler.  
**Plan:** Keep pointerdown for pointer, add click/keyboard path. Disable only while in flight.

#### M10-53 · P2 · Preview z-index equals context menu
**File:** Overlay CSS `793–794`; menu CSS `520`  
**Problem:** Both `z-index: 40`. Opening a menu while a preview is up can stack-fight.  
**Plan:** Preview below menu. Both below modal sheets.

#### M10-54 · P2 · Preview loading is opacity only
**File:** Overlay CSS `901–903`; TSX `2773–2776`  
**Problem:** Loading title uses `.nodePreviewBodyLoading` (`opacity: 0.72`). No status text. Skill: contextual loading, not a spinner; still needs a readable loading state.  
**Plan:** Keep the prompt title; secondary line “Loading…” via i18n. Do not dim the only headline.

#### M10-55 · P2 · History / accordion loading uses empty-state class
**File:** `SessionPromptHistorySheet.tsx:93–96`; `SessionTranscriptAccordion.tsx:114–120`  
**Problem:** Loading and empty share `.empty` / `.transcriptEmpty`. No skeleton.  
**Plan:** Distinct loading copy. Optional `Skeleton` rows. Empty stays specific (“No prompts in this session yet.” is already decent).

#### M10-56 · P2 · `linkButton` focus has no ring
**File:** CenterSheet CSS `200–214`  
**Problem:** `:focus-visible` only changes color. Coding standard requires a visible focus ring.  
**Plan:** `--tech-shadow-focus`.

#### M10-57 · P2 · Sheet close hover applies focus ring on mouse hover
**File:** CenterSheet CSS `71–77`  
**Problem:** `:hover, :focus-visible` both set `box-shadow: var(--tech-shadow-focus)`. Hover should not look focused.  
**Plan:** Hover = muted background. Ring on `:focus-visible` only.

#### M10-58 · P2 · Toolbar meta `margin-left: auto` on tidy with no leading actions
**File:** `SessionTidyReviewSheet.tsx:96–103`; CSS `110–114`  
**Problem:** Summary sits alone in the toolbar, pushed right. Sweep has select-all on the left, so auto is correct there.  
**Plan:** Tidy summary left-aligned, or drop the empty toolbar.

#### M10-59 · P2 · Inline `gridTemplateColumns` overrides
**File:** tidy `118`, sweep `117`, workspace `72`  
**Problem:** CSS row grid is `20px 1fr auto`; sheets override to `20px 1fr` inline. Architecture prefers module classes.  
**Plan:** `.rowNoAside` class.

#### M10-60 · P2 · `font-weight: 550` and mixed 600s
**File:** CenterSheet `154`, `460`  
**Problem:** Non-token weight.  
**Plan:** `--font-weight-semibold`.

#### M10-61 · P2 · Chip primitive unused; local chips reinvent it
**File:** CenterSheet `.chip`; `ui/Chip.tsx` still uses glass border  
**Problem:** Sessions chips are closer to Quiet Precision than `ui/Chip` (glass). Still, a local 10px chip with no nowrap is fragile.  
**Plan:** After Chip is tokenized, reuse it. Until then, add nowrap/ellipsis/max-width to local chips.

#### M10-62 · P2 · Search field does not reuse `TextInput`
**File:** Overlay dock search `1721–1728`; `ui/TextInput`  
**Problem:** Custom 28px search duplicated from leftover header search CSS.  
**Plan:** Compact `TextInput` or a shared overlay search class.

#### M10-63 · P2 · Pending workspace badge is not a control
**File:** `SessionGraphOverlay.tsx:1854–1868`  
**Problem:** `<span class="sessionDockIconBadge">` with aria-label, `cursor: default`. Looks like the tidy/sweep buttons.  
**Plan:** If the sheet is not auto-open (M10-11), make this a button. If it stays auto-open, drop the fake badge.

#### M10-64 · P2 · Dock toolbar can overflow without wrap/scroll
**File:** Overlay CSS `113–118`; TSX `1730–1887`  
**Problem:** Actions are `flex-shrink: 0` with `margin-left: auto`. Narrow Sessions pane: search shrinks (`min-width: 0`) but many icon+count buttons can clip.  
**Plan:** Overflow menu for secondary workspace actions. Keep filter + pending counts visible.

#### M10-65 · P2 · Misc chip accessible name is wrong
**File:** `SessionGraphOverlay.tsx:3100`  
**Problem:** `aria-label={contextMenu.viewHistory}` on every chip, ignoring the session title. Click opens history, but the name should include the title.  
**Plan:** `aria-label={`${title} — ${viewHistory}`}` or just the title, with history as the action description.

#### M10-66 · P2 · Status dots lack text alternatives on cards
**File:** `SessionGraphOverlay.tsx:2607–2608`  
**Problem:** Status is a `title` on a span wrapping an `aria-hidden` dot. Screen readers may skip `title`. Live chips replace the dot when working/needs-you. Idle/error on inactive cards can be invisible to AT.  
**Plan:** Visually hidden status text, or `aria-label` on the status span.

#### M10-67 · P2 · `taskName` sr-only is good; mark relies on `title` only
**File:** `SessionGraphOverlay.tsx:2558–2560`; CSS `765–775`  
**Problem:** Pattern is correct (sr-only name). Pointer users only get `title` on the 22px well. Acceptable; keep.  
**Plan:** No change required beyond tokenizing `--task`.

#### M10-68 · P2 · Reduced motion incomplete for preview enter
**File:** Overlay CSS `1269–1283`  
**Problem:** Preview enter animation is correctly gated. History chevron is gated. Folder/rail transitions live in shared rail CSS (gated). Working wave is gated. Good. Shield reduced-motion still exists for unused shield.  
**Plan:** Keep the gates; delete unused shield motion with M10-31.

#### M10-69 · P2 · `prefers-reduced-motion` vs Misc JS timers
**File:** `SessionGraphOverlay.tsx:3001–3012`  
**Problem:** JS already special-cases reduced motion for clip. CSS also zeros transitions. Fine.  
**Plan:** Keep; no visual change.

#### M10-70 · P2 · Light theme workspace pastels
**File:** `SessionWorkspaceSummaryNode.module.css:127–148`  
**Problem:** Same six pastels in light and dark. On `#ffffff` elevated cards, sage/sand/slate are low-contrast icon colors.  
**Plan:** Light-theme darker pair, or drop hue and use `--tech-text-secondary`.

#### M10-71 · P2 · Node vs workspace radius split
**File:** session node radius 6 (`386`); workspace 8 (`8`); stub 6; preview 8; sheet 8  
**Problem:** Two card radii on one canvas. Shared overlay card is 8px; inner graph nodes are 6px.  
**Plan:** Nodes/stubs 6px (`--radius-sm`). Floating preview/sheet 8px (`--radius-md`). Workspace nodes should follow session nodes (inner canvas objects), not overlay cards.

#### M10-72 · P2 · Workspace node hover fills muted like a list row
**File:** Summary CSS `16–19`  
**Problem:** Same full-fill hover as session nodes.  
**Plan:** Border/background step only.

#### M10-73 · P2 · Drag ghost recolors the whole title
**File:** Overlay CSS `1217–1231`  
**Problem:** Ghost text takes the task hue. Quiet Precision: ghost should stay primary text; task can stay on the icon.  
**Plan:** Icon inherits `--task`; label stays `--tech-text-primary`.

#### M10-74 · P2 · `nodePreviewBranch` hover barely changes
**File:** Overlay CSS `928–934`  
**Problem:** Hover sets background to `--tech-bg-elevated`, which is already the preview surface. Border stays strong.  
**Plan:** Hover `--tech-bg-muted`.

#### M10-75 · P2 · History “Branch from here” on every collapsed row
**File:** `SessionPromptHistorySheet.tsx:142–168`  
**Problem:** Every prompt row always shows a branch button. Dense and noisy. Accordion already expands the reply.  
**Plan:** Show branch when the row is expanded, or on hover/focus-within.

#### M10-76 · P2 · Nested accordions in tidy/sweep
**File:** `SessionTidyReviewSheet.tsx:147–231`; `SessionTranscriptAccordion.tsx`  
**Problem:** Cluster → session accordion → prompt accordion → reply. Necessary for review, but sheet min-height 280 + 640px width makes this a tall stack of chrome (chips, locate, select, chevrons).  
**Plan:** Collapse chips to one meta line. Locate as icon. Keep one expanded session.

#### M10-77 · P2 · LLM chips add noise
**File:** tidy `136–144`; sweep `145–148`; `affinity.llmConfirmed` = “LLM reviewed”  
**Problem:** Extra badge plus rationale. Quiet Precision: one quiet hint is enough.  
**Plan:** Drop the “LLM reviewed” chip when rationale is shown. Keep rationale as muted hint.

#### M10-78 · P2 · Workspace review rows are a single concatenated string
**File:** `SessionWorkspaceReviewSheet.tsx:85–87`  
**Problem:** `Create · Title` with no secondary line. Fine density; action and title should be visually distinct (action muted, title primary).  
**Plan:** Two-span row, not a middot string.

#### M10-79 · P2 · Center sheet subtitle always rendered
**File:** all sheets  
**Problem:** Header is two text rows + 14px padding. Shared overlay language prefers one compact row. Sheets can be slightly taller, but tidy/sweep subtitles are long.  
**Plan:** Shorten or drop subtitles (M10-41). Keep close 28px.

#### M10-80 · P2 · Backdrop click target is the dim layer, not a button
**File:** sheet backdrops `role="presentation"`  
**Problem:** Mouse-only dismiss. Keyboard uses Escape (when it works). Error dialog uses a real backdrop button.  
**Plan:** Match `WorkbenchErrorDialog` backdrop button with `common.close`.

#### M10-81 · P2 · `aria-modal` without inert background
**File:** sheets  
**Problem:** Canvas, rail, and dock remain tabbable behind the sheet.  
**Plan:** Trap + `inert` on the Sessions surface while open.

#### M10-82 · P2 · Context menu items have no keyboard hint / shortcut
**File:** `SessionNodeContextMenu.tsx`  
**Problem:** Not required, but Open/Branch are also on the card. Menu should still be complete for right-click users. Missing: Move to Misc, Needs you.  
**Plan:** Optional; if added, keep three primary items and put destructive last with separator.

#### M10-83 · P2 · Graph count copy vs session cards
**File:** rail `graphCount: '{count} sessions'`  
**Problem:** Fine. Nested graphs hide the count (`nested` branch). Acceptable.  
**Plan:** None unless nested graphs become common.

#### M10-84 · P2 · Folder empty copy is fine; rail empty is not designed
**File:** `folderEmpty`; rail with zero graphs  
**Problem:** Empty rail still shows create folder + new chat. Good. Canvas empty does not point at those controls.  
**Plan:** Empty canvas copy can mention New chat on the rail, or include a single action.

#### M10-85 · P2 · `headerActions` aria-label on a dock toolbar
**File:** `SessionGraphOverlay.tsx:1733`; `en.ts:1954`  
**Problem:** Label still says “Session graph actions” on the bottom dock. Accurate enough; “header” is stale in the key name only.  
**Plan:** Rename key later; copy can stay.

#### M10-86 · P2 · Tests still describe floating overlay dismiss
**File:** `SessionGraphOverlay.test.tsx:35–36`  
**Problem:** Asserts close control is absent (correct for tab). Frame tests still use shield insets.  
**Plan:** Keep the dismiss assertion. Point frame tests at `GraphOverlayFrame` if Sessions stays embedded.

#### M10-87 · P2 · `promptPreview` unused; title preview still “Description”
**File:** overlay `2477`, `2845`; `en.ts:1948–1949`  
**Problem:** Hovering a strip shows the prompt (good). Hovering the title shows Description + body. Two preview modes, one leftover label.  
**Plan:** Title preview label: session description, or drop the uppercase label and let the title stand.

#### M10-88 · P2 · Quiet mark is extra footer vocabulary
**File:** `2735–2738`; `quiet: 'Quiet'`  
**Problem:** Footer already has message count, forked, updated time. “Quiet” is a third status word. `quietTitle` explains 3+ days.  
**Plan:** Keep if sweep uses quiet as a reason; visually it can be muted text only. Do not add a badge.

#### M10-89 · P2 · Filter mismatch opacity 0.35 may fail contrast
**File:** Overlay CSS `408–410`  
**Problem:** Dimmed cards at 35% on `#181818` make titles hard to read. Search still wants unmatched cards visible.  
**Plan:** Dim to ~0.5, or mute text tokens instead of whole-card opacity.

#### M10-90 · P2 · Workspace dim 0.38 inconsistent
**File:** Summary CSS `30–32`  
**Plan:** Same dim token as session cards.

#### M10-91 · P2 · `sessionDockSearch` max-width 280 vs leftover header 220
**File:** Overlay CSS `84`, `257`  
**Plan:** One search width token after header/dock decision (M10-19/20).

#### M10-92 · P2 · Dock icon buttons 28px vs card icon 26px vs sheet close 28px
**File:** Overlay CSS `129–131`, `311–314`; CenterSheet `61–63`  
**Plan:** One compact icon size (28) for chrome; 26 is fine on dense cards if hit target stays ≥24.

#### M10-93 · P2 · Shared rail task hex (consumed by Sessions)
**File:** `graphOverlayRail.module.css:283–296`  
**Problem:** Same 14 hexes as Overlay CSS. Not in `SessionGraph/`, but Sessions rail identity depends on it.  
**Plan:** Same token migration as M10-23. Do not “fix” only the overlay file.

#### M10-94 · P2 · `ui/Chip` still glass; Sessions correctly avoided it
**File:** `ui/Chip.module.css:9`  
**Problem:** Not a Sessions bug. Noted so a “reuse Chip” pass does not regress to glass.  
**Plan:** Tokenize Chip first, then reuse.

#### M10-95 · P2 · Light theme live chips
**File:** Overlay CSS `456–463` vs `481–486`  
**Problem:** Light uses `#16a34a` / `#d97706`. Dark overrides to pastel. Tokens would handle both. Contrast of `#16a34a` on `#ffffff` is likely OK; `#d97706` on white is the weaker pair.  
**Plan:** Tokenize (M10-24) and recheck 4.5:1 on elevated/muted.

---

## What already matches Quiet Precision

- Embedded surface uses `--tech-bg-map`, hairline borders, lucide icons, i18n for almost all visible strings.
- Shared `GraphOverlayHeaderTitle` and header chrome class are wired.
- Working rail uses shared `graphOverlayRail` + sidebar variant, portaled into LeftPanel.
- Session cards are dense, titled, typed, status-bearing — closer to IDE objects than dashboard tiles.
- Fork edges are dashed; filter dim does not punish selection.
- Reduced-motion guards exist for the working wave, Misc, preview enter, and history chevron.
- Center sheets already use elevated surface, 8px radius, token text — structure is right; behavior and primitives lag.
- Context menu surface (elevated, hairline, 6px) is close to Loop.

---

## Suggested fix order (do not implement in this pass)

1. **P0 behavior:** M10-01, M10-02, M10-03, M10-04  
2. **Overlay / dialog language:** M10-08–12, M10-17, M10-19–20  
3. **Tokens:** hex inventory → `--session-task-*`, live chips, workspace colors, danger button (M10-23–25, M10-37, M10-93)  
4. **Quiet motion and density:** M10-21, M10-51, M10-75  
5. **Dead CSS / copy:** M10-31–32, M10-40–41  

Open **Workbench → Sessions** to verify after any later implementation pass.


---

# M11 — Organization / Loop Graph

# M11 — Organization / Loop Graph UI audit

**Scope:** `projectos/workbench/src/components/LoopGraph/**` including `integrations/`, recover/settle, inspectors, composers, organization level, review, palette, SaaS cards.  
**Standard:** Quiet Precision — Project OS tech tokens, Function Map restraint, no n8n/SaaS fork, minimal copy.  
**Mode:** Read-only. No files edited.

**Verdict:** Draw-phase nodes and composer chrome are close to Project OS. Recover/settle, run status, SaaS cards, category tints, and layer rainbows are a parallel visual system. Organization overview exists in code and is not on the Organization tab.

---

## Token facts used in this audit

| Token | Dark | Notes |
|---|---|---|
| `--tech-success` | `#3a9a58` | Mature, not neon |
| `--tech-warning` | `#c99214` | Mature |
| `--tech-error` | `#c94f47` | Mature |
| `--tech-accent` | `#c4c4c8` | Grey selection, not blue |
| `--tech-danger` | **undefined** | Fallbacks always paint |
| `--tech-panel` / `--tech-text` / `--tech-surface` | **undefined** | SaaS card falls back to navy fixture |
| `--color-code-bg` | `#0d0d14` | Exists; `--tech-bg-code` does not |

Function Map nodes use `--radius-sm` (6px), hairline borders, **no** shadow. Loop canvas nodes add `--tech-shadow-sm`.

---

## P0 — visual fork / token break / contrast

### M11-01 · P0 · `LoopRecoverSettlePanel.module.css:110-117, 143-168, 192-198, 217-222`
**Problem:** Known neon set is live: error `#f87171`, warning `#f59e0b`, success `#34d399`. Badges mix those hues at 40%/12%. Ghost actions fall back to `#6cb6ff`. This is the recover/settle surface called out as the fork.  
**Plan:** Map error → `--tech-error`, warning → `--tech-warning`, success → `--tech-success`. Ghost color → `--tech-text-secondary` (accent is grey, so “link blue” is wrong). Reuse `--color-error-subtle` / `--color-warning-subtle` / `--color-success-subtle` instead of per-file `color-mix`.

### M11-02 · P0 · `LoopGraphOverlay.module.css:697-742` · `LoopRunSidePanel.module.css:183-207`
**Problem:** Run-phase dots and node strokes copy the same Tailwind set: ready/running `#60a5fa`, waiting `#f59e0b`, failed `#f87171`, succeeded `#34d399`, cancelled `#94a3b8`. Overlay diamond success/fail strokes also use `#34d399` / `#f87171` (`:629-634`).  
**Plan:** One shared status map: pending muted, running `--tech-accent` or `--tech-text-primary`, waiting `--tech-warning`, fail `--tech-error`, success `--tech-success`, cancelled `--tech-text-muted`. Delete hex.

### M11-03 · P0 · `integrations/LoopSaaSNodeCard.css:1-134` · `integrations/LoopSaaSNodeCard.tsx:39-41`
**Problem:** Comment and layout are explicitly n8n-like. Radius **10px**, 36px logo well, unused `--loop-saas-logo-accent: #fff`. Fallbacks `--tech-panel #121820`, `--tech-text #e8eef7`, `--tech-surface #1a2230`, `--tech-accent #5b9fd4` are a navy SaaS palette, not Project OS `#181818` / grey accent. Status borders `#e35d6a` `#e0b44f` `#3fbf7f` `#c48bff`. Badge type `#ffb4bc` / `#9be7c0`. Global CSS, not a module.  
**Plan:** Drop the standalone “SaaS card” language on canvas. Render the same 6px `.node` as Agent/Human/Logic: 24px icon well + title + operation meta. Keep brand marks inside the icon well only. If a palette preview card remains, convert to CSS modules and real `--tech-*` tokens.

### M11-04 · P0 · `integrations/fixtures/saas-node-comparison.html:1-80, 148-155`
**Problem:** Fixture redefines `--tech-bg-canvas: #0b1017`, `--tech-accent: #5b9fd4`, IBM Plex, **24px grid**, 10px cards. Title: “n8n-like comparison fixture”. This is the acceptance picture of the fork.  
**Plan:** Rebuild the fixture on real `tokens.css`. Solid `--tech-bg-map`, 6px cards, no grid. Compare SaaS nodes against Agent/Human/Logic in Project OS chrome.

### M11-05 · P0 · `LoopGraphOverlay.module.css:170-173, 349-351` · `LoopLayerFrame.module.css:129-131, 174-176` · `LoopRunMaterialsPanel.module.css:127-128, 248-250`
**Problem:** `--tech-danger` is not in `tokens.css`. Fallbacks paint `#ef4444`, `#f87171`, `#d94848`. Context menu already uses `--tech-error`.  
**Plan:** Replace every `--tech-danger` with `--tech-error`. Remove hex fallbacks.

### M11-06 · P0 · `LoopGraphOverlay.module.css:1108-1111` · `LoopRunMaterialsPanel.module.css:223-226`
**Problem:** Primary fills use `--tech-accent` with `color: #fff`. Dark accent is `#c4c4c8` — white-on-grey fails contrast. Materials fallback `#2f6fed` is SaaS blue. Review primary correctly uses `--tech-bg-canvas` (`LoopReviewPanel.module.css:249-252`).  
**Plan:** `color: var(--tech-accent-foreground)`. No blue CTA.

### M11-07 · P0 · category pastels — overlay `832-883`, palette `207-234`, canvas preview `333-384`, review path `141-154`
**Problem:** Agent `#7dd3fc`, Human `#fdba74`, Config `#c4b5fd` (review uses `#93c5fd` / `#86efac` / `#fcd34d`). Function Map has none of these. Collapsed palette icon buttons wear full tinted pills (`LoopGraphPalette.tsx:363-368` + palette CSS). Reads as n8n category coloring.  
**Plan:** Category = muted icon + label. If identity is required, add `--loop-cat-*` tokens mixed from neutrals, never Tailwind sky/peach/lilac. Align review map to the same tokens.

### M11-08 · P0 · `LoopLayerFrame.module.css:279-325`
**Problem:** Six candy fills: `#f07178` `#e6b450` `#7fd962` `#59c2ff` `#d2a6ff` `#8b949e` at 16–20% canvas mix. Stage layers become a rainbow whiteboard.  
**Plan:** Default to dashed neutral frames like work groups (`LoopWorkGroupFrame.module.css:1-16`). If color stays, six near-grey identity washes from tokens, 6–8% mix, not poster hues.

### M11-09 · P0 · `LoopReviewPathMap.module.css:14-16, 28-30, 57-59, 96-98` · `LoopReviewPanel.module.css:16-19`
**Problem:** Review path uses `#60a5fa` parallel groups, `#fbbf24` loops/feedback/highlight, stale banner `#fbbf24`. Second neon system, different from overlay tokens.  
**Plan:** Parallel = dashed `--tech-border-strong`. Loop/feedback = `--tech-warning` at low mix. Stale = `--color-warning-subtle` + `--tech-warning` edge.

### M11-10 · P0 · `LoopNodeDutyChecklist.module.css:54-62`
**Problem:** Done/blocked checkboxes use `#34d399` / `#f87171` on every canvas node body.  
**Plan:** `--tech-success` / `--tech-error`.

### M11-11 · P0 · `LoopSaaSNodeCard.tsx:104-126`
**Problem:** Hardcoded Chinese badges regardless of locale: `仅目录` `未实现` `未配置` `等待人工` `错误` `执行中` `完成`. English UI shows Chinese chips on canvas SaaS nodes.  
**Plan:** `useI18n()` keys. Drop decorative pills where a 6px status dot or dashed border already communicates state.

### M11-12 · P0 · `LoopGraphOverlay.tsx:3648-3670` vs `3640-3647` / `3826-3860`
**Problem:** Canvas SaaS nodes render only `LoopSaaSNodeCard`. Duty checklist, incomplete mark, and run `statusDot` used by every other node are omitted. Preview still shows duty (`LoopGraphCanvasPreview.tsx:447-469`). SaaS nodes become logo tiles; other nodes stay duty objects.  
**Plan:** Same node body as Action nodes. Brand icon in `.nodeIcon`. Keep duty/status. Do not special-case card chrome.

---

## P1 — consistency, IA, i18n, layout

### M11-13 · P1 · `layout/CenterPanel.tsx:63-73` · `OrganizationLevel.tsx` (unmounted)
**Problem:** Organization tab comment says the org view “lands” later; it currently mounts `LoopGraphOverlay`. `OrganizationLevel` is only referenced by its own test. The module’s namesake surface is invisible.  
**Plan:** Mount `OrganizationLevel` as the Organization empty/overview, or delete/hide until wired. Do not leave a full org board unused.

### M11-14 · P1 · `OrganizationLevel.module.css:11-17, 20-28, 76-80, 167-171`
**Problem:** Radial accent wash (marketing). Header/body split by hairline. Focus uses `--glass-focus-ring`. Folder/row/department cards stack borders (`:127-131, 155-157, 228-232`) — box-in-box. Unused `.subtitle` (`:45-50`) while TSX dropped the subtitle.  
**Plan:** Solid `--tech-bg-side-panel`. Separate header by surface tone. `--tech-shadow-focus`. List rows without nested cards. Delete unused subtitle CSS or restore copy only if mounted.

### M11-15 · P1 · `OrganizationLevel.tsx:198-214, 61, 226-227, 269-279`
**Problem:** Every loop row repeats `openLoopHint` (“Open loop canvas”). Status is a raw label, not a quiet dot. Crown icons on supervisors/departments/work groups are decorative. Five stacked sections (loops, departments, work groups, supervisors, layers) will be dense when mounted.  
**Plan:** Remove repeated hint. Status dot + short label. Crown only when it changes an action. Collapse empty sections.

### M11-16 · P1 · `LoopSaaSNodeCard.tsx:40-41` · overlay `3098-3100, 780-782`
**Problem:** `.nodeSaas { border-radius: 10px }` vs 6px Project OS nodes. Outer node chrome + embedded inner card = double frame. Embedded `--selected` still paints inner ring (`LoopSaaSNodeCard.css:21-41`) on top of `.nodeActive`.  
**Plan:** 6px radius. One border. Selection only on the overlay node.

### M11-17 · P1 · `LoopGraphOverlay.module.css:506-522` vs Function Map `FeatureNode.module.css:7-28`
**Problem:** Loop nodes use `--tech-shadow-sm` and `--tech-border-strong`. Function Map uses hairline, no shadow.  
**Plan:** Match Function Map: no shadow, `--tech-border`, 6px radius.

### M11-18 · P1 · `LoopGraphOverlay.module.css:619-623, 170-175` (preview)
**Problem:** Diamond selection uses `filter: drop-shadow(... accent 36%)` — glow, not Quiet Precision.  
**Plan:** Stroke `--tech-accent` only. No drop-shadow.

### M11-19 · P1 · `LoopGraphOverlay.module.css:1501-1508`
**Problem:** Dialog scrim `rgba(15, 23, 42, 0.45)` is slate-navy SaaS, not `--scrim`.  
**Plan:** `background: var(--scrim)`.

### M11-20 · P1 · `LoopGraphOverlay.module.css:365-375, 718-719` · preview `49-59` · `LoopOfflineAutoSettleBar.module.css:7`
**Problem:** Provides-edges and labels hardcoded `#7dd3fc`. Auto-settle bar fallback accent `#3b82f6`.  
**Plan:** Provides = muted `--tech-text-muted` dashed stroke. Bar mix `--tech-accent-subtle` on elevated, no blue fallback.

### M11-21 · P1 · `LoopRecoverSettlePanel.tsx:109-110, 150, 211, 261-268` · i18n `en.ts:2545-2546` · `zh.ts:2511-2512, 2521-2522`
**Problem:** Loopback paragraph is long. Live badges append raw `liveStatus` (`contract_tested`). Queue/attention show machine statuses (`drained`, `failed`). ZH still says `Live` / `非 live`. Dashed note box (`LoopRecoverSettlePanel.module.css:26-35`) is extra chrome. Count chips are 999px pills (`:56-64`).  
**Plan:** One short line: “Local settle. Connectors are not live.” Map statuses through i18n. Hide machine tokens. Drop dashed callout; use muted 11px text. Counts as tabular nums, not pills.

### M11-22 · P1 · `LoopRecoverSettlePanel.tsx:146-148, 257-258`
**Problem:** Attention rows show `vendorId · capabilityId` and `eventType` as ids, not display names.  
**Plan:** Human labels; ids in `title` only.

### M11-23 · P1 · recover / run / materials / review / settle bar — missing `:focus-visible`
**Problem:** `LoopRecoverSettlePanel.module.css`, `LoopRunSidePanel.module.css`, `LoopRunMaterialsPanel.module.css`, `LoopReviewPanel.module.css`, `LoopOfflineAutoSettleBar.module.css`, `LoopConfigAssetPicker.module.css`, `LoopWiringListPopover.module.css`, `LoopSaaSNodeCard.css` have hover but no focus ring. Keyboard users lose the control.  
**Plan:** `:focus-visible { box-shadow: var(--tech-shadow-focus); outline: none; }` on every button/input.

### M11-24 · P1 · `LoopNodeInspector.tsx:208-211, 227-228, 245-247, 258-264, 274-276, 294-304, 314-415, 540`
**Problem:** Large English-only inspector: `Timeout (ms)`, `Integration`, `Operation`, `Credential ref`, `Kind`, `Logic`, `Human`, `Mode`, `Assignee / approver`, `Allowed actions…`, `Not runnable yet…`, `Specialized Agent`. Registry next-steps and `brandNote` are English (`loopIntegrationRegistry.ts:70-82, 105-106, 208-222`). Chips show raw `arch.type`, `github.create_pr`.  
**Plan:** All labels/options/hints through `ts()`. Brand notes shortened or omitted. Chips: display names, not API ids. Config inspector: stop dumping `JSON.stringify(configRef)` (`:109-111`); show name/id fields.

### M11-25 · P1 · `LoopNodeInspector.tsx:229, 466-503` · `LoopNodeInspector.module.css` (no `.wiringRow` / `.wiringLabel`)
**Problem:** Inline styles for integration chip and asset-pack pills (999px radius, ad-hoc borders). Module classes referenced but never defined.  
**Plan:** Module classes. 4px radius chips matching `.chip`. No inline design.

### M11-26 · P1 · `LoopGraphPalette.tsx:194-217, 332-335` · contracts `loop-presets.ts:196+`
**Problem:** Palette titles/descriptions are English contract strings. Collapsed rail uses `category.slice(0, 1)` → `W A A L H`. Agent and Action both `A`. Canvas empty copy says “+ button” (`en.ts:2210`) while the control is `+` on the composer dock.  
**Plan:** i18n palette items. Collapsed labels from `paletteCategory` short forms, unique. Align empty hint with the real `+`.

### M11-27 · P1 · `LoopGraphPalette.tsx:193-217`
**Problem:** Config place titles hardcoded `Model ·` `Skill ·` `Assets ·` `MCP ·`. Overlay repeats this (`LoopGraphOverlay.tsx:5083-5097`).  
**Plan:** i18n templates.

### M11-28 · P1 · `LoopGraphOverlay.module.css:1609-1624`
**Problem:** Run dock is `min(48vh, 480px)` and stacks materials + HITL + `LoopRunSidePanel` + `LoopRecoverSettlePanel` (`Overlay.tsx:4364-4625`). Parent `overflow: hidden`; only materials scroll. Recover/run content is clipped.  
**Plan:** One run inspector column with a single scroller, or tab Materials / Instance / Recover. Do not stack three full panels in 48vh.

### M11-29 · P1 · `LoopRunSidePanel.tsx:69-71, 106, 165` · `LoopRunSidePanel.module.css:144-153`
**Problem:** `round {n}` is English. Status/freshness/kind print raw enums. Link style is underlined `--tech-accent` with `#6cb6ff` fallback. `--tech-bg-code` missing; falls back to `rgba(0,0,0,0.2)`.  
**Plan:** i18n status. `var(--color-code-bg)`. Links as quiet 11px buttons, no underline-as-SaaS.

### M11-30 · P1 · `LoopRunMaterialsPanel.tsx:126-131, 313, 341, 479, 535, 861, 950-979`
**Problem:** Hardcoded English errors and hints (`Task text`, `CSV loaded…`, `XLSX/PDF ingest requires…`, `URL ingest failed`). Remove control is `×`, not Lucide `X`.  
**Plan:** i18n. Lucide `X` + `aria-label`. Sticky action bar: solid `--tech-bg-side-panel`, no gradient (`module.css:192-206`).

### M11-31 · P1 · `LoopRunMaterialsPanel.module.css:63, 123-124`
**Problem:** `--tech-bg-input` missing (`#111` fallback). Warning fallback `#c9a227` / `#c9852c` ≠ `--tech-warning`.  
**Plan:** `--tech-bg-muted` or `--tech-bg-elevated`. `--tech-warning` only.

### M11-32 · P1 · `LoopGoalComposer.module.css:484-489, 330-337`
**Problem:** Composer radius **12px** vs 6–8px workbench. Warning fallback `#c9a227`. Bookmark attention uses accent color as a badge substitute (`:190-193`).  
**Plan:** `--radius-md` (8px) if it must float; otherwise 6px. `--tech-warning`. Attention via a 6px dot, not recoloring the tab.

### M11-33 · P1 · `LoopGraphOverlay.tsx:4253-4261`
**Problem:** Compile uses `Sparkles` — generic “AI” ornament.  
**Plan:** Lucide `Play`/`Check`/`GitBranch` or text “Compile”. No sparkle.

### M11-34 · P1 · `LoopReviewPathMap.tsx:149` · `LoopReviewPanel.tsx:324, 351-358`
**Problem:** Path nodes show `visual.shortLabel` (“Planner”, “Slack”), not the node goal. Neighbors dump raw ids (`← node_…`). Cycle gate labels are machine strings (`triggerWhen · max · onContinuousFailure`).  
**Plan:** Show node title/goal. Neighbor titles. i18n gate sentence.

### M11-35 · P1 · `LoopReviewPathMap.module.css:163-193`
**Problem:** Staggered `reviewNodeIn` on first five nodes is decorative motion.  
**Plan:** No entrance animation, or one 120ms fade, reduced-motion safe (already gated; still unnecessary).

### M11-36 · P1 · `LoopGraphOverlay.module.css:452-483`
**Problem:** Decision chips are 999px pills, weight 650, extra shadow. SaaS chip language.  
**Plan:** 4px radius, 500 weight, hairline, no pill.

### M11-37 · P1 · `LoopOfflineAutoSettleBar.tsx:48` · materials `×` · recover ghost links
**Problem:** Dismiss/remove use `×` character. Inconsistent with Lucide-only icon rule.  
**Plan:** `X` 14px + aria-label.

### M11-38 · P1 · `LoopGraphCanvasPreview.module.css` (no `.catWorkgroup`) · preview vs overlay
**Problem:** Preview omits workgroup category chrome and never uses `LoopSaaSNodeCard` (icons only). Marketplace preview ≠ Organization canvas.  
**Plan:** One node renderer. Same radius, icon well, duty body.

### M11-39 · P1 · `OrganizationLevel.tsx` vs rail
**Problem:** Even unmounted, org board duplicates rail folders/loops and then re-lists departments, groups, supervisors, layers as card stacks — dashboard, not IDE.  
**Plan:** If mounted: compact tree, one row type, no department cards.

### M11-40 · P1 · `LoopNodeInspector.module.css:1-10`
**Problem:** `.inspector` is a 260px left-border sidebar, but overlay never mounts it; duty card embeds it. Dead chrome + 14px gaps read as a settings form.  
**Plan:** Duty card is the only inspector. Tighten to 8px gaps, 11px labels, no unused sidebar width.

### M11-41 · P1 · `LoopGraphOverlay.module.css:209-215`
**Problem:** `.node:hover` fills `--tech-bg-muted` on every node, including SaaS. Hover becomes a grey flash; selection is border. Noisy.  
**Plan:** Hover = border `--tech-border-strong` only, like Function Map.

### M11-42 · P1 · overlay header `LoopGraphOverlay.tsx:1622-1681`
**Problem:** Draw chrome: phase tabs + wiring-view tabs + title input in one row. Two tablists compete. Title max-width 140px (`overlay CSS:82`).  
**Plan:** Phases as quiet text tabs. Wiring view as a compact menu. Title grows.

### M11-43 · P1 · `integrations/icons/feishu.svg` · `lark.svg`
**Problem:** Typographic tiles with `#3370FF` / `#00D6B9` brand fills. At 16–22px they shout vs Lucide line icons.  
**Plan:** Monochrome marks on `--tech-bg-muted` wells; brand color only if legally required for identification, then 14px max.

### M11-44 · P1 · `LoopSaaSNodeCard.css` global names
**Problem:** Unscoped `.loopSaaSNodeCard*` can leak. Architecture rule is CSS modules.  
**Plan:** `LoopSaaSNodeCard.module.css` or delete if canvas uses `.node`.

---

## P2 — polish, leftover, a11y nits

### M11-45 · P2 · recover `LoopRecoverSettlePanel.module.css:1-8, 17-23`
Uppercase 11px headings + hairline `border-top`. Prefer sentence case 11px and surface tone.

### M11-46 · P2 · recover `:171-189`
`.action` has hover, no focus-visible (also covered by M11-23; keep when fixing recover).

### M11-47 · P2 · `LoopRecoverSettlePanel.tsx:99-107`
Refresh is a ghost text control, easy to miss vs drain/settle. Use the same 4px `.action` as drain.

### M11-48 · P2 · `LoopOfflineAutoSettleBar.module.css:1-8`
Bar is a boxed strip (`border-bottom` + tint). Prefer a quiet status line on chrome, no accent wash.

### M11-49 · P2 · `LoopGoalComposer.module.css:23-39, 41-45`
Prompt pull handle is a full-width bar with grip. Fine functionally; keep copy to the draft peek only — already mostly true.

### M11-50 · P2 · `LoopGoalComposer.module.css:397-408`
`.chip` / `.actionButton` lack `:focus-visible` (not in the focus list).

### M11-51 · P2 · `LoopGoalComposer.module.css:203-220`
Sheet cards use `border` + `--tech-shadow-lg`. Floating surfaces should be opaque + `--tech-float-shadow`, no extra border (tech rule 3).

### M11-52 · P2 · `LoopNodeDutyCard.module.css:1-16`
Duty card is correct elevated chrome. Header hairline is acceptable as a real separator.

### M11-53 · P2 · `LoopNodeDutyChecklist.module.css:80-91`
Italic hint at 0.78 opacity. Drop italic; use `--tech-text-muted`.

### M11-54 · P2 · `LoopNodeDutyEditor.module.css:93-100`
Index column 10px. Keep; ensure contrast ≥ 4.5:1 (`--tech-text-muted` may be low on muted fields).

### M11-55 · P2 · `LoopAuthoringBanner.module.css:1-10`
Banner is a boxed muted card. OK. Active kind uses accent text — consistent enough.

### M11-56 · P2 · `LoopConfigAssetPicker.module.css:25-31, 147-155`
Close and marketplace buttons: no focus-visible. Close is text, not icon button.

### M11-57 · P2 · `LoopWiringListPopover.module.css:32-49`
Icon close: hover only.

### M11-58 · P2 · `LoopGraphContextMenu.module.css`
Best-in-module: `--tech-error` for danger, focus-visible present. Keep as the pattern for layer/work-group menus.

### M11-59 · P2 · `LoopLayerFrame.module.css:139-151`
Menu `z-index: 10050` is a stacking escape hatch. Document or use the same portal z as context menu (`40` is too low — inconsistency).

### M11-60 · P2 · `LoopWorkGroupFrame.module.css:92-94`
`--tech-text-tertiary` undefined; falls back to secondary. Delete the alias.

### M11-61 · P2 · `LoopWorkGroupFrame.module.css:185-196`
Work-group menu is not portaled; can clip. Layer menu already portals. Align.

### M11-62 · P2 · overlay `:897-911` workGroupPanel
Floating panel is fine. 10px uppercase labels (`:925-930`) — sentence case.

### M11-63 · P2 · overlay `:814-820, 800-811, 1393-1415`
`incompleteMark`, `saasBlockedBadge`, community/disabled badges: uppercase 9–10px pills. Sentence case, no tracking.

### M11-64 · P2 · overlay `:1101-1116`
Config count badge 7px radius + white text (M11-06). 4px radius, accent-foreground.

### M11-65 · P2 · overlay `:1286-1304`
Supervisor badge uses warning wash. Crown + 9px uppercase. Keep crown; drop uppercase; warning only if attention is required.

### M11-66 · P2 · `LoopGraphCanvasPreview.module.css:8-9`
Preview canvas has its own border+radius inside marketplace. Nested frame. Prefer no extra chrome if parent already frames.

### M11-67 · P2 · `LoopReviewPanel.module.css:72-84, 248-253`
Chips 10px. Primary HITL is filled accent (good). Other review buttons lack focus-visible.

### M11-68 · P2 · `LoopGraphPalette.module.css:83-88`
Collapsed category letter at **9px / 700**. Below readable UI; use 10–11px unique abbreviations.

### M11-69 · P2 · `LoopGraphPalette.module.css:276-282`
Agent picker popover inside the 52–240px rail will clip. Portal like `LoopConfigAssetPicker`.

### M11-70 · P2 · `LoopIntegrationIcon.tsx:29-40`
Letter fallback uses inline styles. Move to a class.

### M11-71 · P2 · `LoopRunSidePanel.module.css:1-10` · recover panel
Both use `border-top` seams inside the run dock — stacked hairlines. One scroller, no inner rules.

### M11-72 · P2 · `loopNodeVisuals.ts:234` · registry `displayName: '飞书 Feishu'`
Mixed-script display names on English UI. Locale-specific display names.

---

## What already meets Quiet Precision

- Canvas fill is solid `--tech-bg-map`, no grid (`LoopGraphOverlay.module.css:277-285`).
- Default nodes are 6px, elevated, hairline (radius OK; shadow is the gap).
- Diamonds for Condition / Approval are a Project OS shape, not n8n rectangles.
- Composer dock uses `--tech-float-surface` / `--tech-float-shadow` (`LoopGoalComposer.module.css:477-489`).
- Context menu danger uses `--tech-error`.
- Review primary button uses `--tech-accent-foreground` equivalent (`--tech-bg-canvas`).
- Work-group frames are dashed neutrals, not rainbow.
- Palette expanded item buttons already reset category tints to elevated chrome (`LoopGraphPalette.module.css:251-260`) — collapsed rail does not.
- Most duty/composer/palette/org strings go through i18n.

---

## Recommended fix order

1. **Token sweep (P0):** `--tech-error|warning|success|accent-foreground|scrim|color-code-bg`. Delete `#f87171 #f59e0b #34d399 #60a5fa #7dd3fc #fbbf24 #3b82f6`. Define nothing new unless category identity truly needs muted tokens.
2. **SaaS nodes:** same `.node` as Action; i18n badges; 6px; no navy fixture palette.
3. **Run/recover dock:** one scroller; i18n statuses; no neon dots.
4. **Palette/inspector copy:** i18n + unique collapsed labels.
5. **Organization:** mount `OrganizationLevel` or stop shipping a dead org board; if mounted, list not cards.
6. **Focus rings** on recover/run/review/materials/SaaS/popovers.
7. **Layer colors** back to neutral frames.

No implementation in this pass.


---

# M12 — Diagram Graph / Wireframe

# M12 — Diagram Graph & Wireframe Pack UI/UX Audit

**Standard:** Quiet Precision / tech theme — `--tech-*` tokens, shared `GraphOverlayFrame` + `graphOverlayHeader` + `graphOverlayRail`, hairline chrome, floating composer elevation.  
**Scope:** `components/DiagramGraph/**`, `components/WireframePack/**`  
**Constraint:** read-only. Preview HTML inside iframes may use its own palette; **workbench chrome around those previews must match**.  
**Host:** Wireframe Pack is no longer a parallel overlay. `WireframePackOverlay.tsx` is a no-op; the live surface is Diagram Graph `surfaceMode === 'wireframe'` hosting `WireframePackWorkspace`.

---

## 0. What already matches Quiet Precision

| Surface | Evidence |
|---|---|
| Overlay shell | `DiagramGraphOverlay.tsx` 183–187 uses `GraphOverlayFrame` |
| Header row | `DiagramGraphOverlay.tsx` 193–196 uses shared `graphOverlayHeader.module.css` |
| Diagram left rail | `DiagramGraphRail.tsx` 32 imports shared `graphOverlayRail.module.css` |
| Composer float | `DiagramGoalComposer.module.css` 187–190: `--tech-float-surface` + `--tech-float-shadow`, no top border |
| Most chrome colors | Overlay / source / notebook / composer modules are largely token-driven |

The breaks below are where chrome around diagrams/wireframes diverges from that system.

---

## 1. Findings

### M12-01 · P0 · Sample toolbar ships in production overlay chrome

**File:** `DiagramGraphOverlay.tsx:260`  
**Also:** `sample/DiagramGraphSampleToolbar.tsx:16–61`; `sample/DiagramGraphSampleToolbar.module.css:1–8`  
**Problem:** The workbench chrome launcher is DEV-gated (`WorkbenchChromeActions.tsx:45`), but the overlay **always** mounts `DiagramGraphSampleToolbar` in the shared header trailing cluster. Comments in the sample module say “Delete with `sample/` before shipping.” The toolbar itself has no `import.meta.env.DEV` guard. Production header therefore shows a Flask “Sample” control, a dashed “Sample · delete before ship” badge, and seven scenario tabs (`max-width: min(720px, 78vw)`, `flex-wrap: nowrap`). That collides with the shared header rule (single compact row; interactive controls only on left / far-right outside the StageRail band).  
**Plan:** Gate the import and render behind `import.meta.env.DEV` (same as the launcher). Keep sample CSS out of production bundles. If sample stays for internal builds, cap trailing width and allow the shared title slot to scroll instead of stretching the header.

---

### M12-02 · P0 · Fallback banner paints sample-gold `#d3a76a` into workbench chrome

**File:** `DiagramStagePager.module.css:75, 85–86`  
**Also:** `DiagramFallbackMockBanner.tsx:8–16`; sample diagram HTML uses the same gold (`sample/sampleDiagramFixtures.ts`)  
**Problem:** User instruction: preview HTML may differ; **chrome around it must match**. The fallback pill is workbench chrome sitting on the stage:

```75:86:projectos/workbench/src/components/DiagramGraph/DiagramStagePager.module.css
  border: 1px solid var(--tech-accent, #d3a76a);
  ...
  color: var(--tech-bg-canvas, #181818);
  background: var(--tech-accent, #d3a76a);
```

`--tech-accent` **does** resolve today (`tokens.css` dark `#c4c4c8`, light `#111113`), so the live paint is grey/near-black, not gold. The fallbacks are still a token-law violation, and `#d3a76a` is the **sample diagram paper accent**, not workbench selection. If tokens fail to load, the banner becomes a gold “AI poster” badge — exactly the language Quiet Precision rejects. Filled `--tech-accent` badge + accent border is also louder than a warning notice should be.  
**Plan:** Drop hex fallbacks. Style the banner as semantic warning chrome: `--color-warning-subtle` / `--color-warning-border` / `--tech-warning`, or a muted elevated pill with `--tech-border-strong`. Keep the copy unmistakable (`fallbackMockBadge` / `fallbackMockNotice`). Do not reuse sample-HTML gold in any overlay, pager, or banner.

---

### M12-03 · P0 · Diagram composer has no visible focus ring

**File:** `DiagramGoalComposer.module.css:178–222, 187–190`  
**Compare:** `ChatPanel/composer/PromptComposer.module.css:24–26` (`.inputComposer:focus-within { box-shadow: var(--tech-float-shadow-focus); }`)  
**Problem:** The floating prompt is the primary authoring control. Textarea `:focus` / `:focus-visible` sets `outline: none; box-shadow: none`. The parent `.inputComposer` never upgrades to `--tech-float-shadow-focus`. Keyboard users get a floating dock with no focus indication, against tech-theme rule: `:focus-visible` → `--tech-shadow-focus` on interactive elements.  
**Plan:** Mirror PromptComposer: keep rest shadow `--tech-float-shadow`; on `:focus-within`, use `--tech-float-shadow-focus`. Leave the textarea itself borderless.

---

### M12-04 · P1 · Stage pager hardcodes iframe paper `#181818`

**File:** `DiagramStagePager.module.css:39`  
**Problem:** Diagram preview iframes are workbench-owned stage chrome (letterbox behind `srcDoc`). Hardcoded `#181818` ignores light theme (`--tech-bg-canvas` becomes `#f7f7f8`). Architecture rule: CSS modules must use tokens, never hex.  
**Plan:** `background: var(--tech-bg-canvas)`. If diagram HTML is always dark-paper, introduce a dedicated `--diagram-preview-well` token rather than a raw hex in the pager.

---

### M12-05 · P1 · Wireframe iframe letterbox hardcodes `#f4f4f5`

**File:** `WireframePackWorkspace.module.css:386`  
**Dead twin:** `WireframePackOverlay.module.css:183`  
**Problem:** Same chrome-vs-preview split. Preview HTML may be light paper (`sample/diagramSampleHtml.ts:58, 92`). The iframe **element** is workbench chrome. `#f4f4f5` is a light-theme base color painted into a dark canvas, so empty/loading iframe wells flash a bright sheet inside a `#181818` overlay. Token law forbids the hex either way.  
**Plan:** Letterbox with `var(--tech-bg-canvas)` (or a documented preview-well token). Let the HTML document own its paper color. Apply the same fix if the orphan overlay CSS is kept.

---

### M12-06 · P1 · Wireframe errors use undefined `--tech-danger` and Tailwind `#f87171`

**File:** `WireframePackWorkspace.module.css:416–419`  
**Dead twin:** `WireframePackOverlay.module.css:212`  
**Problem:** `--tech-danger` is not in `tokens.css`. Live color is `#f87171` (Tailwind red-400), not `--tech-error` (`#c94f47`). Error banner is chrome, so it must follow semantic tokens.  
**Plan:** `color: var(--tech-error)`; background `var(--color-error-subtle)`; optional border `var(--color-error-border)`. No hex fallback.

---

### M12-07 · P1 · Diagram ref card errors use undefined `--tech-danger` / `--color-danger`

**File:** `DiagramRefCard.module.css:50, 89, 101`  
**Problem:** Same missing tokens. Fallback is `currentColor`, so failed-state color is accidental and theme-unstable. Viewing-state rules also add unnecessary `--tech-accent` fallbacks (`:20–26`).  
**Plan:** Use `--tech-error` / `--color-error`. Keep viewing accent as `--tech-accent` with no hex/secondary fallback chain.

---

### M12-08 · P1 · Surface toggle uses filled primary Buttons instead of overlay stepper chrome

**File:** `DiagramGraphOverlay.tsx:209–230`  
**Compare:** Loop Graph quiet stepper — `LoopGraphOverlay.module.css:85–104` (transparent, 4px radius, muted active fill)  
**Also:** `Button.module.css:35–38` primary = filled `--tech-accent`  
**Problem:** Shared overlay headers keep mode switches quiet. Diagram / Wireframe currently renders a filled primary pill for the active surface, plus a ghost sibling. That is the loudest control in the header and duplicates the surface chip already shown in the title (`DiagramGraphOverlay.tsx:236–239`).  
**Plan:** Replace with a `role="tablist"` stepper matching Loop Graph (ghost/muted active). Drop the redundant surface `statusChip`. Keep Diagram/Wireframe labels from i18n.

---

### M12-09 · P1 · Header title cluster is chip-heavy and duplicates mode state

**File:** `DiagramGraphOverlay.tsx:232–257`; chips styled in `DiagramGraphOverlay.module.css:24–34`  
**Problem:** Title slot can stack: icon + “Diagram Graph” + status + surface + feature badge + partial-freeze + split. Shared header rule is one compact row; long text may scroll, but this many chips turns identity into a badge strip. Surface is already a leading control. Status chips use 4px radius and `--tech-bg-muted` (acceptable) but density fights Quiet Precision.  
**Plan:** Title = icon + name + one status. Move feature/freeze/split into the wireframe stage or notebook. Keep chips only for exceptional state.

---

### M12-10 · P1 · Sample toolbar width blows the shared 36px header

**File:** `sample/DiagramGraphSampleToolbar.module.css:1–8, 42–54`  
**Also:** `DiagramGraphSampleToolbar.tsx:43–57` mounts nested `TabBar` with 7 scenarios  
**Problem:** Trailing cluster also holds Close. `max-width: min(720px, 78vw)` + nowrap + `TabBar` `sm` (padding `6px 12px`) will overflow or shove the title under StageRail. Header spec: never grow to a second row.  
**Plan:** DEV-only compact scenario menu (one chip + popover), not a 7-tab bar in overlay chrome. If tabs stay, wrap is still forbidden; collapse to a dropdown.

---

### M12-11 · P1 · Wireframe rails do not use shared overlay rail chrome

**File:** `WireframePackWorkspace.tsx:134–281, 367–520`; `WireframePackWorkspace.module.css:80–136, 103–127`  
**Compare:** Diagram left rail uses `graphOverlayRail` (`DiagramGraphRail.tsx:32`); shared slot z-index 14 (`graphOverlayRail.module.css:6–17`); diagram notebook is a 40→280 reveal (`DiagramNotebookRail.module.css:1–38`)  
**Problem:** Switching Diagram ↔ Wireframe inside the same `GraphOverlayFrame` swaps two rail languages:

| | Diagram | Wireframe |
|---|---|---|
| Left | Shared Stage Manager rail, type-colored 32px tiles, hover expand 220px | Custom 40px strip, Layers + activity dot, expand 220px tree list |
| Right | Notebook 40→280, pin not persisted | Notebook 40→260, pin persisted in `localStorage` |
| Seam | Shared rail uses `--tech-edge` | Wireframe uses `--tech-border` |
| Timing | Left rail 350/180 (`DiagramGraphRail.tsx:34–35`) | `useRevealRail` 220/280 |

Quiet Precision and “overlay chrome shared” require the same 40px Stage Manager geometry, pin affordance, and expand motion.  
**Plan:** Host pack/screen navigation in `graphOverlayRail` (or a documented wireframe adapter of that CSS). Align right notebook to `DiagramNotebookRail` width, pin persistence, and `--tech-edge`. Unify hover delays.

---

### M12-12 · P1 · Diagram notebook / source / sample strips add extra hairline stacks

**File:** `DiagramNotebookRail.module.css:28`; `DiagramSourceBar.module.css:10–11`; `sample/DiagramSampleLinkBar.module.css:9–10`; overlay header already has `border-bottom`  
**Problem:** Tech theme: separate regions by surface tone; seams use `--tech-edge` (transparent in dark). Diagram mode stacks: header hairline → optional sample link bar (dashed `--tech-border-strong`) → source bar (`--tech-bg-muted` + hairline) → stage. That is three boxed rows before the figure. Sample link bar dashed border is debug chrome leaking into the overlay.  
**Plan:** Source strip: tone shift only (`--tech-bg-muted` or chrome), seam `--tech-edge`. Sample link bar: DEV-only, same quiet strip as source, no dashed “draft” border. Notebook left edge: `--tech-edge`.

---

### M12-13 · P1 · Bookmark tabs can collide with rails and StageRail z-order

**File:** `DiagramGoalComposer.module.css:32–47` (tabs `z-index: 6`, `left: 12px`, `bottom: 100%`)  
**Also:** wireframe mode adds Gaps + Actions tabs (`DiagramGoalComposer.tsx:178–214`)  
**Problem:** Shared rail comment (`graphOverlayRail.module.css:11–16`) already notes composer bookmark tabs painting over the Stage Manager rail unless the rail is z-14. Wireframe rails use `z-index: 2` (`WireframePackWorkspace.module.css:86`). Expanded pack rail vs wrapping bookmark tabs is a stacking fight. Four wireframe tabs also consume the stage L-notch the composer CSS is trying to preserve.  
**Plan:** In wireframe mode, give pack/notebook rails the same z-index contract as `graphOverlayRail`. Cap tab wrap; consider grouping Gaps/Actions. Keep tabs left-aligned and below rail paint.

---

### M12-14 · P1 · Composer float is close to PromptComposer but not identical

**File:** `DiagramGoalComposer.module.css:168–190`  
**Compare:** `PromptComposer.module.css:7–26`  
**Problem:** Shared composer language is radius `--radius-lg` (12px), focus-within float shadow, remapped `--color-bg-muted` as well as `--tech-bg-muted`. Diagram composer hardcodes `border-radius: 12px`, remaps only `--tech-bg-muted`, skips focus-within, and skips the 150ms shadow transition. Bookmark tabs use raw `160ms` instead of `--duration-fast`.  
**Plan:** Tokenize radius to `--radius-lg`. Copy PromptComposer focus-within + transition. Remap `--color-bg-muted` for Chip/Button children. Motion tokens only.

---

### M12-15 · P1 · Type-hint menu is mouse-only and uses a text glyph, not lucide

**File:** `DiagramGoalComposer.tsx:339–373` (`▾`); outside-click only (`:89–97`)  
**Problem:** Architecture: lucide-react only. Listbox has no arrow-key / Escape / typeahead. Chip primitive still uses deprecated `--glass-border` (`ui/Chip.module.css:8–9`) — composer inherits that.  
**Plan:** `ChevronDown` 12–14px. Keyboard: Escape closes, arrows move options, Enter selects. Point Chip at `--tech-border` in the primitive (shared, but this module is a consumer).

---

### M12-16 · P1 · Escape closes the overlay even when the regenerate modal is open

**File:** `DiagramGraphOverlay.tsx:142–155` vs modal `385–430`  
**Problem:** Overlay Escape handler only special-cases folder rename. With `regenerateConfirm` open, Escape dismisses the entire Diagram Graph instead of the dialog. Modal has `aria-modal="true"` but no focus trap, no initial focus, no scrim click, no Escape-to-cancel. Modal uses `--tech-shadow-md`; overlay frames use `--tech-shadow-lg`. Scrim is `color-mix(..., canvas 72%)` rather than `--scrim`.  
**Plan:** If modal open, Escape → `cancelRegenerateConfirm`. Trap focus, focus the primary/cancel control, click scrim to cancel. Use `--scrim` + `--tech-shadow-lg`. Three actions (Cancel / Discard / Keep) should have a clear primary.

---

### M12-17 · P1 · Diagram folder rail is not keyboard-operable

**File:** `DiagramGraphRail.tsx:361–368` folder header button has **no** `onClick`  
**Also:** children reveal via hover timers (`FOLDER_REVEAL_MS = 40`, collapse 90)  
**Problem:** `aria-expanded` is set, but Enter/Space does nothing. Folder contents appear only on pointer hover after the rail expands. Keyboard and screen-reader users cannot open folders. Delete is hover-only on collapsed 32px tiles (`graphOverlayRail.module.css:161–166`).  
**Plan:** Folder button click/Enter toggles reveal (and expand rail). Persist expanded folders while focused. Keep hover as an accelerator, not the only path.

---

### M12-18 · P1 · Stage loading/error cover the figure with no recovery

**File:** `DiagramStagePager.tsx:947, 1025–1028`; `DiagramStagePager.module.css:185–203`  
**Problem:** Empty copy is decent (`chat.diagramGraph.empty`). Loading is a full-stage “Drawing diagram…” with no progress. Error dumps the raw `error` string in the same centered well, color `--tech-text-primary` (error CSS `:201–203`), no retry, no distinction from empty. Skill: errors should say what happened and what to do next; loading should stay contextual. Zoom/pager hide while busy, so the stage goes blank-chrome.  
**Plan:** Keep last diagram visible under a quiet stage banner. Error: mapped i18n message + Retry / Open composer. Use `--tech-error` for error text, not primary.

---

### M12-19 · P1 · Wireframe empty/loading states are one-liners; raw error text

**File:** `WireframePackWorkspace.tsx:284–288, 317–318`; empty CSS `402–411`  
**Problem:** `emptyInDiagram` is better than “No data”, but loading is centered “Generating wireframe pack…” with no stage structure. Error banner (`errorBanner`) prints the store string with the wrong red (M12-06) and no action. Pack intro (`introCard`) uses `font-weight: 650` and `letter-spacing: -0.02em` (`Workspace.module.css:440–443`) — display-card language vs overlay 12px/600 titles.  
**Plan:** Empty: what this surface is, why empty, Generate in composer. Loading: keep rails, show a stage status chip. Error: i18n + retry. Intro: overlay type scale (`--font-size-md` / 600), no 650.

---

### M12-20 · P1 · Wireframe notebook uses cards-in-rails and unlocalized enums

**File:** `WireframePackWorkspace.tsx:250–253, 269, 305–311, 434–461`; CSS `537–546`  
**Problem:** Rail meta prints raw `pack.status`, `screen.role`, `fidelity`. Notebook lists wrap every flow/region/gap in bordered elevated cards (`gap: 6px`, 4px radius) — generic dashboard chips inside a 260px rail. Flow section uses a static `h3`; regions/non-goals are collapsible — inconsistent IA.  
**Plan:** i18n status/role/fidelity. Flatten lists to row separators (`--tech-border-subtle`). One disclosure pattern for all notebook sections.

---

### M12-21 · P1 · Expanding a non-current pack does not expand it

**File:** `WireframePackWorkspace.tsx:229–236`  
**Problem:** Chevron on a pack that is not `packCurrent` only `selectPack`. User must click again to see screens. Pack row click on current pack jumps to pack-level cover. Discoverability is weak; collapsed strip uses Layers as the pin control (`:149–164`) while expanded header uses Pin/PinOff — two metaphors for the same pin state.  
**Plan:** First chevron click selects **and** expands. Collapsed strip: Pin icon like the notebook, Layers as identity if needed. Screen rows: keyboard listbox or tree.

---

### M12-22 · P1 · `window.prompt` for intentional gaps

**File:** `WireframeComposerSheets.tsx:117–122`  
**Problem:** Native prompt breaks overlay chrome, ignores theme, and is easy to miss. Quiet Precision requires in-product dialogs.  
**Plan:** Inline note field or the same regenerate-style modal. i18n already has `intentionalPrompt`.

---

### M12-23 · P1 · Actions sheet is cramped and not a quiet toolbar

**File:** `DiagramGoalComposer.module.css:118–121` (`sheetPanelCompact` max-height 96px, `overflow: visible`); `WireframeComposerSheets.tsx:245–398`; `WireframeComposerSheets.module.css:93–151`  
**Problem:** Implement/freeze/scan/bind/delete live in a 96px bookmark sheet. Toolbar wraps; freeze split-button + menus; segment control uses inset accent underline (`segmentBtnActive`). Sheet compact overflow visible can paint menus over the stage unpredictably.  
**Plan:** Give Actions a taller sheet (`sheetPanel` / `sheetPanelTall`). Segment active state: muted fill only, no accent underline. Menus: portal or z-index above composer, still inside overlay card.

---

### M12-24 · P1 · Split-check preview editor has no focus style

**File:** `WireframePackWorkspace.module.css:389–400`; used at `WireframePackWorkspace.tsx:353–359`  
**Problem:** When split mode has empty `previewHtml`, a borderless textarea fills the pane with no `:focus-visible` ring. Hardcoded `font-size: 12px` instead of `--font-size-sm`.  
**Plan:** Focus ring `--tech-shadow-focus`. Font token. Consider a quiet empty state + paste affordance instead of a naked editor.

---

### M12-25 · P1 · Fallback banner is non-interactive and can collide with pager/zoom

**File:** `DiagramStagePager.module.css:62–78`; pager `:98–111`; zoom `:122–135`  
**Problem:** Banner is `pointer-events: none`, `top: 12px`, centered, `max-width: min(520px, calc(100% - 160px))`. Pager sits top-left, zoom top-right, same 12px band. On a narrow stage the three chrome pills overlap. Notice cannot be dismissed; it also cannot be focused.  
**Plan:** Reserve a 36px stage chrome row, or dock the banner below pager/zoom. If it stays overlay, raise z-index above pager (banner is z-5, pager/zoom z-4 — banner already wins paint, but hit targets still collide visually). Optional dismiss for the session.

---

### M12-26 · P2 · Stage pager uses hardcoded 11px and undefined `--tech-text-tertiary`

**File:** `DiagramStagePager.module.css:82, 93, 117, 148, 207`  
**Problem:** `--font-size-xs` is 11px — use the token. `--tech-text-tertiary` does not exist; placeholder falls through to secondary. Zoom buttons have focus rings; pager prev/next reuse `.zoomBtn` (OK) but readout is a non-button `span` (`DiagramStagePager.tsx:967–969`) with no live region.  
**Plan:** Tokenize type. Drop tertiary fallback. `aria-live="polite"` on pager readout.

---

### M12-27 · P2 · Diagram notebook pin is session-only; wireframe pin is persisted

**File:** `DiagramNotebookRail.tsx:38` vs `useRevealRail.ts:6–21, 72–77`  
**Problem:** Same overlay, two pin memories. Diagram notes forget pin on remount; wireframe remembers.  
**Plan:** One pin helper (the existing hook) for both notebooks, with distinct storage keys.

---

### M12-28 · P2 · Notebook rail has no `prefers-reduced-motion` guard

**File:** `DiagramNotebookRail.module.css:30–33` (width/shadow transition)  
**Compare:** wireframe rails do guard (`WireframePackWorkspace.module.css:237–241`); composer chevron does; pager iframe does  
**Plan:** Disable notebook width/shadow transitions under reduced motion. Same for any remaining 160ms bookmark transitions that still animate under the existing media query (composer already zeros transform, not color — acceptable).

---

### M12-29 · P2 · Notes empty copy is too thin

**File:** `DiagramNotebookRail.tsx:214`; i18n `notebook.empty: 'No notes yet'`  
**Problem:** Disabled copy is good (`notebook.disabled`). Empty is a generic “No notes yet.”  
**Plan:** One line: what notes are for + Add block. Keep the footer + already present.

---

### M12-30 · P2 · Source bar icon uses accent for decoration

**File:** `DiagramSourceBar.module.css:17–19`  
**Problem:** Accent is selection/primary action. A 14px MessageSquare in `--tech-accent` tints a metadata strip.  
**Plan:** `--tech-text-secondary` for the icon; keep Locate as secondary Button.

---

### M12-31 · P2 · Sample launcher mark is an 8px “S” badge

**File:** `sample/DiagramGraphSampleLauncher.module.css:32–47`; `DiagramGraphSampleLauncher.tsx:37–39`  
**Problem:** Tiny overlay badge, 8px type, on chrome Network icon. Fine for DEV, still off the 11px floor and easy to miss as sample vs real.  
**Plan:** Keep DEV-only. If retained, use the same dashed sample badge language as the toolbar, not an 8px corner speck.

---

### M12-32 · P2 · Sample link bar + source bar double the “where did this come from” chrome

**File:** `DiagramSampleLinkBar.tsx:30–56`; `DiagramSourceBar.tsx`; overlay stacks both (`DiagramGraphOverlay.tsx:373–374`)  
**Problem:** In sample+linked sessions, two strips sit above the stage. Hint text on the sample bar is long and nowrap-ellipsis.  
**Plan:** DEV: one strip. Production: source bar only.

---

### M12-33 · P2 · Summary cards use 8px radius vs 6px `.tech-card`

**File:** `DiagramSummaryCard.module.css:1–9`; reused by `WireframePackSummaryCard.tsx:9`  
**Problem:** Overlay cards are 8px (`GraphOverlayFrame`); content cards in the system are 6px. Chat-adjacent summary cards at 8px are slightly chunky.  
**Plan:** `--radius-sm` (6px) unless the card is meant to match the overlay frame.

---

### M12-34 · P2 · Dead Wireframe Pack overlay CSS and unused workspace chrome

**File:** `WireframePackOverlay.tsx:4–7` returns `null`; `WireframePackOverlay.module.css` is unused (no import). `WireframePackWorkspace.module.css` still carries overlay leftovers: `.header` 12–19, `.closeButton` 45–70, `.notes` 514–524, `.composer` 561–567, `.introEyebrow` 430–436 (unused in TSX).  
**Problem:** Dead styles preserve the old parallel overlay look (`#f4f4f5`, `--tech-danger`, `#f87171`, boxed 200px rail) and will be copied again if someone “revives” the overlay.  
**Plan:** Delete unused overlay module and unused workspace selectors after the fold is complete. Keep the no-op component only if tests/AppShell still require the mount (AppShell currently mounts only `DiagramGraphOverlay`).

---

### M12-35 · P2 · Overlay modal shield does not use `--scrim`

**File:** `DiagramGraphOverlay.module.css:86–94`  
**Problem:** 72% canvas mix is a custom scrim. Tokens already define `--scrim` / `--scrim-heavy`.  
**Plan:** `background: var(--scrim)`.

---

### M12-36 · P2 · Shared diagram rail type accents are a rainbow on collapsed tiles

**File:** consumed via `graphOverlayRail.module.css:316–329`; `DiagramGraphRail.tsx:245` sets `data-visual-type`  
**Problem:** Shared rail paints architecture/sequence/flowchart/data-flow/state in indigo/teal/green/pink/slate. Function-map guidance: no rainbow graphs. This is **shared** chrome, so Diagram inherits it; flag for the overlay-rail owner, not a one-off Diagram restyle.  
**Plan:** Quiet Precision pass on `graphOverlayRail`: monochrome tiles, type via icon + label, hue only if it encodes state. Do not invent a second Diagram-only rail.

---

### M12-37 · P2 · Composer bookmark tabs use raw 160ms and 10px badge type

**File:** `DiagramGoalComposer.module.css:66–69, 133`  
**Plan:** `--duration-fast`; badge `--font-size-xs` or a documented 10px exception.

---

### M12-38 · P2 · Header surface buttons lack tab semantics

**File:** `DiagramGraphOverlay.tsx:209–230`  
**Problem:** Two Buttons toggle surfaces without `role="tablist"` / `aria-selected`. Loop Graph stepper does this correctly.  
**Plan:** Tablist + selected state when the quiet stepper lands (M12-08).

---

### M12-39 · P2 · Wireframe cover iframe `sandbox=""` vs diagram `allow-scripts allow-same-origin`

**File:** `WireframePackWorkspace.tsx:296, 336, 349`; `DiagramStagePager.tsx:150`  
**Problem:** Not visual, but chrome behavior differs: diagram interactive HTML can receive wheel/zoom; wireframe previews cannot. Split-check compare is static. Acceptable if wireframes are non-interactive; document it so stage pager gestures are not copied blindly.  
**Plan:** If wireframe HTML stays static, keep sandbox empty. If explore controls appear later, match diagram gesture wiring.

---

### M12-40 · P2 · `DiagramGraphOverlay.module.css` root uses `--tech-bg-canvas` while frame card is `--tech-bg-side-panel`

**File:** `DiagramGraphOverlay.module.css:9`; frame `GraphOverlayFrame.module.css:29`  
**Problem:** Inner root paints canvas over the frame card’s side-panel fill. That is correct for content vs chrome **if** header/rails stay chrome-colored. Header chrome has no background of its own (`graphOverlayHeader.module.css:10–21`), so it inherits canvas, not chrome. Shared header on other overlays has the same inheritance — note only if Diagram header reads lighter/darker than Loop/Session.  
**Plan:** If visual QA shows header ≠ other overlays, set header background to `--tech-bg-side-panel` in the shared header module, not a Diagram one-off.

---

## 2. Hardcoded color inventory (chrome vs preview)

| Location | Value | Live? | Chrome? | Severity |
|---|---|---|---|---|
| `DiagramStagePager.module.css:39` | `#181818` | Yes | Stage iframe well | P1 |
| `DiagramStagePager.module.css:75, 86` | `#d3a76a` fallback | Only if `--tech-accent` missing | Fallback banner | P0 (landmine + sample gold) |
| `DiagramStagePager.module.css:85` | `#181818` fallback | Only if canvas token missing | Banner badge text | P2 |
| `WireframePackWorkspace.module.css:386` | `#f4f4f5` | Yes | Wireframe iframe well | P1 |
| `WireframePackWorkspace.module.css:416–419` | `#f87171` fallback | **Yes** (`--tech-danger` undefined) | Error banner | P1 |
| `WireframePackOverlay.module.css:183, 212` | `#f4f4f5`, `#f87171` | Dead CSS | Orphan overlay | P2 |
| `DiagramRefCard.module.css:50, 89, 101` | `currentColor` via missing danger tokens | Yes | Chat/Agent Flow cards | P1 |
| `sample/sampleDiagramFixtures.ts` | `#181818`, `#d3a76a`, … | Yes | **Preview HTML** — allowed to differ | Out of chrome scope |
| `sample/diagramSampleHtml.ts:58–98` | `#f4f4f5`, `#18181b`, gradient cover | Yes | **Preview HTML** — allowed | Out of chrome scope |

---

## 3. Surface-by-surface notes

### Shared overlay chrome
Diagram Graph correctly uses `GraphOverlayFrame` + shared header module. Surface toggle and sample toolbar are the main header regressions (M12-01, M12-08, M12-10). Close button (`26×26`, 4px radius, focus ring) matches Browser/Session.

### Sample toolbars
Launcher DEV-gated; overlay toolbar not. Toolbar tokens are otherwise quiet (`--tech-border`, 4px radius, dashed badge). Problem is presence + width, not palette.

### Composer
Best-aligned surface (float fill, no top hairline, bookmark L-notch). Failures: focus ring, PromptComposer parity, type menu a11y, wireframe Actions density.

### Rails
Diagram left rail is the reference. Wireframe pack/notebook rails and Diagram notes rail are a second family (reveal + pin + dots). Unify.

### Fallback banner
Copy is strong. Chrome treatment must stop referencing sample gold and accent-as-fill.

### Stage pager
Interaction craft (swipe, zoom, reduced motion) is high. Visual debt is hardcoded wells, 11px literals, banner/pager collision, loading/error takeover.

### Wireframe preview well
HTML may stay light L1 paper. Iframe chrome, error banner, rails, intro, notebook cards must not invent a second product.

---

## 4. Priority rollup

| ID | Sev | One-line |
|---|---|---|
| M12-01 | P0 | Sample toolbar always in production header |
| M12-02 | P0 | Fallback banner `#d3a76a` fallbacks / accent fill |
| M12-03 | P0 | Composer prompt has no focus ring |
| M12-04 | P1 | Diagram iframe `#181818` |
| M12-05 | P1 | Wireframe iframe `#f4f4f5` |
| M12-06 | P1 | `--tech-danger` / `#f87171` error chrome |
| M12-07 | P1 | Ref card missing danger tokens |
| M12-08 | P1 | Primary Buttons for Diagram/Wireframe toggle |
| M12-09 | P1 | Header chip pile |
| M12-10 | P1 | Sample TabBar overflows header |
| M12-11 | P1 | Wireframe rails ≠ shared rail chrome |
| M12-12 | P1 | Extra hairline strips / dashed sample bar |
| M12-13 | P1 | Bookmark tabs vs rail z-index |
| M12-14 | P1 | Composer not fully PromptComposer-parity |
| M12-15 | P1 | Type menu glyph + keyboard |
| M12-16 | P1 | Escape / modal focus |
| M12-17 | P1 | Folder rail not keyboard-operable |
| M12-18 | P1 | Stage loading/error takeover |
| M12-19 | P1 | Wireframe empty/loading/intro |
| M12-20 | P1 | Notebook cards + raw enums |
| M12-21 | P1 | Pack expand + pin metaphor |
| M12-22 | P1 | `window.prompt` |
| M12-23 | P1 | Actions sheet 96px + accent underline |
| M12-24 | P1 | Preview editor focus |
| M12-25 | P1 | Fallback vs pager/zoom collision |
| M12-26–40 | P2 | Tokens, pin memory, dead CSS, summary radius, rainbow rail, etc. |

**Suggested fix order:** M12-01 → M12-03 → M12-02/04/05/06 (token/hex) → M12-08/11 (shared chrome) → remaining P1 interaction → P2 cleanup.

No files were edited. This is audit-only.


---

# M13 — Reminder Graph

# M13 — Reminder Graph UI/UX Audit

**Scope:** `projectos/workbench/src/components/ReminderGraph/**` (overlay, calendar/memo, day view, composers, notification center, collaboration chat, team board, digest, sample/, memo drag).  
**Mode:** read-only. No files edited.  
**Standard:** Quiet Precision — `--tech-*` tokens, small radius (`4/6/8`, `--radius-pill` = 6px), elevation over chrome, minimal copy, Reminder chat aligned with main Chat.

**Module character:** Day plan chrome is closer to the tech theme (4–6px, hairlines). Collaboration chat, 999px pills, and messenger geometry pull the module into a second visual language. Main Chat (`ChatPanel`) uses **6px bubbles**, **`--radius-lg` (12px) composer**, no avatars, no hue identity, no emoji reactions.

---

## Chat divergence (Reminder collab vs main Chat)

| Surface | Main Chat | Reminder collaboration chat | Verdict |
|---|---|---|---|
| Message shape | 6px rectangle, 92% width, no tail | 14px bubbles, join corners 4px, max 72%/600px, mine/other sides | **Diverges** |
| Identity | No avatars, no author hue | 28–36px avatars, GitHub photos, HSL author names, member stacks | **Diverges** |
| Composer | Floating 12px `--radius-lg` box, `ComposerSendStopButton`, voice, modes | 22px pill, circular send, emoji/mention/@, no voice, no stop | **Diverges** |
| Transcript chrome | Hover text actions under bubble | Hover pill toolbar, reactions, pin, typing dots, day pills | **Diverges** |
| Empty | Mode-aware prompt | Centered icon + “Start the conversation” | **Diverges** |
| Elevation | `--tech-float-surface` + `--tech-float-shadow` | Same tokens on composer (aligned) | Aligned |
| Dock | Composer over scroller | `--chat-dock-h` pattern (aligned with rule) | Aligned |

Goal composer on Day plan **is** the intended sibling of main Chat (Ask/Edit, voice, send/stop). Collaboration chat is a Slack/iMessage clone living inside Notifications.

---

## Findings

### M13-01 · P0 · `ChatTranscript.module.css:1–5, 173–204, 254` + `ChatPanel.module.css:99–104`
**Problem:** Collab transcript is a messenger: `--bubble-r: 14px`, grouped tails, mine/other columns, avatars. Main Chat bubbles are 6px IDE rectangles.  
**Plan:** Rebuild collab rows as full-width 6px articles (author as quiet metadata, not a bubble). Keep grouping by spacing, not tails. Match `ChatPanel` type scale (`--font-size-md`).

### M13-02 · P0 · `ChatComposer.module.css:231–237, 82–90`
**Problem:** Composer is a **22px** pill with a **36px circular** send. Main Chat uses `--radius-lg` and `ComposerSendStopButton`. 22px is off the token scale and the Quiet Precision radius budget.  
**Plan:** Reuse `PromptComposer` geometry (`--radius-lg`, float shadow, `ComposerSendStopButton`). Drop the pill. Keep mention/task as quiet tools inside the same box.

### M13-03 · P0 · `ChatComposer.tsx:241–278` vs `PromptComposer.tsx`
**Problem:** Reminder chat composer has AtSign / Smile / ListChecks and no voice, modes, or stop. Day-plan `ReminderGoalComposer` already shares main Chat voice + send/stop. Two composers, three personalities.  
**Plan:** One composer primitive: float box + footer. Collab extras (mention, task, emoji if kept) sit in that footer. Add voice only if main Chat has it in that context; do not invent a third toolbar language.

### M13-04 · P0 · `CollaborationChatPanel.tsx:364–363` + `CollaborationChatPanel.module.css:1–8, 70–85`
**Problem:** Three-column IM (288 / thread / 220) with 36px avatars, 56px rows, 10px row radius. Reads as a consumer messenger nested in an IDE overlay.  
**Plan:** Directory as a compact 6px list (24px mark, 11–12px type, 4–6px radius). Context rail as inspector, not a profile pane. Density should match mailbox sidebar (`ReminderNotificationCenter.module.css:169–183`).

### M13-05 · P0 · `ChatTranscript.module.css:128–135, 598–638` + `ChatComposer.module.css:111–126, 262–264`
**Problem:** Author identity is **HSL hue** (`hsl(var(--author-hue) 62% 74%)`) — rainbow names, colored reply rails. Quiet Precision: accent is state, not decoration. Main Chat does not color authors.  
**Plan:** Names in `--tech-text-primary` / `--tech-text-secondary`. Quote rail: `--tech-border-strong`. Mentions: warning tokens only when they mention self.

### M13-06 · P1 · Radius 999px inventory (module)
**Problem:** `--radius-pill` is **6px**; 999px is treated as a pill by habit. Hits:

| File | Lines | Element |
|---|---|---|
| `ReminderGraphOverlay.module.css` | 60 | page tab badge |
| `ReminderNotificationCenter.module.css` | 74, 213, 321 | mode/sidebar/stack badges |
| `ReminderSidebar.module.css` | 334 | memo status |
| `CollaborationChatPanel.module.css` | 30, 151, 610 | lens, unread, search |
| `ReminderTeamBoard.module.css` | 290 | column count |
| `ChatTranscript.module.css` | 282, 344, 427, 444, 673, 714, 930 | status, task, day, unread, reaction, toolbar, jump count |

**Plan:** Badges/counts/status: `--radius-sm` (or 4px). Keep 50% only for true circles (dots, avatars). Search: 4–6px like other inputs.

### M13-07 · P1 · 12px / 14px / 22px overuse
**Problem:** Raw 12px used as “large overlay” instead of `--radius-md` 8px for menus.

- `ReminderGoalComposer.module.css:235` — composer 12px (matches main Chat; still should be `var(--radius-lg)`).
- `ChatComposer.module.css:151` — mention picker 12px.
- `ChatFloating.module.css:8` — popover 12px (overlays should be 8px).
- `CollaborationChatPanel.module.css:272` — task panel 14px.
- `ChatComposer.module.css:237` — 22px (P0, M13-02).
- `MemoIdeaDropSurface.module.css:41` — drop card 10px (off scale).
- `CollaborationChatPanel.module.css:78` — sidebar row 10px.

**Plan:** Tokens only: controls 4px, cards 6px, overlays 8px, composers `var(--radius-lg)`. No 10/14/22.

### M13-08 · P1 · Token discipline (module CSS)
**Problem:** Only overlay chrome + goal composer consistently use `--font-size-*`. Collab, board, mailbox, day view hardcode 10–14px. Radius almost never uses `--radius-*` (exception: sample launcher). Chip primitive still uses `--glass-border` (`Chip.module.css:9`).  
**Plan:** Replace literals with `--font-size-*`, `--space-*`, `--radius-*`, `--duration-*`, `--ease-out`. Point Chip at `--tech-border`.

### M13-09 · P1 · `ReminderGraphOverlay.module.css:475, 485` + `BoardDigestSettingsPopover.module.css:5`
**Problem:** Error text `#f0a0a0`; scrims `rgba(0,0,0,0.45)` / `0.4`. Rules: `--tech-*` only; use `--scrim` / `--tech-error`.  
**Plan:** Error: `--tech-error`. Scrim: `var(--scrim)` / `var(--scrim-heavy)`.

### M13-10 · P1 · `ReminderGraphOverlay.tsx:170–216, 244–259`
**Problem:** Header stacks page tabs, title, status chip, DEV sample toolbar (up to 82vw), sync, close. Shared overlay header is a single compact row. Sample TabBar + hint crowd StageRail band.  
**Plan:** Sample: icon toggle only in header; scenarios in a popover. Status as quiet text, not a bordered chip. Title stays; tabs stay left.

### M13-11 · P1 · `ReminderGraphOverlay.tsx:244–259` + `en.ts:2893–2909`
**Problem:** Tab id is `timeline` but label is **Day plan**. Loading copy still “Loading timeline…”. Unused strings: `empty`, `now`. Page is day sessions, not the old timeline.  
**Plan:** Rename page key to `day`. Loading: “Loading day plan…”. Delete unused timeline copy or restore a real timeline if product still needs it.

### M13-12 · P1 · `ReminderTimelineRow.tsx` (entire) + `ReminderGraphOverlay.module.css:173–404`
**Problem:** Timeline row UI is unused in the overlay (only tests + `statusLabel`). Dead CSS: track, now-line, row expand. Overlay still looks like a leftover system.  
**Plan:** Either remount a compact timeline on Day plan, or delete row UI/CSS and keep `statusLabel` only.

### M13-13 · P1 · `ReminderGraphOverlay.module.css:137–147`
**Problem:** Filter chips use a 2px inset underline for overdue/conflicts/inbox — decoration on top of labels.  
**Plan:** Semantic tone via text/dot only, or selected fill. No underline rails.

### M13-14 · P1 · `ReminderGraphOverlay.tsx:289–321`
**Problem:** Reorder modal: no focus trap, no Escape documented on dialog (overlay Escape closes graph). Scrim hardcoded.  
**Plan:** Trap focus; Escape cancels; `--scrim`; 8px dialog.

### M13-15 · P1 · `ReminderCalendarSidebar.tsx:76–103, 77–101`
**Problem:** Memo row always shows three text actions (DeepTalk / Add to today / Delete) at 10px. Quiet Precision: hover/focus reveal. Drag hint is a full sentence under the header.  
**Plan:** Icon actions on hover/`focus-within`. Hint: tooltip or first-run only. Keep checkbox + text as the row.

### M13-16 · P1 · `ReminderSidebar.module.css:325–339`
**Problem:** Memo status is a 999px pill; exploring/shipped use `border-color: currentColor` (heavy).  
**Plan:** 4px status chip, `--tech-border`, semantic text color.

### M13-17 · P1 · `ReminderCalendarSidebar.tsx:171–220`
**Problem:** Calendar `role="grid"` without `role="row"` / arrow-key grid pattern; `aria-selected` on cells.  
**Plan:** Real grid keyboard, or drop grid role and use a list of day buttons with `aria-current`.

### M13-18 · P2 · `ReminderSidebar.module.css:176–180`
**Problem:** Memo input uses `:focus` not `:focus-visible`.  
**Plan:** `:focus-visible` + `--tech-shadow-focus`.

### M13-19 · P1 · `ReminderDayView.tsx:76–90, 206–226`
**Problem:** Day header is title + New session. Filters live in overlay chrome (good). Unscheduled/backlog are uppercase section labels — extra hierarchy. Empty day is a dashed 8px well.  
**Plan:** Empty: one line + the existing New session action. Section labels: 11px secondary, no uppercase tracking.

### M13-20 · P1 · `ReminderTaskCard.tsx:67–79, 114–121`
**Problem:** Card is a clickable `div` with `title` tooltip teaching three gestures (“Click to select · arrow expands · double-click…”). Remove-from-session uses **Trash2** (reads as delete).  
**Plan:** Real button/header. Drop the coaching tooltip. Remove: `X` or “Unassign”. Double-click can stay as shortcut if a visible Open exists.

### M13-21 · P1 · `ReminderDayView.tsx:178–199`
**Problem:** Every session repeats a native `<select>` “Assign from unscheduled”. Density and chrome noise.  
**Plan:** One assign control on the session header, or drag from unscheduled. Style with `ui/Select`.

### M13-22 · P2 · `ReminderDayView.module.css:21–25, 65–69`
**Problem:** Unused `.dayMeta`, `.sessionHint`. Parallel-work hints exist in i18n but are not shown (`dayParallelHint`, `sessionParallelHint`).  
**Plan:** Delete dead CSS or restore a single quiet hint if the parallel model is unclear.

### M13-23 · P1 · `ReminderItemDetail.tsx:28–45`
**Problem:** Detail replaces the whole day; back + open editor. Preview pane is an 8px bordered card (`ReminderDayView.module.css:389–396`) — box-in-box on canvas.  
**Plan:** Preview as canvas, hairline only if needed. Keep back.

### M13-24 · P1 · `ReminderGoalComposer.tsx:143–180` + `ReminderGoalComposer.module.css:27–64`
**Problem:** Bookmark tabs (“Activity”, “Selection”) float above the dock. Extra chrome vs main Chat stage dock. Idle sheet says “Idle”.  
**Plan:** Collapse sheets into the composer footer (like `ComposerStageDock`). Idle: omit, or one activity line.

### M13-25 · P1 · `ReminderGoalComposer.module.css:227–240` vs `PromptComposer.module.css:8–26`
**Problem:** Goal composer matches float tokens and 12px, but **no** `:focus-within` shadow. Main Chat has it. Mode chip is `ui/Chip` (glass border, mono). Caret “▾” instead of lucide.  
**Plan:** Add focus-within. Mode control: same as `ComposerModeSwitch` / 6px chip. Lucide chevron.

### M13-26 · P2 · `ReminderGoalComposer.tsx:186–197`
**Problem:** Activity sheet can show “Idle” plus empty. Changelog is truncated nowrap.  
**Plan:** Hide idle. Changelog: 11px muted, wrap two lines.

### M13-27 · P0 · `ReminderNotificationCenter.tsx:505–530`
**Problem:** Overlay already titled Reminder Graph. Mailbox adds a second **h2 “Notification Center”** plus Mailbox/Chat tabs. Nested product chrome.  
**Plan:** Drop inner h2. Mode switch belongs in overlay header when Notifications is active. One title.

### M13-28 · P1 · `ReminderNotificationCenter.tsx:93–180` + `ReminderNotificationCenter.module.css:483–494`
**Problem:** Mail row actions (Discuss, Open, Delete) appear only on hover/selected. Keyboard users on unselected rows never see them. Star has no focus ring.  
**Plan:** Show actions on `:focus-within`. Focus rings on star/actions. List: arrow keys + Enter.

### M13-29 · P1 · `ReminderNotificationCenter.tsx:115–121`
**Problem:** `role="option"` on a `div` that contains multiple buttons; parent `role="listbox"` without active descendant. Broken listbox pattern.  
**Plan:** List of rows (`list`), selection via button, or a proper listbox with keyboard.

### M13-30 · P1 · `ReminderNotificationCenter.tsx:483–501`
**Problem:** Low-value dump uses `window.confirm`. Native dialog breaks workbench chrome.  
**Plan:** In-overlay confirm (same as reorder modal), then toast undo (already present).

### M13-31 · P1 · `ReminderNotificationCenter.module.css:34–38` + `en.ts:5185`
**Problem:** `.pageHint` exists; hint string is unused. Empty list is “No messages” (`columnEmpty`) — generic, wrong metaphor (these are notifications).  
**Plan:** Empty: what this view is + next action (star, wait for agent). Do not add the unused hint unless it earns a place; prefer quieter empty.

### M13-32 · P1 · `ReminderNotificationCenter.tsx:276–323`
**Problem:** Stack peek cards (5px strips) are decorative mail-app chrome.  
**Plan:** Count in the row; expand in place. Drop peek geometry.

### M13-33 · P2 · `ReminderNotificationCenter.module.css:392–408`
**Problem:** `.starBtn` / `.mailMain` / `.detailClose` lack `:focus-visible`. Detail close is text-only.  
**Plan:** Focus rings; close as icon button with `aria-label`.

### M13-34 · P1 · `ReminderNotificationCenter.tsx:560–561`
**Problem:** Chat mode hides mailbox toolbar but keeps “Notification Center” + Mailbox/Chat. Collaboration chat then paints its own header. Triple chrome.  
**Plan:** When Chat is on, overlay header shows chat identity; mailbox title row collapses.

### M13-35 · P1 · `CollaborationChatPanel.module.css:25–35, 600–613`
**Problem:** Lens tabs and sidebar search are 999px. Search is a pill on muted fill.  
**Plan:** Segmented 6px control (same as overlay `pageTabs`). Search: 4px field like calendar memo input.

### M13-36 · P1 · `CollaborationChatPanel.module.css:207–219, 548–577, 642–656, 768–781`
**Problem:** Header/search/digest/add are **32px circles**. Overlay icon buttons are 26px / 4px. Circular chrome is messenger, not IDE.  
**Plan:** 26px, 4px radius, transparent, muted icon — match overlay close/sync.

### M13-37 · P1 · `CollaborationChatPanel.tsx:488–536`
**Problem:** Digest toggle is Sparkles-only. Capture on/off is not obvious without tooltip. Sparkles is used as “AI magic” (also board, avatar).  
**Plan:** Quiet label or pin-style icon with on state = muted fill, not sparkle metaphor. Tooltip can stay.

### M13-38 · P1 · `CollaborationChatPanel.tsx:718–719` + `en.ts:5266`
**Problem:** Empty thread pane: “Pick a person or channel to start.” Generic.  
**Plan:** “Select a conversation” is enough, or show last unread. No illustration.

### M13-39 · P1 · `CollaborationChatPanel.tsx:724–801`
**Problem:** New squad modal: backdrop click closes; no Escape; no focus trap; `aria-label` without labelled title id. Hardcoded `linkedRepoKey: 'acme/app-web'` (`:267`).  
**Plan:** Dialog semantics, Escape, focus trap. Repo from workspace, not fixture.

### M13-40 · P1 · `ChatTranscript.tsx:678–683` + `en.ts:5350–5351`
**Problem:** Empty thread: MessageSquare icon + “Start the conversation” + coaching hint. Consumer empty state.  
**Plan:** One muted line. Composer already implies the action.

### M13-41 · P1 · `ChatTranscript.module.css:278–283, 338–349, 425–448, 665–714`
**Problem:** Status, task advance, day, unread, reactions, hover toolbar all 999px. Toolbar is a floating pill over the bubble. Main Chat actions are 4px under the message.  
**Plan:** 4px chips; toolbar as 4px icon row under/beside the article, not a capsule.

### M13-42 · P1 · `ChatTranscript.module.css:453–469, 924–937`
**Problem:** Jump-to-latest is a 36px circle with 999px count.  
**Plan:** 26px / 6px float chip: “3 new”.

### M13-43 · P1 · `ChatTranscript.tsx:687–705` + `ChatTranscript.module.css:864–917`
**Problem:** Typing: iMessage dots + “X is working…”. Infinite animation (reduced-motion guarded). Main Chat uses `AgentActivityIndicator`.  
**Plan:** Same activity indicator as Day plan composer. No bounce dots.

### M13-44 · P1 · `ChatTranscript.module.css:816`
**Problem:** Merged PR stripe `hsl(262 60% 66%)` — violet off-token.  
**Plan:** `--color-violet` / `--tech-*` semantic, or no extra hue (icon + label).

### M13-45 · P1 · `ChatComposer.tsx:290–306`
**Problem:** `title={composerHint}` on textarea and send duplicates `aria-label`. Placeholder “Message the thread…”.  
**Plan:** Placeholder only. Hint in `aria-describedby` if needed. No title tooltips on the field.

### M13-46 · P1 · `ChatComposer.module.css:36–40, 209–214`
**Problem:** Tool buttons 32px circles; emoji grid is 8× emoji. Emoji-as-UI is on the anti-slop list.  
**Plan:** 4px icon buttons. If reactions stay, use a compact lucide-less set or drop emoji picker from Quiet Precision pass.

### M13-47 · P1 · `ChatFloating.module.css:1–8` + `ChatFloating.tsx:101–113`
**Problem:** Popover 12px, `z-index: 60`. Side panels are 90; notification rail 120. Menus can sit under chrome when clamped to the window.  
**Plan:** 8px overlay radius; z-index above overlay card, coordinated with `--z-*`. Close on Escape (already).

### M13-48 · P1 · `ChatContextRail.tsx:74–79, 194–195`
**Problem:** Empty: “Select a conversation to see who owns it.” Section body falls back to “—”. Member list is a bullet `<ul>`.  
**Plan:** Empty rail: hide or “No conversation”. Empty section: omit. Members: compact name rows, not bullets.

### M13-49 · P2 · `ChatContextRail.tsx:163–220`
**Problem:** Edit mode is a stack of `TextInput`/`TextArea` — fine. Save/Cancel are 10px text buttons.  
**Plan:** `ui/Button` sm, same as other dialogs.

### M13-50 · P1 · `ChatAvatar.tsx:48–56`
**Problem:** System identity uses Sparkles — decorative AI mark.  
**Plan:** Neutral glyph (e.g. `Bot` already used for agents) or initials.

### M13-51 · P2 · `ChatRichText.module.css:8–13`
**Problem:** Body 14px vs mailbox 12px and overlay 12–13px. Mentions are 4px chips (good).  
**Plan:** `--font-size-md` if matching main Chat; otherwise 13px to sit between mailbox and Chat.

### M13-52 · P1 · `ReminderTeamBoard.tsx:178–293, 325–366`
**Problem:** Kanban + briefing strip + Sparkles digest + Flame “Top focus right now”. Dashboard, not Quiet Precision. Briefing duplicates the first three cards.  
**Plan:** Drop briefing strip (sort already ranks). Digest: text button, no Sparkles. Flame out.

### M13-53 · P1 · `ReminderTeamBoard.tsx:127` + `BoardDigestProposalCard.tsx:104`
**Problem:** Hardcoded **NEW** and **Untitled insight** — i18n rule violation.  
**Plan:** `ts('teamBoard.card.new')` etc.

### M13-54 · P1 · `ReminderTeamBoard.module.css:254–258`
**Problem:** Four columns `minmax(220px)` — horizontal scroll inside overlay. Topic subtitles add a second line of copy per column.  
**Plan:** Subtitles as `title` tooltips. Columns can stay; avoid extra hint lines.

### M13-55 · P1 · `ReminderTeamBoard.tsx:210–258, 36`
**Problem:** Native selects + search + pending + digest + settings. Toolbar wraps. Native select styling is inconsistent with `ui/Select`.  
**Plan:** `ui/Select`. Search 4px. One primary: digest.

### M13-56 · P2 · `ReminderTeamBoard.module.css:438–455`
**Problem:** `.iconBtn` has no hover/focus-visible in this file (hover missing entirely).  
**Plan:** Hover muted; `:focus-visible` ring.

### M13-57 · P1 · `TeamBoardCardDetail.tsx:268–296`
**Problem:** “Ask AI” box with Sparkles, primary button, four prompt chips. Marketing AI panel inside an inspector.  
**Plan:** One quiet “Ask” action; chips as 4px text buttons without sparkle. Or send to main Chat with card context.

### M13-58 · P1 · `TeamBoardCardDetail.tsx:150–253`
**Problem:** Five always-on textareas (what/why/impact/next + comment). Inspector becomes a form.  
**Plan:** Title + what visible; why/impact/next behind disclosure. Blur-commit is fine.

### M13-59 · P2 · `TeamBoardCardDetail.module.css:213–224`
**Problem:** Comment pin/delete 3px radius; buttons lack `aria-label` (title only).  
**Plan:** 4px; `aria-label` from existing i18n titles.

### M13-60 · P1 · `TeamBoardCardDetail.tsx:39–99`
**Problem:** Detail returns `null` when nothing selected — board has no empty inspector. Fine. Pending drawer **replaces** detail (`ReminderTeamBoard.tsx:421–461`), so reviewing queue hides the card.  
**Plan:** Stack or keep detail; pending as overlay list.

### M13-61 · P1 · `BoardDigestProposalCard.tsx:123–132`
**Problem:** Proposal in chat is a 6px card (good) with Sparkles header. Lives in messenger transcript, so it inherits bubble layout (`proposalWrap` left-aligned).  
**Plan:** After transcript restyle, proposal spans content width. Sparkles → none or digest label.

### M13-62 · P1 · `BoardDigestSettingsPopover.tsx:17–28`
**Problem:** `position: fixed` backdrop; no Escape; no focus trap; `aria-modal` without initial focus.  
**Plan:** Escape, trap, focus first field. Scrim token.

### M13-63 · P2 · `BoardDigestSettingsPopover.module.css:11–21`
**Problem:** Dialog 8px is correct. Footer hairline is extra.  
**Plan:** Optional: drop footer border; Done is enough.

### M13-64 · P1 · `sample/ReminderGraphSampleToolbar.tsx:24–61` + `.module.css:1–8, 56–63`
**Problem:** DEV chrome in the production header row: Sample, badge “Sample · delete before ship”, five scenario tabs, or hint “Dev preview · no backend”.  
**Plan:** Compact flask toggle; scenarios only when on, in overflow menu. Keep DEV-only.

### M13-65 · P2 · `sample/ReminderGraphSampleLauncher.tsx:36–39`
**Problem:** 8px “S” mark on chrome icon — cryptic.  
**Plan:** Pressed state via color (already) without the letter, or tooltip only.

### M13-66 · P2 · `sample/*` data/session/store
**Problem:** Not visual, but sample chat/mailbox fixtures drive the collab UI audit. Scenario `chat` will showcase the messenger fork.  
**Plan:** After visual restyle, sample chat should look like the new collab, not Slack.

### M13-67 · P1 · `MemoIdeaDropSurface.module.css:32–46, 81–84`
**Problem:** Drop explainer card 10px + 18px title. Armed state: 2px accent frame + glow ring — louder than Quiet Precision. `iconPop` scales 1.15.  
**Plan:** 8px card, 13px title. Armed: 1px `--tech-accent` frame, no outer glow. Drop bounce.

### M13-68 · P2 · `MemoIdeaDragLayer.module.css:60–66`
**Problem:** Ghost card 8px is acceptable. Footer hint “Esc to cancel” is useful and short.  
**Plan:** Keep. Match 6–8px to other floats.

### M13-69 · P1 · Focus coverage gaps
**Problem:** No `:focus-visible` in `ReminderTeamBoard.module.css`, `TeamBoardCardDetail.module.css`, `ReminderDayView.module.css` (except iconButton), `BoardDigest*`, `MemoIdea*`. Many hover-only rows.  
**Plan:** Every interactive control: `:focus-visible { box-shadow: var(--tech-shadow-focus); }`. Rows: `:focus-within`.

### M13-70 · P1 · `ReminderDayView.tsx:96–121` + `ReminderCalendarSidebar.tsx:230–252`
**Problem:** Native inputs/selects vs `ui/TextInput`/`Select`. Focus uses `:focus` on `.fieldInput`.  
**Plan:** Primitives + `:focus-visible`.

### M13-71 · P2 · `ReminderGraphOverlay.module.css:18–51`
**Problem:** Page tabs themselves are 6/4px — good. Badge 999px is the miss (M13-06). Tab labels include 12px icons on Notifications/Board only — Timeline tab has no icon, slight imbalance.  
**Plan:** Icons on all three or none.

### M13-72 · P1 · Copy length (minimal copy)
**Problem:** Several strings teach the UI:

- `rowHint` (task card tooltip)
- `memoIdea.dragHint`
- `emptyDay` (two actions in one sentence)
- `confirmBody` (long)
- `emptyThreadHint`
- `newSquadHint` (unused)
- sample `toggleTitle` / `badge`
- notification `pageHint` (unused)
- drop surface title+sub pairs

**Plan:** One clause max. Gestures in tooltips only if not visible. Delete unused hint strings or leave them unused.

### M13-73 · P1 · `CollaborationChatPanel.module.css:168–176, 248–264`
**Problem:** Thread header and search/pin use `border-bottom` hairlines. Theme rule: separate by surface tone; docks float without divider. Header chrome vs canvas is OK as region edge (`--tech-edge`). Pin bar uses `--tech-bg-muted` (OK). Search bar repeats chrome + hairline.  
**Plan:** Keep header as chrome strip. Pin: no extra bar if possible — inline in header.

### M13-74 · P1 · `ChatTranscript.module.css:19–20`
**Problem:** Dock padding pattern is correct (`--chat-dock-h`). Good. Jump button sits above dock.  
**Plan:** Keep. After bubble restyle, keep this elevation model.

### M13-75 · P2 · `ReminderGoalComposer.module.css:104–112`
**Problem:** Sheet panel is full-bleed elevated band above composer — extra layer.  
**Plan:** Sheet inside the float surface, or a single inspector.

### M13-76 · P1 · Overlay filters vs Day view
**Problem:** Filters (milestones, overdue, …) sit above Day plan, but Day plan is sessions + cards. Filter semantics still match timeline items; the page name is Day plan. Users may not know filters apply to cards.  
**Plan:** Filters visually grouped with the day column, or label “Filter tasks”.

### M13-77 · P2 · `ReminderTaskCard.tsx:100–104`
**Problem:** Every card shows status + kind chips even when redundant.  
**Plan:** One status chip; kind only if mixed lists need it.

### M13-78 · P1 · `ReminderNotificationCenter.module.css:626–634`
**Problem:** ≤900px hides detail pane with `display: none` and no alternate open. Selection appears to do nothing on narrow overlay.  
**Plan:** Detail as sheet over list, with close.

### M13-79 · P1 · `CollaborationChatPanel.module.css:573–595`
**Problem:** ≤980px hides context rail; toggle appears. Good pattern. Overlay + mailbox already consume width; 288+220 is tight before that breakpoint.  
**Plan:** Default context closed; open on demand (same as narrow). Frees the thread.

### M13-80 · P2 · `ChatTranscript.tsx:403–440`
**Problem:** Hover toolbar `tabIndex={-1}` until row focused — good. Toolbar sits outside the bubble and can clip at column edge (`max-width: min(72%, 600px)`).  
**Plan:** After full-width rows, place actions at the row end.

### M13-81 · P1 · `en.ts:3048–3052` sample strings in production header
**Problem:** Even in DEV, “delete before ship” is operator copy in the user header.  
**Plan:** Tooltip only; no badge in the title row.

### M13-82 · P2 · Tests
**Problem:** `ReminderGraphOverlay.test.tsx` still exercises `ReminderTimelineRow`, not Day plan. Visual regressions on the live page are untested.  
**Plan:** After IA cleanup, test Day view + overlay pages, not the unused row.

---

## What’s already close to Quiet Precision

- Overlay page tabs, filter chips, close/sync: 4–6px, tech tokens.
- Calendar grid: 4px days, 3px load dots.
- Day session cards: 6–8px, hairline, chrome header.
- Goal composer float surface + send/stop + voice (aligned with main Chat).
- Collab dock `--chat-dock-h` + float shadow (aligned with elevation rule).
- Mailbox list density and 4px flags (aside from 999px counts and nested title).
- Team board cards: 6px, no rainbow columns.
- Digest proposal card: 6px, restrained.

---

## Priority rollup

**P0 (do first):** M13-01–05 (collab chat is a second product), M13-27 (nested Notification Center title).

**P1:** 999px/12px/token sweep (M13-06–08), header/IA (M13-10–12), mailbox a11y (M13-28–30), board briefing/Sparkles (M13-52–57), composer alignment (M13-25, M13-03), copy (M13-72).

**P2:** unused CSS/strings, sample chrome polish, focus nits, drop-card bounce.

**Suggested sequence:** (1) collab chat → main Chat geometry and tokens; (2) kill 999px/off-scale radii; (3) collapse nested titles and Sparkles/Flame; (4) a11y focus + list patterns; (5) copy trim.


---

# M14a/b — GitHub Graph 与 Browser

# UI/UX Audit — M14a GithubGraph + M14b Browser

**Standard:** Quiet Precision · `--tech-*` tokens · GraphOverlayFrame alignment · minimal copy · no GitKraken neon  
**Scope:** `projectos/workbench/src/components/GithubGraph/**` · `components/Browser/**`  
**Method:** Read-only. Tokens from `styles/tokens.css`. Overlay contract from `GraphOverlayFrame` + `graphOverlayHeader.module.css`.  
**Frame contract:** card = `--tech-bg-side-panel` + `1px --tech-border-strong` + `8px` radius; header = one 36px row, interactive left/right, identity in the middle.

---

## Overlay-frame alignment snapshot

| Surface | Frame use | Drift |
|---|---|---|
| Github Graph | `GraphOverlayFrame` + leading crumbs + title + trailing actions | Header carries crumbs, title, 4 status chips, sample toolbar (up to 640px), Fetch/History, icon cluster. Sample + chips fight the 36px single-row rule. |
| Browser | Same frame + Stage Manager rail | Panel chrome is `#1c1c24` (cool GitHub-dark), frame is `#141414`. Toolbar uses `--border-window-chrome`. HTML docs paint `#fff` under the card. |

---

## M14a — GithubGraph

### P0

#### M14a-01 · P0 · `swimlaneRailPath.ts:7–25`
**Problem:** Lane palette is eight hardcoded hexes (`#d97706`, `#16a34a`, `#0d9488`, `#2563eb`, `#7c3aed`, `#ca8a04`, `#db2777`, `#64748b`). Comments name GitKraken/GitLens. Rails, nodes, avatars, ref pills, and accordion lane bars all inherit this rainbow.  
**Plan:** Replace with a tokenized, muted 3–4 lane set on `--tech-*` / restrained identity tokens. Keep lanes distinguishable by stroke + label, not hue parade. Drop GitKraken language from comments.

#### M14a-02 · P0 · `GithubGraphOverlay.module.css:131–132, 676–694`
**Problem:** Graph nodes bind kind to GitHub-neon hues: commit `#22c55e`, PR `#a855f7`, worktree `#14b8a6`, plus slate `#64748b` / `#94a3b8` / `#a1a1aa`. Kind marks tint at 16% mix. Quiet Precision keeps kind in type + icon; GitHub brand colors belong on github.com.  
**Plan:** Map kinds to `--tech-text-secondary` / `--tech-accent` / `--tech-success` / `--tech-warning` only where status is real. Default/group/branch stay neutral.

#### M14a-03 · P0 · `GithubGraphOverlay.module.css:73–80, 163–170`
**Problem:** Status chips hardcode GitHub greens/reds with brighter fallbacks: dirty `#f59e0b`, clean `#34d399`, danger `#ef4444` / `#fca5a5`. Tokens already define `--tech-warning` `#c99214`, `--tech-success` `#3a9a58`, `--tech-error` `#c94f47`.  
**Plan:** Use tokens only. Clean/connected chips stay secondary text, not mint.

#### M14a-04 · P0 · `GithubGraphDetailPanel.module.css:117, 167–178, 225–226, 248–249`
**Problem:** Errors, danger buttons, stale badges, and remove-hover all use Tailwind rose `#fca5a5`. Light theme (`#111113` on near-white) keeps a pale-pink control. Contrast and theme switching both fail.  
**Plan:** `--tech-error`, `--color-error-subtle`, `--color-error-border`. Danger stays a token, never `#fca5a5`.

#### M14a-05 · P0 · `GithubHistorySwimlane.tsx:59–70, 111–119` · `GithubCommitAccordion.tsx:129` · `SwimlaneGraphCanvas.tsx:59, 73, 87–100, 149, 182–187, 234`
**Problem:** Runtime inline styles paint lane hex onto pills, avatars, accordion `--accordion-lane`, rails, merge dots, WIP squares, and selected-lane band. CSS modules cannot theme or light-mode these.  
**Plan:** Resolve lane color through CSS custom properties (`--swim-lane-n`) defined once in tokens/CSS, not JS hex.

#### M14a-06 · P0 · `GithubGraphOverlay.tsx:2202–2291` + `graphOverlayHeader.module.css:1–8, 23–30`
**Problem:** Overlay header packs breadcrumbs, repo title, four chips, sample toolbar (`max-width: min(640px, 72vw)`), Enter History/Features, Fetch, Refresh, Open, Close into one 36px row. StageRail owns the center ~560×40 band. Title + chips sit in that band; sample chrome collides with trailing actions.  
**Plan:** Leading = crumbs only. Middle = title + repo. Trailing = icon cluster + Close. Chips move to a quiet status strip under the header or into History toolbar. Sample toolbar stays DEV, compact, trailing.

---

### P1

#### M14a-07 · P1 · `GithubHistorySwimlane.module.css:279, 285, 297, 301, 356–362`
**Problem:** Change bars/numbers use `--tech-success/error` with `#22c55e` / `#ef4444` fallbacks. PR pills hardcode `#3b82f6` / `#93c5fd`. WIP pills hardcode `#f59e0b` / `#fbbf24`.  
**Plan:** Success/error tokens only. PR/WIP as `--tech-text-secondary` pills; WIP can use `--tech-warning`.

#### M14a-08 · P1 · `GithubCommitAccordion.module.css:235, 271–287, 316–355`
**Problem:** File status and diffs mix tokens with hardcoded `#a78bfa`, `#fbbf24`, `#f59e0b`, `#60a5fa`, `#3b82f6`, plus GitHub-bright fallbacks `#22c55e` / `#ef4444` / `#fca5a5`. Hunk rows are GitHub-blue.  
**Plan:** Added/deleted → success/error tokens. Renamed/modified → muted text + letter, no violet/gold. Hunk → `--tech-text-secondary` on `--color-diff-line-changed`.

#### M14a-09 · P1 · `GithubGraphOverlay.module.css:74–75, 223` · `GithubHistorySwimlane.module.css:279–301` · `GithubCommitAccordion.module.css:235, 271–277`
**Problem:** `var(--tech-warning, #f59e0b)` / `var(--tech-success, #22c55e)` fallbacks are brighter than Project OS tokens and will flash GitHub neon if a theme misses the variable.  
**Plan:** Drop fallbacks. Tokens are always present on `:root`.

#### M14a-10 · P1 · `GithubGraphOverlay.module.css:462` · `GithubGraphDetailPanel.module.css:13`
**Problem:** Focus picker and feature popover invent `0 8px 24px color-mix(#000 28%)` / `0 10px 28px color-mix(#000 32%)` instead of `--tech-shadow-md` / `--tech-shadow-lg`. Frame already uses `--tech-shadow-lg`.  
**Plan:** Floating popovers: `--tech-float-surface` + `--tech-float-shadow`. No bespoke black mixes.

#### M14a-11 · P1 · `GithubGraphOverlay.module.css:241–242, 281`
**Problem:** Banner actions use undefined `--tech-surface-elevated` / `--tech-surface`.  
**Plan:** `--tech-bg-elevated`.

#### M14a-12 · P1 · `GithubGraphOverlay.module.css:57–65, 399–406, 737–744` · `GithubGraphDetailPanel.module.css:81–89, 221–229` · `GithubCommitAccordion.module.css:131–138`
**Problem:** Status chips, crumb counts, meta badges, association badges use `border-radius: 999px`. Token `--radius-pill` is `--radius-sm` (6px). Pills read as marketing chips.  
**Plan:** `--radius-sm`. Reserve circles for avatars only.

#### M14a-13 · P1 · `GithubGraphOverlay.module.css:62–64, 108–109, 128, 367–368, 473, 838` · many `font-size: 10px`
**Problem:** Overlay, chips, crumbs, cap notes, picker hints, popover titles sit at 10px; token `--font-size-xs` is 11px. 10px + muted text fails Quiet Precision readability.  
**Plan:** 11px / `--font-size-xs` minimum for chrome copy.

#### M14a-14 · P1 · `GithubGraphOverlay.module.css:336–348, 358–383` · `GithubHistorySwimlane.module.css:48–63, 98–102` · `GithubGraphDetailPanel.module.css:36–51, 120–135, 181–199, 232–249`
**Problem:** `:focus-visible` covers action/close/icon/node/input. Missing rings: back, crumbs, banner actions, repair radios, focus-picker items, context items, history tool buttons, filter (`:focus` only), detail Close/Primary/Ghost/Danger/AssocRemove.  
**Plan:** Shared `:focus-visible { box-shadow: var(--tech-shadow-focus); outline: none; }` on every interactive control.

#### M14a-15 · P1 · `GithubHistorySwimlane.tsx:49–56, 261–266, 554`
**Problem:** Hardcoded English: `'just now'`, `'…m ago'`, `'…h ago'`, `'…d ago'`, `'PR #'`, `'N branches'`, `'WIP'`. i18n rule requires `useI18n()`.  
**Plan:** Locale keys. Relative time via a shared formatter.

#### M14a-16 · P1 · `GithubGraphOverlay.tsx:2565–2566, 2657, 2660` · `en.ts:1433–1434, 1473`
**Problem:** Loading/empty are centered strings (`Loading partition tree…`, `No branches yet — Fetch…`). Skill empty/loading: what this space is, why empty, next action. Partition empty has no Fetch button on the canvas.  
**Plan:** Quiet empty: one title, one line, one primary action (Fetch). Loading: keep chrome, status in header chip, no full-canvas copy dump.

#### M14a-17 · P1 · `en.ts:1454` · `GithubGraphOverlay.tsx:3193–3196`
**Problem:** Rollback confirm is a four-sentence git lecture (`--force-with-lease`, “Prefer a future safe revert…”). Violates minimal copy.  
**Plan:** One line: what happens + irreversible. Detail in a muted second line, no future-feature apology.

#### M14a-18 · P1 · `GithubGraphOverlay.tsx:2625–2626`
**Problem:** Safe-revert confirm is a popover at `left: 24, top: 72`, stacked on the History table, unanchored to the selected row or accordion.  
**Plan:** Confirm inside the accordion action row, or a frame-aligned dialog. No stray world-coordinate popover on History.

#### M14a-19 · P1 · `GithubGraphOverlay.module.css:1–16, 88–117, 119–128` vs `GithubGraphOverlay.tsx:2198–2200`
**Problem:** Dead chrome: `.headerLeft` (wraps — header rule forbids a second row), `.modeToggle` / `.modeButton`, `.historyCapNote`. Live header uses shared `graphOverlayHeader`. Dead CSS will be reused and reintroduce wrap/pills.  
**Plan:** Delete unused overlay-local header chrome.

#### M14a-20 · P1 · `GithubHistorySwimlane.module.css:249, 293` · `GithubCommitAccordion.module.css:98, 210, 267, 312, 329` · `SwimlaneGraphCanvas.tsx:235`
**Problem:** Mono/UI families use undefined `--tech-font-mono` / `--tech-font-ui`. Real tokens are `--font-mono` / `--font-sans`.  
**Plan:** Use token names.

#### M14a-21 · P1 · `GithubGraphOverlay.module.css:437–447`
**Problem:** Partition/feature canvas uses `--tech-bg-map` (`#181818`); History switches to `--tech-bg-side-panel` (`#141414`). Frame card is side-panel. History table on chrome-dark vs map-content-dark is an unmotivated tone jump.  
**Plan:** One content canvas (`--tech-bg-map` or `--tech-bg-base`). Toolbars stay chrome.

#### M14a-22 · P1 · `sample/GithubGraphSampleToolbar.tsx:46–66` · `en.ts:1616–1617`
**Problem:** Overlay trailing shows `Dev preview · no backend` and `Sample · delete before ship` in product header. Copy is shipping-process, not user task.  
**Plan:** DEV: Sample toggle only. Badge/hint behind tooltip. Never occupy the overlay title row with ship notes.

#### M14a-23 · P1 · `GithubHistorySwimlane.tsx:102–137` · `SwimlaneGraphCanvas.tsx:159–218`
**Problem:** Gravatar fetches (email hash) plus lane-colored avatar rings. Extra network, extra color, GitLens-style identity chrome. Initials on muted fill already identify authors.  
**Plan:** Initials only. If avatars stay, `--tech-border` ring, no lane hue.

#### M14a-24 · P1 · `GithubGraphOverlay.tsx:2269–2289` · `en.ts:1520–1521, 1557–1558`
**Problem:** Header chips: Current branch + Dirty/Clean + Syncing + GitHub connected/signed out. Four pills in the StageRail band. Connection is Settings state, not graph identity.  
**Plan:** Branch name as muted text. Dirty as a single `--tech-warning` word. Connection only when signed out (actionable).

#### M14a-25 · P1 · `GithubCommitAccordion.tsx:191–193`
**Problem:** Check runs render raw `run.name: conclusion/status` (GitHub enum English).  
**Plan:** Locale-mapped status. Name only, muted conclusion.

#### M14a-26 · P1 · `GithubGraphDetailPanel.module.css:36–45, 96–98, 120–130`
**Problem:** Text “Close” button vs overlay icon Close. Uppercase 10px `FEATURE` + Sparkles. Popover is a second card on the map (border + shadow) rather than overlay-aligned inspector.  
**Plan:** Icon Close matching overlay chrome. Kind label sentence case. Inspector surface = `--tech-bg-elevated`, `--tech-border`, `--radius-md`.

#### M14a-27 · P1 · `GithubGraphOverlay.module.css:588–596, 628–673`
**Problem:** Node enter 360ms, move 280ms, leave 260ms. Token motion is 120–200ms. Scale 0.9 reads as graph-demo motion. Reduced-motion only disables enter/leave on node/edge, not back/crumb 160ms.  
**Plan:** `--duration-normal` opacity. No scale. Extend reduced-motion to all overlay transitions.

---

### P2

#### M14a-28 · P2 · `GithubGraphOverlay.tsx:189, 2233` · `GithubGraphDetailPanel.tsx:92`
**Problem:** Features use Lucide `Sparkles` — AI-magic metaphor. Feature is a git association object.  
**Plan:** Neutral icon (e.g. `Boxes` / `GitBranch`).

#### M14a-29 · P2 · `swimlaneRailPath.ts:79` · `GithubHistorySwimlane.module.css:379–386` · `SwimlaneGraphCanvas.tsx:230–237`
**Problem:** Lane stroke 2.15 / 2.75px; avatar initials 7.5px. Heavy GitKraken rails; sub-8px type.  
**Plan:** 1.25–1.75px rails. Initials ≥ 9px or drop initials on canvas nodes.

#### M14a-30 · P2 · `GithubHistorySwimlane.module.css:17–19, 163`
**Problem:** History toolbar and sticky `th` use `--tech-bg-chrome`; overlay header already is chrome. Extra hairline stack under the frame header.  
**Plan:** History toolbar as muted inset on the same content surface; sticky header `--tech-bg-map`.

#### M14a-31 · P2 · `GithubCommitAccordion.module.css:13–15`
**Problem:** Accordion left bar is 2px lane color (GitKraken identity).  
**Plan:** 1px `--tech-border` or `--tech-accent` when selected.

#### M14a-32 · P2 · `GithubGraphOverlay.module.css:242, 281, 348, 372` mixed `160ms ease` vs tokens
**Problem:** Overlay mixes `--duration-fast` with hardcoded `160ms`/`180ms`/`ease`.  
**Plan:** `--duration-fast` + `--ease-out` everywhere.

#### M14a-33 · P2 · `GithubHistorySwimlane.module.css:224, 236`
**Problem:** Filtered rows `opacity: 0.28` (0.45 hover). Unreadable, not merely quiet.  
**Plan:** Dim to ~0.45 with muted text; keep subject readable.

#### M14a-34 · P2 · `sample/GithubGraphSampleLauncher.module.css:43`
**Problem:** Launcher mark is 8px `S`. Below type scale.  
**Plan:** 9–10px or a 4px dot.

#### M14a-35 · P2 · `GithubGraphOverlay.tsx:2766–2769`
**Problem:** Ahead/behind as `↑n ↓n` with no accessible name.  
**Plan:** `aria-label` from i18n; keep glyphs visual-only.

#### M14a-36 · P2 · `GithubGraphOverlay.module.css:614–617`
**Problem:** Pending nodes mix `--tech-bg-muted` with `#9ca3af` plus `grayscale(0.9)`. Extra filter is decorative.  
**Plan:** Opacity + muted text only.

#### M14a-37 · P2 · `en.ts:1604`
**Problem:** “Feature saved under `.projectos/github-graph`.” Path is operator copy.  
**Plan:** “Feature saved.”

#### M14a-38 · P2 · `GithubHistorySwimlane.module.css:156–160`
**Problem:** Column headers uppercase + `letter-spacing: 0.05em` at 10px.  
**Plan:** 11px, no tracking, sentence or short labels.

---

## M14b — Browser

### P0

#### M14b-01 · P0 · `BrowserPanel.module.css:2, 14, 196, 218`
**Problem:** `--browser-chrome-surface: #1c1c24` (dark) / `#ffffff` (light). Cool blue-black GitHub/Chrome chrome, off-token vs `--tech-bg-chrome` `#141414` / `--tech-bg-elevated` `#1c1c1c`. Frame card is `#141414`; Browser toolbar sits on a different navy.  
**Plan:** `--tech-bg-chrome` or `--tech-bg-elevated`. Light: `--tech-bg-elevated`. Delete the custom property.

#### M14b-02 · P0 · `BrowserPanel.module.css:396–406` · `BrowserHtmlDocView.tsx:40–46`
**Problem:** HTML iframe `background: #fff` “so docs without body background stay readable.” Double-buffer exists because that white flashes on dark workbench. Light-on-dark flash is the opposite of Quiet Precision.  
**Plan:** `background: var(--tech-bg-canvas)`. Inject/ensure doc shell uses the same tokenized paper. Keep double-buffer only as paint-hold, not as white-cover.

#### M14b-03 · P0 · `sample/browserDocShell.ts:8–20, 123, 196, 274`
**Problem:** Sample HTML docs ship a second palette: `--ink: rgba(255,255,255,0.92)` (tokens use `rgba(220,220,222,…)`), `--accent: #ececec` (token accent `#c4c4c8`), `--link: #8cb4ff` neon, extra `#2a2a2a`. Sample is what agents/users see inside Browser.  
**Plan:** Align shell to workbench tokens. Links `--tech-text-secondary` + underline, not blue neon. Accent = `--tech-accent`.

#### M14b-04 · P0 · `BrowserOverlay.tsx:32–48` · `BrowserHtmlDocSampleToolbar.tsx:16–62` · `en.ts:416–418`
**Problem:** Overlay trailing: Sample toggle + `Dev preview · HTML Docs` + `Sample · delete before ship` + scenario TabBar (`max-width: min(640px, 72vw)`). Frame header must stay one compact row. Sample copy is process, not product.  
**Plan:** DEV toggle only in trailing. Hint/badge off the header.

#### M14b-05 · P0 · `BrowserPanel.module.css:1–11, 17–29, 311–320`
**Problem:** Panel background `--color-bg-base`; toolbar `--browser-chrome-surface` `#1c1c24`; `border-bottom: 1px solid var(--border-window-chrome)`. Overlay frame already draws the card rim. Extra window-rim token + navy toolbar = Chrome-in-a-card.  
**Plan:** Panel fills `--tech-bg-side-panel` to match the frame. Toolbar `--tech-bg-chrome`. Seams `--tech-edge`, not window rim.

---

### P1

#### M14b-06 · P1 · `BrowserPanel.module.css:17–309`
**Problem:** Full Chrome tab strip remains in CSS (`--tab-radius: 12px`, concave tab ears, drag ghost, new-tab button). `BrowserPanel.tsx` no longer renders tabs; Stage Manager rail owns pages. Dead Chrome chrome still documents the old visual language and can be reattached. `useBrowserTabLayout` / `useBrowserTabDrag` / `BrowserTabItem` are orphaned.  
**Plan:** Remove unused tab CSS/TSX from Browser. Overlay rail is the only tab UI.

#### M14b-07 · P1 · `BrowserPanel.module.css:210, 225–226, 348`
**Problem:** Drag ghost uses `--glass-shadow-elevated` (tokens: `none`) plus `rgba(0,0,0,0.28)`. URL input falls back to `--glass-border`. Glass is deprecated.  
**Plan:** `--tech-shadow-md`, `--tech-border`. No `--glass-*`.

#### M14b-08 · P1 · `BrowserPanel.module.css:9, 25, 80, 95, 109–110, 122, 208–209, 236, 253, 266–267, 280, 296, 307–308, 377, 425, 443`
**Problem:** BrowserPanel still styles with `--color-*` while overlay chrome and tokens rule say `--tech-*`. Two token families in one overlay.  
**Plan:** `--tech-bg-*`, `--tech-text-*`, `--tech-border`, `--color-hover-overlay` only where no tech alias exists.

#### M14b-09 · P1 · `BrowserPanel.tsx:37–46` · `en.ts` loading key
**Problem:** Loading is a full-viewport scrim + `Loading…` text. No progress, no URL. Reload icon spins; overlay copy is generic.  
**Plan:** Toolbar-local: spinner on Reload + URL stays visible. Overlay only if viewport is empty. Error: status + Reload, not a lone string.

#### M14b-10 · P1 · `BrowserPanel.tsx:43–45`
**Problem:** Load failure shows raw `activeTab.error` (Chromium `errorDescription`) with no next action.  
**Plan:** Mapped title + URL + Reload / Open external.

#### M14b-11 · P1 · `en.ts:399–400` · `BrowserPanel.tsx:28–32`
**Problem:** Empty title is `'Browser'`, duplicating overlay header. Description tells the user to use “the Browser sidebar” while the sidebar is a 40px rail.  
**Plan:** Title = task (“Open a local URL”). Action focuses the URL field. No second “Browser” heading.

#### M14b-12 · P1 · `BrowserHtmlDocView.tsx:109–116` · `en.ts:408–409`
**Problem:** Docs empty: “HTML documents” + “Agent-generated HTML docs appear here.” No create/next step. EmptyState primitive supports `action`.  
**Plan:** One line + “New HTML doc” matching the rail plus button.

#### M14b-13 · P1 · `BrowserSidebar.module.css:20`
**Problem:** Mode bar `border-bottom: 1px solid var(--tech-border)` on a rail whose shared chrome separates by surface (`--tech-edge`). Extra hairline in a 40px strip.  
**Plan:** `--tech-edge` or tone only.

#### M14b-14 · P1 · `BrowserSidebar.tsx:85, 129, 181`
**Problem:** Nested `role="tablist"` (mode bar + page/doc list) without `aria-controls` / tabpanels. Keyboard model is incomplete versus ARIA tabs.  
**Plan:** One tablist, or toolbar + listbox. Pair tabs with the viewport panel.

#### M14b-15 · P1 · `BrowserTabItem.tsx:51–59, 70–80`
**Problem:** Tab is a `div role="tab"` with no `tabIndex`, no keyboard activate. Close `X` has no `aria-hidden`. Dead code, still a11y debt if restored.  
**Plan:** Delete with the unused tab bar, or rebuild on `ui` tab strip primitives.

#### M14b-16 · P1 · `BrowserPanel.module.css:239–242`
**Problem:** Compressed tab title mask uses `#000`. Unused with the tab bar, still a hardcoded mask color.  
**Plan:** Remove with tab CSS, or `black` only as mask luminance if tabs return.

#### M14b-17 · P1 · `BrowserOverlay.module.css:37–41` vs `graphOverlayHeader.module.css`
**Problem:** Overlay title restyles `h2` locally. Header title should be the shared title slot only. Duplicate title styles drift from other overlays.  
**Plan:** Use shared header title class; local `.title` only if size must match `--font-size-sm`.

#### M14b-18 · P1 · `sample/browserDocShell.ts:113, 95`
**Problem:** Sample docs: pill chips `999px`, hero `28px`. Marketing document chrome inside an IDE overlay.  
**Plan:** `--radius-sm` chips; hero ≤ 20px (`--font-size-xl`).

#### M14b-19 · P1 · `browserHtmlDocNavigation.ts:19, 22` · `sample/browserDocShell.ts:79`
**Problem:** TOC current state uses `inset 2px 0 0` accent bar + `rgba(128,128,128,0.16)` fallback. Heavy indicator for a quiet overlay.  
**Plan:** Background `--tech-bg-muted`, no inset bar.

#### M14b-20 · P1 · `BrowserPanel.module.css:418–427`
**Problem:** Loading/error overlay mixes `--color-bg-base` at 88% — another scrim on the card. Pointer-events none, so the page underneath stays interactive while looking blocked.  
**Plan:** Opaque `--tech-bg-canvas` only when there is no painted page. Else toolbar status.

#### M14b-21 · P1 · `BrowserToolbar.tsx:33–86`
**Problem:** Ghost `Button` sm is correct reuse, but URL field is a one-off module style with glass fallbacks. Toolbar padding `--space-xs` / `--space-sm` is fine; surface color is not (see M14b-01).  
**Plan:** After tokenizing chrome, keep Button; URL field `--tech-bg-muted` + `--tech-border`.

---

### P2

#### M14b-22 · P2 · `BrowserPanel.module.css:18–20`
**Problem:** `--tab-radius: 12px` exceeds overlay card `8px` and token `--radius-lg`. Unused but still in the module.  
**Plan:** Delete with tab strip.

#### M14b-23 · P2 · `BrowserOverlay.module.css:51`
**Problem:** Close radius `4px`; overlay/header controls elsewhere use 4px, token `--radius-sm` is 6px.  
**Plan:** `--radius-sm` for icon buttons, matching Github Graph close.

#### M14b-24 · P2 · `BrowserSidebar.tsx:85` vs `403` i18n
**Problem:** Mode tablist `aria-label` is `browser.sidebar.title` (“Browser”), same as the rail nav. Screen readers hear Browser / Browser.  
**Plan:** “Pages or documents”.

#### M14b-25 · P2 · `BrowserHtmlDocView.tsx:41–42` comment
**Problem:** Implementation comment documents the white-backdrop bug. Product still ships `#fff` as the cure’s background.  
**Plan:** After M14b-02, drop the comment; canvas token is the contract.

#### M14b-26 · P2 · `ui/EmptyState.module.css:24, 30`
**Problem:** EmptyState title `16px` / desc `13px` vs overlay chrome `12px`. Browser empty is louder than the frame header. (Shared primitive; Browser is the consumer in this module.)  
**Plan:** EmptyState uses `--font-size-sm` / `--font-size-md` tokens.

#### M14b-27 · P2 · `sample/BrowserHtmlDocSampleLauncher.module.css:43`
**Problem:** 8px `S` mark, same as Github launcher.  
**Plan:** Dot or 10px.

#### M14b-28 · P2 · `BrowserPanel.module.css:448–449`
**Problem:** Reload spin `0.8s linear infinite`. Reduced-motion disables it. Acceptable if scoped to the icon; still faster/quieter at `--duration` cadence is unnecessary — keep icon spin only. No change required if M14b-09 removes the viewport scrim.

#### M14b-29 · P2 · `BrowserWebview.tsx` (host chrome only)
**Problem:** Webview is a native page; workbench cannot theme remote sites. Viewport `--color-bg-base` may flash until first paint (same class as HTML `#fff`).  
**Plan:** Viewport `--tech-bg-canvas`; loading placeholder on canvas, not white.

#### M14b-30 · P2 · `sample/browserDocShell.ts:20` `--link: #8cb4ff`
**Problem:** Link blue is the only saturated hue in the sample shell. Quiet Precision links can be underline + primary text.  
**Plan:** `--tech-text-primary` + underline on hover.

---

## Hex / off-token inventory (actionable)

### M14a GithubGraph
| Location | Values |
|---|---|
| `swimlaneRailPath.ts:17–24` | 8 lane hexes |
| `GithubGraphOverlay.module.css` | `#f59e0b`, `#34d399`, `#22c55e`, `#ef4444`, `#fca5a5`, `#9ca3af`, `#64748b`, `#94a3b8`, `#a1a1aa`, `#a855f7`, `#14b8a6`, `#000` |
| `GithubGraphDetailPanel.module.css` | `#000`, `#fca5a5` (7 uses) |
| `GithubHistorySwimlane.module.css` | `#22c55e`, `#ef4444`, `#3b82f6`, `#93c5fd`, `#f59e0b`, `#fbbf24` |
| `GithubCommitAccordion.module.css` | `#fca5a5`, `#22c55e`, `#ef4444`, `#a78bfa`, `#fbbf24`, `#f59e0b`, `#60a5fa`, `#3b82f6` |

### M14b Browser
| Location | Values |
|---|---|
| `BrowserPanel.module.css` | `#1c1c24` ×2, `#ffffff` ×2, `#000` mask, `rgba(0,0,0,0.28)`, `#fff` iframe |
| `sample/browserDocShell.ts` | full local palette + `#2a2a2a`, `#141414`, `#8cb4ff`, `#ececec` |
| `browserHtmlDocNavigation.ts` | `rgba(128,128,128,0.16)` |

---

## Repair order (do not implement in this pass)

1. **Tokens:** kill hex in M14a lanes/kinds/chips and M14b `#1c1c24` / `#fff`.  
2. **Frame:** one-row headers; Browser panel surface = frame card; seams `--tech-edge`.  
3. **Light theme:** replace `#fca5a5` and pale PR/WIP pills.  
4. **Copy/a11y:** i18n leaks, empty/error next actions, `:focus-visible` gaps.  
5. **Debt:** unused Browser tab chrome, unused Github header CSS, sample ship-copy in product headers.

Open **Workbench → Function Map → Story** after a later implementation checkpoint if the feature map is synced.


---

# M14c — Agent Flow / Pool / Workforce

# M14c — Agent Flow / Pool / Workforce UI/UX Audit

**Mode:** read-only. **Scope:** `projectos/workbench/src/components/AgentFlow/**` and `projectos/workbench/src/components/AgentWorkforce/**`. **Standard:** Quiet Precision; agent status readable at a glance; `--tech-*` / semantic tokens; color never the sole indicator; no hardcoded `#fff`, `#3fb950`, `#f85149`.

**Token contract used as baseline** (`styles/tokens.css`): `--color-success` dark `#3a9a58` / light `#2f9e4f`; `--color-error` `#c94f47` / `#d44a42`; `--color-warning` `#c99214` / `#d4890a`; `--radius-sm` 6px cards/buttons, `--radius-md` 8px overlays; `--radius-pill` aliases `--radius-sm` (6px); `--font-size-xs` 11px. `--color-danger` is not a token. `--color-border-strong` is not a token.

**Live vs leftover:** production Pool lanes render `AgentPoolDecisionPath` + `AgentPoolDecisionTree`. `AgentPoolMiniWaterfall`, `AgentPoolSpanInspector`, and `AgentFlowStepDetail` are not imported by production UI (tests / dead surfaces still ship the GitHub hex). Workforce cards sit outside Agent Flow but are in this module.

---

## Severity snapshot

| Sev | Theme | Count (grouped findings) |
|---|---|---|
| P0 | Hardcoded GitHub / non-token status colors on live Pool + Timeline + Chat activity; jump menu clipped; Done on live lanes; history “current” painted as running | 18 |
| P1 | Radius 8 vs 6/4/5/999; copy/i18n; alignment; a11y focus; policy-as-failed; Workforce primitives | 42 |
| P2 | Dead CSS, orphaned waterfall/inspector, 10px type, easing literals, leftover glass names | 18 |

---

## Appendix A — Every hardcoded color in scope

### `AgentFlow/AgentPool/AgentPoolRow.module.css`

| Lines | Value | Role |
|---|---|---|
| 52 | `#fff` | Avatar initials |
| 53 | `hsl(var(--pool-agent-hue, 210) 48% 40%)` | Specialist avatar fill |
| 58 | `hsl(..., 210) 18% 32%)` | General avatar fill |
| 62 | `hsl(..., 168) 42% 36%)` | Compose avatar fill |
| 86 | `var(--color-success, #3fb950)` | Running/continuing presence dot |
| 97 | `var(--color-error, #f85149)` | Error presence dot |
| 124, 520, 571, 677, 787 | `rgba(255, 255, 255, 0.16)` | Hover/border/dot fallback (dark-only; light theme needs `rgba(0,0,0,0.16)`) |
| 186 | `#3fb950` | Running status label |
| 195 | `#f85149` | Error status label |
| 319 | `rgba(0, 0, 0, 0.35)` | Jump menu shadow fallback (token is `0.28` dark / `0.08` light) |
| 420 | `#f85149` | Warn KPI value |
| 597 | `#fff` | Kind swatch default mix |
| 601–617, 632 | `#6ea8fe` `#34c5ae` `#9b9df5` `#6fcf8e` `#e0b04a` `#e079c8` | Pool-kind fallbacks (match **dark** tokens; light tokens differ) |
| 644 | `#f85149` | Retry-failed hint |
| 797 | `#3fb950` | Current history pill border |
| 801 | `#f85149` | Failed history pill |
| 806 | `#3fb950` | Running / current history pill |

### `AgentFlow/AgentPool/AgentPoolPanel.module.css`

| Lines | Value |
|---|---|
| 40–42 | `#3fb950`; line 42 also mixes with `#fff` |
| 69 | `rgba(255, 255, 255, 0.16)` |
| 78–79 | `#d29922` (GitHub warning; token is `#c99214` / `#d4890a`) |
| 86 | `#3fb950` live dot |
| 119–120 | `#3fb950` |
| 124–125 | `#f85149` |

### `AgentFlow/AgentPool/AgentPoolDecisionTree.module.css`

| Lines | Value |
|---|---|
| 35 | `rgba(255, 255, 255, 0.16)` |
| 245–246, 264, 297, 347 | `#f85149` |
| 293, 343 | `#3fb950` |

### `AgentFlow/AgentPool/AgentPoolMiniWaterfall.module.css` (orphaned from live lanes)

| Lines | Value |
|---|---|
| 17 | `#000` mix on track |
| 21 | `rgba(255, 255, 255, 0.16)` |
| 45, 55, 82 | `#9aa0a6` |
| 64, 145, 175 | `#fff` |
| 70–114 | pool-kind hex (same as row) |
| 120–121, 304, 335 | `#f85149` |
| 157 | `rgba(255, 255, 255, 0.92)` |

### `AgentFlow/AgentPool/AgentPoolSpanInspector.module.css` (orphaned)

| Lines | Value |
|---|---|
| 36, 72 | `#f85149` |

### `AgentFlow/AgentFlowPanel.module.css`

| Lines | Value |
|---|---|
| 291, 402 | `#3d9a62` (not GitHub, still hardcoded; not the token) |
| 297 | `var(--color-danger, #c24b4b)` (`--color-danger` does not exist) |

### `AgentFlow/AgentActivitySummaryRow.module.css`

| Lines | Value |
|---|---|
| 45 | `var(--color-danger, #f87171)` |

### `AgentWorkforce/AgentAssemblyCard.module.css`

| Lines | Value |
|---|---|
| 37 | `#b45309` |
| 98–99 | `#b45309` (no token at all) |
| 103–104 | `#2563eb` |
| 110–111 | `#b45309` |
| 113 | `#92400e` |
| 204 | `#2563eb` |
| 205 | `#fff` |
| 222–223 | `#16a34a` |

### `AgentWorkforce/AgentDraftCard.module.css`

| Lines | Value |
|---|---|
| 78 | `#111` |

`AgentPoolDecisionPath.module.css`, `AgentPoolPanel` token mixes that already use `--tech-*` without hex, `AskTraceView`, Inspector, StepRow, ActionRow, ActivityDetails, Overlay, SampleToolbar, and `AgentPicker.module.css` have **no hardcoded hex** (they still have radius / copy / focus issues below).

---

## Appendix B — Radius map (8 vs 6 vs 4 vs 5 vs 999)

| Surface | Radius | File:lines | Standard |
|---|---|---|---|
| Pool lane card | **8px** | `AgentPoolRow.module.css:8` | Cards should be `--radius-sm` 6px; 8px is overlay (`--radius-md`) |
| Pool identity / avatar / jump | 6px | `:33`, `:45`, `:113`, `:317` | Matches cards |
| Jump item, lens, crumb, drill | 4px | `:327`, `:449`, `:507`, `:724` | Controls historically 4px; workbench `Button` is 6px |
| Kind chip, kind swatch, history pill | **999px** | `:558`, `:596`, `:774` | `--radius-pill` is 6px |
| Pool header live / clock | **999px** | `AgentPoolPanel.module.css:39`, `:56` | Same |
| Summary chip | 6px | `:111` | Matches cards |
| MiniWaterfall track | **5px** | `AgentPoolMiniWaterfall.module.css:16` | Unique in module |
| MiniWaterfall bars | 999px | `:44`, `:141` | Pill |
| MiniWaterfall row | 6px | `:265` | Cards |
| Decision type chip | 4px | `AgentPoolDecisionPath.module.css:110` | |
| Decision key-only / tags / reasons | **999px** | `AgentPoolDecisionTree.module.css:22`, `:217`, `:421` | |
| Decision row / main / detail | 6px | `:78`, `:144`, `:354` | |
| Decision chevron | 4px | `:118` | |
| Span inspector | 6px | `AgentPoolSpanInspector.module.css:5` | |
| Flow panel timeline pieces | mixed 0 / 6 / `var(--radius-sm)` | `AgentFlowPanel.module.css` many `:44`–`:463` | Unboxed timeline vs 6px reasoning |
| Overlay close | 4px | `AgentFlowOverlay.module.css:29` | |
| Inspector close / correction | 4px / 6px | `AgentFlowInspector.module.css:72`, `:150`, `:201` | |
| Step / activity / action chevron | 4px | `AgentFlowStepRow.module.css:53`, `AgentActivityDetails.module.css:49`, `AgentActionRow.module.css:38` | |
| Correction banner | 6px | `AgentFlowCorrectionRow.module.css:6` | |
| Sample toggle / badge | 4px | `AgentFlowSampleToolbar.module.css:17`, `:47` | |
| Assembly card | **8px** | `AgentAssemblyCard.module.css:8` | Same 8 vs 6 as Pool |
| Assembly inner / buttons | 6px | `:60`, `:109`, `:150`, `:167`, `:189`, `:221` | |
| Assembly badges | **999px** | `:92` | |
| Draft card | **6px** | `AgentDraftCard.module.css:8` | Inconsistent with Assembly 8px |
| Draft chips / buttons | 4px | `:46`, `:68` | vs Assembly 6px |
| Picker | `var(--radius-sm)` | `AgentPicker.module.css` | Closest to the standard |

---

## P0 findings

### M14c-01
**P0** · `components/AgentFlow/AgentPool/AgentPoolRow.module.css:86, 97, 186, 195, 420, 644, 797, 801, 806`  
**Problem:** Live collapsed lanes, KPI warn, retry hint, and history pills fall back to GitHub `#3fb950` / `#f85149`. Dark tokens are `#3a9a58` / `#c94f47`; light are `#2f9e4f` / `#d44a42`. If a token fails to resolve, success/error chrome becomes neon GitHub, not Quiet Precision.  
**Plan:** Drop every hex fallback. Use `var(--color-success)` and `var(--color-error)` only (or `--tech-success` / `--tech-error`). Pair each color with label/icon already present; do not introduce new color-only cues.

### M14c-02
**P0** · `components/AgentFlow/AgentPool/AgentPoolPanel.module.css:40–42, 78–79, 86, 119–125`  
**Problem:** Live badge, live dot, paused clock, and summary chips use `#3fb950`, `#d29922`, `#f85149`. Line 42 mixes success with `#fff`, which on light theme lightens toward white instead of `--tech-text-primary`.  
**Plan:** Token-only mixes: `color-mix(in srgb, var(--color-success) 88%, var(--tech-text-primary))`. Paused clock: `var(--color-warning)`. Keep “Live” / counts as text.

### M14c-03
**P0** · `components/AgentFlow/AgentPool/AgentPoolDecisionTree.module.css:245–246, 264, 293, 297, 343, 347`  
**Problem:** Expanded Pool (the live lens) still carries GitHub success/error fallbacks on failed tags, failed bubbles, verify chips, and evidence status. This is the primary glance surface after expand.  
**Plan:** Same token strip as M14c-01. Keep `CircleAlert` / `CircleX` / status text so failure is never color-only.

### M14c-04
**P0** · `components/AgentFlow/AgentPool/AgentPoolRow.module.css:52`  
**Problem:** Avatar initials are hardcoded `#fff`. Light-theme `--tech-accent-foreground` is `#ffffff`, dark is `#141414`. Compose/general HSL fills (`:58`, `:62`) plus white type will fail contrast on some hues and ignore theme.  
**Plan:** `color: var(--tech-accent-foreground)` or a dedicated `--pool-avatar-fg` computed for both themes. Initials remain the identity cue; do not rely on fill hue alone.

### M14c-05
**P0** · `components/AgentFlow/AgentPool/AgentPoolRow.module.css:124, 520, 571, 677, 787` · `AgentPoolPanel.module.css:69` · `AgentPoolDecisionTree.module.css:35`  
**Problem:** Hover/strong-border fallback is dark-theme `rgba(255,255,255,0.16)`. Light `--tech-border-strong` is `rgba(0,0,0,0.16)`. A missing token paints a white hairline on light chrome.  
**Plan:** Use `var(--tech-border-strong)` with no rgba fallback, or `var(--tech-border)`.

### M14c-06
**P0** · `components/AgentFlow/AgentFlowPanel.module.css:291, 297, 402`  
**Problem:** Live-wait completed uses `#3d9a62`; failed/blocked/cancelled use nonexistent `--color-danger` then `#c24b4b`. Delegation child complete uses `#3d9a62` while error uses real `--color-error`. Same Timeline, two palettes.  
**Plan:** `var(--color-success)` / `var(--color-error)`. Status already has `runStatusLabel` text.

### M14c-07
**P0** · `components/AgentFlow/AgentActivitySummaryRow.module.css:45` · production consumer `ChatPanel`  
**Problem:** Error mark is `--color-danger, #f87171`. Complete vs error is a 6px dot: complete stays muted gray (`:33`), error turns red. Summary text does not change. Color is the only error signal.  
**Plan:** Token `--color-error`. Add a lucide error icon (or keep the summary string including failure). Complete mark should read as success with icon, not only a gray dot.

### M14c-08
**P0** · `components/AgentWorkforce/AgentAssemblyCard.module.css:37, 98–99, 103–104, 110–113, 204–205, 222–223`  
**Problem:** Tailwind hex throughout: warning `#b45309` / `#92400e`, accent `#2563eb`, success `#16a34a`, primary label `#fff`. Workbench accent is gray `#c4c4c8` / near-black `#111113`, not blue. Light `#92400e` on mixed muted fails Quiet Precision; dark `#fff` on `#2563eb` is a SaaS primary.  
**Plan:** `--tech-warning`, `--tech-accent`, `--color-success-subtle` / `--color-warning-subtle`, `--tech-accent-foreground`. Risk/missing/success still need icon + copy (already have i18n strings).

### M14c-09
**P0** · `components/AgentWorkforce/AgentDraftCard.module.css:78`  
**Problem:** Primary label fallback `#111` assumes a light accent. Dark theme accent is light gray; `#111` is acceptable only by coincidence of `--tech-bg-canvas` dark `#181818` vs fallback. Always-hardcoded dark ink on accent.  
**Plan:** `color: var(--tech-accent-foreground)`.

### M14c-10
**P0** · `AgentPoolRow.module.css:1–11` (`overflow: hidden`) + `:309–314` (`jumpMenu` `position: absolute`) + `AgentPoolJumpMenu.tsx:42–48`  
**Problem:** Context menu is painted inside `.row { overflow: hidden }`. The menu opens downward from `.agentBtnWrap` and is clipped by the card, so jump targets can be unreachable.  
**Plan:** Portal the menu, or set `.row { overflow: visible }` and clip only the expand shell. Keep `z-index` above neighboring lanes.

### M14c-11
**P0** · `components/AgentFlow/AgentPool/AgentPoolRow.tsx:137–138, 350–366`  
**Problem:** `showDone = task.status !== 'reviewing'`. Done is shown on `running`, `continuing`, `error`, `complete`, and `awaiting_user_done`. Primary variant only on awaiting/complete; running still shows a secondary Done. Status “Running” plus a Done control is not glance-readable as live work.  
**Plan:** Show Done only for `awaiting_user_done` (and maybe `complete` if that is the accept path). Running/continuing: no Done. Error: Retry/Dismiss with distinct copy, not Done.

### M14c-12
**P0** · `components/AgentFlow/AgentPool/AgentPoolHistoryStrip.tsx:57–68` · `AgentPoolRow.module.css:796–807`  
**Problem:** Current-run pill is hardcoded `data-status="running"` and label status is always `live` (`Live` in both locales). `.historyPillCurrent` and `[data-status='running']` force success green even when the live lane is `error`, `awaiting_user_done`, or `complete`.  
**Plan:** Drive `data-status` from `task.status`. Label with `agentFlow.pool.status.*`. Paint complete muted, error error-token, awaiting accent. Keep the status word in the pill.

### M14c-13
**P0** · `components/AgentFlow/AgentPool/AgentPoolRow.module.css:83–98` vs `:138`  
**Problem:** Presence dot is hidden (`opacity: 0`) for `complete`, `queued`/default, and any status not in running/continuing/awaiting/reviewing/error. Complete has a text badge, but the avatar cue disappears. Quiet Precision needs status readable at a glance on the avatar row.  
**Plan:** Show a muted/success/error dot for complete/error/idle as well, still backed by the status label. Do not hide the only shape cue on finished lanes.

### M14c-14
**P0** · `components/AgentFlow/AgentPool/AgentPoolMiniWaterfall.module.css:17, 45, 64, 70–121, 145, 157, 175, 304, 335`  
**Problem:** Orphaned but shipped Gantt still uses `#000`, `#fff`, `#9aa0a6`, pool-kind dark hex, and `#f85149`. Compact bars are `aria-hidden`; kind is color-only on the track (comment at `:117` admits failure is the only recolor; kind hues have no shape). Compact title omits failed wording (`AgentPoolMiniWaterfall.tsx:122–126`).  
**Plan:** Either delete with the unused Timeline lens, or token-bind and add kind pattern/icon. Compact `title` must include failed/running, not only duration.

### M14c-15
**P0** · `components/AgentFlow/AgentPool/AgentPoolSpanInspector.tsx:38–39, 46, 53` · `.module.css:36, 72`  
**Problem:** Inspector prints raw `span.status`, `span.kind`, `span.timingQuality` (`running` / `model` / `exact`). Badge uppercases English. Error color fallback `#f85149`. Duration helper hardcodes `ms`/`s`/`m`.  
**Plan:** If revived, i18n status/kind/timing and `formatElapsed`. Tokens only. Until then, treat as dead UI that still violates the color rule.

### M14c-16
**P0** · `components/AgentFlow/AgentPool/AgentPoolDecisionTree.tsx:356–359`  
**Problem:** Policy chip is `data-status="failed"` for every policy decision, including “Needs approval”. Failed CSS (`DecisionTree.module.css:244–247`) paints error red. Approval is not a failure.  
**Plan:** `data-status` from policy (`ask` / `deny`) or `pending` / warning. Deny may use error; ask uses warning + “Needs approval”.

### M14c-17
**P0** · `components/AgentFlow/AgentPool/AgentPoolRowExpand.tsx:93–108` · `AgentPoolRow.module.css:419–421`  
**Problem:** Verify fail **and** retries `> 0` both set `data-warn`, which colors the KPI with error red. Retries are not errors; verify skip/none stay default. Color is doing too much, and retries have no icon (errors KPI has `CircleAlert`).  
**Plan:** Split `data-tone='error' | 'warn' | 'neutral'`. Retries use warning token + retry icon. Keep the numeric label.

### M14c-18
**P0** · `components/AgentFlow/AgentFlowPanel.module.css:285–298`  
**Problem:** Live-wait queued/running/waiting share default accent (`.liveWaitStatus` `:285–288`). Completed/failed override color. Queued vs running is the same hue; only the i18n word differs. Easy to miss at a glance in a wait list.  
**Plan:** Distinct tokens per wait state (muted queued, accent running, success done, error fail) **and** keep the status word. Optional icon per state.

---

## P1 findings

### M14c-19
**P1** · `AgentPoolRow.module.css:8` vs inner `6px` at `:33,:45,:113,:317,:442` · `AgentAssemblyCard.module.css:8` vs inner 6px · `AgentDraftCard.module.css:8` at 6px  
**Problem:** Overlay-class 8px cards sit inside Agent Flow / chat. Draft is 6px; Assembly and Pool rows are 8px. Nested 8px card inside padded panel is a box-in-box.  
**Plan:** Lane/workforce cards → `var(--radius-sm)` (6px). Reserve `var(--radius-md)` for overlays/dialogs.

### M14c-20
**P1** · `AgentPoolRow.module.css:558, 596, 774` · `AgentPoolPanel.module.css:39, 56` · `AgentPoolDecisionTree.module.css:22, 217, 421` · `AgentAssemblyCard.module.css:92` · `AgentPoolMiniWaterfall.module.css:44, 141`  
**Problem:** 999px pills while `--radius-pill` is 6px. Product copy even warns against full pills unless the system uses them. Pool/decision/assembly still pill everything.  
**Plan:** Chips/badges → `var(--radius-sm)` unless a control is semantically circular (avatars, dots).

### M14c-21
**P1** · Radius 4px controls: `AgentPoolRow.module.css:327, 449, 507, 724` · Decision chevron `:118` · Overlay/Inspector/Sample/Step chevrons · Draft buttons `:68` vs Assembly `:189` (6px) vs `ui/Button` 6px  
**Problem:** Three control radii in one module. Done on a Pool row uses `Button` (6px); workforce uses 4px or 6px custom buttons.  
**Plan:** Controls and primary/secondary buttons → `var(--radius-sm)`. Chevrons may stay 4px only if documented as icon-hit targets.

### M14c-22
**P1** · `AgentPoolMiniWaterfall.module.css:16`  
**Problem:** Unique 5px track radius.  
**Plan:** 6px or 4px inner, consistent with chips.

### M14c-23
**P1** · `i18n/locales/zh.ts:3389–3392, 3436, 3441, 3602` vs en `3434–3437, 3487`  
**Problem:** zh still English: `Agent Pool`, `Live`, `Done`, summary label `Agents`. Status `awaiting_user_done` is `可点 Done`. Mixed script on the glance row.  
**Plan:** zh: `Agent 池`, `实时`, `完成`, `个 Agent`, `可验收` / `待确认完成`. Keep English only for product names that stay Latin by rule.

### M14c-24
**P1** · `AgentFlowOverlay.tsx:59, 71–72` + `AgentFlowPanel.tsx:168`  
**Problem:** Overlay chrome and panel `h2` both render `agentFlow.title`. Double heading, same copy.  
**Plan:** Overlay keeps the title; panel `h2` becomes the active view (`Timeline` / pool title) or is visually hidden with `aria`.

### M14c-25
**P1** · `en.ts:3332` · `zh.ts:3287` · `AgentFlowPanel.tsx:53–54`  
**Problem:** Idle empty title equals the panel title (`Agent Flow` / `Agent 流程`). Empty state does not say there is no run.  
**Plan:** Empty title like “No run yet” / “还没有运行”; keep the product name in the overlay.

### M14c-26
**P1** · `en.ts:3333` · used by `emptyFlowCopy`  
**Problem:** Start-error empty title is `Something went wrong` (zh `出错了` is fine). Generic, not Agent Flow specific.  
**Plan:** `This run could not start` + the start error as description.

### M14c-27
**P1** · `AgentFlowStepRow.tsx:90` · `AgentFlowInspector.tsx:90–91` · `AgentFlowStepDetail.tsx:74–75`  
**Problem:** Visible kind is `step.kind.replace(/_/g, ' ')`. Labels already go through `agentFlowStepLabel` + `stepKind` i18n. Inspector shows raw `step.label` instead of `agentFlowStepLabel`. zh users see English snake-case kinds.  
**Plan:** Kind line = `messages.agentFlow.stepKind[kind]`. Inspector title = `agentFlowStepLabel(...)`.

### M14c-28
**P1** · `AgentPoolPanel.tsx:90` · `projectAgentPool.ts:606`  
**Problem:** Hardcoded title `'Agent run'` for disk pool / fallback. Surfaces in hover/mission.  
**Plan:** `ts('agentFlow.pool...')` or reuse `agentFlow.title`.

### M14c-29
**P1** · `i18n` pool expand strings `en.ts:3443–3445` / zh `3397–3399` · `AgentPoolRow.tsx:139–143`  
**Problem:** Aria still says “Expand agent timeline” while the lane shows a decision path, not a waterfall. Tests assert no `compactTrack`.  
**Plan:** “Expand agent details” / “展开 Agent 详情”.

### M14c-30
**P1** · zh `3401, 3404, 3413, 3417, 3475–3482`  
**Problem:** zh pool still has `Major Action 与 Span`, `Span`, `Token`, `Pool 运行`, `Span 详情`.  
**Plan:** Translate to 主步骤 / 片段 / 用量 / 池运行 / 片段详情, matching the already-translated kind labels.

### M14c-31
**P1** · `AgentDraftCard.tsx:96–123`  
**Problem:** Asset kits always use `pack.nameZh` / `descriptionZh`. English UI shows Chinese names. Active state is `'✓ '` / `'+ '` plus inline opacity/border, not tokens.  
**Plan:** Locale-aware `name` / `description` (see `LoopNodeInspector`). Selected via `aria-pressed` + token border, not glyph prefixes.

### M14c-32
**P1** · `AgentPicker.tsx:65`  
**Problem:** General Agent uses `Sparkles`. Specialists use `Bot`. Sparkles reads as “AI magic”, not a coding agent.  
**Plan:** `Bot` or a neutral lucide agent mark for General; keep specialists `Bot` or a distinct but quiet icon.

### M14c-33
**P1** · `zh.ts:5492, 5497` · en `myAgents: 'My Agents'`  
**Problem:** zh `我的 Agents` / `正在加载 Agents…`.  
**Plan:** `我的 Agent` / `正在加载 Agent…`.

### M14c-34
**P1** · `AgentActionRow.tsx:90, 240, 308–312, 336`  
**Problem:** Localized path still emits `'truncated'` / `'complete'` for memory index; attached count suffix ` explicit`; timestamps `toLocaleTimeString(undefined, …)` ignore workbench locale.  
**Plan:** i18n those three strings; format time with `locale` from `useI18n()`.

### M14c-35
**P1** · `AgentActivityDetails.tsx:195, 223–225, 241, 255`  
**Problem:** Raw `detail.status`, `exit ${code}`, ` ms`, raw `file.disposition`. Shell metadata is not glance-readable in zh.  
**Plan:** i18n status/exit/duration/disposition. Keep monospace for the command.

### M14c-36
**P1** · `AgentAssemblyCard.tsx:171, 179, 221`  
**Problem:** Binding chips print raw `binding.kind` and `binding.trustTier` (`mcp`, `community`…).  
**Plan:** i18n maps for kind and trust tier.

### M14c-37
**P1** · `AgentPoolRow.module.css:335–339, 785–789`  
**Problem:** `.jumpItem` and `.historyPill` set `outline: none` on `:focus-visible` and only change background/border. Keyboard focus is weaker than `.main` / `.lensBtn` which use `--tech-shadow-focus`.  
**Plan:** Add `box-shadow: var(--tech-shadow-focus)` on those `:focus-visible` rules.

### M14c-38
**P1** · `AgentWorkforce/*.module.css` (no `:focus-visible` in the folder) · `AgentPicker.tsx` listbox buttons  
**Problem:** Assembly, Draft, and Picker buttons rely on UA outline or none. No `--tech-shadow-focus`.  
**Plan:** Shared focus ring on `.primary`, `.secondary`, `.item`, `.createItem`, `.exportBtn`, asset chips.

### M14c-39
**P1** · `AgentFlowStepDetail.tsx:71` · `AgentFlowInspector.tsx:115–121`  
**Problem:** Close is a bare `×` with no `aria-label` on StepDetail. Inspector reuses `agentFlow.close` (“Close Agent Flow”) for unpinning a step. StepDetail close has no `:focus-visible`.  
**Plan:** `aria-label` = close details / clear selection. Focus ring. Prefer lucide `X` like the overlay.

### M14c-40
**P1** · `AgentPoolJumpMenu.tsx:15–36` · `AgentPoolRow.tsx:167–170`  
**Problem:** Jump menu opens only on context menu. Header is `role="button"` for expand. No keyboard opener; no visible “more” affordance.  
**Plan:** Overflow button with `aria-haspopup="menu"`; Shift+F10 / context menu still works. Menu items already have labels.

### M14c-41
**P1** · `AgentPoolRow.tsx:281–336`  
**Problem:** The expand control is a `div[role=button]` wrapping identity and the jump menu. Nested interactive content inside a button is invalid; Done is a real `Button` sibling, but identity is not a separate control.  
**Plan:** Real `<button>` for expand; identity as static text or a separate control. Jump menu outside the expand hit target.

### M14c-42
**P1** · `AgentPoolRow.module.css:27–31, 867–885`  
**Problem:** Desktop grid `28px minmax(220px, 340px) 1fr auto`. At 720px, areas are `'avatar agent done' / 'life life life'` but Done/`reviewingBadge` has no `grid-area: done`. Layout can collide or wrap unpredictably. Identity min 220px fights the decision path on mid widths.  
**Plan:** Assign `grid-area` to avatar, identity, life, and Done/reviewing. Revisit 220–340 identity floor against decision title ellipsis.

### M14c-43
**P1** · `AgentFlowPanel.module.css:87–91, 102–107, 165` vs `AskTraceView.module.css:1–3` / `AgentActivityDetails.module.css:1–3` vs Pool 720px  
**Problem:** Timeline column max 520px; Ask/Activity traces 720px; split stacks at 840px; Pool lanes reflow at 720px. Three breakpoints in one overlay.  
**Plan:** One content measure (e.g. 720) and one overlay breakpoint. Align Ask/Activity/Timeline widths.

### M14c-44
**P1** · `AgentFlowStepRow.module.css:183–187` (`margin-left: 28px`) vs `AgentActivityDetails.module.css:94` and `AgentActionRow.module.css:82` (`margin-left: 20px`) · `AgentFlowPanel.module.css:113, 200` (`30px`)  
**Problem:** Connector / phase indent / detail indent do not share one gutter. Timeline reads slightly ragged.  
**Plan:** One step gutter token (chevron 18 + gap + dot). Details and phase traces use the same inset.

### M14c-45
**P1** · `AgentFlowStepRow.tsx:9–16` · `AgentFlowStepRow.module.css:21–23`  
**Problem:** `STATUS_CLASS` maps `complete`/`running`/`error` to CSS modules that do not exist. Status is icon + opacity only. Warning/pending/skipped share 0.85 opacity. Complete vs running relies on Check vs pulse (OK) but selected/hover do not encode status.  
**Plan:** Keep icons (already not color-only). Add optional text status on the row for error/warning if opacity is the only extra cue.

### M14c-46
**P1** · `AgentFlowPanel.tsx:757–764`  
**Problem:** Delegated child `AgentFlowStepRow` uses `onSelect={() => undefined}`. The row looks selectable; click does nothing. `selected={false}` always.  
**Plan:** Select the child step into the inspector, or render a non-button row.

### M14c-47
**P1** · `AgentFlowOverlay.tsx:39–45`  
**Problem:** Escape always `closeAgentFlow`. Pool expand/decision selection/jump menu also listen for Escape (`JumpMenu`, DecisionTree). Overlay wins and closes the whole surface.  
**Plan:** Escape closes the innermost: menu → selection → overlay.

### M14c-48
**P1** · `AgentPoolPanel.module.css:77–80`  
**Problem:** Paused clock uses warning color. Pause is a user hold, not a warning.  
**Plan:** Pressed clock uses accent/muted, not `--color-warning`. Warning stays for real risk.

### M14c-49
**P1** · `AgentPoolPanel.tsx:417–429`  
**Problem:** Summary chips: total/awaiting have no tone; running uses `live` (green); errors use error tone. Awaiting review is visually identical to total. Glance summary under-signals “needs you”.  
**Plan:** `data-tone='awaiting'` with accent border + the word `review`. Do not use success green for awaiting.

### M14c-50
**P1** · `AgentPoolRow.module.css:184–196` vs `:189–192`  
**Problem:** `awaiting_user_done` and `reviewing` share accent. Both are “human needed” but one is Done and one is in review. Text differs; color does not.  
**Plan:** Distinct copy (already) plus a second shape: awaiting = accent, reviewing = muted with “In review”. Avoid a third rainbow.

### M14c-51
**P1** · `AgentPoolDecisionTree.tsx:368–376`  
**Problem:** Status tag omitted for `realized`. Realized is the quiet default (fine) but `unverified` / `pending` / `superseded` show tags while success is absence. Glance “done” is only missing a chip.  
**Plan:** Optional quiet “Realized” tag, or a check icon on realized rows so success is not only “no chip”.

### M14c-52
**P1** · `AgentPoolDecisionTree.tsx:407–418` · `.module.css:292–298`  
**Problem:** Verify chip is icon + `srOnly` text. Sighted users get color + icon (icon helps). Passed uses GitHub green fallback (P0). Tooltip has the word; the chip itself has no visible “Passed/Failed”.  
**Plan:** Show a short visible verify word at this density, or keep icon with `title` (already) and drop color fallbacks.

### M14c-53
**P1** · `AgentAssemblyCard.module.css:186–211` · `AgentDraftCard.module.css:65–86` vs `ui/Button`  
**Problem:** Workforce invents button chrome instead of `Button`. Disabled is opacity only. No loading lock besides copy `Working…`.  
**Plan:** Use `Button` primary/secondary/sm. Disabled + busy via the primitive.

### M14c-54
**P1** · `AgentAssemblyCard.tsx:146–147`  
**Problem:** Risk banner is a plain `div` with color. No `role="status"` / icon. Community risk is easy to miss.  
**Plan:** Warning banner with `AlertTriangle` + `role="status"`. Token warning, not `#92400e`.

### M14c-55
**P1** · `AgentAssemblyCard.tsx:207`  
**Problem:** Inline `style={{ marginTop: 8 }}` on suggest list.  
**Plan:** Class on `.suggestDetails .bindingList`.

### M14c-56
**P1** · `AgentPicker.tsx:52–56`  
**Problem:** `role="listbox"` with `<button role="option">`. No arrow-key handling, no `aria-activedescendant`. Mouse-only listbox. Squad checkboxes sit inside option rows.  
**Plan:** Either drop listbox and use a toolbar of buttons, or implement listbox keyboard. Squad: `role="group"` with checkbox + option.

### M14c-57
**P1** · `AgentPoolRow.module.css:149–168` · many pool files `font-size: 10px`  
**Problem:** Meta, status, KPI labels, chips sit at 10px; token `--font-size-xs` is 11px. Status at 10px is the glance label and is undersized.  
**Plan:** Status/summary/KPI labels → `var(--font-size-xs)`. Reserve 10px only if a density exception is documented.

### M14c-58
**P1** · `AgentFlowPanel.module.css:35–47, 40–48, 202, 210, 347`  
**Problem:** Timeline still mixes `--color-text-*` / `--color-bg-*` with `--tech-*` and leftover `--glass-border-subtle`. Quiet Precision theme is `--tech-*`. Glass names resolve today but signal the old language.  
**Plan:** `--tech-text-*`, `--tech-bg-*`, `--tech-border` everywhere in this module.

### M14c-59
**P1** · `AgentDraftCard.module.css:7` · `76`  
**Problem:** Fallbacks `--color-border-subtle` and `--color-border-strong`. Subtle is weaker than `--tech-border`; `--color-border-strong` is not defined.  
**Plan:** `--tech-border` / `--tech-border-strong`.

### M14c-60
**P1** · `en.ts:3422–3425` · sample toolbar  
**Problem:** Sample chrome is English-only in zh (`Sample`, `Sample · 上线前删除`). Dev-only, still user-visible.  
**Plan:** Localize or gate behind a DEV flag that never ships.

---

## P2 findings

### M14c-61
**P2** · `AgentPoolRow.module.css:233–247, 265–276, 427–474, 482–632, 653–742`  
**Problem:** Dead CSS: `.shortName`, `.lifeAction`, `.lifeActionInline`, `.spanKind`, `.lensSlot`, `.lensBar`, `.lensBtn`, `.waterfallToolbar`, `.kindLegend`, `.kindChip`, `.kindSwatch`, `.miniFlow`, `.miniStep`, `.drillBtn`, `.retryHint` (expand no longer uses waterfall/lens). Dead rules still contain GitHub hex and 999px.  
**Plan:** Delete unused selectors with the leftover waterfall CSS, or move waterfall rules next to MiniWaterfall.

### M14c-62
**P2** · `AgentPoolPanel.module.css:91–97` · `.hint` unused (`AgentPoolPanel.tsx` does not reference `styles.hint`)  
**Problem:** Dead hint style.  
**Plan:** Remove.

### M14c-63
**P2** · `AgentPoolMiniWaterfall.*`, `AgentPoolSpanInspector.*`, `AgentFlowStepDetail.*`  
**Problem:** Production Pool/Timeline do not import these. StepDetail is a parallel inspector with glass borders, × close, and `replace(/_/g, ' ')`. Waterfall tests keep the Gantt alive.  
**Plan:** Delete or re-home. Do not keep a second color system in dead files.

### M14c-64
**P2** · `AgentPoolRow.module.css:200, 245, 274, 285, 347, 407` · `AgentPoolPanel.module.css:88, 145`  
**Problem:** Motion uses `cubic-bezier(0.22, 1, 0.36, 1)`, raw `ease-out`, `ease-in-out` instead of `--ease-out` / `--duration-*`. Status breath uses `--ease-out` as a stand-in for ease-in-out.  
**Plan:** Token durations/easing. Breath: a named `--ease-in-out` if needed.

### M14c-65
**P2** · `AgentPoolPanel.module.css:34–47`  
**Problem:** Live badge `text-transform: uppercase` + `letter-spacing: 0.04em`. Quiet Precision titles are sentence case. zh `Live` stays Latin anyway.  
**Plan:** Sentence case, no uppercase.

### M14c-66
**P2** · `AgentFlowPanel.module.css:442–448` · `AgentFlowInspector.module.css:118–125` · `AgentPoolSpanInspector.module.css:30` · `AgentPicker.module.css:39`  
**Problem:** Section headings uppercase. Mixed with sentence-case Pool titles.  
**Plan:** Sentence case, `--font-size-xs`, secondary color (already close).

### M14c-67
**P2** · `AgentPoolRow.module.css:10, 319`  
**Problem:** Lane cards use `--tech-shadow-sm` plus jump shadow. Quiet Precision panels are mostly hairline, not lifted cards. Combined with 8px radius this reads as dashboard tiles.  
**Plan:** Hairline border, `box-shadow: none` on lanes. Overlay shadow only on the jump menu (`--tech-shadow-md`).

### M14c-68
**P2** · `AgentPoolRow.module.css:744–748`  
**Problem:** History mode is dashed border + `opacity: 0.96`. Nearly invisible mode change; dashed can read as “draft/disabled”.  
**Plan:** A “History” label in the toolbar (partially exists) and keep the live lane fully opaque.

### M14c-69
**P2** · `AgentPoolHistoryStrip.tsx:50`  
**Problem:** Run numbers padded to 3 digits (`001`). Fine for density; with `Live`/`Run` English in zh it looks like a debug id.  
**Plan:** `第 {n} 次` / `Run {n}` without forced `001` unless history is long.

### M14c-70
**P2** · `AgentPoolRowExpand.tsx:131–138`  
**Problem:** Empty expand aria is `decision.treeAria` even when there is no tree. Copy is `pathEmpty` plus raw `currentAction`.  
**Plan:** Separate empty aria. Prefer decision empty copy only.

### M14c-71
**P2** · `AgentPoolDecisionPath.tsx:86, 182–184`  
**Problem:** Failed decisions have `CircleAlert` + text. Key decisions have `Flag`. Realized current decision has no status word (`focusCopy` returns `status: null`). Glance “current decision is done” is title-only.  
**Plan:** Show realized/unverified status on the meta row for the collapsed path.

### M14c-72
**P2** · `AgentPoolDecisionTree.module.css:149`  
**Problem:** `.main { outline: none }` always, not only `:focus-visible`. Combined with the focus ring this is OK if the ring always applies; mouse users lose the default too.  
**Plan:** `outline: none` only on `:focus-visible`, with the ring.

### M14c-73
**P2** · `AgentFlowStepDetail.module.css:24–30, 62, 81, 108`  
**Problem:** Orphan detail uses 18px `×`, `--glass-border-subtle`, `--glass-border`.  
**Plan:** If kept, align with Inspector (lucide X, `--tech-border`, focus ring).

### M14c-74
**P2** · `AskTraceView.module.css:87–88`  
**Problem:** Truncation notice is italic-only.  
**Plan:** Regular type + the already localized truncated string. Italic is a weak sole cue.

### M14c-75
**P2** · `AgentFlowSampleToolbar.module.css:52`  
**Problem:** Sample badge uppercase + dashed 4px. Reads as a sticker, which is OK for DEV, but radius/type should still be tokens if it ships.  
**Plan:** Remove before ship, or token radius 6px.

### M14c-76
**P2** · `AgentAssemblyCard.module.css:11–12`  
**Problem:** `max-height: min(70vh, 640px)` + inner scroll inside chat. Footer actions can scroll out of view.  
**Plan:** Sticky footer; scroll only the binding list.

### M14c-77
**P2** · `AgentPicker.module.css:6–8`  
**Problem:** `min-width: 200px` on the picker can overflow compact chat submenus (compact class reduces max-height but default min-width remains unless `.compact` zeroes it at `:17`).  
**Plan:** Confirm compact always applies in chat; keep `min-width: 0` there.

### M14c-78
**P2** · `i18n/locales/zh.ts:2732` (sessions graph) vs `agentFlow.title` `Agent 流程`  
**Problem:** Graph chrome still says `Agent Flow` in zh while the overlay title is `Agent 流程`. Jump copy `打开 Agent Flow 时间轴` (`zh.ts:3443`).  
**Plan:** One zh product name everywhere (`Agent 流程` or keep Latin consistently).

---

## Alignment, glance, and copy (cross-cutting)

**Agent status at a glance**

| Status | Avatar dot | Badge text | Color | Extra cue |
|---|---|---|---|---|
| running / continuing | green dot + breath | yes | success (GitHub fallback) | pulse on label |
| awaiting_user_done | secondary | yes | accent | Done button always present |
| reviewing | secondary | yes | accent | reviewing badge, no Done |
| error | red dot | yes | error (GitHub fallback) | error border on row |
| complete | **hidden** | yes | default secondary | Done still shown |

Complete is the weakest glance state (dot off, badge default, Done still there).

**Color not sole indicator — remaining gaps**

- Activity summary error: color-only dot (M14c-07).
- Compact waterfall kind: color-only bars (M14c-14).
- Policy chip painted as failed (M14c-16).
- History current painted as running (M14c-12).
- Retry KPI uses error color without icon (M14c-17).
- Verify chip: icon + srOnly (acceptable if tokens fixed).
- Decision failed path: icon + text (good).
- Step row: icons (good).

**Box-in-box:** Agent Flow panel padding `var(--space-lg)` (`AgentFlowPanel.module.css:5`) then Pool list of 8px bordered shadowed lanes. Workforce 8px cards with 8px 12px margin inside chat.

---

## What already meets Quiet Precision

- Decision path uses text + scale + `CircleAlert`/`Flag`; failed status is not color-only (`AgentPoolDecisionPath.tsx`).
- Decision tree key rows use tint + border + Flag badge, not a colored side bar (comment in CSS).
- Pool status badge always has i18n text.
- Overlay close has lucide `X`, `aria-label`, and focus ring.
- `AgentPicker.module.css` uses tokens and `--radius-sm`.
- `AgentPoolDecisionPath.module.css` uses `--tech-error` without hex fallbacks.
- Reduced-motion blocks exist on Pool row, panel, decision path/tree, waterfall.

---

## Recommended fix order (do not implement in this pass)

1. Strip every hardcoded status/workforce hex (M14c-01–09, 14–15).  
2. Unclip jump menu; restrict Done; fix history current status (M14c-10–12).  
3. Cards 8→6; pills 999→`--radius-sm`; workforce `Button` + focus rings (M14c-19–21, 37–38, 53).  
4. i18n leftovers, duplicate titles, step kind, inspector labels (M14c-23–36).  
5. Alignment: 720 vs 840, gutters, mobile Done grid (M14c-42–44).  
6. Delete dead waterfall/inspector/step-detail CSS and unused Pool selectors (M14c-61–63).

No files were edited.


---

# M14d/e — Marketplace、Product Lab、Settings

# UI/UX Audit — M14d Marketplace + ProductLab · M14e Settings

**Scope:** `projectos/workbench/src/components/{Marketplace,ProductLab,Settings}/**`  
**Standard:** Quiet Precision · tokens only · Marketplace is a capability catalog, not a SaaS store · Settings is the copy-subtraction exemplar (labels, no redundant helpers)  
**Mode:** read-only. No files edited.

Module split used here:

| Module | Surfaces |
|---|---|
| **M14d** | Marketplace overlay, cards, detail, assets, capability prep |
| **M14e** | Settings panel + every section, plus ProductLab card / desktop drawer / session bar |

---

## Severity key

| Level | Meaning |
|---|---|
| **P0** | Breaks Quiet Precision identity, token contract, or copy-subtraction exemplar |
| **P1** | Visible inconsistency, leftover helper chrome, form misalignment, hardcoded color |
| **P2** | Dead CSS, leftover strings, a11y/i18n polish, reduced-motion gaps |

---

# M14d — Marketplace

Marketplace currently reads as an **app store**: auto-fill card grid, publisher brand tiles, pill chips, Install buttons on every tile, intro paragraphs, and a review carousel. Quiet Precision wants a **catalog of capabilities**: dense list or restrained rows, monochrome identity, install as a quiet action, no marketing copy.

## M14d-01 · P0 · Catalog is a SaaS store grid

**File:** `MarketplaceOverlay.module.css:138-143` · `MarketplaceCard.module.css:1-14` · `MarketplaceOverlay.tsx:1018-1216`

**Problem:** Catalog and installed views render `repeat(auto-fill, minmax(220px, 1fr))` elevated cards. Each card has icon + title + 2-line description + curated/community/installed pills + Install/Update/Uninstall. Hover lifts the whole tile. That is storefront merchandise, not a workbench catalog.

**Plan:** Replace the grid with a dense list (or 1-column rows): 28px monochrome icon, name, one metadata line, trailing install state. Keep the 2-line description on the **detail** surface only. Drop card hover-fill; use row hover like Settings nav.

---

## M14d-02 · P0 · Card chrome is product-tile, not tool-row

**File:** `MarketplaceCard.module.css:1-121` · `MarketplaceCard.tsx:52-119`

**Problem:**

- Radius `10px` (tech cards are `6px`; `--radius-sm`)
- Own `box-shadow: var(--tech-shadow-sm)`
- 44px colored logo + 2-line clamp description
- Footer actions always visible (“Buy / Install” store pattern)
- Empty description renders `—` (`MarketplaceCard.tsx:84-86`) — placeholder noise

**Plan:** One row height. Icon 28px, no shadow, radius `--radius-sm`. Actions appear on the selected/detail pane, or as a single trailing control. Empty description omitted.

---

## M14d-03 · P0 · Rainbow initials tiles (hardcoded brand hex)

**File:** `marketplaceIcons.ts:30-119, 172` · `MarketplaceListingIcon.tsx:28-34` · `MarketplaceListingIcon.module.css:37-42`

**Problem:** Fallback tiles paint publisher hues (`#E2574C`, `#00E9A3`, `#FF4785`, `#C084FC`, `#EC4899`, `#8B5CF6`, `#F43F5E`, `#10B981`, …) with `color: #fff` initials. That is store-app branding on a quiet IDE surface. Default accent `#A1A1AA` is also a hardcoded hex, not a token.

**Plan:** Fallback tile uses `--tech-bg-muted` + `--tech-text-secondary` initials. Publisher art only when a real icon file loads. No per-listing accent map.

---

## M14d-04 · P0 · Catalog intro + source helpers on every tab

**File:** `MarketplaceOverlay.tsx:1947-1952` · `MarketplaceOverlay.module.css:130-136` · `i18n/locales/en.ts:1690-1750` · `marketplaceKinds.ts:22-28`

**Problem:** Every catalog tab prints a long `*Intro` paragraph plus `Source: {source}`. Copy-subtraction exemplar is Settings: the tab label already names the kind. `agentsIntro` is a full marketing paragraph. Loading state also has unused `.loadingHint` CSS (`MarketplaceOverlay.module.css:176-181`) while the UI only shows a title.

**Plan:** Drop intro + source from the catalog body. If source/trust must stay, put it in the overlay chrome as a muted meta, not a paragraph. Keep community-risk copy on **detail** (where install is decided), not on the grid.

---

## M14d-05 · P1 · Pill / 999px radius system (store chips)

**Files:**

- `MarketplaceOverlay.module.css:90`
- `MarketplaceCard.module.css:101`
- `MarketplaceKindRail.module.css:62`
- `MarketplaceDetail.module.css:71, 219`
- `MarketplaceAgentDetailBody.module.css:29, 272, 397, 521`
- `MarketplaceWorkflowPreview.module.css:92`
- `LabCapabilityPrepPage.module.css:131`
- `LabDesktopPanel.module.css:26`

**Problem:** Tech theme radius is `4 / 6 / 8`. Marketplace badges, view toggles, chips, status pills, plan indices, and the Lab edge grip all use `999px`. View-mode tabs (`MarketplaceOverlay.tsx:1774-1793`) are pill buttons with accent fill when active — SaaS segmented-control language.

**Plan:** `--radius-sm` / `6px` everywhere. View mode as text tabs with an underline or muted fill, not pills.

---

## M14d-06 · P1 · `--tech-danger` is not a token

**Files:**

- `MarketplaceOverlay.module.css:205` → fallback `#c44`
- `MarketplaceDetail.module.css:244-245` → `#c44`
- `MarketplaceAgentDetailBody.module.css:119-120, 441, 522-524` → `#c44`
- `LabCapabilityPrepPage.module.css:145, 164` → `#c45c5c`
- `MarketplacePackImportDialog.module.css:116` → `var(--tech-danger, var(--tech-error))`

**Problem:** Tokens define `--tech-error` (`tokens.css:147, 321`), not `--tech-danger`. Every danger surface silently uses a 3-digit fallback that ignores theme.

**Plan:** `var(--tech-error)` and `--color-error-subtle` / `--color-error-border`. No hex fallbacks.

---

## M14d-07 · P1 · Lab prep success/warn hex fallbacks are wrong hues

**File:** `LabCapabilityPrepPage.module.css:139-150`

**Problem:** `--tech-success, #3d9a6a` and `--tech-warning, #c4923a` do not match tokens (`#3a9a58`, `#c99214`). Token missing would flash a different green/amber than the rest of the workbench.

**Plan:** Drop fallbacks; use `--tech-success` / `--tech-warning` only.

---

## M14d-08 · P1 · Assets panel: neon license colors + store kit grid

**File:** `AssetsMarketplacePanel.module.css:96-108, 233-241, 367-372` · `AssetsMarketplacePanel.tsx:712-768, 837-1087`

**Problem:**

- Kit cards are another merchandising grid with Equip primary buttons and role tags
- License badges: `#f59e0b`, `#34d399`, `#f87171` plus Tailwind-ish rgba borders — hardcoded, neon, not Quiet Precision
- Item cards: preview box + pin/install/copy/edit/promote/delete icon row (store product card)
- Filter chips use mixed radius (`4px` chips vs `6px` search)

**Plan:** Semantic license state with `--tech-warning` / `--tech-success` / `--tech-text-muted`. Kits as a compact list. Item actions: one trailing control; overflow menu if needed. Token-only colors.

---

## M14d-09 · P1 · Assets panel hardcoded English / non-i18n

**File:** `AssetsMarketplacePanel.tsx:649, 669-682, 771, 800, 814, 912, 994, 1018, 1042`

**Problem:** `aria-label="Asset kind"`, `"Capture mode"`, `"Asset source scope"`, `"Asset category"`, `"Repo asset origin"`, `"Tags"`, option labels `UI Component` / `Design Tokens` / …, pin/install aria `Pin ${item.name}`. Architecture rule: no hardcoded user-facing copy.

**Plan:** All through `ts()`. Option values stay machine keys; labels come from locale.

---

## M14d-10 · P1 · Assets `nameZh` / `summaryZh` / `descriptionZh` always preferred

**File:** `AssetsMarketplacePanel.tsx:91, 163, 937, 977`

**Problem:** Display always prefers Chinese fields even in `en` locale. Catalog identity flips language independently of Settings → Language.

**Plan:** Locale-select `name`/`nameZh` the same way agent samples already localize.

---

## M14d-11 · P1 · Agent detail is a talent-marketplace profile

**File:** `MarketplaceAgentDetailBody.tsx:523-551` · `MarketplaceAgentDetailBody.module.css:123-413` · `en.ts:1729-1736`

**Problem:** “Track record”, star ratings, “Would hire again”, sample reviews, carousel dots, “hire” copy. That is a freelance marketplace, not a capability catalog. `agentTrackRecordHint` admits samples are illustrative.

**Plan:** Replace track-record merchandising with factual blocks: responsibilities, deps, permissions, install steps. If samples remain, one quiet evidence list without stars/hire language.

---

## M14d-12 · P1 · Detail header is App Store hero

**File:** `MarketplaceDetail.tsx:112-145` · `MarketplaceDetail.module.css:39-59, 53-54` · `MarketplaceListingIcon.module.css:23-26`

**Problem:** 64px logo (`lg` radius `12px`), 16px title at weight `650` (token `semibold` is 600), pill badges, homepage accent link. Combined with fact-grid tiles (`MarketplaceDetail.module.css:132-145`, radius `8px`).

**Plan:** 32–36px icon, 13–14px title, badges as muted text. Facts as a two-column definition list without boxed tiles.

---

## M14d-13 · P1 · Card highlight animation ignores reduced-motion

**File:** `MarketplaceCard.module.css:21-36`

**Problem:** `marketplaceHighlight` 1.2s pulse has no `prefers-reduced-motion` guard. Overlay spinner does (`MarketplaceOverlay.module.css:196-200`).

**Plan:** Disable the pulse under reduced motion; keep a static accent border.

---

## M14d-14 · P1 · Compose dock is a second chat, not catalog chrome

**File:** `MarketplaceComposeDock.tsx:97-149` · `MarketplaceComposeDock.module.css:25-35`

**Problem:** Installed view docks a full composer (voice, mode chip “Agent compose”, send). Radius `12px` (`MarketplaceComposeDock.module.css:30`) exceeds overlay `8px`. Placeholder/mode-chip copy is product-y. Catalog surface becomes a chat storefront.

**Plan:** If compose stays, match workbench composer tokens exactly (radius, float surface). Copy: one field label, no mode merchandising chip. Prefer a quiet “Describe a workforce…” row over a second Chat dock.

---

## M14d-15 · P1 · Capability prep uses store rows + pill status

**File:** `LabCapabilityPrepPage.tsx:94-136` · `LabCapabilityPrepPage.module.css:17-23, 81-91, 121-135`

**Problem:** Hero is a summary sentence only (CSS still has unused `.heroTitle` / `.heroHint` at 25-47). Inventory rows are boxed cards on `--tech-bg-muted`. Status is uppercase 10px pills with fallback hues (see M14d-07). Infinite spin has **no** reduced-motion guard (`LabCapabilityPrepPage.module.css:184-191`).

**Plan:** List rows, not cards. Status as text + 12px icon. Kill unused hero CSS. Gate `.spin`.

---

## M14d-16 · P2 · Marketplace overlay dead CSS

**File:** `MarketplaceOverlay.module.css:20-30, 176-181`

**Problem:** `.subtitle` and `.loadingHint` are unused. Header no longer shows a subtitle (`MarketplaceOverlay.tsx:1700-1706`).

**Plan:** Delete unused rules.

---

## M14d-17 · P2 · Loading empty copy is generic

**File:** `MarketplaceOverlay.tsx:1968-1969, 2014-2015` · `en.ts:1819`

**Problem:** Empty catalog is `No catalog listings available.` Skill says empty states should say what the space is and the next action.

**Plan:** Kind-specific empty: “No MCP servers in this catalog. Paste a git URL or refresh.”

---

## M14d-18 · P2 · Pack import dialog uses `--scrim-heavy`

**File:** `MarketplacePackImportDialog.module.css:17`

**Problem:** `--scrim-heavy` is a glass-era alias. Rest of workbench uses `--tech-drop-scrim`.

**Plan:** `--tech-drop-scrim`.

---

## M14d-19 · P2 · Workflow preview helper on the graph page

**File:** `MarketplaceWorkflowPreview.tsx:45` · `en.ts:1774`

**Problem:** `Read-only preview · install to edit` is a helper under the tab. Graph emptiness is already obvious.

**Plan:** Drop the hint; keep graph.

---

## M14d-20 · P2 · Agent grid concatenates tagline + caps with newline

**File:** `MarketplaceOverlay.tsx:1131-1140`

**Problem:** Description is `tagline\ncaps` stuffed into a 2-line clamp. Capabilities disappear or collide. Store-card overflow.

**Plan:** Title + one muted metadata line (department · 2 tags). Caps on detail.

---

## M14d-21 · P2 · Kind rail is icon-only store nav

**File:** `MarketplaceKindRail.tsx:66-107` · `MarketplaceKindRail.module.css:1-16`

**Problem:** 44px icon rail with `title` tooltips. Fine for density, but counts are 9px pills. Skills uses `Sparkles` — decorative AI glyph, against Quiet Precision.

**Plan:** Keep rail if space-constrained; replace Sparkles with a skill/file icon. Counts as tabular text, not pills.

---

## M14d-22 · P2 · Detail fact values forced monospace

**File:** `MarketplaceDetail.module.css:157-163` · `MarketplaceAgentDetailBody.module.css:67-74`

**Problem:** Version, trust, transport, and human facts all render in mono. Mono should be for ids/commands.

**Plan:** Mono only for identifiers, URLs, commands.

---

## M14d-23 · P2 · Assets empty/loading centered

**File:** `AssetsMarketplacePanel.module.css:306-312`

**Problem:** `text-align: center` empty state is consumer-app. Workbench empties are left-aligned with the list.

**Plan:** Left-align; match Marketplace `.empty`.

---

## M14d-24 · P2 · Color swatch preview uses inline hex (acceptable data, not chrome)

**File:** `AssetsMarketplacePanel.tsx:867-871`

**Problem:** `style={{ background: hex }}` is asset **content**, not chrome. Keep it, but swatch chrome (border/radius) should stay tokenized (`AssetsMarketplacePanel.module.css:201-206` already is).

**Plan:** No change to content hex; do not reuse those hexes as UI chrome (see M14d-08).

---

# M14d — ProductLab (prep lives in Marketplace; card/drawer in M14e below)

Lab capability prep is audited above as **M14d-15** because the page lives in `Marketplace/`. ProductLab chat card, desktop drawer, and unused session bar are **M14e** (they sit beside Settings in the product-ops cluster and share copy/token issues).

---

# M14e — Settings (copy-subtraction exemplar)

Settings **shell** is close to Quiet Precision: grouped rows, 13px labels, muted 12px descriptions. Language and Theme already subtract helpers (`LanguageSettingsSection.tsx:17-33`, `ThemeSettingsSection.tsx:16-33`). The rest of Settings has not caught up: almost every toggle still carries a paragraph, several sections open with intro helpers, and sidebar insets are 14 / 12 / 8 px.

**Exemplar (keep):** Language, Theme — label + control, no helper.  
**Counter-exemplar:** Voice, Notifications, Spatial Pin, Team GitHub, Harness, MCP.

---

## M14e-01 · P0 · DeskDiveOnboardingCard gold fallback `#d3a76a`

**File:** `DeskDiveOnboardingCard.module.css:53-56`

```css
.statusList li[data-ok='false'] {
  color: var(--tech-accent, #d3a76a);
  font-weight: 600;
}
```

**Problem:** `--tech-accent` is now near-grey (`#c4c4c8` dark / `#111113` light). If the token fails, missing DeskDive status paints **legacy gold**. Even when the token resolves, using accent + weight 600 for a failed checklist item is wrong semantics (accent ≠ error). User asked to flag this gold fallback.

**Plan:** `color: var(--tech-error)` for `data-ok='false'`. No hex fallback. Missing state is error, not brand gold.

---

## M14e-02 · P0 · Settings is not copy-subtracted; helpers are the default

**Primitive:** `SettingsRow.tsx:16-17` renders `description` whenever passed. `PresentationModeToggle.tsx:23` always forwards `description` to `Switch`. `Switch.module.css:21-26` paints it as 12px muted helper under every toggle.

**Every helper still on screen (by section):**

| Section | File:lines | Helper keys / copy |
|---|---|---|
| General | `GeneralSettingsSection.tsx:83, 145, 150, 166, 262, 277, 282` | `presentationModeDesc`, `diagramAutonomyDesc` (3 lines), `diagramGenerationDesc`, `verificationHelp`, `keepAwakeDesc`, thermal note |
| Voice | `VoiceSettingsSection.tsx:118-120, 132-134, 186, 192, 205, 211, 219, 224, 238, 274, 308, 314` | wake-word fixed desc, shortcut desc, always-on essay, mic status as description, permission essays, mute/computer-use/DeskDive/organize/sync helpers |
| Notifications | `NotificationSettingsSection.tsx:22, 28` | both notify descriptions |
| Session workspace | `SessionWorkspaceSettingsSection.tsx:17, 34` | nest-depth and auto-organize helpers |
| Session sweep | `SessionSweepSettingsSection.tsx:37, 74, 82, 91, 101, 113, 134, 144, 149` | nearly every row |
| Project | `ProjectDescriptionSection.tsx:51` | `projectDescriptionHelp` |
| Models | `ModelProfilesSection.tsx:226` | `apiFormatHint` |
| MCP | `McpServersSection.tsx:108` | `settings.mcp.intro` |
| MCP marketplace | `McpMarketplaceSection.tsx:70-77, 131-135` | intro, source, community risk, command preview labeled as `.help` |
| Team GitHub | `TeamGithubSection.tsx:93, 102-103, 187, 197, 231` | help + cli help + callback + device hints + “Not signed in” |
| Connector credentials | `ConnectorCredentialsSection.tsx:53, 150, 153, 223` | help, loading, customHelp |
| Spatial Pin | `SpatialPinSettingsSection.tsx:85, 97, 101, 127` | four long descriptions |
| Harness | `HarnessSettingsSection.tsx:74, 80, 114, 483, 508` | intro, memoryHelp, memoryGenerateHelp, worktreesHelp, mergeConfirm |
| Verification | `VerificationSettingsSection.tsx:130, 211, 215` | help + tooMany + suggestedNone (suggestedNone is a 3-line inventory) |

**Plan (exemplar rule):**

1. Label + control is enough when the label is self-explanatory (`Presentation mode`, `Language`, `Keep Mac awake`).
2. Keep a helper only when it changes a **decision** (permission path, destructive merge, community-command risk).
3. Status (mic granted, keep-awake active) is **metadata**, not a description under the label — put it in the action column or a quiet status row.
4. Strip `languageDesc` / `themeDesc` from i18n if unused (`en.ts:4846, 4848`).

---

## M14e-03 · P0 · Sidebar inset stack: 14px vs 12px vs 8px

**File:** `SettingsPanel.module.css:25-29, 39-44, 110, 129, 142`

**Problem (user-flagged):**

| Element | Left inset |
|---|---|
| `.sidebarHeader` | `padding: 14px 14px 8px` |
| `.searchField` | `margin: 0 12px 10px` |
| `.nav` | `padding: 0 8px 12px` |
| `.navGroupLabel` / `.navItem` | additional `8px` inner pad → text starts ~16px |

Title, search, and nav labels do not share a left edge. Search is 12px; header is 14px.

**Plan:** One sidebar gutter, e.g. `12px`. Header, search, nav group labels, and nav item labels share that content edge (nav item padding then sits inside the gutter).

---

## M14e-04 · P1 · Detail title 16px vs overlay chrome 12px

**File:** `SettingsPanel.module.css:198-202` · `MarketplaceOverlay.module.css:20-25` · `graphOverlayHeader.module.css`

**Problem:** Settings detail title is `16px`. Marketplace/Settings chrome titles elsewhere are `--font-size-sm` (12px). The settings overlay reads like a preferences **page**, not a workbench overlay.

**Plan:** Detail title `--font-size-base` (14px) or match chrome 12–13px. Keep 16px only if the overlay is a full preferences window — then Marketplace should match.

---

## M14e-05 · P1 · Detail header 18px vs body 20px

**File:** `SettingsPanel.module.css:193-196, 241`

**Problem:** Title inset `18px`; body `20px`. Section content does not align with the header title.

**Plan:** Same horizontal inset for header and body (`20px` or `18px`).

---

## M14e-06 · P1 · DeskDive card nested inside Settings group card

**File:** `VoiceSettingsSection.tsx:234-271` · `DeskDiveOnboardingCard.module.css:1-10` · `SettingsPanel.module.css:272-277`

**Problem:** `SettingsGroup` already wraps children in `.card`. `DeskDiveOnboardingCard` is another bordered card (`--tech-border-strong`, own padding). Box-in-box. Duplicate “Add DeskDive MCP” row under the card (`VoiceSettingsSection.tsx:272-304`) repeats the card’s CTA.

**Plan:** Render the onboarding block as stacked rows inside the group, or replace the group card for that block. One “Add DeskDive MCP” action.

---

## M14e-07 · P1 · Connector credentials: form flush to card edge

**File:** `ConnectorCredentialsSection.tsx:222-253` · `ConnectorCredentialsSection.module.css:21-25` · `SettingsPanel.module.css:272-277`

**Problem:** `.card` has no padding. Catalog rows use `.row { padding: 12px 14px }`. Custom group puts `.hint` + `.customForm` directly in the card — text and inputs sit on the border. Catalog secret fields sit inside `.row` but the row is `align-items: center` with a wrapping secret stack (`secretRow`), so action buttons vertically center against a 3-line block.

**Plan:** Pad custom form `12px 14px` (same as rows). Align secret row to the baseline of the input. Empty catalog needs an empty row, not a blank card.

---

## M14e-08 · P1 · Connector error uses `--tech-danger, #e5484d`

**File:** `ConnectorCredentialsSection.module.css:27-31`

**Problem:** `#e5484d` is neither `--tech-error` (`#c94f47`) nor the Marketplace `#c44`. Three different “danger” reds in this audit’s modules.

**Plan:** `var(--tech-error)`.

---

## M14e-09 · P1 · Forms mix Settings primitives with `ui/TextInput` / `ui/Select`

**Files:** `SettingsPanel.module.css:476-498` (`.inlineSelect` / `.select`: font `--font-size-xs` 11px) vs `TextInput.module.css:32` / `Select.module.css:31` (`--font-size-sm` 12px)

**Problem:** General execution rows use `.inlineSelect` (11px). Model/MCP/Agent forms use `ui/Select` (12px). Time field in session sweep uses `.select` (`SessionSweepSettingsSection.tsx:103`). Two control languages in one panel.

**Plan:** One control size in Settings: 12px, 7px 10px, 6px radius. Prefer `ui/Select` / `ui/TextInput` everywhere; retire `.inlineSelect` or restyle it to match.

---

## M14e-10 · P1 · Verification UI exists twice

**Files:** `GeneralSettingsSection.tsx:165-256` · `VerificationSettingsSection.tsx:128-228` · nav `SettingsPanel.tsx:111-112`

**Problem:** General still edits verification commands (command/args/timeout ms) with double padding: `.row` 12×14 **plus** nested `.formGrid` 12×14 (`GeneralSettingsSection.tsx:173-174`). Dedicated Verification tab uses a different schema (line / folder / seconds) and inline layout styles (`VerificationSettingsSection.tsx:136-176, 203, 218-220`). Two editors, two densities, nested padding on General.

**Plan:** Verification lives only on the Verification tab. Remove the General block. Verification rows use Settings card + token spacing, no inline layout styles. Mono via a class, not `style={{ fontFamily }}`.

---

## M14e-11 · P1 · Harness is an ungrouped admin form

**File:** `HarnessSettingsSection.tsx:73-76, 295-462`

**Problem:** After memory, Permissions / Sandbox / Model harness / Worktrees are loose `h3` + lists, not `SettingsGroup` cards. Permission rows nest `.formGrid` inside `.row` (double padding). Effect/tool options are raw English (`deny`, `ask`, `allow`). Sandbox checkboxes sit on the section background with no row chrome. Intro helper at top.

**Plan:** Wrap each block in `SettingsGroup`. One padding. Localize effect labels. Drop intro; group labels carry the meaning. Risk copy (merge confirm) stays — it is a decision.

---

## M14e-12 · P1 · MCP marketplace inside Settings is a second store

**File:** `McpMarketplaceSection.tsx:128-168` · `McpServersSection.tsx:249`

**Problem:** Settings → MCP embeds “Marketplace” with intro, source helper, curated/community lists, Install + Report. List is not inside a Settings card. Nested `.section` inside parent `.section` doubles gap. Duplicate of the Marketplace overlay.

**Plan:** Settings MCP = configured servers only. Catalog install lives in Marketplace. If a shortcut remains, one “Browse catalog” row.

---

## M14e-13 · P1 · Team GitHub helper stack + 40px avatar

**File:** `TeamGithubSection.tsx:91-141, 148-168` · `TeamGithubSection.module.css:45-57, 111-118`

**Problem:** Opens with help paragraph. OAuth-missing card stacks two more helpers. Device code is 18px display type. Avatar 40px is profile-SaaS. “Not signed in” is a helper beside the button. `.bannerWarn` CSS is unused (`TeamGithubSection.module.css:12-27`). Ready-state line uses 13px (`TeamGithubSection.module.css:29-33`) vs help 12px.

**Plan:** Title + Sign in. Helpers only for the device code instruction (needed to complete the flow). Avatar 24–28px. Delete unused `.bannerWarn`.

---

## M14e-14 · P1 · Spatial Pin reads as a product tour

**File:** `SpatialPinSettingsSection.tsx:82-137` · `en.ts:4856-4878`

**Problem:** Four description paragraphs (primary path, external IDEs, permissions, Chrome enhance). Status stuffed into `.help` in the action column. Desktop-only uses `.hubIntro` (`SpatialPinSettingsSection.tsx:77`) — leftover hub copy. i18n still has unused `spatialPinIntro`, `spatialPinOptionalChrome`, `hubIntro`.

**Plan:** Rows: Start capture · Permissions · Bridge status · Port · Token. Permission path can stay as one short helper (decision/setup). Drop IDE essay and Chrome essay from the default view.

---

## M14e-15 · P1 · Voice section is helper-dense and duplicates CTAs

**File:** `VoiceSettingsSection.tsx:115-317`

**Problem:** Wake word is read-only but still a stacked field + helper. Shortcut helper restates Confirm. Invoke errors use a fake settings row. Mic status is a description. Permission help is a title+paragraph row with no action. DeskDive card + MCP row + hint triple-explain the same setup. `invokeDraftActions` (“Apply shortcut”) is a row title for Confirm/Cancel — helper-as-label.

**Plan:** Wake word as a read-only value, no helper. Shortcut: field + Confirm. Mic: label + status in the action column. Permission help only when denied, as one line + Allow. DeskDive: card **or** row, not both.

---

## M14e-16 · P1 · `--tech-accent` used as success / installed

**Files:** `SettingsPanel.module.css:400-404` (Default badge) · `MarketplaceCard.module.css:108-111` · `MarketplaceDetail.module.css:78-81, 291-295` · `MarketplaceAgentDetailBody.module.css:114-116, 288, 335, 445, 471` · `LabDesktopPanel.module.css:171-175, 204-207`

**Problem:** Accent is selection, not success. Installed badges, “ok” deps, hire-again, pin-active all use accent. On the current grey accent this is quiet; in any future accent it becomes a color store.

**Plan:** Installed/ok → `--tech-success` or muted text + check. Accent reserved for selection/focus.

---

## M14e-17 · P1 · Settings `.formError` uses `--color-error` not `--tech-error`

**File:** `SettingsPanel.module.css:416-420`

**Problem:** Mixes legacy `--color-*` with `--tech-*`. Same value today; contract is tech tokens.

**Plan:** `var(--tech-error)`.

---

## M14e-18 · P1 · Agent / model / MCP list rows: raw machine labels

**Files:** `AgentProfilesSection.tsx:90, 109, 141` (`feature_change`, tool ids) · `GeneralSettingsSection.tsx:102-106` (`auto` / `fixture` / `model`) · `HarnessSettingsSection.tsx:157-169, 309-311`

**Problem:** Settings shows internal enums. Quiet Precision labels are human.

**Plan:** Localize kinds, tools, execution modes, permission effects.

---

## M14e-19 · P1 · Connector custom labels wrap `TextInput` incorrectly

**File:** `ConnectorCredentialsSection.tsx:225-242`

**Problem:** `<label className={styles.label}>` wraps another labeled field. `TextInput` without `label` plus outer `.label` (12px secondary) — stacked labels risk. `styles.label` is not a flex column like `.field`.

**Plan:** Use `TextInput label={...}` only.

---

## M14e-20 · P1 · Settings search does not search setting labels

**File:** `SettingsPanel.tsx:193-201`

**Problem:** Filter matches nav item labels only. Typing “diagram” or “API key” finds nothing. Search chrome (⌘F hint) over-promises.

**Plan:** Index section titles + row titles, or shrink search to “Filter sections” and drop the shortcut badge if it only filters nav.

---

## M14e-21 · P2 · Hardcoded font sizes / weights in Settings CSS

**File:** `SettingsPanel.module.css:33, 96, 130, 203, 264, 303, 309, 339, 354, 377, 383, 411, 427, 446, 452, 470, 513, 576, 618`

**Problem:** `11px`, `10px`, `13px`, `16px`, `font-weight: 550` instead of `--font-size-*` / `--font-weight-*`. Weight 550 is not in the token scale (500/600).

**Plan:** Tokens only. 550 → 500 or 600.

---

## M14e-22 · P2 · Settings nav / search missing reduced-motion on transitions

**File:** `SettingsPanel.module.css:151-154, 221-224, 490-493`

**Problem:** Hover transitions without `prefers-reduced-motion`. Settings folder has **zero** reduced-motion queries.

**Plan:** Shared reduced-motion block for nav, close, inputs.

---

## M14e-23 · P2 · `searchHint` 10px kbd on elevated chip

**File:** `SettingsPanel.module.css:91-103`

**Problem:** Keyboard hint sits inside the search field as a bordered chip. Fine for power users; visually busy next to copy-subtracted Language/Theme.

**Plan:** Keep if ⌘F is real; otherwise drop. Align chip to `--radius-sm`.

---

## M14e-24 · P2 · Project description group label duplicates the overlay title

**File:** `ProjectDescriptionSection.tsx:48-51` · `SettingsPanel.tsx:97, 268-271`

**Problem:** Overlay title is already “Project description”. Group label `settings.projectDescriptionLabel` (“Concise description”) plus row title `projectDescriptionTitle` plus helper.

**Plan:** Overlay title only. One textarea. Character count as metadata. Drop helper; the max length already constrains.

---

## M14e-25 · P2 · Models “Default” badge uses accent

**File:** `ModelProfilesSection.tsx:313` · `SettingsPanel.module.css:400-404`

**Problem:** Default is a status, painted accent.

**Plan:** Muted “Default” text, no accent.

---

## M14e-26 · P2 · MCP marketplace inline styles

**File:** `McpMarketplaceSection.tsx:75, 80`

**Problem:** `style={{ whiteSpace, margin }}` and `style={{ marginTop: 8 }}`.

**Plan:** Module classes.

---

## M14e-27 · P2 · Harness memory rows use inline `flex: 1` and `.help` as metadata

**File:** `HarnessSettingsSection.tsx:188-192, 275`

**Problem:** Entry type/state uses `.help` (helper style) as metadata. Topic body is a `<pre className={styles.help}>`.

**Plan:** `.rowMeta` for metadata; `.tokenCode` or a pre class for topic body.

---

## M14e-28 · P2 · Affinity budget line sits outside the card

**File:** `SessionSweepSettingsSection.tsx:60-67` · `SettingsPanel.module.css:535-540`

**Problem:** `.affinityBudget` is a paragraph under the group, not a row. Looks like a leftover helper.

**Plan:** Put `Today: n / budget` in the mode row’s action column or as row metadata.

---

## M14e-29 · P2 · Notify toggles missing description on some sweep rows (inconsistent subtraction)

**File:** `SessionSweepSettingsSection.tsx:94-97, 136-139`

**Problem:** `notify` toggles have no description; sibling toggles do. Accidental inconsistency, not a subtraction system.

**Plan:** Apply one rule to all toggles in the section.

---

## M14e-30 · P2 · Language/Theme have leftover i18n helpers

**File:** `en.ts:4846, 4848` (`languageDesc`, `themeDesc`)

**Problem:** UI already subtracted; strings remain. Risk of being reattached.

**Plan:** Delete unused keys, or keep only if search indexes them.

---

# M14e — ProductLab

## M14e-31 · P0 · ProductLabCard borrows PromptRefinement chrome (2px mode border)

**File:** `ProductLabCard.tsx:67-90` · `PromptRefinementCard.module.css:1-9, 31-34, 42`

**Problem:** Lab card uses refinement card styles: **2px** accent-mixed border, 14px padding, badge with `--glass-border-subtle`. That is a chat “suggestion card,” not a lab instrument. `--mode-color: var(--color-accent)` (`ProductLabCard.module.css:1-2`) is a legacy token.

**Plan:** Own surface: 1px `--tech-border`, `--tech-bg-elevated`, 6px radius, 12px padding. No glass border. Phase as muted text, not a filled badge.

---

## M14e-32 · P1 · ProductLab CSS is on `--color-*`, not `--tech-*`

**File:** `ProductLabCard.module.css:2, 40-55, 108-122, 137-165, 200-206`

**Problem:** Entire card stylesheet uses `--color-text-*`, `--color-bg-muted`, `--color-bg-elevated`, `--color-danger, #c44`. Architecture/theme rules require `--tech-*`. Error fallback `#c44` again.

**Plan:** Migrate to `--tech-*`. Error: `--tech-error`.

---

## M14e-33 · P1 · Session bar hardcoded rgba fallbacks (light theme break)

**File:** `ProductLabSessionBar.module.css:39, 68, 74, 113, 119`

**Problem:** `var(--tech-text-secondary, rgba(255, 255, 255, 0.55))` and `0.5` / `0.7`. If the token failed in light theme, text would be white-on-light. Fallbacks also disagree with token secondary `rgba(220,220,222,0.58)`.

**Plan:** `var(--tech-text-secondary)` only.

---

## M14e-34 · P1 · ProductLabSessionBar is orphaned UI

**File:** `ProductLabSessionBar.tsx` (entire) — no import outside itself

**Problem:** Dead surface with its own bar, findings drawer, capture hint. Diverges from ProductLabCard / LabDesktopPanel. Risk of being re-mounted with stale chrome.

**Plan:** Delete or wire explicitly. Do not keep a third Lab chrome.

---

## M14e-35 · P1 · Lab copy helpers on card and checklist

**Files:**

- `ProductLabCard.tsx:78-86` — phase `title` hints
- `ProductLabPanelBody.tsx:86-95` — bootstrap/experience/review/fix hint paragraphs
- `LabChecklistSection.tsx:61-63` — `acceptanceHint`
- `ProductLabSessionBar.tsx:132` — `autoCaptureHint`
- `LabDesktopPanel.tsx:333` — subtitle CSS exists (`LabDesktopPanel.module.css:127-132`) but subtitle is not rendered

**Problem:** Lab is a working instrument. Phase hints restating the badge are helpers. Checklist hint is a paragraph above the list.

**Plan:** Phase chip is enough. Checklist: title + items. Hints only for empty or blocked states.

---

## M14e-36 · P1 · ProductLabCard icon buttons lack `aria-label`

**File:** `ProductLabCard.tsx:214-221, 252-267` · `ProductLabPanelBody.tsx:171-178, 214-228`

**Problem:** Map / verify / still-broken buttons have `title` only. Session bar versions correctly set `aria-label` (`ProductLabSessionBar.tsx:160, 196, 204`). Skill + coding standard: icon-only buttons need `aria-label`.

**Plan:** Match session bar.

---

## M14e-37 · P1 · Finding / proposal rows are nested cards

**File:** `ProductLabCard.module.css:113-123` · `ProductLabSessionBar.module.css:87-96`

**Problem:** Each finding is a bordered muted box inside the already-bordered lab card. Box-in-box.

**Plan:** List rows with a hairline, or no border. Status in metadata, not a container.

---

## M14e-38 · P1 · Lab desktop drawer custom easing + 320ms

**File:** `LabDesktopPanel.module.css:2-3, 64`

**Problem:** `--lab-drawer-ease: cubic-bezier(0.32, 0.72, 0, 1)` and `320ms` sit outside `--ease-out` / `--duration-*` (120–200ms). Edge grip `scaleY(1.28)` is decorative motion.

**Plan:** `--duration-panel-enter` + `--ease-out`. Grip: opacity only.

---

## M14e-39 · P2 · Lab checklist required `*` is `aria-hidden`

**File:** `LabChecklistSection.tsx:115-118`

**Problem:** Required marker hidden from AT; checkbox `aria-label` does not say required.

**Plan:** Include required in the accessible name, or `aria-required`.

---

## M14e-40 · P2 · Lab desktop compact body hides phase hint but card still shows jump hint as title

**File:** `ProductLabCard.tsx:103` `title={ts('productLab.desktop.jumpHint')}`

**Problem:** Jump hint only on hover title. Acceptable; ensure the button label is enough without the hint (copy subtraction).

**Plan:** Keep label; drop title if it repeats the label.

---

## M14e-41 · P2 · `LabDesktopPanel` subtitle class unused

**File:** `LabDesktopPanel.module.css:127-132`

**Plan:** Delete unused `.subtitle`.

---

## M14e-42 · P2 · ProductLabCard `.acceptanceRow` unused relative to LabChecklistSection

**File:** `ProductLabCard.module.css:50-61`

**Problem:** Checklist now uses `TextInput` rows (`LabChecklistSection.tsx:75-129`). `.acceptanceRow` looks leftover.

**Plan:** Confirm unused and remove.

---

# Cross-cutting

## M14e-43 · P1 · Three danger reds + gold accent ghost

| Location | Value |
|---|---|
| Tokens `--tech-error` | `#c94f47` |
| Marketplace fallbacks | `#c44` / `#c45c5c` |
| Connector fallback | `#e5484d` |
| ProductLab fallback | `#c44` |
| DeskDive missing token | `#d3a76a` gold |

**Plan:** One error token. No fallbacks in feature CSS. Missing DeskDive uses error, never gold.

---

## M14e-44 · P1 · Glass-era tokens still referenced

**Files:** `PromptRefinementCard.module.css:42` (`--glass-border-subtle`) via ProductLabCard · `MarketplacePackImportDialog.module.css:17` (`--scrim-heavy`)

**Plan:** `--tech-border-subtle` / `--tech-drop-scrim`.

---

## M14e-45 · P2 · `--radius-pill` aliases `--radius-sm` but UI still uses `999px`

**File:** `tokens.css:381` vs Marketplace/Settings Switch track

**Problem:** Token `--radius-pill` is actually 6px. Components ignore it and hardcode `999px` (Switch track is a real pill control — OK). Marketplace badges should not.

**Plan:** Badges → `--radius-sm`. True pills (switch, dots) may stay circular.

---

# Settings section checklist (copy / padding / color / alignment)

| Section | Helpers | Padding / alignment | Color / tokens | Form |
|---|---|---|---|---|
| Shell | search only | **14 / 12 / 8** sidebar; header 18 vs body 20 | token OK | n/a |
| Language | none (exemplar) | group card OK | OK | option chips OK |
| Theme | none (exemplar) | OK | OK | OK |
| Project | help + source/count | stacked row OK | OK | textarea OK |
| General | many | verification nested formGrid | OK | duplicate Verification |
| Voice | many | DeskDive nested card | **gold fallback** | stacked inputs OK |
| Notifications | toggle descs | OK | OK | OK |
| Session * | almost every row | affinity budget orphan | OK | time uses `.select` |
| Models | apiFormatHint | formGrid OK | Default badge accent | mixed Select |
| Agents | none on list | formGrid OK | OK | raw enums |
| MCP | intro | marketplace nested | OK | OK |
| Team GitHub | help stack | profile pad OK | OK | client id OK |
| Connectors | help + customHelp | **custom form flush**; row valign | **#e5484d** | label wrap |
| Spatial Pin | 4 descs | hubIntro leftover | OK | OK |
| Harness | intro + memory helps | ungrouped; double pad | OK | raw deny/ask/allow |
| Verification | help + long empty | inline layout | OK | inline styles |

---

# Suggested fix order (do not implement in this pass)

1. **M14e-01** DeskDive gold → `--tech-error`
2. **M14e-03 / M14e-05** sidebar and detail gutters
3. **M14e-02** copy subtraction pass, Language/Theme as the template
4. **M14d-01–04** catalog list, not store grid; kill intro + rainbow tiles
5. **M14d-06 / M14e-08 / M14e-32 / M14e-43** one error token
6. **M14d-08** assets neon licenses
7. **M14e-31** ProductLab card off refinement chrome
8. Remaining P1 forms, then P2 cleanup

---

**Counts:** M14d 24 findings (5× P0) · M14e 45 findings including ProductLab + cross-cutting (4× P0). DeskDive `#d3a76a` is **M14e-01**.


---

# M15a — 文案与 i18n

# M15a — Copy / i18n verbosity

**Scope:** `projectos/workbench/src/i18n/locales/en.ts`, `zh.ts`, plus hardcoded UI strings in components/overlay.  
**Standard:** Copy subtraction. Labels that already communicate win. Empty states: title + primary action; description only if the next step is otherwise unclear. EN and ZH carry the same information density.  
**Method:** 5,122 locale keys compared; instructional/filler grep; empty/hint/desc/subtitle dump; component hardcoded English/Chinese scan. Read-only.

**Density note:** Raw ZH character counts stay shorter than EN. The mismatch is usually **EN over-explaining** while ZH is already tighter. A few ZH strings add greetings or extra teaching EN does not. Fix both locales to the tighter of the two, then subtract further.

Agent prompts (`chat.marketplace.gitUrlAgentPrompt*`, `map.story.*.scanPrompt`) are model instructions, not chrome. Listed only in the appendix.

---

## Worst offenders

### M15a-01 · P0 · Overlay + Spatial Capture canvas hardcoded English
**Where:** `overlay/OverlayApp.tsx` (e.g. 310, 510, 2628–2721, 2964–3478); `overlay/OverlaySavePlacementDialog.tsx` 23–276; `overlay/OverlayArrowPrompt.tsx` 72–93; `components/SpatialCaptures/SpatialCaptureCanvas.tsx` 203–3063; `SpatialCaptureOverlay.tsx` 90  

**Current (short quotes):**  
`"Drag to select a region on any screen"` · `"Drag from an edge midpoint to place an arrow"` · `"Describe this callout…"` · `"Save to Spatial Captures"` · `"Only completed regions (selection, arrow, and compose card) are saved. Folders appear once they contain two or more captures."` · `"Frozen capture · scroll to zoom · drag to select · Esc to exit"` · `title="Drag to move card and arrow tip"`

**Plan:** Move every user-visible overlay/canvas string through i18n. Cut instructional status copy to the action itself.

| Proposed EN | Proposed ZH |
|---|---|
| `Select a region` | `框选区域` |
| `Arrow from edge` | `从边缘拉箭头` |
| `Save capture` | `保存截图` |
| `Describe this callout…` | `描述此标注…` |
| DELETE save-dialog paragraph | DELETE |
| `⌘⇧P · Esc to exit` only if shortcut is not already visible | `⌘⇧P · Esc 退出` |

ZH currently has **no overlay copy at all**.

---

### M15a-02 · P0 · Chinese-only Loop SaaS badges
**Where:** `components/LoopGraph/integrations/LoopSaaSNodeCard.tsx` 106–126  
**Current:** `仅目录` · `未实现` · `未配置` · `等待人工` · `错误` · `执行中` · `完成`  
**Plan:** i18n keys; EN users must not see Chinese badges.

| EN | ZH |
|---|---|
| Catalog only / Unimplemented / Unconfigured / Waiting / Error / Running / Done | 仅目录 / 未实现 / 未配置 / 待确认 / 错误 / 执行中 / 完成 |

---

### M15a-03 · P1 · Welcome subtitle is marketing + feature tour
**Key:** `welcome.subtitle` · en.ts:19 · zh.ts:21  
**Current EN:** `Graph-driven AI IDE workbench. Open the sample workspace to explore Function Map, Semantic File Tree, and context-aware chat.`  
**Current ZH:** `图驱动的 AI 开发工作台。打开示例项目，探索功能地图、语义文件树与上下文感知对话。`  
**Plan:** Title `Project OS` + `Open Sample Workspace` already communicate. DELETE subtitle, or keep one product line.

| EN | ZH |
|---|---|
| DELETE | DELETE |
| or `Open a workspace to start.` | `打开工作区开始。` |

Same cut for `welcome.hint` (`sample-graph-saas · presentation mode`) if the path field already shows the sample.

---

### M15a-04 · P1 · Chat welcome is a mode tutorial
**Key:** `chat.welcomeMessage` · en.ts:1368 · zh.ts:1358  
**Current EN:** `Select a node or file. Agent auto-routes Answer / Plan / Build — pin to override. Use DeepTalk to think through a vision, or Debug to verify and accept.`  
**Current ZH:** `你好！请选择节点或文件。Agent 会自动路由回答 / 规划 / 构建（可用钉选覆盖）。用「深谈」推敲愿景，用「调试」验收。`  
**Plan:** Composer placeholder + mode labels already exist. ZH adds `你好！` that EN lacks — density mismatch. Delete the welcome paragraph; composer is the empty state.

| EN | ZH |
|---|---|
| DELETE | DELETE |
| or `Select a node or file.` | `选择节点或文件。` |

---

### M15a-05 · P1 · Onboarding step descriptions teach the whole product
**Keys:** `onboarding.step1Desc` … `step6Desc` · en.ts:4552–4563 · zh.ts:4503–4513  
**Current EN step1:** `Read the map in order: 1 Product overview → 2 System composition → 3 Feature modules. Nodes explain ownership, edge labels explain collaboration, and selecting “Open internal file map” takes you deeper.`  
**Plan:** Tour titles already name the surface. One short line, or DELETE desc. ZH step5 is more instructional (`这里会…点击…及时纠正`) than EN.

| Step | Proposed EN | Proposed ZH |
|---|---|---|
| 1 | `Product → parts → features.` | `产品 → 模块 → 功能。` |
| 2 | `Select a map node, then describe the outcome.` | `选中地图节点，再描述结果。` |
| 3 | `Semantic groups files by function.` | `语义视图按功能归组文件。` |
| 4 | `Confirm goal, scope, and exclusions.` | `确认目标、范围与排除项。` |
| 5 | `Open a step to inspect evidence.` | `点开步骤查看依据。` |
| 6 | `Evidence, hypotheses, cause, and verification.` | `证据、假设、根因与验证。` |

---

### M15a-06 · P1 · Settings Spatial Pin intro is a product essay
**Key:** `settings.spatialPinIntro` · en.ts:4856–4857 · zh.ts:4803–4804  
**Current EN:** `Spatial Pin’s main path is desktop screen capture bound to an open Project OS workspace (and terminal cwd). Box-select any on-screen content, keep vector annotations, and create Ask / Agent / Plan / Debug sessions.`  
**Plan:** Section title + `Start screen pin` are enough. DELETE intro. Keep permission/path facts only where the control cannot show them.

| EN | ZH |
|---|---|
| DELETE | DELETE |

Related cuts: `spatialPinPrimaryPathDesc` → `⌘⇧P` · `⌘⇧P`; `spatialPinExternalIdeDesc` → DELETE or `Xcode, Android Studio, simulators.` / `支持 Xcode、Android Studio 与模拟器。`; `spatialPinOptionalChrome` → DELETE (status row already says optional).

---

### M15a-07 · P1 · Settings diagram autonomy desc is a walkthrough
**Key:** `settings.diagramAutonomyDesc` · en.ts:4760–4761 · zh.ts:4707–4708  
**Current EN:** `On by default. When a picture would explain an answer, plan or debug analysis better than text, the agent draws it in Diagram Graph and attaches it to its reply and to Agent Flow. Turn off to stop it from drawing anything.`  
**ZH extra:** `点击即可跳转查看` — not in EN.  
**Plan:** Toggle label `Let the agent draw diagrams` is enough.

| EN | ZH |
|---|---|
| `Draws diagrams when they explain the reply.` | `必要时在回复中附图。` |
| or DELETE | DELETE |

---

### M15a-08 · P1 · Spatial Captures empty state narrates the product
**Key:** `spatialCaptures.emptyDesc` · en.ts:139 · zh.ts:141  
**Current EN:** `Press ⌘⇧P to capture the desktop. Captures appear here and can be organized into folders.`  
**Plan:** Title `No captures yet` + primary action. Shortcut belongs on the action, not a second sentence about folders.

| EN | ZH |
|---|---|
| Title: `No captures yet` · Action: `Capture` / `⌘⇧P` · Desc: DELETE | `还没有截图` · `截图` / `⌘⇧P` · DELETE |

Same family: `emptyFolderDesc` (drag tutorial) → DELETE; `emptyWorkingDesc` → DELETE.

---

### M15a-09 · P1 · Agent Flow / pool empty titles duplicate the panel name
**Keys:** `agentFlow.emptyTitle` = `Agent Flow`; `agentFlow.emptyDesc` · en.ts:3332, 3355 · `agentFlow.pool.emptyDesc` · en.ts:3441–3442  
**Current pool EN:** `Running agents, delegated tasks, and compose subagents appear here so you can monitor, jump, and accept work.`  
**Plan:** Empty title should state the empty condition. Description DELETE unless a unique next step is hidden.

| Key | Proposed EN | Proposed ZH |
|---|---|---|
| `agentFlow.emptyTitle` | `No agent run yet` | `还没有 Agent 运行` |
| `agentFlow.emptyDesc` | DELETE | DELETE |
| `agentFlow.pool.emptyTitle` | keep `No agents in the pool` | keep |
| `agentFlow.pool.emptyDesc` | DELETE | DELETE |

---

### M15a-10 · P1 · Design preview quick-start is a four-paragraph tutorial
**Keys:** `designPreview.quickStartIntro/Move/Resize/Text` · en.ts:597–600 · zh.ts:594–597  
**Current EN intro:** `Press an anchor and drag in one gesture. The canvas records the design change locally first; code changes only after you confirm sync.`  
**Plan:** Canvas anchors + inspector already exist. DELETE the tutorial block. Keep one local-vs-sync fact if that constraint is otherwise invisible: `Local until you confirm sync.` / `确认同步后才写入代码。`

Duplicate helpers to collapse: `textEditHint`, `inspectHintMove/Resize/Text`, `layersInspectOnlyHelp`, `noSelection`, `multiSelectReadOnly`. Keep one inspector line.

---

### M15a-11 · P1 · Marketplace subtitle + intros are install manuals
**Keys:** `chat.marketplace.subtitle` en.ts:1630; `agentsIntro`  (235 chars); `workflowsIntro`; `stencilsIntro`; `rulesIntro`; `mcpIntro`  
**Current agentsIntro EN:** `Talent library of specialist Templates. Install creates a workforce Instance and downloads its recommended Skills / MCP / Rules. It does not become the active chat agent until you select it. You do not need every role on every project.`  
**Plan:** Tab title `Marketplace` + Install button. DELETE subtitle. Intros keep only the non-obvious constraint (disabled until enabled / not auto-active).

| EN | ZH |
|---|---|
| subtitle DELETE | DELETE |
| `agentsIntro`: `Install adds the agent. It is not the active chat until selected.` | `安装后需手动选为当前对话 Agent。` |
| `workflowsIntro`: `Installs a loop preset.` | `安装 Loop 预设。` |

---

### M15a-12 · P1 · Hardcoded English in otherwise i18n’d panels
**Where:**  
- `AssetsMarketplacePanel.tsx` 648–912: option labels + `aria-label="Asset kind"` etc.  
- `LoopNodeInspector.tsx` 227–264: `Integration`, `Operation`, `Credential ref`, placeholder `cred_… (secret never stored here)`  
- `AttachmentChips.tsx` 30: `Remove skill`  
- `HypothesisCard.tsx` 26–29: `Rejected:` / `Chosen root cause`  
- `WorkbenchErrorBoundary.tsx` 38–45: full fallback UI  
- Compose Hub: `Researching…`, `No candidates`, `Refresh research`, `Nothing found`, `Remove`  
- `MapArtifactBody.tsx` 397–400: `Default`  

**Plan:** Route through i18n. Path/URL placeholders can stay as examples.

---

## Empty states (systematic)

Standard: **title + primary action**. Drop “appear here”, “you can”, second-path tutorials.

| ID | Sev | Key | Current (short) | Plan |
|---|---|---|---|---|
| M15a-13 | P1 | `spatialCaptures.emptyFolderDesc` 141 | `Drag captures onto this folder… context menu.` | DELETE desc. Title `This folder is empty` is enough. ZH `这个文件夹还是空的` slightly softer than EN; align: `此文件夹为空` / `This folder is empty`. |
| M15a-14 | P2 | `spatialCaptures.emptyUngroupedDesc` 143 | `Every capture is filed inside a folder.` | DELETE; title already says none ungrouped. |
| M15a-15 | P1 | `browser.emptyTitle` / `emptyDesc` 399–400 | Title `Browser` duplicates tab. Desc `Enter a localhost URL above, or open a new page from the Browser sidebar.` | Title `No page open` / `尚未打开页面`. Desc DELETE; URL field is the action. |
| M15a-16 | P1 | `code.emptyTitle` / `emptyDesc` 3794–3795 | Title `Code Editor` duplicates tab. EN `edit in memory`; ZH `开始编辑` — density + meaning mismatch. | Title `No file selected` / `未选择文件`. Desc DELETE. |
| M15a-17 | P1 | `designPreview.emptyDescription` 760 | `Complete the server-derived readiness action shown on the left. Steps never run automatically.` | Title `Preview is not running` + left-rail action. Desc DELETE. |
| M15a-18 | P1 | `chat.diagramGraph.empty` 2682 | `Describe a diagram below. The agent draws it here with the Project OS diagram style.` | `Describe a diagram.` / `描述要画的图。` Drop brand-style clause. |
| M15a-19 | P1 | `chat.wireframePack.empty` / `emptyInDiagram` | Long L1/freeze tutorial. | `Describe the UI feature.` / `描述前端功能。` |
| M15a-20 | P2 | `chat.diagramGraph.detailsEmpty` | `Generate a diagram to see its details here.` | `No diagram selected` / `未选择图` |
| M15a-21 | P2 | `chat.sessionGraph.empty` 1923 | `Substantive chats show up here. Greetings and tests stay in Misc.` | `No sessions yet` / `还没有会话` |
| M15a-22 | P2 | `chat.loopGraph.canvasEmpty` | `Right-click the canvas to add a node, or use the + button.` | `No nodes yet` / `还没有节点` + `+` is visible. |
| M15a-23 | P2 | `chat.loopGraph.inspectorEmpty` | `Right-click a node and choose Open Duty…` | `Select a node` / `选择节点` |
| M15a-24 | P2 | `chat.githubGraph.featuresEmpty` | `No features yet. Create one from a branch in Branches, then come back here.` | `No features yet` / `还没有功能` |
| M15a-25 | P2 | `chat.reminderGraph.empty` / `emptyDay` | Sync tutorial. | `No items yet` / `还没有条目` · action `Sync` |
| M15a-26 | P2 | `activity.empty` 4639 | `Activity logs from agent runs… will appear here.` | `No activity yet` / `暂无活动` |
| M15a-27 | P2 | `terminal.empty` 4614 | `Terminal output appears here.` | `No output yet` / `暂无输出` |
| M15a-28 | P2 | `services.empty` 4654 | `No services detected yet. Start a dev server to see it here.` | `No services` / `尚未检测到服务` |
| M15a-29 | P2 | `harness.empty` | `No error recorded. Errors will appear here when detected.` | `No errors` / `暂无错误` |
| M15a-30 | P2 | `browser.sidebar.docsEmpty` | `Agent-generated HTML docs appear here.` | `No HTML docs` / `暂无 HTML 文档` |
| M15a-31 | P2 | `map.c4Detail.emptySelection` / `emptyGraph` | `…inspect its details here.` | `Select a node` / `选择节点` · `No map` / `没有地图` |
| M15a-32 | P2 | `notificationCenter.empty` 5206 | `No dismissed notifications yet. Swipe right to shelve them here.` | `No dismissed notifications` / `暂无已收起通知` |
| M15a-33 | P2 | `notificationCenter.storageEmpty` | Swipe + auto-shelve tutorial. | Same title; drop gesture lesson. |
| M15a-34 | P2 | `notificationCenter.chat.emptyThreadTitle` + `emptyThreadHint` | Title `Start the conversation` + `Say hello, or assign a concrete task…` | Title `No messages` / `还没有消息`. Hint DELETE. |
| M15a-35 | P2 | `team.relatedEmpty` | `Nothing linked yet — notes, decisions, and git evidence appear here.` | `Nothing linked` / `尚无关联项` |
| M15a-36 | P2 | `welcome.recentEmpty` 37 | `Open a project and it will be listed here.` | `No recent projects` / `暂无最近项目` |
| M15a-37 | P2 | `settings.verification.empty` | `No commands yet. A change will be applied without any check.` | `No verification commands` / `尚未配置验证命令`. Keep the “no check” fact only if the empty list does not make it obvious. |
| M15a-38 | P2 | `voiceAssistant.emptyHint` 5607 | `Ask a question, assign a DevTool task, or open another local app.` | Placeholder already covers this. DELETE hint. |
| M15a-39 | P2 | `designSketch.emptyInspector` | `Select a screen or part. Use Sketch tool to draw a region.` | `Select a screen or part` / `选择屏幕或零件` |

Keep short factual empties that already meet the bar: `diagnostics.empty`, `timeline.empty`, `chat.marketplace.empty`, `settings.searchEmpty`.

---

## Settings

| ID | Sev | Key | Current (short) | Plan |
|---|---|---|---|---|
| M15a-40 | P2 | `settings.hubIntro` 4844 | `Choose a category to configure details.` | DELETE; nav list is the category picker. |
| M15a-41 | P2 | `settings.languageDesc` / `themeDesc` | `Choose the interface language.` / `Choose dark, light…` | DELETE; controls are labeled. |
| M15a-42 | P1 | `settings.keepAwakeThermalNote` | EN 116 chars; ZH already short. | Match ZH: `Keep ventilated and plugged in. Turn off when done.` / keep ZH. |
| M15a-43 | P2 | `settings.connectorCredentials.help` | Secrets-never-shown essay. | `Encrypted on this Mac. Values are never shown.` / `保存在本机加密库，界面不回显。` |
| M15a-44 | P2 | `settings.mcp.intro` + `mcp.policyHint` + `mcpHelp` | Three overlapping deny-by-default essays. | One line: `Tools stay denied until allowed in Permissions.` / `未放行前工具默认拒绝。` |
| M15a-45 | P2 | `settings.projectDescriptionHelp` | `Keep this concise. It is included as untrusted…` | `Included in every local agent context.` / `会进入每个本地 Agent 上下文。` |
| M15a-46 | P2 | `settings.presentationModeDesc` | `Force deterministic demo fixtures for reliable presentations` | `Use demo fixtures.` / `使用演示数据。` |
| M15a-47 | P2 | `settings.gesture.showCursorDesc` | Finger-follow tutorial. | DELETE |
| M15a-48 | P2 | `settings.spatialPinPermissionsDesc` | Long OS path. | Keep the path (next step is otherwise unclear): `System Settings → Privacy & Security: Screen Recording, Accessibility.` / `系统设置 → 隐私与安全性：屏幕录制、辅助功能。` |
| M15a-49 | P2 | `voiceAssistant.alwaysOnDesc` | Keyword-spotter marketing. | `Listens for “Hey Pure” in the background.` / `后台监听「Hey Pure」。` |
| M15a-50 | P2 | `voiceAssistant.computerUseDesc` | Capability + policy essay. | `Operate local apps after each confirm.` / `每次确认后可操作本机应用。` |
| M15a-51 | P2 | `voiceAssistant.wakeWordDesc` + `shortcutDesc` | Confirm-to-apply is visible on the button. | `Default {defaultWake}.` / `默认 {defaultWake}。` · `Default {defaultShortcut}.` |
| M15a-52 | P2 | `voiceAssistant.permissionHelpMic` | Click-the-button tutorial after OS path. | Keep OS path only. |
| M15a-53 | P2 | `settings.apiFormatHint` | Third-party protocol explainer. | `OpenAI-compatible.` / `OpenAI 兼容。` |
| M15a-54 | P2 | Duplicate `settings.verificationHelp` vs `settings.verification.help` | Two similar essays. | One string. |

---

## Welcome

| ID | Sev | Key | Current (short) | Plan |
|---|---|---|---|---|
| M15a-03 | P1 | `welcome.subtitle` | see above | DELETE |
| M15a-55 | P1 | `welcome.ipcUnavailable` | Desktop IPC essay. Next step is desktop app — keep one sentence. | `Open Project OS desktop to open a project.` / `请在桌面应用中打开 Project OS。` |
| M15a-56 | P1 | `welcome.cloneUnavailable` | Same pattern. | `Clone requires the desktop app.` / `克隆需要桌面应用。` |
| M15a-57 | P2 | `welcome.importRealHint` | `Requires a connected backend transport (VITE_PROJECTOS_CLIENT=real).` | Dev-only; hide in prod. If shown: `Needs real backend.` / `需要真实后端。` |
| M15a-58 | P2 | `accountMenu.signInHint` | EN `Optional — workspaces work offline without an account.` ZH already `未登录也可本地使用。` | Match ZH density. |
| M15a-59 | P2 | `topBar.productLab` | `Debug — experience your app, capture issues, and accept work` | `Debug` / `调试` |
| M15a-60 | P2 | `topBar.productLabActive` | `Debug is active — click to focus` | `Debug running` / `调试进行中` |
| M15a-61 | P2 | `topBar.spatialPin` | `Spatial Pin — select a screen region` | `Spatial Pin` / `Spatial Pin` |
| M15a-62 | P2 | `topBar.toggleTree` | EN `Open file tree` vs ZH `打开语义树` — info mismatch. | `Open file tree` / `打开文件树` or both `Semantic tree`. |

---

## Chat

| ID | Sev | Key | Current (short) | Plan |
|---|---|---|---|---|
| M15a-04 | P1 | `chat.welcomeMessage` | tutorial | DELETE |
| M15a-63 | P1 | `chat.placeholder` | `Describe what you want changed. I’ll restate it before generating a proposal…` | `Describe the change…` / `描述要改什么…` |
| M15a-64 | P2 | `chat.planPlaceholder` / `debugPlaceholder` / `deeptalkPlaceholder` / `firstPrinciplesPlaceholder` | Each restates the mode. | Short: `Plan a feature…` / `规划功能…` · `Describe the bug…` / `描述 bug…` · `Describe the idea…` / `描述想法…` |
| M15a-65 | P2 | `chat.changeModeHelp` / `debugModeHelp` / `deeptalkModeHelp` / `firstPrinciplesModeHelp` | Mode chips + “no file edits”. | Keep one constraint only: `Read-only.` / `只读。` Drop routing lecture. |
| M15a-66 | P2 | `chat.sendHint` | `Enter to send · Ctrl+Enter for newline` | Keep; this is a real shortcut, already compact. Align Shift vs Ctrl if the product actually uses Shift (notification chat uses Shift). |
| M15a-67 | P2 | `chat.voice.help` | `Click the mic or press Ctrl+Shift+Space. Review the transcription before sending.` | `⌘⇧Space` / `⌘⇧Space` ; drop “review before sending”. |
| M15a-68 | P2 | `chat.sessionRoute.sendHint` | Draft-moves-with-you essay. | DELETE; the two buttons are labeled. |
| M15a-69 | P2 | `context.globalAgentEmptyHint` | Whole-project + leaf-write lecture. | `No node selected · whole project` / `未选节点 · 整个项目` |
| M15a-70 | P2 | `intent.validatedBy` | `{name} checks the result before you can apply it. It will see the file…` | `{name} validates before apply.` / `应用前由 {name} 验证。` |
| M15a-71 | P2 | `plan.readyToBuild` | `Plan is ready — review steps and todos, then click Build plan.` | `Plan ready` / `计划已就绪` ; Build is a button. |
| M15a-72 | P2 | `chat.marketplace.composeConsentBody` | “By default we only match…” | `Installed capabilities only, unless you allow Marketplace search.` / `默认只用已安装能力。` |
| M15a-73 | P2 | `chat.marketplace.agentTrackRecordHint` | Sample-until-community essay. | `Sample reviews.` / `示例评价。` |
| M15a-74 | P2 | `chat.sessionGraph.sweep.subtitle` / `tidy.subtitle` | Checkbox behavior tutorials. | DELETE; checkboxes + Confirm communicate. |
| M15a-75 | P2 | `chat.githubGraph.inspectorHint` | Right-click + path composition. | `Right-click for checkout, branch, or PR.` / `右键：检出、分支或 PR。` |
| M15a-76 | P2 | `notificationCenter.pageHint` / `chat.pageHint` | Marketing organization copy. | DELETE |
| M15a-77 | P2 | `notificationCenter.chat.newSquadHint` | `Assemble humans and installed specialist agents…` | DELETE; Create squad is the action. |
| M15a-78 | P2 | `chat.reminderGraph.rowHint` | Triple-gesture tutorial. | DELETE or `Select · expand · open` |
| M15a-79 | P2 | `chat.reminderGraph.memoIdea.dragHint` | `Press and hold, then drag to AI Chat to explore in DeepTalk` | `Drag to Chat` / `拖到 Chat` |
| M15a-80 | P2 | `specialist.milestoneTitle` | `Run finished — here is what a specialist would check next.` | `Next checks` / `下一步检查` |

Composer “here” empty copy for diagrams: M15a-18.

---

## Overlays and canvas chrome

| ID | Sev | Where | Current (short) | Plan |
|---|---|---|---|---|
| M15a-01 | P0 | Overlay + canvas | hardcoded drag/click tutorials | i18n + subtract |
| M15a-81 | P1 | `spatialCaptures.stencilPlaceHint` / `stencilLibraryHint` / `stencilEdgeHint` | Three overlapping drag lessons. | One: `Drop on capture` / `放到截图上`. Edge hover can stay as aria. |
| M15a-82 | P2 | `spatialCaptures.miscHint` | `Browse folders and ungrouped captures together in the main workspace.` | DELETE |
| M15a-83 | P2 | `spatialCaptures.dragNewFolderHint` | `Enter a folder name. It will appear immediately.` | DELETE; title + field + confirm. |
| M15a-84 | P2 | `spatialCaptures.composeHub.scopeMapHint` | `Click to select · Double-click to enter` | Keep only if map has no other affordance; else DELETE. |
| M15a-85 | P2 | `map.galaxyCamera.hint` / `branchCamera.hint` | Drag/scroll tutorials. | DELETE if toolbar buttons exist; else keep one compact hint. |
| M15a-86 | P2 | `map.levelDescriptions*` | C4 + double-click lessons, EN much longer than ZH. | One line per level, no “Double-click”. |
| M15a-87 | P2 | `map.detail.help` | Simple vs Technical essay. | DELETE; toggle labels suffice. |
| M15a-88 | P2 | `designPreview.canvasStage` | Full keyboard lecture as accessible name. | `Design canvas` / `设计画布`. Put shortcuts in the shortcuts panel. |
| M15a-89 | P2 | `productLab.desktop.edgeHint` / `jumpHint` / `panelHint` | Move-here tutorials. | Edge rail is spatial; `Debug` label is enough. |
| M15a-90 | P2 | `chat.loopGraph.connectingHint` / `layer.createHint` | `Click another node… Esc cancels.` | `Connect` / `连线` · `Drag to group` / `拖拽成组` |
| M15a-91 | P2 | `chat.loopGraph.organization.levelSubtitle` | Open/edit/wire/run catalog. | DELETE |
| M15a-92 | P2 | `dev.notificationSample.hint` | Dev-only, still a paragraph. | `Live rail sample.` / `真实通知轨道样例。` |

Overlay save dialog (M15a-01) violates empty/helper rules: title is an action, paragraph explains incomplete regions and the 2-capture folder rule. If the 2-capture rule is otherwise invisible, one line: `Folders need 2 captures.` / `文件夹至少 2 张截图。`

---

## EN / ZH density mismatches

These are not “ZH longer in characters”; they are **different information**.

| ID | Sev | Key | Mismatch | Plan |
|---|---|---|---|---|
| M15a-04 | P1 | `chat.welcomeMessage` | ZH adds `你好！` | Drop greeting in both. |
| M15a-07 | P1 | `settings.diagramAutonomyDesc` | ZH adds jump-to-diagram. | Drop from ZH or add to EN; prefer drop. |
| M15a-16 | P1 | `code.emptyDesc` | EN `edit in memory`; ZH omits it. | Delete desc both sides. |
| M15a-62 | P2 | `topBar.toggleTree` | file tree vs 语义树 | Same term. |
| M15a-93 | P2 | `chat.deeptalkModeHelp` | ZH `与用户深度讨论…细节与思路` more marketing than EN. | `Read-only discussion.` / `只读讨论。` |
| M15a-94 | P2 | `onboarding.step5Desc` | ZH more coaching (`这里会` / `及时纠正`). | Use the short table in M15a-05. |
| M15a-95 | P2 | `spatialCaptures.emptyWorkingDesc` | EN “appear automatically”; ZH “发起任务后聚合”. | Title only. |
| M15a-96 | P2 | `accountMenu.signInHint` | EN longer. | Use ZH density. |
| M15a-97 | P2 | `map.levelDescriptions.component` | ZH adds `类/文件与导出符号`. | Align to shorter EN after subtracting double-click. |
| M15a-98 | P2 | `welcome.ipcUnavailable` | Both verbose; EN explains IPC, ZH explains 桌面 IPC. | Same one-liner. |
| M15a-99 | P2 | `chat.placeholder` | EN first-person `I’ll restate`; ZH `我会先复述理解`. | Drop restatement promise; the run UI shows it. |
| M15a-100 | P2 | `firstPrinciples.fromMemoIntro` | Conversational coach voice. | `From memo. Clarify the idea first.` / `来自备忘。先澄清想法。` |

EN strings that are already much longer than ZH (diagram autonomy, onboarding, spatial pin, cleanup confirms) should **shorten EN to ZH’s information**, then cut both.

---

## Marketing / coach tone

| ID | Sev | Key | Quote | Plan |
|---|---|---|---|---|
| M15a-03 | P1 | `welcome.subtitle` | `Graph-driven AI IDE workbench` | DELETE |
| M15a-11 | P1 | `chat.marketplace.agentsIntro` | `Talent library of specialist Templates` | Constraint only |
| M15a-101 | P2 | `chat.marketplace.subtitle` | `Install agent capabilities — tools, methods, and project rules` | DELETE |
| M15a-102 | P2 | `map.story.tour.pickHint` | `Guess first — wrong answers stick better than skipping` | `Guess, then reveal.` / `先猜再看答案。` |
| M15a-103 | P2 | `notificationCenter.chat.pageHint` | `context stays attached` | DELETE |
| M15a-104 | P2 | `responsive.narrowWarning` | `best experience` | `Widen the window` / `请加宽窗口` |
| M15a-105 | P2 | `voiceAssistant.alwaysOnDesc` | `compact on-device keyword spotter` | See M15a-49 |

---

## Duplicate nearby copy

| ID | Sev | Cluster | Plan |
|---|---|---|---|
| M15a-106 | P1 | Design: `quickStart*` + `inspectHint*` + `textEditHint` + `layersInspectOnlyHelp` | One inspector hint. |
| M15a-107 | P2 | Captures: `emptyDesc` + `dragEmptyHint` | Shortcut on the Capture action only. |
| M15a-108 | P2 | Design shell: `snapshotEditHint` + `boundSnapshotReadOnly` | One: `Switch to Bound to edit.` |
| M15a-109 | P2 | Settings verification help ×2 | One key. |
| M15a-110 | P2 | Notification empty vs storageEmpty | One empty title. |
| M15a-111 | P2 | Stencil three hints | One placement hint. |
| M15a-112 | P2 | `agentFlow.emptyTitle` = panel title; `browser.emptyTitle` = `Browser`; `code.emptyTitle` = `Code Editor` | Empty titles must state the empty condition. |

---

## Hardcoded UI not going through i18n

| ID | Sev | File:lines | Strings | Plan |
|---|---|---|---|---|
| M15a-01 | P0 | Overlay + SpatialCaptureCanvas | full Spatial Pin chrome | i18n |
| M15a-02 | P0 | `LoopSaaSNodeCard.tsx` | Chinese-only badges | i18n |
| M15a-12 | P1 | Assets / Loop inspector / Error boundary / Hypothesis / Compose leftovers | listed above | i18n |
| M15a-113 | P2 | `AttachmentChips.tsx` 30, 46 | `Remove skill` / `Remove {label}` | `Remove` via i18n |
| M15a-114 | P2 | `WorkbenchTopBar.tsx` 55 | `aria-label="Breadcrumb"` | i18n |
| M15a-115 | P2 | `c4/shapes/shared.tsx` 42 | `aria-label="files"` | i18n |
| M15a-116 | P2 | Stencil preview stubs | mock UI (`Continue`, `Apply this change?`) | OK if clearly preview-only; do not treat as chrome. |

`teamBoardStore.ts` 602 hardcoded Chinese prompt is an agent fallback, not visible chrome; still should be locale-aware.

---

## What is already acceptable

- Compact shortcut chips: `chat.sendHint`, `notificationCenter.chat.composerHint` (pick one newline convention).
- Permission/OS paths when the next step is otherwise hidden.
- Destructive confirms that state irreversible loss (`dissolveFolderConfirm`, rollback) — trim, do not delete the consequence.
- Diagnostics/MCP empty one-liners that name the empty set.

---

## Appendix — agent prompts (not chrome)

`chat.marketplace.gitUrlAgentPrompt*` and `map.story.bootstrap.scanPrompt` / `stale.syncPrompt` are long because they instruct the model. Out of M15a UI chrome scope except: they currently leak into any surface that shows the prompt as UI. If shown to the user, show a short status (`Install failed — ask agent`) and keep the long text in the composer/agent payload only.

---

## Suggested pass order

1. P0 i18n: overlay, Spatial Capture canvas, Loop SaaS badges.  
2. Empty-state titles that duplicate panel names.  
3. Welcome, chat welcome, onboarding, settings Spatial Pin + diagram autonomy.  
4. Marketplace intros and design quick-start.  
5. Remaining “appear here / click / drag / 即可 / 这里” helpers.


---

# M15b/c/d — 横切 token / 对齐 / 主题 / a11y

# M15b/c/d — Workbench cross-cutting token / alignment / theme / a11y sweep

**Scope:** `/Users/terran/Projects/Project_OS_pure/projectos/workbench/src`  
**Mode:** read-only. Evidence from systematic CSS/TSX search.  
**Canon:** `tokens.css` + tech-theme rule (solid surfaces, `--tech-*`, radius 4/6/8, no `--glass-*` / blur).  
**Scale notes:** `--space-*` = 4/8/12/16/24/32. `--font-size-*` = 11/12/13/14/16/20/28. `--radius-sm/md/lg` = 6/8/12. Audit radius allow-list is 0/4/6/8/50%. `--radius-pill` currently aliases to **6px**, so 999px pills have no real token.

---

## M15b-01 — Hardcoded hex in `*.module.css`

**Severity:** P1 (P0 where hex is a dark-only fallback)

**Counts:** **71 / 237** module files, **~455** matching lines. Also `overlay/overlay.css` (~15) and `LoopSaaSNodeCard.css` (~16).

**Top offenders (line hits):**

| Hits | File |
|---|---|
| 40 | `components/GraphOverlay/graphOverlayRail.module.css` |
| 34 | `components/SessionGraph/SessionGraphOverlay.module.css` |
| 27 | `components/LoopGraph/LoopGraphOverlay.module.css` |
| 20 | `components/LoopGraph/LoopLayerFrame.module.css` |
| 17 | `GithubGraphOverlay`, `GithubCommitAccordion`, `AgentPoolRow`, `AgentPoolMiniWaterfall` |
| 13 | `components/SpatialComposeHub/hubMotion.module.css` |
| 12 | `LoopRecoverSettlePanel`, `LoopGraphCanvasPreview`, `AgentAssemblyCard` |
| 11 | `components/FunctionMap/C4NodeDetailDrawer.module.css` |

**Sample lines:**

```283:285:projectos/workbench/src/components/GraphOverlay/graphOverlayRail.module.css
.item[data-task='explore'] { --rail-accent: #0f766e; }
.item[data-task='plan'] { --rail-accent: #4338ca; }
.item[data-task='build'] { --rail-accent: #15803d; }
```

```171:172:projectos/workbench/src/components/LoopGraph/LoopGraphOverlay.module.css
  border-color: var(--tech-danger, #ef4444);
  color: var(--tech-danger, #ef4444);
```

```52:52:projectos/workbench/src/components/AgentFlow/AgentPool/AgentPoolRow.module.css
  color: #fff;
```

```117:117:projectos/workbench/src/components/GithubGraph/GithubGraphDetailPanel.module.css
  color: #fca5a5;
```

**Full 71-file list:** GraphOverlay rail; SessionGraph overlay + summary node; Loop overlay / layer / recover / canvas preview / review path / palette / run side / run materials / duty checklist / goal composer / review / offline bar; Github overlay / accordion / swimlane / detail; AgentPool row / mini waterfall / panel / decision tree / span inspector; hubMotion; AgentAssemblyCard; C4 drawer / C4ShapeShell; Stencil preview / library / live stub / compose extras; BrowserPanel; Spatial capture overlay / panel / folder dialog / context menu; Marketplace agent detail / lab prep / assets / overlay / detail / listing icon; Loop SaaS card; FunctionMap / StructureScan; DiagramStagePager; Wireframe overlay / workspace; chatModeTone; ComposerControlBar / StageDock; ConversationNavRail; SpecialistPanel; VoiceInputControls; ChatContextHeader; ChatHistoryDrawer; DeskDive / ConnectorCredentials; ProductLabCard; AgentFlow panel / activity summary; ReminderGraphOverlay; mapArtifactNodes; FloatingStraightEdge; DebugHarness; FileEditorPanel; TabStrip; WorkbenchErrorBoundary; WorkbenchChromeActions; AgentDraftCard.

**Optimization plan:**
1. Promote task/agent identity palettes into tokens (`--live-*` already exists).
2. Replace `var(--token, #hex)` fallbacks; define missing `--tech-danger` as `--tech-error`.
3. Ban hex in modules except canvas/WebGL/Monaco (`editorTheme.ts`, `edgePresentation.ts`).
4. Lint: `#[0-9a-fA-F]{3,8}` in `*.module.css`.

---

## M15b-02 — `border-radius` outside 0 / 4 / 6 / 8 / 50%

**Severity:** P1 for 10/12/14/22 on cards/panels; P2 for 999 pills and 2/3/5 optical radii

**Raw frequency (all CSS):** 6px×309, 4px×268, 8px×107, **999px×103**, 50%×64, 2px×23, 3px×22, **10px×19**, 5px×18, 1px×8, **12px×8**, 7px×4, **14px×4**, **22px×1**. Tokenized radius is minority (`--radius-sm` 125, `--radius-md` 12, `--radius-lg` 3).

**Flagged 10 / 12 / 14 / 22 (cards, composers, overlays — not pills):**

| Value | Evidence |
|---|---|
| 10px | `hubMotion.module.css` L55/81/125/572/1001/1142; `MarketplaceCard.module.css` L8; `MarketplaceListingIcon` L7; `VoiceAssistantOverlay` L151/175/196; `AccountMenu.module.css` L46; `CollaborationChatPanel` L78; `StencilLibrary` L85; `MemoIdeaDropSurface` L41; `WireframePackOverlay` L298; `LoopGraphOverlay` L781 `.nodeSaas`; `C4ShapeShell` L655; `LoopSaaSNodeCard.css` L11 |
| 12px | `ChatComposer.module.css` L151; `ChatFloating` L8; `MarketplaceComposeDock` L30; `LoopGoalComposer` L485; `DiagramGoalComposer` L186; `ReminderGoalComposer` L235; `overlay.css` L238; `MarketplaceListingIcon` L26 |
| 14px | `CollaborationChatPanel.module.css` L272 `.inlinePanel`; `VoiceAssistantOverlay` L17 `.panel`; `hubMotion` L828 `.scopeMapModal`; `C4ShapeShell` L240 `.mobile`; `ChatTranscript` `--bubble-r: 14px` L2 |
| 22px | `ChatComposer.module.css` L237 `.box { border-radius: 22px; }` |

**999px:** ~55 files, mostly true pills/dots/switches (`Switch.module.css` L38/73, send buttons, badges). Still a token miss: `--radius-pill` is 6px, so UI invents 999.

**Also off-scale:** 2/3/5/7px (`ChatTranscript` L152 `2px`; `LiveGraphUnmappedRail` L120 `3px`; `graphOverlayRail` L339 `5px`; `MarketplaceListingIcon` L15 `7px`).

**Optimization plan:** Snap cards/overlays to `--radius-md` (8) or `--radius-sm` (6). Introduce `--radius-pill: 999px` and `--radius-dot: 50%`. Map 10→8, 12→8 (or keep 12 only if `--radius-lg` is officially allowed), 14/22→8. Chat bubbles can keep a dedicated `--bubble-r` if documented.

---

## M15b-03 — `font-size` not using `--font-size-*`

**Severity:** P1 (density + sub-11px contrast)

**Counts:** **949** raw `font-size` decls vs **718** tokenized; **148** files.

**Raw values:** 10px×326, 11px×296, 12px×172, 13px×50, **9px×31**, 14px×15, 12.5px×9, 16px×8, **8px×6**, 9.5px×5, 18px×5, 10.5px×2, **15px×1**, 7.5px×1, 22px×1.

11/12/13/14/16 often match token *values* but skip the variable. 8–10.5 / 12.5 / 15 / 18 / 22 have no token.

**Worst files:** `hubMotion` (39), `CollaborationChatPanel` (31), `ChatTranscript` (29), `LoopGraphOverlay` (27), `ReminderNotificationCenter` (23), `overlay.css` (22), `ReminderTeamBoard` (22), `AssetsMarketplacePanel` (21), `FunctionMap` (20), `SettingsPanel` (20), `StencilLibrary` (20).

**Samples:**

```374:374:projectos/workbench/src/components/LoopGraph/LoopGraphOverlay.module.css
  font-size: 9px;
```

```177:177:projectos/workbench/src/components/ChatPanel/composer/ComposerStageDock.module.css
  font-size: 8px;
```

```86:86:projectos/workbench/src/components/SpatialCaptures/SpatialCapturesPanel.module.css
  font-size: 15px;
```

```382:382:projectos/workbench/src/components/GithubGraph/GithubHistorySwimlane.module.css
  font-size: 7.5px;
```

**Optimization plan:** Codemod 11/12/13/14/16 → `--font-size-xs/sm/md/base/lg`. Floor UI text at 11px (`--font-size-xs`); 8–9px badges need a documented exception or bump. Add `--font-size-2xs: 10px` only if 10px is kept as a dense HUD size.

---

## M15b-04 — Raw padding / gap / margin px vs `--space-*`

**Severity:** P2 (systemic; chrome already mixed)

**Counts:** **~2895** spacing decls with raw px across **213** files; only **~255** decls mention `--space-*`.

**Px histogram:** 8×881, **6×681**, 4×528, **10×458**, **2×401**, 12×305, 5×98, 1×83, 16×81, 7×77, 3×76, **14×68**, 24×33, 18×25, 9×19, 20×17.

On-scale 4/8/12/16/24/32 are often written as raw px. Off-scale 2/3/5/6/7/9/10/14/18/20 dominate the remainder. 6px and 10px are a second unofficial scale.

**Worst files:** `LoopGraphOverlay` (81), `hubMotion` (72), `ChatTranscript` (60), `overlay.css` (55), `CollaborationChatPanel` (52), `FunctionMap` (50), `SessionGraphCenterSheet` (49), `C4ShapeShell` (49), `SettingsPanel` (48), `GithubGraphOverlay` (46).

**Samples:**

```28:28:projectos/workbench/src/components/Settings/SettingsPanel.module.css
  padding: 14px 14px 8px;
```

```7:8:projectos/worldbench/src/components/SpatialCaptures/SpatialCapturesPanel.module.css
```

Actual:

```7:8:projectos/workbench/src/components/SpatialCaptures/SpatialCapturesPanel.module.css
  padding: 16px 18px 20px;
  gap: 14px;
```

**Optimization plan:** Codemod on-scale raw px to `--space-*`. Decide 6px: add `--space-2xs` or snap to 4/8. Ban 10/14 except optical 1–2px hairlines. Start with layout chrome + `ui/` primitives.

---

## M15b-05 — `--glass-*` still used in components

**Severity:** P2 (aliases now resolve to solid tech colors; still violates “no glass tokens”)

**Counts:** **39** files, **111** lines. Top tokens: `--glass-border-subtle` (65), `--glass-border` (19), `--glass-focus-ring` (8), `--glass-surface-hover` (7).

**Files:** `mapArtifactNodes` (12), `ActivityView` (8), `PromptRefinementCard` (7), `BottomDockPanel` (7), `DiffFileView` (6), `TerminalPanel` (5), `DiagnosticsView` (5), `ServicesView` (5), `ChatContextHeader` (4), `noteEditor` (4), plus AgentFlow, Browser, DebugHarness, DiffReview, FeatureNode, MapWorkGroup*, Markdown, PendingChanges, Chip, Skeleton, AccountMenu, WorkbenchChromeActions, OrganizationLevel, etc.

**Samples:**

```14:17:projectos/workbench/src/components/FunctionMap/mapArtifactNodes.module.css
  border: 1px solid var(--glass-border);
  border-radius: var(--radius-sm);
  color: var(--color-text-primary);
  box-shadow: var(--glass-shadow-regular);
```

```9:9:projectos/workbench/src/components/ui/Chip.module.css
  border: 1px solid var(--glass-border);
```

```28:28:projectos/workbench/src/components/FunctionMap/noteEditor/noteEditor.module.css
  box-shadow: var(--glass-focus-ring);
```

**Optimization plan:** Mechanical rename: `--glass-border*` → `--tech-border*`, `--glass-surface*` → `--tech-bg-*`, `--glass-focus-ring` → `--tech-shadow-focus`, `--glass-shadow-*` → `--tech-shadow-*`. Then drop glass aliases from `tokens.css`.

---

## M15b-06 — `backdrop-filter` remaining

**Severity:** P1 (one live blur); P2 (dead `none` leftovers)

**Live blur (rule violation):**

```817:818:projectos/workbench/src/components/SpatialComposeHub/hubMotion.module.css
  background: color-mix(in srgb, #05070c 62%, transparent);
  backdrop-filter: blur(6px);
```

**Neutralized leftovers (`backdrop-filter: none`):** `global.css`, `FunctionMap.module.css` (many), `AppShell`, `LeftPanel`, `RightPanel`, `DesktopTitleBar`, `EdgeRails`, `Button`, `TabBar`, `CommandPalette`, `DiffReadyBanner`, `FileEditorPanel`. `TabBar.tsx` still comments “frosted panel shell”.

**Optimization plan:** Replace hub scrim with `--scrim` / `--tech-drop-scrim`, no blur. Delete inert `backdrop-filter: none` after a pass. Update TabBar comment.

---

## M15b-07 — `transform: scale` on `:active`

**Severity:** P2 (tactile scale; incomplete reduced-motion on the primitive)

| File | Selector | Scale |
|---|---|---|
| `ui/Button.module.css` L45–46, 64–65, 102–103 | `.primary/.secondary/.mode:active` | 0.98 |
| `ComposerControlBar.module.css` L535–536 | `.sendAction:active` | 0.96 |
| `ComposerSendStopButton.module.css` L49–50, 64–65 | send/stop | 0.96 |
| `PromptRefinementCard.module.css` L164–165 | `.confirm:active` | 0.98 |
| `StencilLiveStub.module.css` L156–158 | `.btn:active` | 0.97 |
| `DebugHarnessPanel.module.css` L137–138 | `.fixBtn:active` | 0.98 |

`Button.module.css` reduced-motion only clears **hover** transform (L112–114), not `:active`. Global `transition-duration: 0.01ms` does not cancel transform.

**Optimization plan:** Prefer opacity/background press. If scale stays, wrap every `:active { transform: scale() }` in `prefers-reduced-motion: no-preference`, and fix Button’s reduce block to cover `:active`.

---

## M15b-08 — Icon-only buttons missing `aria-label`

**Severity:** P0 for unlabeled `×` dismiss controls; P1 for Checkbox without accessible name

Sample scan of icon-only / glyph buttons. Many `×` closes **are** labeled (`LeftPanel`, `DiffReadyBanner`, `TerminalTabBar`, `AgentFlowInspector`). Confirmed gaps:

```71:71:projectos/workbench/src/components/AgentFlow/AgentFlowStepDetail.tsx
        <button type="button" className={styles.close} onClick={onClose}>×</button>
```

```125:126:projectos/workbench/src/components/ChatPanel/VoiceInputControls.tsx
        <button type="button" className={styles.dismissError} onClick={onDismiss}>
          ×
```

`ui/Checkbox.tsx` L24–37: `role="checkbox"` with no `aria-label`; unlabeled when `label` is omitted.

`×` as the visible glyph is also an icon substitute (see M15b-14). `SessionGraphOverlay.tsx` L2714–2718 `role="button"` on `.nodeFoot` has visible text but no `aria-label` (P2).

**Optimization plan:** Add `aria-label={ts('common.close')}` (or dismiss) on every glyph-only button. Require `aria-label` on Checkbox when `label` is absent. Replace `×` with `lucide-react` `X`. ESLint: icon-only `<button>` must have accessible name.

---

## M15b-09 — Light theme gaps

**Severity:** P0 for hardcoded dark surfaces; P1 for Tailwind-like dark fallbacks that fail contrast on light chrome

**`[data-theme='light']` overrides exist in only:** `tokens.css`, `BrowserPanel`, `ChatTranscript`, `ChatComposer`, `Avatar`, `Button`, `TabBar`, `AppShell`. Almost every feature module assumes tokens will flip — true only when hex is not hardcoded.

**Hardcoded dark surfaces, no light override:**

```39:39:projectos/workbench/src/components/DiagramGraph/DiagramStagePager.module.css
  background: #181818;
```

```160:160:projectos/workbench/src/components/SpatialCaptures/SpatialCaptureOverlay.module.css
  background: #0a0a0b;
```

**Dark-leaning text/status hex, no `[data-theme=light]`:** `LoopRecoverSettlePanel` (`#f87171`, `#f59e0b`, `#34d399`); `GithubGraphDetailPanel` (`#fca5a5`); `GithubCommitAccordion` (`#fca5a5`, `#22c55e`); `LoopGraphOverlay` (`#ef4444` / `#f87171`); `C4NodeDetailDrawer` (`#22c55e`, `#ef4444`, fallback `#141414`); `StructureScanProgressCard` (`#fca5a5`); `StencilPreviewVisual` (`#fff`, `#f87171`); `ComposerStageDock` `color: #fff` L176; `AgentPoolMiniWaterfall` mix with `#000`.

**`--tech-danger` is not defined** in `tokens.css`, so 12 files always paint the hex fallback (`#ef4444` / `#f87171`).

**Better pattern already in tree:** `graphOverlayRail` / `SessionGraphOverlay` set light task hues by default and override under `:global([data-theme='dark'])`.

**Optimization plan:** Surfaces → `var(--tech-bg-*)`. Status → `--tech-success/warning/error`. Add `--tech-danger: var(--tech-error)`. For identity colors, ship light+dark token pairs. Spot-check light theme on Loop, Github, Diagram stage, Spatial overlay, Agent Pool.

---

## M15b-10 — Missing `:focus-visible` on custom buttons

**Severity:** P1 for `role="button"` and primitives that suppress the global ring; P2 for native `<button>` modules that rely on global CSS

**Mitigation already present:**

```31:36:projectos/workbench/src/styles/global.css
button:focus-visible,
textarea:focus-visible,
input:focus-visible {
  outline: none;
  box-shadow: var(--tech-shadow-focus);
}
```

Native `<button>` gets a ring even if the module is silent. Gaps:

1. **`ui/TabBar.module.css`** — no `:focus-visible` (tabs are `<button role="tab">`). Global still applies.
2. **`ui/Chip.module.css`** — `button.chip` hover only; no `:focus-visible`.
3. **`LiveGraphFocusChip.module.css` `.clear`** — hover only (L51–53).
4. **`role="button"` divs** are **not** covered by `button:focus-visible`:
   - `SessionGraphOverlay.tsx` L2714 `.nodeFoot`
   - `SessionWorkspaceSummaryNode.tsx` L79
   - `LoopGraphOverlay.tsx` L2966  
   `AgentPoolRow.tsx` L282–293 does set `role="button"` + `tabIndex={0}` + module focus styles (better).
5. **~56** interactive module files have hover/pointer but no local `:focus-visible`, including `TabBar`, `Chip`, `CommandPalette` (has `:focus` on input), `TerminalTabBar`, `WorkbenchStageRail`, `AppShell`, `EdgeRails`, Loop run panels, Reminder team board.

**Optimization plan:** Add `:focus-visible { box-shadow: var(--tech-shadow-focus); }` on TabBar/Chip and every `role="button"`. Prefer native `<button>`. Keep global rule as safety net; do not `outline: none` without a replacement ring.

---

## M15b-11 — `prefers-reduced-motion` gaps

**Severity:** P1 for infinite motion without a local stop; P2 otherwise (global clamp exists)

**Global safety net:**

```329:337:projectos/workbench/src/styles/global.css
@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
```

94 files also have local guards. Remaining gaps:

| File | Issue |
|---|---|
| `Marketplace/LabCapabilityPrepPage.module.css` L185–191 | `lab-prep-spin 0.8s linear infinite` — **no local** `prefers-reduced-motion` |
| `FunctionMap/LiveGraphFocusChip.module.css` L16–27 | `chipEnter` — no local guard |
| `ReminderGraph/ReminderSidebar.module.css` L252 | `memoArm` — no local guard |
| `Marketplace/MarketplaceCard.module.css` L26 | highlight animation — no local guard |
| `ui/Button.module.css` L107–114 | reduce block does not cancel `:active` scale |

Infinite animations **with** local guards (OK if they actually disable): VoiceInputControls, hubMotion `pulseRunning`, AgentPool pulses, StencilPreviewVisual loops.

`:active` **transform** is not a transition, so the global duration clamp does not remove press-scale.

**Optimization plan:** Local `@media (prefers-reduced-motion: reduce) { animation: none; transform: none; }` on every `@keyframes` / infinite / scale. Keep the global clamp. Stop decorative infinite loops per tech-theme motion rule.

---

## M15b-12 — Inconsistent panel inset (8 vs 10 vs 12 vs 14 vs 16)

**Severity:** P1 (chrome rhythm)

Shell panels already tokenized: `LeftPanel` / `RightPanel` headers `padding: var(--space-sm) var(--space-md) var(--space-xs)` (8 / 12 / 4). Feature panels diverge:

| Inset | Evidence |
|---|---|
| **8** | `ReminderDayView` `.sessionBody` `padding: 8px`; `ReminderTeamBoard` `.columnBody` `8px`; `SpatialCapturesPanel` `.drawerOpen` `8px`; `DiagramNotebookRail` `.body` `8px`; `AccountMenu` `.profileBody` `8px`; `FileEditorPanel` / Wireframe headers `8px 12px` |
| **10** | `overlay.css` `.overlay-panel` `10px`; `mapArtifactNodes` `.body` `10px`; `AssetsMarketplacePanel` `.scanPanel` `10px`; `NotificationSamplePanel` `.panel` `10px`; `ReminderNotificationCenter` `.listHeader` `10px 14px`; `CollaborationChatPanel` `.threadHeader` `10px 16px`; many sheet headers `10px 12px` |
| **12** | `MarketplaceOverlay` `.body` `12px`; `TeamBoardCardDetail` `.body` `12px`; AgentFlow inspector body `var(--space-md)` |
| **14** | `SettingsPanel` `.sidebarHeader` `14px 14px 8px`; `KeyboardShortcutsDialog` `.header` `14px 16px`; `WorkbenchErrorDialog` `.header` `14px 16px 0`; `SessionGraphCenterSheet` `.header` `14px 16px`; `VoiceAssistantOverlay` `.panel` `14px 16px 12px`; `ArchitectureLayerNode` `.header` `10px 14px` |
| **16** | `AgentFlowPanel` `.panel` `var(--space-lg)`; `OrganizationLevel` `16px 20px`; `DiffReviewPanel` `.header` `var(--space-lg) 20px`; `ChatTranscript` `16px 20px` |

**Optimization plan:** One panel recipe: header `var(--space-sm) var(--space-md)`, body `var(--space-md)`, overlay `var(--space-lg)`. Snap 10/14 → 8 or 12. Align Settings / dialogs / session sheets with Left/Right panel headers.

---

## M15b-13 — `z-index` magic numbers outside tokens

**Severity:** P1 (stacking fights: 1000 / 2000 / 10000 / 12000 vs token max 130)

**Tokens:** chrome 20, drawer 50, terminal 55, stage rail 80, side panel 90, conversation nav 95, notification rail 120, overlay 130.

**96 files** use non-token `z-index`. Local 0–6 is normal. Cross-layer magic:

| Value | Where |
|---|---|
| 80 | `FunctionMap.module.css` L364 (collides with `--z-workbench-stage-rail`) |
| 120 | Loop overlay L1637; SpatialCaptureOverlay L192; MapWorkGroupCreateDialog; MapArtifactTitleDialog; noteEditor L56 (same as notification rail, not tokenized) |
| 200 / 210 | `mapArtifactNodes.module.css` L678 / L710 |
| 1000 | `global.css` L139 `.map-artifact-tab-ghost`; `BrowserPanel` L200; TabStrip L121; MapSnapGuides L7 |
| 2000 | `CommandPalette.module.css` L7 |
| 2100 | `KeyboardShortcutsDialog.module.css` L4 |
| 2200 | `MarketplacePackImportDialog` L4; `WorkbenchErrorDialog` L4 |
| 10000 | `FunctionMap.module.css` L585; `FloatingStraightEdge` L35 |
| 10050 | `LoopLayerFrame.module.css` L142 `.menuPortal` |
| 12000 | `hubMotion.module.css` L812 scope-map modal |

**Optimization plan:** Extend tokens: `--z-popover`, `--z-dialog`, `--z-command-palette`, `--z-drag-ghost`, `--z-map-portal`. No raw values ≥ 20 except those tokens. Keep 0–6 for in-component stacking only.

---

## M15b-14 — Emoji / glyph used as UI icons

**Severity:** P2 (rule: `lucide-react` only)

| Location | Glyph | Role |
|---|---|---|
| `LeftPanel.tsx` L131+ (6 closes) | `×` | Close (has `aria-label`) |
| `DiffReadyBanner.tsx` L114 | `×` | Dismiss |
| `TerminalTabBar.tsx` L87, L150; `TerminalPanel.tsx` L106 | `×` | Close tab/panel |
| `AgentFlowStepDetail.tsx` L71 | `×` | Close, **no** aria-label |
| `AgentFlowInspector.tsx` L121 | `×` | Close |
| `VoiceInputControls.tsx` L126 | `×` | Dismiss error, **no** aria-label |
| `BottomDockViewTabs.tsx` L58 | `×` | Close |
| `LoopRunMaterialsPanel.tsx` L861; `LoopOfflineAutoSettleBar.tsx` L48 | `×` | Dismiss |
| `StencilPreviewVisual.tsx` L54; `StencilLiveStub.tsx` L97 | `✦` | Mock icon button in stencil preview |
| `LiveNodeQuickCard` / `FunctionMapToolbar` / `AgentDraftCard` / `LoopReviewPanel` | `✓` | Selected/check mark |
| `AccountMenu.tsx` L172, L205 | `←` | Back |
| `GithubGraphOverlay.tsx` L2769 | `↑` `↓` | Ahead/behind |
| `customModeIcons.tsx` L48–52 | skill `icon` string | Explicit emoji/glyph fallback (`★` in tests) |

No pictorial emoji (🚀🔥) found in production TSX. Reaction `👍` appears in `ChatTranscript.test.tsx` fixtures.

**Optimization plan:** Replace `×`/`✓`/`←`/`✦` with Lucide `X` / `Check` / `ArrowLeft` / `Sparkles`. Keep `CustomModeIcon` Lucide path; reject emoji skill icons or map them. Stencil mocks can stay schematic if labeled as wireframe, not chrome.

---

## Priority rollup

| ID | Cluster | Sev |
|---|---|---|
| M15b-08 | Unlabeled `×` dismiss | **P0** |
| M15b-09 | Hardcoded dark canvas (`#181818`, `#0a0a0b`) | **P0** |
| M15b-01 | Hex in 71 modules | P1 |
| M15b-02 | Radius 10/12/14/22 | P1 |
| M15b-03 | Raw / sub-11px type | P1 |
| M15b-06 | Live `blur(6px)` on hub modal | P1 |
| M15b-09 | `--tech-danger` missing; light contrast | P1 |
| M15b-10 | `role="button"` + TabBar/Chip focus | P1 |
| M15b-11 | Infinite spin; active scale | P1 |
| M15b-12 | Panel inset 8/10/12/14/16 | P1 |
| M15b-13 | z-index 1000–12000 | P1 |
| M15b-04 | Raw spacing | P2 |
| M15b-05 | `--glass-*` aliases | P2 |
| M15b-07 | `:active` scale | P2 |
| M15b-14 | Glyph icons | P2 |

**Suggested sequence:** (1) P0 a11y + dark hardcoded surfaces, (2) kill live blur + `--tech-danger`, (3) z-index + panel inset recipes, (4) token codemod for type/space/radius/hex, (5) glass rename + glyph → Lucide.


---

# 附录：实现约定

- 按 ID 勾选，不合并掉细节项。
- 先改共享层（M0 / M2 / M15），再改模块表面。
- 预览 iframe / 图内容可以有自己的色板；工作台 chrome 必须跟 `--tech-*`。
- 浅色与深色都要验收。
- 本文件是审查清单，不是已完成的改动记录。
