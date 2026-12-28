# Project OS 图标规范

工作台采用混合图标方案：通用图标使用 Lucide，Project OS 核心功能使用少量定制图标，第三方品牌使用官方标志。

## 使用方式

- 跨页面共享的功能语义统一定义在 `src/components/ui/iconRegistry.ts`。
- 使用 `<Icon name="view.sessions" size="md" />` 渲染语义图标。
- 纯图标按钮使用 `<IconButton name="action.refresh" label={ts('…')} />`，必须提供可访问名称，该名称同时作为提示。
- 文件类型、方向箭头等局部通用图标可以直接使用 Lucide。
- 同一功能在不同页面使用同一图标。通用操作（新建、关闭、搜索等）可以在不同对象上复用，并配合文字或提示说明对象。
- 同一组导航或同一工具栏中的不同功能应使用可区分的图标。

## 视觉规格

- 图标尺寸：12、14、16、20 px，对应 `xs`、`sm`、`md`、`lg`。
- 统一线宽：1.75。入口通过 `IconProvider` 设置默认线宽。
- 空状态插图可以保留更大的尺寸。
- 装饰性图标设置 `aria-hidden`；独立表达含义的图标提供 `label`。

## 语义清单

| 标识 | 含义 | 图标 | 来源 | 适用位置 |
|---|---|---|---|---|
| `view.functionMap` | 功能地图 | `FunctionMapIcon` | custom | 主导航、对应视图标题、卡片和空状态 |
| `view.spatialCaptures` | 空间截图 | `SpatialCaptureIcon` | custom | 主导航、对应视图标题、卡片和空状态 |
| `view.code` | 代码 / Diff | `Code2` | lucide | 主导航、对应视图标题、卡片和空状态 |
| `view.organization` | 组织 | `Building2` | lucide | 主导航、对应视图标题、卡片和空状态 |
| `view.sessions` | 会话 | `SessionGraphIcon` | custom | 主导航、对应视图标题、卡片和空状态 |
| `view.browser` | 浏览器 | `Globe` | lucide | 主导航、对应视图标题、卡片和空状态 |
| `view.diagramGraph` | Diagram Graph | `DiagramGraphIcon` | custom | 主导航、对应视图标题、卡片和空状态 |
| `view.reminderGraph` | Reminder Graph | `ReminderGraphIcon` | custom | 主导航、对应视图标题、卡片和空状态 |
| `view.githubGraph` | GitHub 图 | `GithubIcon` | brand | 主导航、对应视图标题、卡片和空状态 |
| `view.marketplace` | 扩展市场 | `Package` | lucide | 主导航、对应视图标题、卡片和空状态 |
| `view.agentFlow` | Agent 流程 | `AgentFlowIcon` | custom | 主导航、对应视图标题、卡片和空状态 |
| `entity.github` | GitHub | `GithubIcon` | brand | 跨页面表示同一类对象 |
| `entity.agent` | Agent | `Bot` | lucide | 跨页面表示同一类对象 |
| `entity.model` | 模型 | `Cpu` | lucide | 跨页面表示同一类对象 |
| `entity.skill` | Skills | `Puzzle` | lucide | 跨页面表示同一类对象 |
| `entity.mcp` | MCP | `Plug` | lucide | 跨页面表示同一类对象 |
| `entity.asset` | 资产 | `Boxes` | lucide | 跨页面表示同一类对象 |
| `entity.feature` | 功能 | `Diamond` | lucide | 跨页面表示同一类对象 |
| `entity.scope` | 上下文范围 | `Focus` | lucide | 跨页面表示同一类对象 |
| `entity.layer` | 图层 | `Layers` | lucide | 跨页面表示同一类对象 |
| `entity.workGroup` | 工作组 | `Users` | lucide | 跨页面表示同一类对象 |
| `entity.template` | 模板 | `LayoutTemplate` | lucide | 跨页面表示同一类对象 |
| `entity.workflow` | 工作流 | `Workflow` | lucide | 跨页面表示同一类对象 |
| `entity.dataFlow` | 数据流 | `DataFlowIcon` | custom | 跨页面表示同一类对象 |
| `action.ai` | AI 生成与解读 | `Sparkles` | lucide | 工具栏、菜单和列表中的对应操作 |
| `action.add` | 新建或添加 | `Plus` | lucide | 工具栏、菜单和列表中的对应操作 |
| `action.close` | 关闭或移除 | `X` | lucide | 工具栏、菜单和列表中的对应操作 |
| `action.delete` | 删除 | `Trash2` | lucide | 工具栏、菜单和列表中的对应操作 |
| `action.edit` | 编辑 | `Pencil` | lucide | 工具栏、菜单和列表中的对应操作 |
| `action.copy` | 复制 | `Copy` | lucide | 工具栏、菜单和列表中的对应操作 |
| `action.search` | 搜索 | `Search` | lucide | 工具栏、菜单和列表中的对应操作 |
| `action.refresh` | 刷新 | `RefreshCw` | lucide | 工具栏、菜单和列表中的对应操作 |
| `action.archive` | 归档 | `Archive` | lucide | 工具栏、菜单和列表中的对应操作 |
| `action.unarchive` | 恢复归档 | `ArchiveRestore` | lucide | 工具栏、菜单和列表中的对应操作 |
| `action.zoomIn` | 放大 | `ZoomIn` | lucide | 工具栏、菜单和列表中的对应操作 |
| `action.zoomOut` | 缩小 | `ZoomOut` | lucide | 工具栏、菜单和列表中的对应操作 |
| `action.fit` | 适应画布 | `Scan` | lucide | 工具栏、菜单和列表中的对应操作 |
| `action.sessionFork` | 会话分叉 | `SessionForkIcon` | custom | 工具栏、菜单和列表中的对应操作 |
| `action.connect` | 连接节点 | `Spline` | lucide | 工具栏、菜单和列表中的对应操作 |

