# CodeGraph 融入计划：用代码知识图强化代码事实层

**状态**：主路径已接到现有入口并完成本机验收（2026-12-25）。CG-0–CG-8 落地；CG-7 扫描证据已接上。`dist:mac` 现在只打 Apple 芯片 arm64 包；无全局 `codegraph` 命令时能建图。带模型 Ask 已核对路径和行。未在第二台 Mac 上验收。
**上游**：[colbymchenry/codegraph](https://github.com/colbymchenry/codegraph)（MIT，npm `@colbymchenry/codegraph`，撰写时版本 1.6.7）  
**范围**：把 CodeGraph 收成 Project OS 的**只读代码图后端**，强化符号定位、调用关系、影响面、Ask/Plan 检索和测试建议。Function Map、写授权、验证证据的权威不变。  
**总计划**：[`Backend-Dev-Plan.md`](Backend-Dev-Plan.md)。代码事实层历史权威仍是 [`Code-Intelligence-Dev-Plan.md`](Code-Intelligence-Dev-Plan.md) CI-0–CI-4。

**不要和这些文档混写**：

- C4 / 结构图：[`structure-graph-impact.ts`](../../../projectos/services/structure-graph-impact.ts) 走架构节点边，不是函数调用。Backend 计划锁定：**不把 C4 图扩成调用图**。
- 现有代码事实：`services/code-intelligence/`。清单、导出符号、import 影响、描述过期。本计划增强这一层，不另起一套用户可见的“第二功能图”。
- 检索：[`../RAG-Dev-Plan.md`](../RAG-Dev-Plan.md)。RAG-5 向量仍关。CodeGraph 的 FTS5 是符号名检索，不是 embedding。
- 上下文六槽：[`../Context-Engineering-Dev-Plan.md`](../Context-Engineering-Dev-Plan.md)。图查询结果进槽 4 或槽 2 的有界补读，不新开第七槽。
- MCP：[`../MCP-Dev-Plan.md`](../MCP-Dev-Plan.md)。有界 Tools，默认关闭。本计划不把 CodeGraph 装进用户的 Cursor / Claude 配置，也不打开 Route ②。
- 写授权：`services/file-owner-resolution.ts`。图命中只读，不进入 `allowedWritePaths`。

**对标一句话**：Function Map 回答系统由什么组成；CodeGraph 回答符号在哪、谁调用它、改它会波及哪条代码路径。两者继续用路径、内容哈希和 `fileIndex.nodeIds` 互指。

---

## 0. 为什么现在接，以及接什么

CI-0–CI-4 已经能回答「这个导出名在哪一行」和「谁 import 了这个文件」。Ask 探索仍是有界标识符 grep + 授权读文件。非 TS/JS 语言靠文本规则抽声明。调用图、框架路由、跨语言桥、超过直接引用的闭包，当时明确不做，避免把「未知」说成「没有调用方」。

CodeGraph 正好补这一层：tree-sitter / Rust 内核抽出符号和边，SQLite + FTS5 落在项目本地，库 API 提供 `searchNodes`、`getCallers`、`getCallees`、`getImpactRadius`、`findRelevantContext`、`buildContext`。它 100% 本地，不需要 API key。

它**不**提供 Project OS 已有的产品能力：C4 职责图、节点写授权、空间意图、Agent 活动叠图、Diff 审阅、验证命令。融入的目标是让这些现有表面用上更深的代码事实。

| 能力 | 今天 | 接入后 |
|------|------|--------|
| 「这个符号在哪」 | `lookupSymbols` 精确导出名；Ask 探索靠 grep | 精确名 + 限定名 + 非导出符号；仍回源当前哈希 |
| 「谁调用了它」 | TS/JS 直接 import + 导出名；其他语言看 importer 文本是否点名 | `getCallers` / `findUsages`，带边 provenance |
| 文件影响 | import 反向闭包 | 保留 import 闭包；另给调用半径，分字段返回 |
| Ask / Plan 发现 | 词法块索引 + 有界再读 | 服务器发起一次图上下文，再按现有预算截断 |
| 测试建议 | 测试文件名 + import 关系 | 可叠加 `getFileDependents` / affected 测试；仍是建议名单 |
| 代码层地图 | 文件盒，按 import 方向布局 | 文件盒不变；选中文件后只读显示符号、调用方、被调用方 |
| 结构扫描 | 模型看文件和 import | 路由、文件依赖对可作为扫描证据，不自动改 C4 边 |

---

## 1. 锁定决定

| # | 决定 | 锁定 |
|---|------|------|
| D1 | 两张图分开 | Function Map 仍是架构/职责视图。代码图不写入 C4 `nodes` / `edges`。 |
| D2 | 适配器，不替换 | 现有 `lookupSymbols` / `symbolsInFile` / `codeImpact` / `suggestedTestsFromIndex` 仍是调用方入口。CodeGraph 是其后端之一。 |
| D3 | 进程外 sidecar | 默认不把 `@colbymchenry/codegraph` `import` 进 Electron main。桌面当前是 Electron 33.4.11；库内嵌要求 Node 22.5+ 的 `node:sqlite`。sidecar 使用 CodeGraph 自带运行时。 |
| D4 | 结构化查询，不靠 MCP markdown | 产品路径走库 API 的 JSON。`codegraph_explore` 的稠密 markdown 不直接进入提示词。 |
| D5 | 服务器发起查询 | 与 `grep_workspace` 同一规则：模型不能自由调图工具。Route ② 仍关。 |
| D6 | 失败回落 | sidecar 起不来、索引未完成、语言不支持时，走今天的 CI-0–CI-4，并记 omission。Ask / Change 不得因此失败。 |
| D7 | 索引目录 | 使用默认 `.codegraph/`。`CODEGRAPH_DIR` 只能是项目根下的单段目录名，不能写成 `.projectos/codegraph`。`.codegraph` 与 `.codegraph-*` 必须进入忽略名单。 |
| D8 | 哈希以我们为准 | 返回给检索和上下文前，用现有 `hashFileContent`（sha256 前 24 hex）重算当前文件。对不上就 omission，不返回旧行号。 |
| D9 | 边必须带来源 | `tree-sitter` / `scip` / `heuristic` 原样保留。heuristic 边可作建议，不得写成确定调用。 |
| D10 | 只读 | 图结果不创建节点、不改 `linkedFiles`、不扩大读范围以外的授权、不自动跑测试。 |
| D11 | 遥测关闭 | sidecar 环境固定 `CODEGRAPH_TELEMETRY=0`、`DO_NOT_TRACK=1`、`CODEGRAPH_NO_UPDATE_CHECK=1`。不跑 `codegraph install` / `uninstall`。 |
| D12 | 钉版本 | 依赖钉死 `@colbymchenry/codegraph` 的明确版本，并记录 extraction version。升级后全量重建，不假装旧索引仍完整。 |
| D13 | 仅真实工作区 | `mock://` 与浏览器 mock 客户端继续走现有夹具。CodeGraph 只在桌面真实磁盘工作区启用。 |
| D14 | 预算 | 图上下文受现有 Ask 探索 / 检索 / CTX-6 上限约束。一次 `buildContext` 的全文不得整段塞进窗口。 |

---

## 2. 目标架构

```text
Workbench / LocalApi / Ask / Plan / Verification
        │
        ▼
现有入口（不变）
  lookupSymbols · symbolsInFile · codeImpact · suggestedTestsFromIndex
  retrieve(kind: symbol) · exploreForAskQuestion · buildTaskAppendix
        │
        ▼
CodeGraphAdapter（新）
  哈希回源 · nodeIds 映射 · omission · 预算截断 · 失败回落 CI
        │
        ├─ 成功 ─► sidecar（每工作区一个写者）
        │            CodeGraph 自带运行时
        │            .codegraph/codegraph.db
        │            watch / sync / search / callers / impact
        │
        └─ 失败 ─► 现有 code-intelligence JSON 索引
                     .projectos/code-intelligence/*.json
```

Function Map 继续只读架构图。代码层仍是文件盒。节点详情可以多一块「代码事实」，数据来自适配器，不进图契约的边列表。

### 2.1 sidecar 协议（CG-1 定稿）

主进程与 sidecar 用 stdio JSON-RPC（或等价的一行一条 JSON）。最小方法集：

| 方法 | 对应 CodeGraph API | 用途 |
|------|-------------------|------|
| `ensureIndex` | `init` / `open` + `indexAll` / `sync` | 打开工作区后后台建图 |
| `status` | `getStats` / `getIndexHealth` / `getPendingFiles` / `getIndexBuildInfo` | 设置页与查询前新鲜度 |
| `lookup` | `getNodesByName` / `searchNodes` | 替换/增强 `lookupSymbols` |
| `symbolsInFile` | `getNodesInFile` | 文件符号 |
| `callers` / `callees` | `getCallers` / `getCallees` | 调用关系 |
| `impact` | `getImpactRadius` + `getFileDependents` | 代码影响；与现有 import 影响分字段 |
| `context` | `findRelevantContext` | Ask/Plan 有界上下文，适配器再截断 |
| `shutdown` | `unwatch` + `close` | 关工作区或退出应用 |

禁止经 sidecar 暴露：`uninitialize` 删库（除非用户在设置里明确重建）、任意 SQL、`codegraph ui`、安装器。

### 2.2 契约增量

现有 `contracts/code-intelligence.ts` 保持可解析。新增字段用可选，避免一次改爆所有调用方。

建议新增 `contracts/code-graph.ts`（名称实现时可调整）：

```text
CodeGraphStatus
  available: boolean
  backend: "codegraph" | "legacy"
  indexState: indexing | complete | partial | failed | absent
  pendingPaths: string[]
  engineVersion: string | null
  extractionVersion: number | null
  rebuildRecommended: boolean
  omissions: { path, reason }[]

CodeGraphSymbolHit  （可先作为 CodeSymbolHit 的扩展）
  现有: id, kind, name, path, startLine, exported, contentHash, nodeIds
  新增可选: endLine, qualifiedName, graphNodeId, provenance, signature

CodeGraphCall
  from / to: path, name, line, nodeIds
  edgeKind: calls | references | implements | ...
  provenance: tree-sitter | scip | heuristic

CodeImpactResult 扩展
  现有 files / symbols.references / tests / omissions 保留
  新增可选 callers, callees, impactFiles
  结构图 impact 仍走 structure-graph-impact，禁止合成一条无来源结论
```

`CodeSymbol.exported` 今天是 `z.literal(true)`。接入非导出符号时，这一刀必须改契约，并更新所有把“符号 = 导出”写死的测试。未改契约前，适配器只把导出符号送进旧入口。

### 2.3 新鲜度

三层同时成立才把结果送进上下文：

1. sidecar `pendingPaths` 不含该文件。
2. 当前文件 `hashFileContent` 等于适配器准备返回的 `contentHash`。
3. 路径仍在工作区内，且未被密钥/忽略规则拿掉。

任一失败：该条 omission `stale` 或 `pending_sync`，调用方按今天的规则处理。CodeGraph 自己的 ⚠️ stale banner 只给 sidecar 日志，不把未校验源码送进模型。

---

## 3. 切片

实施顺序按依赖。每一刀都要有单测；桌面人工项记在验收，不假装单测等于产品完成。

### CG-0 — 探针与包装 spike

**目标**：用事实决定 sidecar 能不能在当前桌面跑起来，而不是先改 Ask。

- [x] 在本机用钉死版本的 CodeGraph 对 `sample-graph-saas` 执行 init / status / query / callers / impact，记录耗时、`.codegraph/` 体积、语言覆盖。
- [x] 确认 Electron 33 主进程的 `process.versions.node`。无论结果如何，产品路径仍走 sidecar；该数字只决定以后要不要评估内嵌。
- [x] 确认打包：sidecar 二进制或 CodeGraph bundle 必须能从 `asarUnpack` / `extraResources` 启动，不能从 asar 内直接跑原生内核。`dist:mac` 的 arm64 包已在无全局 CLI 下建图。
- [x] 确认忽略：Project OS 扫描、检索、语义树、Git 状态都不把 `.codegraph/` 当源码。
- [x] 写出 NOTICE：MIT 版权声明随桌面分发。
- [x] 记录 extraction version 与 `codegraph status --json` 样例，作为后续契约夹具。

**验收**：sample 上能查出至少一个已知导出符号的路径和行；关掉 sidecar 后，现有 `code-intelligence` 单测仍绿。spike 记录写入本文件修订记录，不提交 `.codegraph/`。

### CG-1 — sidecar 生命周期

**目标**：打开真实工作区后，后台建图；关闭或切换工作区时关掉写者。

- [x] 新服务 `services/code-graph/`：拉起、健康检查、崩溃重启上限、工作区切换时 shutdown。
- [x] `openWorkspace` 不阻塞在全量索引上。与现有 AI 结构扫描一样，先返回，索引在后台。
- [x] 环境变量按 D11 关闭遥测和更新检查。
- [x] 同一工作区只允许一个写者。第二次打开复用，不抢锁。
- [x] 索引失败：`status.available = false`，原因可读，主路径继续。
- [x] `.codegraph` 加入 `ALWAYS_IGNORED_COMPONENTS`、code-intelligence `SKIP_DIRECTORIES`、retrieval skip。不自动改用户仓库的 `.gitignore`；依赖 CodeGraph 自己的 `.codegraph/.gitignore`，并由 Project OS 忽略规则兜底。
- [x] mock 工作区不启动 sidecar。

**验收**：打开 sample 后 UI 可立即操作；稍后 `status` 变为 `complete`。杀掉 sidecar，Ask 仍能用旧索引回答。切换工作区后旧进程退出。

### CG-2 — 接到现有符号入口

**目标**：`lookupSymbols` / `symbolsInFile` / RAG-9 在图可用时走 CodeGraph，哈希规则不变。

- [x] 适配器把 CodeGraph `Node` 映射到现有 hit：路径、行号、`nodeIds`、`contentHash`。
- [x] 查询仍先做项目边界和忽略检查。密钥样貌文件继续 omission `secret`。
- [x] 文件在索引后被修改：要么给出新行号，要么 omission，不返回旧行。
- [x] 同名多条全部返回，上限沿用现有预算。
- [x] 图不可用时，函数签名和行为与今天完全一致。
- [x] 本刀默认仍只向旧契约输送 `exported: true` 的符号。非导出符号留给 CG-3 的契约扩展。

**验收**：Eval 清单「理解」问句：当前节点文件之外的导出名，回答能引用路径和行；该路径若不在叶子写范围，Change 仍拒绝。`broker.test.ts` 与 `code-intelligence.test.ts` 在 sidecar 关闭时保持原期望。

### CG-3 — 调用关系与影响面

**目标**：在 import 影响之外，增加带来源的调用方 / 被调用方 / 影响半径。

- [x] 扩展契约：允许 `exported: false`；影响结果增加可选 `callers` / `callees`。
- [x] `codeImpact` 继续返回现有 `files`（import 闭包）和 `symbols.references`。新字段另列，UI 和提示词分栏展示。
- [x] heuristic 边单独标记。动态分发、反射、未解析引用记 omission，不写成空列表冒充“没有调用方”。
- [x] `structure-graph-impact` 保持只走 C4 边。禁止把调用半径抄进架构 impact。
- [x] CTX-6 `buildTaskAppendix` 可附最多现有上限内的调用方路径；这些路径仍不是写授权。
- [x] 校验器 `callee-signatures` 可改用图上的定义位置，但仍须回源当前文件字节。

**验收**：一个被两处调用、但只有一处 import 的函数，新字段含两个调用文件；旧 `files` 字段仍只反映 import 闭包。只有 C4 边、没有代码边的节点，代码影响结果不出现架构邻居。

### CG-4 — Ask / Plan 检索与有界探索

**目标**：减少 Ask 为找代码而做的多轮 grep，同时守住六槽和读范围。

- [x] Ask / Plan 在检索前后，由服务器调用一次 `context`（`findRelevantContext`），输入为用户问题 + 当前节点关联路径。
- [x] 命中路径必须落在本次允许阅读的范围内；范围外的命中只可作为“建议去看”的路径列表，不附正文。与 RAG 计划一致：搜到不等于能改。
- [x] 正文回源当前文件，按现有 excerpt / quote 上限截断。`confidence: low` 或 `truncated: true` 必须进入 omission / 探索轨迹，不得写成完整答案。
- [x] `exploreForAskQuestion` 保留为回落和补读。图已给出带行号的定义时，不再为同一符号做全文件 grep。
- [x] 叶子 Change 继续不调用检索决定写路径。
- [x] 检索快照记录 backend、engine version、pending 数、截断，供回放；分数和原始图 JSON 不进提示词。图上下文装配后回写 `truncated`。

**验收**：在 sample 上问一个跨文件流程（例如登录请求如何到达会话校验），Ask 引用的文件数少于今天的探索上限，且每条引用能点回当前行。把其中一文件改一行后，旧 quote 不再出现。写范围与提问前相同。

### CG-5 — 验证建议与文件依赖

**目标**：让 `suggestedTests` 更接近真实波及面，同时保持“建议不是命令”。

- [x] `suggestedTestsFromIndex` 在图可用时，把测试文件依赖并入现有名单，去重，仍受路径存在性检查。
- [x] 不根据建议自动执行测试，不改用户配置的验证命令。
- [x] `not_run` 与 `passed` 的区分不变。
- [x] 可选：只读列出循环依赖，供 Debug 参考。不作为失败条件。文件详情在有循环时列出。

**验收**：改一个被 `*.test.ts` 依赖的源文件，证据里的 `suggestedTests` 含该测试路径。未配置验证命令时，状态仍是 `not_run`。

### CG-6 — Function Map 只读代码事实

**目标**：人选中代码层文件时，能看到符号和调用关系，而不把图画成调用图。

- [x] 代码层继续用文件盒和 import 方向布局（`c4/code/`）。不新增 Stage Rail 图标。
- [x] 节点详情 / 文件预览增加只读块：本文件符号、调用方、被调用方、索引是否过期。
- [x] 点击调用方跳到对应文件盒或打开文件；不创建新的 C4 节点。
- [x] 索引中 / 失败 / 回落 legacy 时，详情块诚实显示状态。
- [x] i18n 中英文案走现有 locale，不写死在组件里。

**验收**：在 sample 的代码层选中一个有调用方的文件，详情列出调用文件；Function Map 的 C4 边数量与接入前一致。架构 impact 开关行为不变。

### CG-7 — 结构扫描证据（可选增强，CG-4 之后）

**目标**：给 AI 结构扫描更多代码证据，扫描结果仍由现有 merge / lock 规则决定。

- [x] 扫描提示可附：框架路由清单、文件依赖对、未挂接但被多处调用的文件。
- [x] 这些是证据，不是自动连线。扫描仍走现有 merge；`locked: true` 的架构视图不被扫描覆盖。
- [x] 不把 route / component 节点写进 Function Map。

**验收**：对 sample 做一次 regenerate 扫描，locked 节点仍在；扫描日志能指出用了哪些代码图证据。未做本刀时，CG-0–CG-6 仍算本计划主路径完成。

### CG-8 — 设置、打包与回落开关

**目标**：桌面可分发、可关闭、可重建。

- [x] 设置页：启用状态、引擎版本、文件/符号/边数量、pending、重建按钮、失败原因。
- [x] 重建需用户确认，只删/重建 `.codegraph/`，不动 `.projectos/` 与功能图。
- [x] 提供关闭开关。关闭后行为回到 CI-0–CI-4。
- [x] `dist:mac` 产物在无全局 `codegraph` 命令的机器上仍能建图。
- [x] arm64 能启动 sidecar；缺二进制时回落并提示，不让应用起不来。macOS 包只面向 Apple 芯片，不再打 Intel / x64。
- [x] 更新 [`Agent-Harness-Eval-Checklist.md`](../Agent-Harness-Eval-Checklist.md) 与 harness 工具表：图查询是服务器操作，不是新的开放工具。

**验收**：打包应用打开一个未安装 CodeGraph CLI 的仓库，能完成 CG-2 的符号问答。关闭开关后，同一问题走旧索引。重建后旧 pending 消失。

---

## 4. 明确不做

| 项 | 原因 |
|----|------|
| 用 CodeGraph 替换 Function Map 或 C4 扫描 | 产品图回答职责，代码图回答符号。混在一起会污染导航和写授权 |
| 运行 `codegraph install` 改用户本机 Cursor / Claude / Codex 配置 | Project OS 自己管工作区索引和工具 |
| 把 `codegraph serve --mcp` 配进项目 MCP 列表并默认 allow | MCP 默认关闭；且 MCP 主工具返回稠密 markdown，绕过哈希回源和预算 |
| 打开 Route ②，让模型自由 `explore` | Harness / Backend 锁定 |
| 打开 RAG-5 向量检索 | 本计划用的是符号图和 FTS，不是 embedding |
| 用图命中扩大 `allowedWritePaths` 或自动改测试 | 写仍只走叶子授权 |
| 把 heuristic 跨语言边显示成确定事实 | 静态分析边界必须可见 |
| 第一期做 CodeGraph 托管平台、PR 云分析、跨仓库索引 | 超出本地单用户桌面 |
| 第一期把调用图画进 React Flow 主画布 | 先把事实接到问答、影响和详情；可视化另开 |
| 浏览器 mock 模式强行建图 | mock 没有真实磁盘语义 |
| 提交 `.codegraph/codegraph.db` 或任何索引库 | 生成物，且 `*.db` 已在仓库 gitignore 范围内仍须确保用户工作区不被误加 |

---

## 5. 依赖

```text
CG-0 spike / 包装 / 忽略规则
  └─► CG-1 sidecar 生命周期
         └─► CG-2 符号入口（lookup / RAG-9）
                ├─► CG-3 调用与影响 ─► CG-5 测试建议
                │                      └─► CG-6 地图详情
                └─► CG-4 Ask/Plan 上下文
                       └─► CG-7 扫描证据（可选）
CG-8 设置与打包：可与 CG-2 并行准备，但验收要等 CG-1 能在打包应用里拉起 sidecar
```

CG-2 完成前，不改 Ask 提示词。CG-3 完成前，不在 Function Map 上展示调用方。

与现有层的接线点：

| 现有锚点 | 本计划怎么接 |
|----------|----------------|
| `services/code-intelligence/index.ts` | 入口保留；内部询问适配器 |
| `services/retrieval/broker.ts` `symbolHits` | 继续只通过 `lookupSymbols` |
| `services/ask-exploration-service.ts` | 图优先，grep 回落 |
| `services/context-task-appendix.ts` | 附录可增加调用方，预算不变 |
| `services/agent-orchestrator/callee-signatures.ts` | 定义定位可改走图 |
| `finishVerificationEvidence` | 测试建议可叠加图依赖 |
| `openWorkspace` | 后台 `ensureIndex`，不阻塞打开 |
| `DefaultWorkspaceIgnorePolicy` | 忽略 `.codegraph` |
| Function Map 代码层 | 只加详情，不改 C4 边 |

---

## 6. 不变量

- 代码图是只读事实。它不创建 Function Map 节点，不改 `linkedFiles`，不计算写路径。
- 内容哈希对不上的符号、引用、摘录不能进入当次上下文。
- 结构图 impact、import 影响、调用影响分字段返回。禁止合成一条没有来源的「系统说会影响到」。
- 不索引 `node_modules`、构建产物、密钥样貌文件。`.codegraph/` 自身不进入源码扫描。
- 解析失败、pending、heuristic、truncated、low confidence 都要 omission 或显式标记。
- sidecar 崩溃不得让打开工作区、Ask、Change 整体失败。
- 遥测、更新检查、用户级 agent 安装全部关闭。
- 检索分数、图 JSON、离线评估结果不进运行时提示词。

---

## 7. 风险

| 风险 | 表现 | 处理 |
|------|------|------|
| Electron Node 版本不够内嵌 | `node:sqlite` 不可用 | D3 sidecar；CG-0 记录实测版本 |
| asar 内无法加载原生内核 | 打包后索引失败 | extraResources / asarUnpack；CG-8 在无 CLI 的机器上验收 |
| 一次 context 过大 | 长会话窗口被占满 | D14 截断；沿用 Ask 20k excerpt 量级的总预算 |
| 索引落后于磁盘 | 旧行号 | D8 哈希回源 + pending omission |
| 双索引漂移 | legacy JSON 与 `.codegraph` 结论不同 | 图可用时以图为准，回落时只用 legacy；状态字段写明 backend |
| 大仓首次索引慢 | 打开后一段时间只有旧能力 | 后台索引；UI 显示 indexing；查询走回落 |
| heuristic 边误导改动范围 | 把猜测当调用 | D9 分栏；影响分析文案区分确定边和建议边 |
| 上游 extraction 升级 | 旧库缺符号 | D12 钉版本；`rebuildRecommended` 时提示全量重建 |
| 用户已有 `.codegraph/` | 与本机 CLI 抢锁 | 复用同一目录；Project OS 只保留一个写者；冲突时回落并提示 |
| 把 `.codegraph` 扫进功能图 | 地图出现索引文件 | D7 忽略名单；CG-0 验收 |

---

## 8. 验收

主路径完成 = CG-0 至 CG-6 与 CG-8 的验收都过。CG-7 可选。

桌面人工（sample，必要时再加一个 Python 或 Go 小仓）：

1. 打开工作区不被索引堵住；稍后设置页显示图已完成。
2. 问一个当前节点文件之外的符号，回答含路径和行；写范围不变。
3. 问一个跨文件调用问题，引用能点回当前文件；改文件后旧引用消失。
4. 选中代码层文件，详情能列出调用方；C4 边没有被改写成调用边。
5. 叶子 Change 仍只能写授权文件。
6. 关闭 CodeGraph 或 sidecar 失败时，旧符号问答仍可用。
7. 打包应用不依赖用户事先安装 `codegraph` 命令。
8. 验证未配置时仍是 `not_run`；`suggestedTests` 只是名单。

自动化：

- 现有 `services/code-intelligence/code-intelligence.test.ts` 在 sidecar 关闭时全绿。
- 新增适配器测试：映射、哈希过期、heuristic 标记、忽略 `.codegraph`、mock 工作区不启动。
- 检索评估可追加「调用方路径」用例，分数仍不进提示词。

---

## 9. 建议排期

按一名熟悉本仓库后端的开发者估算，不含桌面人工反复验收：

| 切片 | 估计 | 产出 |
|------|------|------|
| CG-0 | 1–2 天 | spike 记录、忽略规则、包装结论 |
| CG-1 | 2–3 天 | sidecar 生命周期 |
| CG-2 | 2 天 | 符号入口切换与回落 |
| CG-3 | 3 天 | 调用/影响契约与附录 |
| CG-4 | 3 天 | Ask/Plan 有界图上下文 |
| CG-5 | 1 天 | 测试建议 |
| CG-6 | 2–3 天 | 地图详情 UI |
| CG-8 | 2–3 天 | 设置、开关、打包 |
| CG-7 | 2 天 | 可选扫描证据 |

CG-0 若证明 sidecar 在当前 Electron 打包链路上无法稳定启动，先停在探针，不进入 CG-2 以后的产品接线。

---

## 10. 修订记录

| 日期 | 变更 |
|------|------|
| 2026-12-25 | 初稿。对照 CI-0–CI-4、RAG-9、Ask 探索、C4 不扩调用图、MCP 默认关闭、Electron 33 与 CodeGraph sidecar/库 API 边界，收成 CG-0–CG-8。 |
| 2026-12-25 | 主路径落地。CG-0 实测：Electron 33.4.11 / Node 20.18.3；sidecar 用 CodeGraph 自带 Node 24.22.1；`sample-graph-saas` 索引约 2.0M，extractionVersion 30，97 文件 / 901 符号 / 1827 边；非密钥导出符号 `getTeamOverview` 在 `lib/team.ts:49`。`lib/auth.ts` 因 `'Bearer mock-token'` 仍按密钥规则 omission，不放宽检测。桌面开发构建打开 sample 后设置页显示 `codegraph` / `complete`；代码层文件详情列出符号与调用方，C4 仍是文件盒和 import 边。浏览器 mock 不建图，设置页诚实显示 `legacy` / `mock workspace`。CG-7、`dist:mac`、Intel 包和带模型 Ask 问答未验收。 |
| 2026-12-25 | 收尾验收。检索快照回写 `truncated`。CG-7 把只读路由 / 依赖 / 未挂接高频文件写入扫描提示，sample 上 `graphScanEvidence` 得到 40 条路由和 80 条依赖。`dist:mac` 产出 arm64 与 x64 包；无全局 CLI 时打包应用建图 `complete` / `1.6.7`。x64 包在本机 Rosetta 下启动 sidecar。去掉打包运行时后，即使从本仓库目录启动也回落 `legacy`，应用仍能打开。带模型 Ask 引用 `lib/team.ts:49`，改一行后改引第 50 行且不再出现旧 quote。未在第二台 Mac 或物理 Intel 机器上跑打包验收；带模型的 sample 全量 regenerate 扫描未跑。 |
| 2026-12-25 | macOS 打包改为只面向 Apple 芯片。arm64 包不再带 `node-pty` 的 Intel 预编译文件；打包后若仍有不含 arm64 的 Mach-O 则失败。 |
