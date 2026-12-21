# GitHub Graph · History 泳道轨线抛光（Rail Polish）Dev Plan

**状态**：Done（2026-12-17）— 连续图列 SVG + 全高 S-cubic 轨线 + 克制 tech 抛光（选中 lane 淡带、节点环、柔和 chrome）。  
**产品定位一句话**：在**不改真实 git 拓扑语义**的前提下，把 L2 History 竖直泳道的轨线/节点/信息密度，从「能读」拉到接近 GitKraken / GitLens 的「顺眼、可扫、可跟」。  
**范围**：`GithubHistorySwimlane` + `layoutGithubCommitSwimlane` 的 **渲染与交互抛光**；不重做 Feature Tree；不做全能 Git GUI（rebase/interactive merge）。

**权威交叉引用**：

| 文档 / 代码 | 关系 |
|-------------|------|
| [`GitHub-Graph-Temporal-Swimlane-Dev-Plan.md`](./GitHub-Graph-Temporal-Swimlane-Dev-Plan.md) | 父计划：L2 竖直泳道产品边界、进入/返回、窗口/first-parent |
| [`GitHub-Graph-Feature-Tree-Git-History-Dev-Plan.md`](./GitHub-Graph-Feature-Tree-Git-History-Dev-Plan.md) | 一层领域模型；`parentShas` 权威 |
| `layoutGithubCommitSwimlane.ts` | 轨布局算法（lane 分配）— **保留语义，增强几何输出** |
| `GithubHistorySwimlane.tsx` + `.module.css` | 主改动面：`RailCell` SVG 路径与行 UI |
| 外部参考 | [GitKraken Commit Graph](https://www.gitkraken.com/)、[GitLens Commit Graph](https://gitlens.amod.io/)（视觉/交互；**不**引入为运行时依赖） |

---

## 0. 愿景与核心诉求（理解锁定）

### 0.1 用户说了什么

1. **图一（现状）**：泳道已经能表达多分支拓扑，但 **line 连接变化太生硬**（直角感、短控制点、分叉/汇合「咔」一下拐）。
2. **图二 GitKraken / 图三 GitLens**：成熟产品的轨线是 **连续、平滑的贝塞尔/地铁图式曲线**；节点更有身份感；分支色与标签/节点环一致；行信息密度更高。
3. **诉求**：先 **对照 gaps → 给出可落地的分阶段开发方案**；方案确认后再做优化实现。

### 0.2 产品边界（必须守住）

| 要做 | 不做 |
|------|------|
| 更顺的轨道路径、更清晰的 lane 色、更好的选中/高亮 | 把 History 做成第二个 GitKraken（全功能 merge/rebase UI） |
| 在现有 table 行模型上抛光 | 换 React Flow / 重写整张 Graph |
| 保持 `parentShas` 真实拓扑 | 为「好看」发明假边或假线性时间线 |
| 对齐 Project OS **tech** tokens（`--tech-*`） | 抄 GitKraken 的高饱和霓虹作为主品牌色；不做 glass |

### 0.3 成功标准（体感）

扫一眼图就能：

1. **跟住一条 lane**（颜色 + 平滑竖轨不断裂）；
2. **看懂分叉/汇合**（曲线有「进/出」过渡，不是折线）；
3. **知道当前选中在哪**（行高亮 + 节点强调，可选横向指引）；
4. **不牺牲拓扑正确性**（单测：parent 边与 lane 分配不变）。

---

## 1. 现状审计（代码实勘）

### 1.1 已具备（对标成熟产品：及格线）

| 能力 | 现状 |
|------|------|
| 竖直表 + 左轨右文 | `GithubHistorySwimlane` table：Graph / Subject / Author / SHA / Time |
| 真实拓扑 | `layoutGithubCommitSwimlane` newest→oldest；first-parent 可过滤 |
| 多色 lane | `LANE_COLORS` 8 色轮询 |
| 分叉/汇合几何 | `rails: { fromLane, toLane }`；同 lane 竖线，跨 lane 用 **一行内 cubic** |
| Merge 节点 | 更大圆 + `+` |
| Ref / PR 徽章 | `refLabels` / `prBadges` pills |
| WIP 行 | 方块节点 |
| 详情 | 右侧 `GithubGraphDetailPanel` |
| 窗口 / first-parent | toolbar 已有 |

### 1.2 生硬感的直接来源（图一痛点）

`RailCell` 当前跨 lane 路径（简化）：

```text
M x1 0
L x1 mid*0.35
C x1 mid, x2 mid, x2 mid*1.65
L x2 ROW_H
```

| 问题 | 表现 |
|------|------|
| **控制点过短、挤在行中** | 曲线在 32px 行高内「急拐」，像折线带圆角 |
| **每行独立 SVG** | 跨行竖轨在行缝处视觉断裂；成熟产品是**整列连续画布**或至少行间接缝无断色 |
| **stroke 细且无端帽策略** | 1.5px + 默认 butt；汇合处易「尖」 |
| **节点 = 纯色圆** | 无作者头像、无 lane 色环、无 HEAD/选中光晕 |
| **标签挤在 Subject 列** | GitKraken/GitLens 常把 branch pill 放在图侧或用色条连到节点 |
| **无选中→节点水平指引** | 成熟产品用淡色水平线/行底把标签与节点对齐 |

### 1.3 布局层 vs 渲染层

```text
layoutGithubCommitSwimlane  →  离散 lane 索引 + rails 段
        │
        ▼
RailCell (per-row SVG)      →  几何「画法」← 生硬主要在这里
```

**关键决策**：M1 优先改 **渲染几何**；仅当需要更平滑的跨行连续路径时，才扩展 layout 输出（如 `pathHints` / 行上下半轨），**不**为了好看改写 parent 语义。

---

## 2. 对标分析（图一 vs GitKraken vs GitLens）

### 2.1 对照表

| 维度 | Project OS（图一） | GitKraken（图二） | GitLens（图三） | Gap 等级 |
|------|-------------------|-------------------|-----------------|----------|
| **轨线曲率** | 行内短 C 曲线，急拐 | 长程平滑 S / metro 曲线 | 圆角贝塞尔汇合 | **P0** |
| **竖轨连续性** | 每行一个 SVG，缝隙可见 | 图列视觉连续 | 同左，虚线辅轨可选 | **P0** |
| **节点语义** | 色点 / merge+ | **作者头像** + 色环 | **头像** + 色环 | **P1** |
| **分支色一致性** | lane 色 ≠ pill 色强绑定 | 标签、线、环同色 | 同左 | **P1** |
| **选中态** | 行背景 | 整行 + 指向节点的水平强调 | 行悬停/选中 | **P1** |
| **信息密度** | subject/author/sha/time | 时间相对化；标签在图侧 | **文件变更迷你条**、完整列 | **P2** |
| **全局上下文** | 无 | 较弱（本图） | **活动热力图** + 过滤 | **P3**（可选） |
| **拓扑正确性** | 已有 | 有 | 有 | 持平（勿回退） |
| **视觉语言** | tech 中性 | 高饱和品牌色 | VS Code 扩展色 | 对齐 **tech**，借曲率不借霓虹 |

### 2.2 设计原则（ui-ux-pro-max + 仓库 tech 主题）

- **Dense dashboard**：行高可微增（32→36）换可读曲线；间距仍用 4/8 节奏。
- **Dark OLED / tech**：背景 `--tech-bg-*`；lane 色提高对比，但避免大面积 glow。
- **Graph a11y**：图不能成为唯一信息源 — 保留表格列；选中 commit 仍有 DetailPanel。
- **Motion**：选中/悬停 150–300ms；`prefers-reduced-motion` 下降级为瞬时。
- **Anti-pattern**：不为「炫」加扫光/霓虹拖尾；不把 History 做成 marketing 可视化。

### 2.3 Gap 分层（实施优先级）

```text
P0  轨线「顺」     — 贝塞尔几何 + 连续竖轨观感 + stroke 质量
P1  节点与色语义   — 色环、选中、branch 色绑定、可选头像
P2  行信息密度     — 变更迷你条、标签布局、列宽
P3  全局导航       — 活动热力、高级过滤（可后置）
```

---

## 3. 目标体验（目标态草图）

```text
┌─ Toolbar: scope · window · first-parent ─────────────────────┐
├─ Graph │ Subject (+ pills) │ Δ │ Author │ SHA │ When ────────┤
│  ●═════╪═ alice/auth · feat: …                              │
│  ║  ╮  │                                                     │
│  ║   ●─┼─ bob/billing · feat: …     ▮▮░░  +12/−3            │
│  ║  ╭╯ │                                                     │
│  ●══╧══╪═ main · Merge …                                     │
│        │              ▲ 平滑汇合（跨行连续感）                 │
└────────┴─────────────────────────────────────────────────────┘
         DetailPanel (Information / Changes / Files)
```

**几何目标**：跨 lane 使用「上行半高竖线 → 宽幅 cubic → 下行半高竖线」；控制点落在 **邻行中线附近的虚拟空间**（即使仍 per-row SVG，也用溢出/`overflow: visible` 让曲线跨越行缝）。

---

## 4. 技术方案

### 4.1 架构选择（锁定）

| # | 议题 | 选择 | 理由 |
|---|------|------|------|
| R1 | 是否换布局库 | **否** | 现有 lane 算法正确；问题在画法 |
| R2 | 渲染载体 | **先增强 per-row SVG**；若不够再升 **单列共享 SVG**（sticky 图列） | 改动面小、可回滚 |
| R3 | 路径 API | 纯函数 `buildSwimlaneRailPath(rail, geom)` + 单测金样 | 可测、可演进 |
| R4 | 头像 | P1：gravatar/identicon **可选**；无网时用作者首字母 | 不阻塞轨线 |
| R5 | 颜色 | `laneColor(lane)` 单一函数；pill/节点环/轨线共用 | 色一致 |
| R6 | 行高 | `ROW_H` 32→36（P0）；LANE_GAP 14→16 | 给曲线呼吸 |

### 4.2 P0 — 轨线抛光（核心）

**文件**：

- 新：`projectos/workbench/src/components/GithubGraph/swimlaneRailPath.ts`（+ `.test.ts`）
- 改：`GithubHistorySwimlane.tsx`（`RailCell`）、`.module.css`（`overflow: visible`、图列宽度）

**路径规格（建议）**：

```text
同 lane:  M x,0  L x,ROW_H   stroke-linecap=butt（上下顶满，消除缝）

跨 lane:  M x1,0
          L x1, yA
          C x1,yB  x2,yB  x2,yC     // |x2-x1| 越大，|yB-yA| 越大
          L x2, ROW_H
```

- `yA ≈ 0.15*H`，`yC ≈ 0.85*H`，`yB = 0.5*H`（基线）；  
  当 `|laneΔ| ≥ 2` 时把控制段加长（可用略超出 `[0,H]` 的 y，靠 `overflow: visible`）。
- `strokeWidth`: 通过轨 1.75 / 高亮轨 2.25；`stroke-linejoin=round`。
- **行缝**：上下边竖线画满 `0→H`，背景与行底边同色或图列去底边，避免「虚线感断轨」。

**验收**：

- [ ] 样本 History（`acme/pulse` sample）分叉/merge 目视无「折刀」感  
- [ ] `swimlaneRailPath` 快照测试：同 lane / Δ1 / Δ2 / merge 双入边  
- [ ] `layoutGithubCommitSwimlane` 既有测试全绿（语义未变）  
- [ ] `prefers-reduced-motion`：无强制动画依赖  

### 4.3 P1 — 节点、选中、色语义

| 项 | 做法 |
|----|------|
| 节点 | 外环 = lane 色，内填 = `--tech-bg-elevated` 或作者色点 |
| 选中 | 节点外光晕（1px accent，**非**大 glow）+ 行 `rowSelected` 加强 |
| 水平指引 | 选中行从图列节点到 Subject 左缘画 `opacity 0.25` 水平线（可选开关） |
| Branch pill | `refLabels` 使用 **该 tip 所在 lane 色** 左边框/字色 |
| 头像 | `authorName` → 字母头像；有 email/hash 再接 gravatar（可配置关闭） |

**验收**：选中 commit 时 1 秒内定位节点；同 branch 连续 commits 色不跳。

### 4.4 P2 — 信息密度

| 项 | 做法 |
|----|------|
| 变更迷你条 | Detail 已有 files 时，在列表行显示 `+n/−m` 小条（需 commit 列表带 summary 或懒加载缓存） |
| 列 | 可选增加 `Δ` 列；SHA 更短、等宽字体 |
| 标签位置 | 评估「图列右侧贴标签」vs「留在 Subject」— 默认 Subject，实验图侧 |

**依赖**：若 `WorkspaceGitCommit` 无 additions/deletions，需契约小扩展或仅在已打开 detail 后回填 — **单独小 PR**。

### 4.5 P3 — 全局导航（后置）

- 顶部 commit 活动 sparkline / 热力（GitLens 式）  
- 作者/信息过滤  

**明确后置**：不阻塞 P0/P1；单独立项。

---

## 5. 里程碑与任务拆分

| ID | 内容 | 预估 | 依赖 |
|----|------|------|------|
| **RP-0** | 方案评审 + 视觉金样（固定 sample SHAs 截图基线） | 0.5d | sample History |
| **RP-1** | `swimlaneRailPath` + RailCell 接入 + 行缝处理 | 1–1.5d | RP-0 |
| **RP-2** | 色语义 + 选中/悬停 + 节点环 | 1d | RP-1 |
| **RP-3** | 字母头像（可选 gravatar）+ pill 着色 | 0.5–1d | RP-2 |
| **RP-4** | Δ 迷你条 / 列（若契约允许） | 1d | 数据 |
| **RP-5** | 文档更新 Temporal Swimlane Dev Plan 交叉引用 + 回归 | 0.5d | RP-1…3 |

**建议合并策略**：RP-1 单独 PR（纯视觉路径，易回滚）；RP-2+3 一个 PR；RP-4 可选。

---

## 6. 风险与回滚

| 风险 | 缓解 |
|------|------|
| 曲线溢出裁剪 | 图列 `overflow: visible`；行 `z-index` 管理 |
| 行高变大导致一屏行数 ↓ | 36px 上限；设置项可回 32 |
| 头像外网 | 默认字母；gravatar 失败静默回退 |
| 「好看」诱惑改拓扑 | 禁止改 `parentShas`；layout 单测锁语义 |
| 与 tech 主题冲突 | lane 色表收敛到可读中性，禁止大面积 neon glow |

**回滚**：feature flag `githubHistoryRailPolish`（dev 默认开 / 可关回旧 `RailCell` path）。

---

## 7. 明确不在本计划

- Loop / Session Graph 的边路由算法复用（可借鉴思路，不共享实现）  
- 泳道内 drag-rebase、cherry-pick GUI  
- 用 Mermaid / React Flow 重画 History  
- 把 L0/L1 横向树改成竖直  

---

## 8. 验收清单（发布前）

- [x] Sample → History：merge / 多分支轨线抛光（目视）  
- [x] 拓扑单测 + path / chrome / shortstat 单测通过  
- [x] 选中行 / Detail 仍可用；过滤 dim 非匹配  
- [x] `prefers-reduced-motion` 无强制动画依赖  
- [x] 文档：本计划状态 → Done；Temporal Swimlane 交叉引用已加  
- [ ] 对比度人工 spot-check（色点 vs `--tech-bg-side-panel`）  

---

## 9. 实现记录（2026-12-17）

| 项 | 落地 |
|----|------|
| 轨线几何 | `swimlaneRailPath.ts` → `buildSwimlaneRailPath`（宽幅 cubic + 满高竖轨） |
| 行高 / gap | `SWIMLANE_ROW_H=36`，`LANE_GAP=16`；图列 `overflow: visible`、底边透明消缝 |
| 节点 | lane 色环 + 选中 accent 外环；merge 仍为 `+` |
| 选中 | 行高亮 + 节点轨加粗 + 水平指引线 |
| 头像 / pill | Author 列字母头像；有 email 时可选 Gravatar（`d=404` 失败回退）；`refLabels` inset 色条跟 lane |
| P2 Δ 列 | `WorkspaceGitCommit.additions/deletions`；`git log --shortstat`；行内迷你条 `+n/−m` |
| P3 活动条 | toolbar `ActivityStrip`（按日 bucket sparkline） |
| P3 过滤 | toolbar search：dim 非匹配行（保留轨连续）；作者/说明/ref/sha |
| 契约 | `authorEmail` / `additions` / `deletions` optional on commit |
| 单测 | `swimlaneRailPath` / `swimlaneHistoryChrome` / git-context shortstat+email / sample |
| 连续图列 | `SwimlaneGraphCanvas`：首行绝对定位整列 SVG，轨线不断缝 |
| 曲率 | 跨 lane 单段全高 S-cubic（无 L  stub 急拐） |
| chrome | 弱边框分段控件、柔和 pill、选中 lane 淡色带 |
| 详情手风琴（2026-12-22） | 右侧常驻详情栏 → 底部抽屉 → **行内手风琴**（`GithubCommitAccordion` + `commitAccordionModel`）：见下 |

### 9.1 行内手风琴（取代右侧常驻详情栏 / 底部固定抽屉）

**动机**：右栏常驻占横向空间；底部抽屉离被点击的行太远，且固定高度与内容无关。

**交互**：

- **单击** commit 行即在该行与下一行之间展开；再单击同一行收起；点另一行，手风琴移到新行（同一时刻只开一个）。
- **高度由内容决定**：说明正文 / 父提交 / 检查有则显示，Files 或 diff 区超过 `min(280px, 40vh)` 才在内部滚动，不再有固定高度、拖拽条、持久化偏好。
- 键盘：`Enter` / `Space` 展开或收起；`↑` / `↓` 在 commit 行间移动并保持当前开合状态；`Esc` 先收起，再走 overlay 原有取消选中 → 返回。
- 展开后选中行右端显示 chevron；父提交为可点击 chip（跳转并选中图中父节点，窗口外置灰）；头部右侧为复制 SHA 与 Safe revert。
- 打开 / 内容变化后自动 `scrollIntoView({ block: 'nearest' })`，保证选中行与手风琴可见。

**图列如何保持连续**（关键）：

- 手风琴是表格里的一行 `<tr data-accordion-row>`；用 `ResizeObserver` 测量其高度，作为 `gap = { afterIndex, height }` 传给 `SwimlaneGraphCanvas`。
- 画布里 `afterIndex` 之后的行整体下移 `height`（`swimlaneRowTop`），画布高度同步增加（`swimlaneCanvasHeight(..., gapHeight)`）。
- 缺口内只对「离开上一行底部且进入下一行顶部」的 lane 画笔直竖线（`swimlaneGapLanes`），仅在缺口下方才开始的 lane 不会被向上延长。
- 拓扑语义、`layoutGithubCommitSwimlane`、`parentShas` 均未改动。
- `GithubGraphDetailPanel` 仅保留 Feature 详情。

---

## 附录 A — 关键代码锚点

- 布局：`layoutGithubCommitSwimlane.ts`（语义未改）  
- 路径：`swimlaneRailPath.ts` + `.test.ts`  
- Chrome：`swimlaneHistoryChrome.ts`（活动条 / 过滤 / Δ / md5 gravatar）  
- 渲染：`GithubHistorySwimlane.tsx` → `RailCell` / `RefPill` / `ChangeCell` / `ActivityStrip`  
- 样式：`GithubHistorySwimlane.module.css`  
- Git：`listGitCommits`（`--shortstat` + `%ae`）  
- 样本数据：`GithubGraph/sample/githubGraphSampleData.ts`（History 场景）  

## 附录 B — 参考曲率直觉

成熟产品跨 lane 时，水平位移发生在 **行高的中段且控制臂足够长**；竖段顶满行高，使相邻行同色竖线「接得上」。Project OS 当前把几乎全部弯曲挤在行中点附近 → 生硬。