## 专用图标约定

- `GitBranch` 表示 Git 分支；会话分叉使用 `action.sessionFork`。
- `Layers` 表示图层；上下文范围使用 `entity.scope`。
- `Sparkles` 表示 AI 生成、总结和解读。
- `Share2` 表示分享；数据流使用 `entity.dataFlow`。
- `LayoutTemplate` 表示模板和线框。
- `Scan` 表示适应画布；空间截图使用 `view.spatialCaptures`。
- `Images` 表示纯图片或截图集合；通用资产使用 `entity.asset`。
- 警告使用 `AlertTriangle`，错误提示使用 `CircleX`。

## 定制图标与品牌资源

- 定制图标集中在 `src/components/ui/customIcons.ts`，由 Project OS 绘制，使用 24×24 网格和圆角端点。
- Lucide 的许可证见 `src/components/ui/Lucide.LICENSE.txt`。
- GitHub 官方标志位于 `src/components/ui/GithubIcon.tsx`，来自 Primer Octicons，许可证见 `src/components/ui/GithubIcon.LICENSE.txt`。保持品牌标志原样。
- 如果 Lucide 缺少某个通用图标，可以从 Tabler 选取单个图标，统一网格和线宽后放入 `src/components/ui/`，并记录来源和许可证。

## 自定义模式图标

技能文件的 frontmatter 可以设置 `icon`，支持 `src/components/ChatPanel/customModeIcons.tsx` 中的常用名称、`projectos-*` 定制图标，以及完整 Lucide 图标库中的名称。保留旧版文字符号和表情。未知的英文图标名称显示默认的技能图标。

用户可以点击当前自定义模式的图标，打开可搜索的图标选择器。选择结果保存在本地浏览器中，可恢复为技能文件定义的图标。

## 预览与检查

- 开发环境预览：`/?preview=icons`
- 自动检查：`npm run lint:icons`
