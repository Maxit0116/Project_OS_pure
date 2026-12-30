# Asset Library（素材库 / 资产库）Dev Plan

**状态**：Implemented（2026-12-18）— **M0–M8 全部代码落地**（契约层、L1/L2/L3 缓存与安全沙箱、Dev/Prod/Offline `AssetProviderRouter`、42 源目录与全量站点适配器、私有资产沉淀、`CREDITS.md` 导出、Cloudflare R2 签名构建脚本 + Cloudflare Worker 代理模板、Electron IPC 透传、Harness 工具与策略、Composer 第 7 槽位、Desktop Overlay、Marketplace `Assets` Tab、Workforce 草案默认素材包、LoopGraph `pack` 卫星接线与 Inspector 切换、`repo-design-system` 自动适配联动）。正式上线仅需执行外部云基础设施配置（Cloudflare R2/Worker 创建与 `wrangler secret put` 注入密钥、Ed25519 公钥写入 `PROJECTOS_ASSET_CLOUD_PUBKEY`）。  
**产品定位一句话**：把 Agent 的开发范式从「每次从零手写（prompt-to-scratch）」升级为「基于已验证积木的按需装配（curated assembly）」——给专职 Agent 配备风格统一、可复用、带版权与适配信息的**表现层素材**与**工程层代码资产**。  
**范围**：契约层（`contracts/asset-library.ts`）、分发与按需缓存服务（`services/asset-library/`）、Composer 独立卫星卡片/Dock 槽位、Marketplace `Assets` Tab、Workforce / LoopGraph 专职 Agent 绑定、Agent Harness 工具、全量开源/公共素材库适配器（M0–M6）、私有资产沉淀、以及面向正式上线的云端二次适配与 CDN 发布流水线（M7–M8）。

**权威交叉引用（勿重复建设）**：

| 文档 / 代码 | 关系 |
|-------------|------|
| [`Capability-Marketplace-Dev-Plan.md`](./Capability-Marketplace-Dev-Plan.md) | **已落地**：六类 Capability 市场（`mcp`/`skill`/`rules`/`agent`/`workflow`/`stencil`）、Installed 视图、Git/URL 导入；本计划新增第 7 类 `asset`（并与 `stencil` 协同） |
| [`Skills-Marketplace-Dev-Plan.md`](./Skills-Marketplace-Dev-Plan.md) | **已落地**：`远程目录 + 本地缓存 + Ed25519 验签 + bundled 兜底` 权威基座（`services/skill-marketplace/`）；本计划复用同构安全模型 |
| [`UI-Stencil-on-Capture-Dev-Plan.md`](./UI-Stencil-on-Capture-Dev-Plan.md) | **已落地**：Registry-not-Runtime 原则、`.projectos/stencils/`、React Bits 的 `MIT + Commons Clause` 警示；本计划将其能力扩展到全局素材/资产体系 |
| [`Specialized-Agent-Workforce-Dev-Plan.md`](./Specialized-Agent-Workforce-Dev-Plan.md) | **已落地**：专职 Agent 本地 CRUD（`contracts/agent-workforce.ts`）；本计划为其增加默认 `assetPackIds` 绑定 |
| [`Specialist-Agent-Talent-Library-Dev-Plan.md`](./Specialist-Agent-Talent-Library-Dev-Plan.md) | **Planned**：专职岗位目录；上岗时默认挂载对应策划包（Curated Kits） |
| [`Loops-Graph-Node-Architecture-Dev-Plan.md`](./Loops-Graph-Node-Architecture-Dev-Plan.md) | **已落地**：`LOOP_SATELLITE_KINDS`（已含 `model`/`skill`/`mcp`/`pack` 等）与 `LoopConfigAssetPicker.tsx`；本计划扩展底部配置接线 |
| [`backend/Security-Governance-Dev-Plan.md`](./backend/Security-Governance-Dev-Plan.md) | 验签、SSRF、SHA-256 校验、默认不写 `permissions.json` |
| `projectos/contracts/spatial-pin.ts` | `PinComposerHubSchema`、`emptyPinComposerHub`、`formatPinComposerHubLines` |
| `projectos/contracts/repo-design-system.ts` + `services/repo-design-system-service.ts` | **已落地**：探测用户仓库现有设计系统（`components.json`/Tailwind/motion 等），Agent 安装素材前优先对齐 |
| `workbench/src/components/ChatPanel/composer/ComposerStageDock.tsx` | Composer 上方悬停 Dock（现有 6 槽位） |
| `workbench/src/components/SpatialComposeHub/SpatialComposeHub.tsx` + `composerHubPrompt.ts` | 星型卫星卡片与 `COMPOSER_STAGE_SLOTS` |
| `workbench/src/components/Marketplace/marketplaceKinds.ts` | Marketplace Tab 映射 |
| `workbench/src/i18n/locales/zh.ts`（第 340 行） | 当前 `referencesAddPanel` 文案为「参考素材库」，本计划改为「参考资料」避免歧义 |

---

## 0. 愿景、核心诉求与边界

### 0.1 核心诉求（讨论锁定）

| # | 诉求 | 本质问题 | 本计划对应 |
|---|------|----------|------------|
| 1 | 避免 Agent 使用原生/简陋/瞎画的 UI 与素材 | 表现层下限低、每轮修改风格漂移 | 统一接入图标、字体、插画、摄影、动效、音频、3D 等素材库 |
| 2 | 复用经过验证的代码与结构 | Agent 反复手写有 Bug 的表单、表格、Hooks、鉴权，浪费 Token | 将 UI 组件、Design Tokens、表单 Schema、Hooks、正则、Mock、模板统一纳入资产体系 |
| 3 | 专职 Agent 各自配备专属素材库 | 不同角色用料不同，每次手动贴参考太繁琐 | 策划包（Curated Kits）绑定到 Workforce Agent 与 LoopGraph 节点 |
| 4 | **不全部下载到本地，按需调用** | 全量素材库达数十 GB，客户端装不下也维护不动 | **索引轻量、载荷懒加载、内容寻址缓存**（Manifest-First, Lazy-Fetch） |
| 5 | **上线后云端托管二次适配版本** | 上游开源库风格不统一、依赖碎片化、可能断链或改版 | 设计统一 `AssetRegistryProvider` 抽象：开发期直连上游/本地；上线期无缝切换至 Project OS 云端适配仓库 + CDN |

### 0.2 对 Vibe Coders 的价值与必须避开的坑

**核心价值**：
- **拉高审美下限**：预配好的字体、图标、配色 Token、组件库直接消除“简陋 AI 味”。
- **跨轮次风格一致**：所有新增页面从同一策划包取料，不再越改越碎。
- **降低选型门槛**：不必懂 `Lucide` vs `Phosphor`、`Zod` vs `Yup`，选定专职 Agent 或 Kit 即可。
- **显著省 Token & 降返工**：直接按配方安装/复制成熟代码，而非让 LLM 凭空手写复杂控件。

**三大避坑原则**：
1. **不做“本地网盘”**：不把几万张图和整包源码塞进用户磁盘或 LLM 上下文。只暴露 **轻量元数据索引 + 按需检索 + 可执行安装配方**。
2. **严格区分“可镜像开源”与“仅 API 代理”**：Unsplash / Pexels / Pixabay / GIPHY / Tenor 等是**免费商用/免费 API，并非 OSI 开源**，不得擅自爬取镜像到我们自己的 CDN，只能走按需检索/代理并保留归因。
3. **不污染 Workbench 主壳架构**：与 `UI-Stencil-on-Capture` 一致，**绝不**把 Tailwind、shadcn、Material UI 等用户项目依赖 `npm install` 进 `projectos/workbench`；Workbench 仍坚持 CSS Modules + `--tech-*` tokens（见 `.cursor/rules/liquid-glass-ui.mdc`）。

### 0.3 产品边界

| 要做 | 不做 |
|------|------|
| 统一资产索引、按需搜索、预览、单条下载与安装配方 | 一次性全量下载几十 GB 素材到本地 |
| 独立的 Composer `assets` 卫星卡片 + Marketplace `Assets` Tab | 把可复用生产资产硬塞进 `references`（临时参考） |
| 显式协议标签（License Badge）与归因文件自动记录 | 隐藏版权信息或把非开源图库私自镜像分发 |
| 面向 Agent 的按需工具（`asset_search`/`asset_get`/`asset_install`） | 把整个素材库 Catalog 原文塞进 System Prompt |
| 私有资产沉淀（把当前项目已验证代码/素材一键收录） | 在 MVP 阶段建设大型社区 UGC 上传/审核/支付平台 |
| 在 Workbench 提供轻量预览（图标/图片/字体样本/缩略图/隔离 iframe） | 在 Workbench 内直接执行不受信任的第三方组件 JS |

---

## 1. 现状审计与入口定位

### 1.1 现有 Composer 卫星卡片现状

当前 `COMPOSER_STAGE_SLOTS`（`composerHubPrompt.ts`）共有 **6 个** 槽位，同时服务于 Chat 上方的 `ComposerStageDock` 和画布上的 `SpatialComposeHub`：

| 槽位 ID | 位置（Hub） | 中文名 | 职责心智 |
|---------|-------------|--------|----------|
| `repo` | left #0 | GitHub | 当前可写工作区仓库与分支 |
| `scope` | left #1 | 范围 | 目录 / C4 架构图，限定改动边界 |
| `mcp` | left #2 | MCP | 外部工具服务器（连接通道） |
| `skills` | left #3 | 技能 | 方法论与操作指南（**怎么做**） |
| `references` | bottom #0 | 引用 | 本次任务的临时参考输入（文件/媒体/链接/参考仓库） |
| `research` | bottom #1 | Research | 上下文预扫描开关 |

### 1.2 核心决策：**新增独立第 7 槽位 `assets`（素材）**

- **为什么不放进 `references`？**
  - `references` 是 **临时输入/参考（Input to understand）**，告诉 Agent “照这个需求/风格改”；
  - `assets` 是 **持久可装配的生产级资产（Parts to ship）**，告诉 Agent “直接从这里拿现成的图标/组件/模板放进项目”。
  - 两者混用会导致 Agent 无法区分“截图仅供参考”还是“图片要写入 `src/assets/`”。
  - **配套文案修正**：将 `zh.ts` 中的 `referencesAddPanel: '参考素材库'` 改为 `'参考资料'`，`en.ts` 的 `Reference library` 改为 `References`。
- **为什么不用 `mcp` 替代？**
  - `mcp` 是底层传输协议（适合在后台连接 Iconify / shadcn registry），不应强迫 vibe coder 在面对一堆 MCP Server 时猜测哪个能找图标、哪个能找字体。
- **为什么不用 `skills` 替代？**
  - `skills` 管 **How（怎么做）**，`assets` 管 **What（用什么料）**，两者在 `AssetPackManifest` 中可以互相引用（例如某个 UI 资产包推荐搭配 `ai-devtool-ui` skill）。

### 1.3 四处产品触点联动

```text
                  ┌──────────────────────────────────────┐
                  │   Capability Marketplace (Assets)    │
                  │  浏览/安装 素材包(Kits) 与 数据源      │
                  └──────────────────┬───────────────────┘
                                     │ 安装元数据/启用 Provider（不下载全量文件）
          ┌──────────────────────────┼──────────────────────────┐
          ▼                          ▼                          ▼
┌───────────────────┐     ┌────────────────────┐     ┌────────────────────┐
│ Composer Stage    │     │ Workforce /        │     │ Capture Stencil    │
│ Dock & Hub (新#7) │     │ LoopGraph 专职Agent │     │ （既有能力复用）    │
│ 临时挂载/切换本轮  │     │ 持久绑定默认 Kit    │     │ 共享底层索引与配方  │
└─────────┬─────────┘     └─────────┬──────────┘     └─────────┬──────────┘
          └──────────────────────────┼──────────────────────────┘
                                     ▼
                    ┌────────────────────────────────┐
                    │   Agent Harness (Runtime)      │
                    │  仅注入已挂载 Kit 摘要 + 工具：  │
                    │  asset_search / get / install  │
                    └────────────────┬───────────────┘
                                     │ 按需拉取单条模板/文件
                                     ▼
                    ┌────────────────────────────────┐
                    │   AssetRegistryService         │
                    │   L2 全局缓存 → Provider 路由   │
                    └────────────────────────────────┘
```

---

## 2. 分发与存储架构：开发阶段 vs. 未来上线阶段

### 2.1 核心结论：**绝对不需要全量下载到本地**

全量开源素材库（图标 + 字体 + 插画 + 3D + 音频 + 动效 + 组件模板）体积在 **数十 GB 以上**，客户端绝不能全量打包或下载。
正确架构是 **“索引轻量 + 载荷懒加载 + 内容寻址缓存”（Manifest-First, Lazy-Fetch）**，与 `npm`、`shadcn/ui registry`、`Iconify API` 的思想完全一致：

1. **目录/索引层（Manifest / Index）**：每个素材库只是一份极小的 JSON 清单（单条元数据约 `300–500 bytes`，含 `id`、`name`、`kind`、`tags`、`license`、`previewUrl`、`sha256`、`payloadUrl`）。1 万条素材的 gzip 索引也只有 ~1 MB。
2. **载荷层（Payload / Template）**：只有当用户在面板点开详情预览，或 Agent 明确调用 `asset_get` / `asset_install` 时，才按需下载**那唯一一个**文件/模板，写入本地内容寻址缓存。
3. **落盘层（Materialize）**：Agent 将下载好的单个模板结合用户仓库栈（通过 `repo-design-system-service` 探测）进行微调后，写入用户项目目录（如 `src/components/ui/`、`src/assets/`），并在 `.projectos/asset-lock.json` 与 `.projectos/asset-attributions.json` 记录版本与归因。

### 2.2 统一 Provider 抽象（开发 → 上线零重构的关键）

在 `projectos/services/asset-library/` 中定义统一接口 `AssetRegistryProvider`：

```ts
export interface AssetRegistryProvider {
  readonly id: string;
  readonly mode: "bundled" | "upstream-api" | "cloud-cdn" | "local-workspace" | "git-registry";
  listCatalog(opts?: { forceRefresh?: boolean }): Promise<AssetCatalogEnvelope>;
  search(query: AssetSearchQuery): Promise<AssetSearchResult>;
  getItem(itemId: string): Promise<AssetItemDetail>;
  fetchPayload(item: AssetIndexEntry): Promise<FetchedAssetPayload>; // 返回 buffer/files + sha256 校验
  healthCheck(): Promise<{ ok: boolean; latencyMs?: number; reason?: string }>;
}
```

通过 `AssetProviderRouter` 根据环境配置（`PROJECTOS_ASSET_REGISTRY_MODE` + 用户设置）路由请求：
- **UI 层、Composer、Marketplace、Agent Harness 工具完全不感知素材来自上游开源站、本地文件夹还是 Project OS 云端 CDN。**
- 上线时只需把配置从 `upstream-api` 切换为 `cloud-cdn`（并配置云端公钥），业务代码零改动。

### 2.3 开发阶段 vs. 过渡期 vs. 未来上线阶段全对比

| 维度 | 开发阶段（Dev / M0–M6） | 过渡期（Private Beta） | 未来上线阶段（Prod / GA / M7+） |
|------|-------------------------|------------------------|---------------------------------|
| **核心目标** | 零服务器运维成本，最快跑通全量素材库与 Agent 交互闭环 | 小范围真实用户验证，开始沉淀高质量二次适配模板 | 全球低延迟、高可用、风格统一、版权合规、不依赖第三方上游稳定性 |
| **开源可镜像素材**（图标/字体/shadcn/插画/Hooks/模板/Token 等） | **直连上游公共 API / GitHub Raw / Registry**（如 `api.iconify.design`、`ui.shadcn.com/r`、`api.fontsource.org`），加本地文件缓存防限流 | 上述开源源逐步迁移到 **GitHub Releases / 免费 R2 桶**，由手动脚本打包 | **Project OS 专属云端仓库（Cloudflare R2 / S3 + CDN）**：经我们二次适配、Token 化、冒烟测试、Ed25519 签名后发布 |
| **内置兜底（Bundled）** | 随 repo 打包极小一份 `bundled/`（~2–5 MB）：少量精选图标索引 + 3 个 Starter Kit 元数据 + 基础 Zod 表单/Token 模板，保证离线与 Mock 模式可用 | 同左 | 仅保留极轻量 **Starter Index**（< 3 MB），首次打开即后台静默拉取最新云端签名索引 |
| **非开源第三方 API**（Unsplash / Pexels / Pixabay / GIPHY / Tenor） | **BYOK（自带 Key）**：存放在本机 OS Keychain / `.env`（绝不提交 Git）；未配 Key 时在 UI 展示“配置 Key 后启用” | 轻量 Serverless 代理（Cloudflare Worker）做 Key 隐藏与基础限流 | **官方 API Proxy 网关**（隐藏商业 Key、按用户/套餐限流、服务端短 TTL 缓存搜索结果、透传必须的归因与下载统计回传）；**绝不镜像图片本体** |
| **二次适配（针对 Project OS）** | 在 `projectos/asset-recipes/` 中手写少量适配规则（如 `shadcn` → `CSS Modules` 适配提示、中文字体回退链） | 建立自动化脚本，对高频模板做 lint/tsc 校验并产出统一 preview 缩略图 | **独立 `projectos-assets` 适配流水线（CI/CD）**：上游同步 → 协议门禁 → AST/Token 标准化 → 缩略图/预览生成 → `tsc`/lint 冒烟 → Ed25519 签名 → 灰度发布到 CDN |
| **本地缓存** | `~/.projectos/cache/assets/`（按 `sha256` 存储，LRU 上限可配，默认 500 MB） | 同左（增加 ETag / `If-None-Match`） | 同左（增加 `catalogVersion` 增量 diff 更新、支持局域网/企业私有镜像源 URL 覆写） |
| **安全性** | 白名单域名 SSRF 校验 + SVG 清洗 + SHA-256 校验（如有） | 引入测试环境 Ed25519 验签 | **强制生产环境 Ed25519 验签**（复用 `skill-marketplace` 机制）+ SHA-256 强制校验 + 内容安全策略（CSP）隔离预览 |
| **成本** | **$0 / 月**（全部利用免费公共 API 与本机） | **$0–$20 / 月**（R2 免费额度 + Worker） | **极低边际成本**（R2 零出口流量费 + CDN 边缘缓存；单用户月流量通常仅几 MB） |
| **故障/断网降级** | 回退到 L2 缓存 → `bundled` 最小包 | 回退到 L2 缓存 → 直连上游 fallback（可选） → `bundled` | 回退到 L2 缓存 → 备用 CDN 域名 → `bundled` 最小包 |

### 2.4 开发阶段 vs. 上线阶段数据流

#### 开发阶段（直连上游 + 本地缓存）
```text
Agent: asset_install("iconify:lucide/sparkles")
  → AssetRegistryService
    → 检查 L2 本地缓存 (~/.projectos/cache/assets/sha256/...) [未命中]
    → UpstreamIconifyProvider → GET https://api.iconify.design/lucide.json?icons=sparkles
    → SVG 清洗 (sanitize) → 写入 L2 缓存
    → 返回清洁 SVG + 安装配方 → Agent 写入用户项目
```

#### 上线阶段（云端二次适配 + 签名 CDN + API 代理）
```text
[离线构建：projectos-assets 仓库 CI/CD]
  上游开源库 (shadcn / Iconify / Fontsource / unDraw / ...)
    → 1. 拉取 & 增量 diff
    → 2. License 门禁（拦截未知/不可分发协议）
    → 3. Project OS 二次适配（补充中文标签、stack 映射、Token 变量、brief）
    → 4. 质量门禁（tsc / eslint / SVG sanitize / glTF 校验）
    → 5. 生成轻量预览图 (WebP / 静态缩略图)
    → 6. 生成 index.json + catalog.json.sig (Ed25519) + 各单品 payload.json/.tar.zst
    → 7. 推送 Cloudflare R2 / S3 + 刷新 CDN 边缘缓存

[在线运行：用户端 Project OS]
  (A) 开源适配类：
      Agent: asset_install("kit:saas-clean/pricing-table")
        → 查 L2 缓存 [未命中]
        → CloudCdnProvider → GET https://assets.projectos.dev/v1/items/pricing-table.<sha256>.json
        → 校验 SHA-256（与已验签 catalog.json 一致）
        → 写入 L2 缓存 → Agent 结合用户项目 DS 微调落盘

  (B) 非开源第三方 API 类（如 Unsplash / GIPHY）：
      Agent: asset_search({ kind: "photo", q: "minimal desk" })
        → CloudProxyProvider → GET https://api.projectos.dev/v1/assets/proxy/unsplash?q=...
        → 网关校验用户额度 & 附加服务端 API Key → 返回 URL + 必填署名信息
        → 用户选中后直接由客户端下载到项目（不经过我们持久存储）并触发官方 download telemetry
```

### 2.5 本地三层缓存策略

| 层级 | 路径 / 位置 | 生命周期 | 内容 | 清理策略 |
|------|-------------|----------|------|----------|
| **L1 内存** | `AssetRegistryService` 进程内 | 应用关闭即清 | 已解析的轻量索引、最近搜索结果 | LRU（最多 500 条查询） |
| **L2 全局缓存** | `~/.projectos/cache/assets/` | 跨项目持久 | 已验签 `catalog.json`、缩略图、按 `sha256` 命名的单品载荷 | ETag 协商更新 + LRU（默认上限 500 MB，设置页可一键清空） |
| **L3 项目本地** | `<repo>/.projectos/assets/` + `asset-lock.json` + `asset-attributions.json` | 随项目（可提交 Git） | 用户从当前项目收录的私有资产、已安装资产的锁文件与版权归因 | 随用户项目生命周期 |

---

## 3. 统一数据契约（Contracts）

### 3.1 新建 `projectos/contracts/asset-library.ts`

```ts
// 核心枚举（Zod 定义，供 Workbench / Services / IPC / Cloud CI 共享）
export const AssetCategorySchema = z.enum([
  "visual",      // 视觉与平面媒体
  "motion_media",// 动效、音视频与 3D
  "ui_system",   // UI 组件与设计系统
  "code_logic",  // 代码实现、表单与工程资产
]);

export const AssetKindSchema = z.enum([
  // visual
  "icon", "brand_icon", "font", "illustration", "photo", "avatar",
  "emoji", "pattern_texture", "map_geo",
  // motion_media
  "gif", "lottie_rive", "motion_preset", "audio_sfx", "model_3d", "stock_video",
  // ui_system
  "headless_component", "ui_component", "marketing_block", "chart_viz",
  "design_tokens", "page_template", "email_template",
  // code_logic
  "form_schema", "data_table", "hook_util", "regex_validator",
  "state_machine", "mock_data", "backend_template", "private_snippet",
]);

export const AssetLicenseTierSchema = z.enum([
  "oss_permissive",              // MIT / Apache-2.0 / ISC / BSD / CC0 / OFL / Public Domain（可安全镜像与商用）
  "oss_attribution",             // CC-BY 4.0（可镜像，必须记录署名）
  "oss_copyleft_caution",        // GPL / LGPL / AGPL（默认不自动收录，强提示）
  "source_available_restricted", // 如 React Bits (MIT + Commons Clause)（需独立提示，慎用于竞品分发）
  "free_api_no_redistribute",    // Unsplash / Pexels / Pixabay / GIPHY / Tenor（仅代理检索，禁止镜像）
  "private",                     // 用户/团队私有
]);

export const InstallRecipeSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("npm_install"), packages: z.array(z.string()), dev: z.boolean().optional(), importHint: z.string().optional() }),
  z.object({ type: z.literal("shadcn_registry"), registryUrl: z.string().url(), itemName: z.string() }),
  z.object({ type: z.literal("file_copy"), targetHint: z.string(), files: z.array(z.object({ path: z.string(), sha256: z.string(), payloadUrl: z.string().optional(), inlineContent: z.string().optional() })) }),
  z.object({ type: z.literal("inline_snippet"), language: z.string(), code: z.string(), targetHint: z.string().optional() }),
  z.object({ type: z.literal("css_token"), format: z.enum(["css_vars", "tailwind_v4", "json"]), payloadUrl: z.string().optional(), inlineContent: z.string().optional() }),
  z.object({ type: z.literal("font_import"), family: z.string(), weights: z.array(z.string()), fontsourcePkg: z.string().optional(), googleFontsCssUrl: z.string().optional() }),
  z.object({ type: z.literal("remote_url_ref"), url: z.string().url(), downloadTrackingUrl: z.string().url().optional() }),
  z.object({ type: z.literal("mcp_fetch"), serverId: z.string(), toolName: z.string(), argsTemplate: z.record(z.unknown()) }),
]);
```

**轻量索引条目 `AssetIndexEntry`**（目录层，不放源码/二进制本体）：
- `id`（全局唯一，如 `iconify:lucide/sparkles`、`shadcn:button`、`kit:forms-zod/login`）
- `providerId`、`category`、`kind`
- `name`、`nameZh?`、`summary`、`summaryZh?`、`tags: string[]`
- `styleTags: string[]`（如 `minimal`、`tech-dark`、`playful`、`editorial`、`flat`、`3d`）
- `targetStacks: string[]`（如 `react`、`vue`、`nextjs`、`tailwind`、`css-modules`、`vanilla`）
- `license`: `{ spdx: string; tier: AssetLicenseTier; attributionText?: string; licenseUrl?: string; notes?: string }`
- `preview`: `{ type: "image" | "svg_inline" | "font_specimen" | "color_swatches" | "code_excerpt" | "audio" | "video" | "model_3d"; url?: string; inline?: string; width?: number; height?: number }`
- `version`、`updatedAt`、`sizeBytes?`、`sha256?`
- `recipeSummary`: 仅含 `type` 与主要包名，完整 `InstallRecipe` 在 `getItem()` 时按需拉取
- `provenance`: `{ upstreamUrl?: string; adaptedByProjectOs: boolean; trustTier: "curated" | "community" | "private" }`

**策划包 `AssetPackManifest`（Curated Kit）**：
- `id`、`name`、`nameZh?`、`description`、`version`、`coverUrl?`
- `recommendedRoles: string[]`（对应 Workforce / Talent Library 岗位 ID）
- `targetStacks: string[]`
- `styleBrief: string`（给 Agent 的简短风格一致性指令）
- `providers: string[]`（启用哪些数据源，如 `["iconify:lucide", "fontsource"]`）
- `pinnedItemIds: string[]`（强推荐的核心单品，如默认字体、Token、基础组件集）
- `dependsOn?`: `{ skills?: string[]; mcpListings?: string[]; rules?: string[] }`（复用 `CapabilityDependsOnSchema`）

### 3.2 现有契约的最小增量改动

| 文件 | 改动内容 |
|------|----------|
| `projectos/contracts/spatial-pin.ts` | `PinComposerHubSchema` 新增 `assetPackIds: z.array(z.string()).max(20).default([])` 与 `assetItemRefs: z.array(z.string()).max(40).default([])`；`formatPinComposerHubLines` 输出 `hub.assetPacks=...` 与 `hub.assets=...` |
| `projectos/contracts/capability-marketplace.ts` | `CapabilityKindSchema` 增加 `"asset"`；`ACTIVE_MARKETPLACE_KINDS` 增加 `"asset"`；`CapabilityDependsOnSchema` 增加可选 `assets?: string[]` |
| `projectos/contracts/loop-node-architecture.ts` | `LOOP_SATELLITE_KINDS` 新增 `"asset"` 与 `"asset_list"`（复用 `LOOP_WIRING_LIST_THRESHOLD = 3` 折叠规则）；`LOOP_AGENT_CONFIG_PORTS` 新增 `"asset"` |
| `projectos/contracts/agent-workforce.ts` | 专职 Agent 定义增加可选 `defaultAssetPackIds?: string[]` |
| `projectos/contracts/api.ts` + IPC 校验 | 新增 `listAssetProviders`、`listAssetPacks`、`searchAssets`、`getAssetItem`、`installAsset`、`capturePrivateAsset`、`clearAssetCache` |

---

## 4. 安全、版权与合规治理

### 4.1 供应链安全
1. **Ed25519 目录验签**：上线模式复用 `services/skill-marketplace/` 的 `catalog.json` + `catalog.json.sig` + `catalog.pubkey.b64` 验签机制；验签失败拒绝替换本地缓存并告警。
2. **SHA-256 载荷校验**：云端 CDN 与 `file_copy` 配方强制校验 `sha256`，防止中间人篡改或损坏缓存。
3. **SVG 安全清洗**：所有下载/内联的 SVG 必须经过严格 sanitizer（剥离 `<script>`、`<foreignObject>`、`on*` 事件、`javascript:` URI、外部 `<use href>`），才允许预览或写入项目。
4. **SSRF 与域名白名单**：`upstream-api` Provider 仅允许访问声明的 HTTPS 域名白名单，禁止访问内网 IP（`127.0.0.1`、`169.254.x.x`、`10.x.x.x` 等）。
5. **权限隔离**：安装素材包或调用 `asset_install` **绝不自动修改 `permissions.json`**；涉及执行 `npm install` / `npx shadcn add` 的步骤仍必须走现有的命令审批门禁（`verification-command-approval` / Harness command approval）。
6. **密钥零泄露**：开发期第三方 API Key（Unsplash/Pexels/GIPHY 等）仅存 OS Keychain 或 gitignored `.env`；上线期全部收口到后端代理网关，前端与客户端二进制零硬编码 Key。

### 4.2 协议与再分发门禁（云端 CI 强制执行）

| 协议等级 | 代表库 | 允许镜像到我方 CDN？ | UI 展示 | 落盘附加动作 |
|----------|--------|----------------------|---------|--------------|
| `oss_permissive` | Lucide, Iconify, shadcn/ui, Fontsource, unDraw(部分), Open Peeps, Kenney, Tailwind | **允许**（保留原 LICENSE 文件） | 绿色 `MIT/CC0/OFL` 标签 | 写入 `asset-lock.json` |
| `oss_attribution` | Twemoji, OpenMoji, Storyset, Hero Patterns, Freesound(CC-BY), Poly Pizza(CC-BY) | **允许**（保留署名元数据） | 蓝色 `CC-BY` 标签 | **自动追加**到 `.projectos/asset-attributions.json` 并提示生成 `CREDITS.md` |
| `source_available_restricted` | **React Bits** (`MIT + Commons Clause`) | **谨慎/默认仅索引链接，不镜像源码**（或法务确认后再开启） | 黄色 `受限协议` 标签 + hover 说明 | 强提示“禁止直接作为竞品组件库/SaaS 再售卖” |
| `free_api_no_redistribute` | Unsplash, Pexels, Pixabay, GIPHY, Tenor | **严禁镜像**（仅走 API 代理） | 灰色 `API 授权` 标签 | 强制记录摄影师/平台署名 + 触发下载回传 API |
| `private` | 用户项目收录 | 仅存本地/用户私有空间 | `Private` 标签 | 仅当前项目/用户可见 |

> **商标特别提醒**：`Simple Icons` / `SVGL` 的 SVG 代码为 CC0/MIT，但图形本身属于各公司商标，UI 与 Agent 提示中需注明“仅用于标识对应产品/集成，勿作自有品牌 Logo”。

---

## 5. 全量素材库接入矩阵

下表覆盖全部 **4 大类、30 种素材类型、60+ 开源/公共库**，明确协议、**是否允许云端镜像**、开发期/上线期适配方式与落地里程碑。

### 5.1 视觉与平面媒体（`visual`）

| 类型（`kind`） | 库名 | Provider ID | 协议等级 | 云端镜像 | 开发期适配 | 上线期适配 | 里程碑 |
|----------------|------|-------------|----------|----------|------------|------------|--------|
| `icon` | Iconify（聚合 Lucide / Tabler / Phosphor / Heroicons / Remix Icon 等 150+ 集） | `iconify` | `oss_permissive` | **是** | 直连 `api.iconify.design` | 同步精选 15 套主流集到 CDN（按图标集拆 JSON） | **M2** |
| `icon` | Lucide / Tabler / Phosphor / Heroicons / Remix（独立包配方） | `iconify` + `npm` | `oss_permissive` | **是** | 同上（支持输出 `npm` 组件导入） | 同上 | **M2** |
| `brand_icon` | Simple Icons | `simple-icons` | `oss_permissive`（注意商标） | **是** | `iconify` / GitHub CDN | CDN 静态索引 + SVG | **M2** |
| `brand_icon` | SVGL | `svgl` | `oss_permissive`（注意商标） | **是** | `api.svgl.app` | CDN 同步镜像（含暗黑/浅色双版） | **M2** |
| `font` | Fontsource（含 Inter, JetBrains Mono, Geist 等） | `fontsource` | `oss_permissive` (OFL) | **是** | `api.fontsource.org` | CDN 索引 + 配对推荐元数据（本体仍走 `npm` 或 CDN woff2） | **M2** |
| `font` | Google Fonts + 落霞孤鹜 LXGW WenKai + Noto CJK | `google-fonts` | `oss_permissive` (OFL/Apache) | **是**（按需子集） | Google Fonts API + 精选中文清单 | CDN 索引 + CSS 片段（支持 `cn` 镜像加速） | **M2** |
| `illustration` | unDraw | `undraw` | `oss_permissive`（自定义免费商用） | **仅索引**（按条款核查） | 精选 JSON 索引 + SVG 下载 | 确认条款后决定镜像或直链；支持主色 `color` 变量替换 | **M4** |
| `illustration` | Open Peeps / Humaaans | `open-peeps` / `humaaans` | `oss_permissive` (CC0) | **是** | GitHub Raw / 精选清单 | CDN 镜像 + SVG 换色适配 | **M4** |
| `illustration` | Ira Design | `ira-design` | `oss_permissive` (MIT) | **是** | GitHub Repo | CDN 镜像 | **M4** |
| `illustration` | Storyset | `storyset` | `oss_attribution` | **仅索引** | 精选索引 / 链接 | 代理/索引 + 强制署名 | **M4** |
| `photo` | Openverse（CC 聚合） | `openverse` | 混合（**过滤** CC0/CC-BY） | **过滤后可** | `api.openverse.org` | 服务端代理缓存 + 强过滤商用协议 | **M4** |
| `photo` | Wikimedia Commons | `wikimedia` | 混合（**过滤** CC0/CC-BY/PD） | **过滤后可** | MediaWiki API | 服务端代理 + 过滤 | **M4** |
| `photo` | Unsplash / Pexels / Pixabay | `unsplash` / `pexels` / `pixabay` | `free_api_no_redistribute` | **否（严禁）** | BYOK 直连官方 API | **官方 API Proxy 网关**（隐藏 Key + 归因 + 下载回传） | **M4** |
| `avatar` | DiceBear | `dicebear` | 混合（按风格标注 MIT/CC0/CC-BY） | **是** | `api.dicebear.com` / npm 配方 | CDN / 推荐 `npm` 本地生成（零外链依赖） | **M4** |
| `avatar` | Boring Avatars | `boring-avatars` | `oss_permissive` (MIT) | **是** | npm 配方 | CDN 配方 + 缩略图 | **M4** |
| `emoji` | Twemoji / OpenMoji / Noto Emoji | `twemoji` / `openmoji` / `noto-emoji` | `oss_attribution` / `oss_permissive` | **是** | GitHub / jsDelivr | CDN 静态包 | **M6** |
| `pattern_texture` | Hero Patterns / SVG Backgrounds | `hero-patterns` | `oss_attribution` | **是** | 精选 CSS/SVG 清单 | CDN 镜像（支持 Token 色值替换） | **M6** |
| `pattern_texture` | AmbientCG（PBR 材质） | `ambientcg` | `oss_permissive` (CC0) | **按需（仅索引+预览）** | AmbientCG API | CDN 仅存缩略图与索引，高分贴图按需直链/缓存 | **M6** |
| `map_geo` | Natural Earth / world-atlas / DataV.GeoAtlas | `geo-maps` | `oss_permissive` (PD/ISC) | **是** | GitHub / Aliyun DataV API | CDN TopoJSON/GeoJSON 压缩包 | **M6** |

### 5.2 动效、音视频与 3D（`motion_media`）

| 类型（`kind`） | 库名 | Provider ID | 协议等级 | 云端镜像 | 开发期适配 | 上线期适配 | 里程碑 |
|----------------|------|-------------|----------|----------|------------|------------|--------|
| `motion_preset` | Motion（原 Framer Motion）精选预设 | `motion-presets` | `oss_permissive` (MIT) | **是** | 内置精选代码配方（遵循 `prefers-reduced-motion`） | CDN 适配模板库 | **M4** |
| `motion_preset` | AutoAnimate / Animista (CSS) | `css-motion` | `oss_permissive` (MIT) | **是** | npm 配方 + CSS 片段 | CDN 片段库 | **M4** |
| `lottie_rive` | LottieFiles（**筛选**免费/CC0/CC-BY） | `lottiefiles` | 混合（**严格过滤**） | **仅 CC0/CC-BY** | LottieFiles GraphQL/API（过滤） | CDN 精选验证包 + 代理搜索 | **M4** |
| `lottie_rive` | Lordicon（免费）/ Rive Community（CC） | `rive-community` | 混合（**严格过滤**） | **仅 CC/免费** | 精选索引 | CDN 精选包（附 Player 安装配方） | **M4** |
| `gif` | Tenor / GIPHY | `tenor` / `giphy` | `free_api_no_redistribute` | **否（严禁）** | BYOK 直连 API | **官方 API Proxy 网关** + 归因角标 | **M6** |
| `audio_sfx` | Kenney Game Audio | `kenney-audio` | `oss_permissive` (CC0) | **是** | GitHub/官网精选包 | CDN 按需单品 `.ogg`/`.mp3`（绝不整包下） | **M6** |
| `audio_sfx` | Freesound / OpenGameArt | `freesound` / `opengameart` | 混合（**过滤** CC0/CC-BY） | **仅 CC0/CC-BY** | API（BYOK）+ 过滤 | API Proxy + 过滤 + 归因 | **M6** |
| `model_3d` | Khronos glTF-Sample-Assets | `gltf-samples` | `oss_permissive` | **按需** | GitHub Raw 索引 | CDN 缩略图 + 按需 `.glb` | **M6** |
| `model_3d` | Kenney 3D Assets / Poly Pizza（过滤 CC0/CC-BY） | `kenney-3d` / `poly-pizza` | `oss_permissive` / `oss_attribution` | **仅 CC0/CC-BY** | 索引 + API | CDN 精选 `.glb` + 代理 | **M6** |
| `stock_video` | Pexels Video | `pexels-video` | `free_api_no_redistribute` | **否（严禁）** | BYOK 直连 API | **官方 API Proxy 网关** | **M6** |

### 5.3 UI 组件与设计系统（`ui_system`）

| 类型（`kind`） | 库名 | Provider ID | 协议等级 | 云端镜像 | 开发期适配 | 上线期适配 | 里程碑 |
|----------------|------|-------------|----------|----------|------------|------------|--------|
| `headless_component` | Radix UI / Base UI / Ark UI / React Aria / Headless UI | `headless-ui` | `oss_permissive` | **是**（配方） | `npm_install` + 最佳实践 brief | CDN 适配配方（含无障碍约束） | **M2** |
| `ui_component` | **shadcn/ui**（通用 Registry 协议） | `shadcn-registry` | `oss_permissive` (MIT) | **是** | 直连 `ui.shadcn.com/r/` | CDN 镜像 + Project OS 适配元数据（含中文标签、缩略图） | **M2** |
| `ui_component` | DaisyUI / PrimeReact / PrimeVue | `ui-kits-npm` | `oss_permissive` (MIT) | **是**（配方） | `npm_install` 配方 | CDN 配方 + 主题模板 | **M4** |
| `chart_viz` | Apache ECharts / Recharts / Tremor Raw / Visx / Chart.js / Mermaid | `charts` | `oss_permissive` | **是**（配方+模板） | `npm_install` + 精选图表模板 | CDN 二次适配模板（已对接 dark/light Token） | **M2** |
| `design_tokens` | Open Props / Radix Colors / Tailwind 色板 / Style Dictionary / tweakcn | `design-tokens` | `oss_permissive` (MIT) | **是** | GitHub / npm / 内置 CSS 变量 | CDN 标准化主题包（同时输出 CSS Vars & Tailwind v4） | **M2** |
| `marketing_block` | Magic UI / Origin UI / Tailblocks / Aceternity UI（仅免费 MIT） | `shadcn-registry`（复用！） | `oss_permissive` (MIT) | **是**（仅 MIT 项） | 直连各自社区 Registry | CDN 精选镜像（剥离付费 Pro 项，统一缩略图） | **M4** |
| `marketing_block` | **React Bits** | `react-bits` | **`source_available_restricted`** | **否（仅索引链接）** | 元数据索引 + GitHub 链接 | 仅索引 + 强协议提示（除非后续获得商用授权） | **M4** |
| `page_template` | Next.js Examples / Astro Themes（MIT）/ Project OS Stencils | `templates` | `oss_permissive` | **是**（精选） | GitHub 索引 + 本地 `.projectos/stencils/` | CDN 轻量脚手架包 | **M4** |
| `email_template` | React Email / MJML | `email-templates` | `oss_permissive` (MIT) | **是** | GitHub / 精选模板 | CDN 适配模板 | **M6** |

### 5.4 代码实现、表单与工程资产（`code_logic`）

| 类型（`kind`） | 库名 | Provider ID | 协议等级 | 云端镜像 | 开发期适配 | 上线期适配 | 里程碑 |
|----------------|------|-------------|----------|----------|------------|------------|--------|
| `form_schema` | React Hook Form + Zod / TanStack Form / FormKit | `forms` | `oss_permissive` | **是** | 内置精选 15+ 常用表单模板（登录/注册/重置/设置/多步/地址/支付/筛选） | CDN 持续扩充（已通过 `tsc` + 单测验证） | **M2** |
| `form_schema` | JSON Schema Store | `schema-store` | `oss_permissive` (Apache-2.0) | **是** | `schemastore.org` | CDN 精选索引 | **M2** |
| `data_table` | TanStack Table / TanStack Virtual | `tanstack-table` | `oss_permissive` (MIT) | **是** | `npm` + 已验证封装模板（分页/排序/筛选/虚拟滚动） | CDN 适配模板 | **M4** |
| `hook_util` | usehooks-ts / ahooks / VueUse / es-toolkit / date-fns | `hooks-utils` | `oss_permissive` (MIT) | **是** | 单文件拷贝（usehooks-ts）或 `npm` 配方 | CDN 索引 + 精选单文件片段 | **M4** |
| `regex_validator` | validator.js / any-rule（中文常用正则）/ libphonenumber-js | `validators` | `oss_permissive` (MIT) | **是** | 内置/GitHub JSON 索引 | CDN 索引（支持中文搜索如“手机号”“身份证”“税号”） | **M4** |
| `mock_data` | Faker.js / MSW（Mock Service Worker） | `mock-tools` | `oss_permissive` (MIT) | **是** | `npm` + Seed/Handler 预设模板 | CDN 模板 | **M4** |
| `state_machine` | XState / dnd-kit / Pragmatic drag and drop | `interaction-logic` | `oss_permissive` (MIT/Apache) | **是** | `npm` + 经典状态机/拖拽模板（重试/向导/看板） | CDN 模板 | **M6** |
| `backend_template` | Better Auth / Auth.js / Hono / Drizzle 示例 / OpenAPI 模板 | `backend-templates` | `oss_permissive` | **是** | 精选片段与配方 | CDN 二次适配模板（含安全检查清单） | **M6** |
| `private_snippet` | 用户/团队私有已验证代码与素材 | `local-workspace` | `private` | **否（私有）** | `<repo>/.projectos/assets/` + 个人全局库 | 同左（未来可扩展团队加密同步） | **M5** |

### 5.5 首批策划包（Curated Kits）与专职 Agent 默认绑定（M3）

| Kit ID | 中文名 | 包含核心源/单品 | 默认绑定专职 Agent |
|--------|--------|-----------------|--------------------|
| `kit-saas-clean` | 现代 SaaS 极简包 | Lucide + Inter + shadcn/ui + Tailwind 中性色板 + 常用表单 + TanStack Table | Frontend UI / Fullstack |
| `kit-tech-dark` | 科技感暗黑工具包 | Lucide + Geist/JetBrains Mono + Radix Colors (Dark) + ECharts 暗黑模板 + Motion 轻动效 | DevTool / Dashboard Agent |
| `kit-landing-modern` | 营销官网/展示页包 | Phosphor + 衬线/无衬线字体配对 + Magic UI / Origin UI 精选区块 + unDraw / Open Peeps + Pexels | Landing / Growth Agent |
| `kit-forms-zod` | 表单与校验工程包 | React Hook Form + Zod 模板集 + any-rule 中文校验 + Faker.js Mock | Form / Fullstack Agent |
| `kit-cn-editorial` | 中文内容与阅读包 | LXGW WenKai + Noto Sans/Serif SC + Open Props 排版 Token + 简洁卡片模板 | Content / Docs Agent |
| `kit-game-2d-starter` | 轻量互动/小游戏包 | Kenney Audio + Kenney 3D/2D + Lottie 微动效 + Canvas/Pixi 基础模板 | Creative / Game Agent |

---

## 6. Agent 消费机制与 UI/UX 设计

### 6.1 Agent Harness 契约（严控 Token 膨胀）

1. **Prompt 注入（极简）**：
   - 发送消息时，**不**把资产内容或整个列表塞进 Prompt。
   - 仅在 `formatPinComposerHubLines` 中注入一行摘要：
     ```text
     hub.assetPacks=kit-saas-clean, kit-forms-zod
     hub.assets=shadcn:dialog, iconify:lucide/sparkles
     ```
   - 并在 System 指令中告知：优先从已挂载的 `assetPacks` 通过 `asset_search` 检索复用，避免手写简陋替代品。
2. **新增 4 个 Harness 工具**：
   - `asset_search({ query, kind?, category?, packIds?, stack?, limit? })` → 返回精简条目（`id`, `name`, `summary`, `license.spdx`, `recipeSummary.type`，单条 < 60 tokens，默认 `limit=8`）。
   - `asset_get({ id })` → 按需拉取单条详情与完整 `InstallRecipe`（以及代码片段或适配 brief）。
   - `asset_install({ id, targetPath?, dryRun? })` → 执行单条拉取 + SHA-256 校验 + SVG 清洗；写入用户项目前先读取 `repo-design-system-service` 给 Agent 返回对齐建议；若涉及 `npm_install`，返回待审批命令。
   - `asset_capture({ paths, name, kind, tags })` → M5 私有资产沉淀工具。
3. **自动适配提示（Smart Stack Adaptation）**：
   - 复用 `services/repo-design-system-service.ts` 探测结果：若用户项目使用 CSS Modules + `--tech-*`（而非 Tailwind），`asset_get` 返回的适配 brief 会明确提醒 Agent “保留组件结构与无障碍逻辑，将 Tailwind 类转换为项目现有 CSS Modules + Token，不要强行引入 Tailwind”。

### 6.2 UI/UX 设计（严格遵循 `--tech-*` 主题）

- **样式规范**：全量使用 `tokens.css` 的 `--tech-*` 变量与 CSS Modules；小圆角（`4px`/`6px`/`8px`）；**不使用** `backdrop-filter` / `--glass-*` / Tailwind。
- **Composer 上方 `ComposerStageDock` & `SpatialComposeHub`**：
  - 新增第 7 个槽位 `assets`（图标使用 `lucide-react` 的 `Boxes` 或 `Palette`，位于 `skills` 旁）。
  - Badge 显示已挂载的 Kit 数 + 单品数。
  - 空态提示：“尚未挂载素材包 — 去扩展市场安装” + 一键跳转 `openMarketplace('assets')`。
- **资产选择器 `AssetPicker` / 详情抽屉**：
  - 顶部搜索框 + 分类筛选（视觉 / 动效媒体 / UI 组件 / 代码资产）+ “仅看当前 Kit”开关。
  - 差异化预览卡片：
    - 图标/插画/照片/头像：轻量网格缩略图（SVG 经清洗后渲染，外链图片懒加载）。
    - 字体：实时字体样本文字（中英文双行，如 `Ag 你好`）。
    - Design Tokens：色板条（Color Swatches）。
    - 组件/代码/表单：静态 WebP 预览图（或沙箱 `iframe sandbox=""` 无脚本预览）+ 折叠代码片段 tab。
  - 每张卡片右上角带 **License Badge**，hover 显示是否需要署名或受限说明。
- **Marketplace `Assets` Tab**：
  - 复用 `MarketplaceOverlay` 的 `Catalog / Installed` 视图与 Git/URL/Pack 导入入口。
  - 顶部置顶 **策划包（Curated Kits）**，下方按 **数据源 / 单品** 分组。
  - 支持“一键安装”（仅记录启用配置并拉取轻量索引，秒级完成）。
- **私有资产沉淀（M5）**：
  - 在资产面板或聊天/代码操作中提供“收录为素材”，自动填写文件名/语言/依赖，存入 `.projectos/assets/` 或个人全局库。

---

## 7. 完整分阶段实施路线图（M0–M8）

| 里程碑 | 主题 | 核心交付物 | 验收标准（DoD） |
|--------|------|------------|-----------------|
| **M0** | 契约、安全基座与 Provider 抽象 | `contracts/asset-library.ts`；`AssetRegistryProvider` + `AssetProviderRouter`；L1/L2/L3 缓存；Ed25519 验签（复用 `skill-marketplace`）；SHA-256 校验；SVG Sanitizer；SSRF 白名单；极简 `bundled/` 兜底包 | 契约 Zod 单测通过；SVG XSS / 坏签名 / 坏哈希 / SSRF 单测全部拦截；离线可读 `bundled/` |
| **M1** | UI 骨架与主链路打通 | `PinComposerHubSchema` 扩展；`ComposerStageDock` & `SpatialComposeHub` 第 7 槽位 `assets`；`zh.ts`「参考素材库」→「参考资料」；Marketplace `Assets` Tab；IPC + Mock/Real client；Harness 工具 `asset_search` / `asset_get` / `asset_install` | Mock 与 Real 模式下均可：打开 `assets` 槽位 → 搜索 → 预览 → 挂载 → 发送给 Agent → Agent 成功调用 `asset_search` + `asset_install` |
| **M2** | **P0 核心开源源全量接入** | `Iconify`（含 Lucide/Tabler/Phosphor/Heroicons/Remix）、`Simple Icons`、`SVGL`、`Fontsource`、`Google Fonts`（含 LXGW WenKai / Noto CJK）、`shadcn/ui` Registry 协议、`Headless UI` 族配方、`Design Tokens`（Open Props / Radix Colors / Tailwind / Style Dictionary / tweakcn）、图表（ECharts / Recharts / Tremor Raw / Visx / Chart.js / Mermaid）、表单（RHF+Zod / TanStack Form / FormKit / JSON Schema Store） | 以上全部 P0 源均通过按需拉取契约测试；**零全量下载**；L2 缓存命中率生效；`npm_install` 正确触发审批门禁 |
| **M3** | 专职 Agent 绑定与策划包 | `agent-workforce.ts` 默认 `defaultAssetPackIds`；LoopGraph 底部 `asset` / `asset_list` 接线卫星；内置 6 个 Curated Kits；对接 `repo-design-system-service` 输出适配 brief；与既有 `Stencil` 索引互通 | 新建/切换专职 Agent 自动带出对应 Kit；在 LoopGraph 可拖拽/增删 `asset` 卫星；非 Tailwind 项目安装 shadcn 时正确收到适配提示 |
| **M4** | **P1 视觉、营销区块、动效与工程模板全量接入** | 插画（unDraw / Open Peeps / Humaaans / Ira Design / Storyset）、摄影（Openverse / Wikimedia / Unsplash / Pexels / Pixabay，BYOK）、头像（DiceBear / Boring Avatars）、营销区块（Magic UI / Origin UI / Tailblocks / Aceternity MIT / React Bits 仅索引+受限提示）、页面模板（Next.js Examples / Astro Themes）、动效（Motion / AutoAnimate / Animista / LottieFiles / Lordicon / Rive）、工程（TanStack Table & Virtual / usehooks-ts / ahooks / VueUse / es-toolkit / date-fns / validator.js / any-rule / libphonenumber-js / Faker.js / MSW） | React Bits 强显示受限协议提示；CC-BY 自动写入 `asset-attributions.json`；未配 Key 的图库友好提示配置而不报错 |
| **M5** | 私有资产沉淀 | “收录为私有资产” UI + `asset_capture` 工具；支持项目级（`.projectos/assets/`）与用户级全局库；导出/导入 JSON Pack | 选中一个已验证组件/表单 → 收录 → 在另一对话或另一项目中被 Agent 搜到并成功复用 |
| **M6** | **P2 长尾与专业素材全量接入** | Emoji（Twemoji / OpenMoji / Noto Emoji）、纹理图案（Hero Patterns / SVG Backgrounds / AmbientCG）、地图（Natural Earth / world-atlas / DataV.GeoAtlas）、GIF（Tenor / GIPHY，BYOK）、音频（Kenney / Freesound / OpenGameArt）、3D（Khronos glTF / Kenney 3D / Poly Pizza）、短视频（Pexels Video）、邮件（React Email / MJML）、状态机/拖拽（XState / dnd-kit / Pragmatic dnd）、后端模板（Better Auth / Auth.js / Hono / Drizzle / OpenAPI） | 全量清单 30 种类型 100% 可用；大文件（3D/音频/视频/高分贴图）均严格按需拉取且不阻塞 UI |
| **M7** | **云端二次适配流水线与上线部署** | 独立 `projectos-assets` CI/CD 仓库：上游抓取、协议门禁、Project OS 二次适配（中文标签/Token 化/brief）、质量门禁（`tsc`/lint/sanitize）、缩略图自动生成、Ed25519 签名；部署 Cloudflare R2 / S3 + CDN；部署非开源 API Proxy 网关（Unsplash/Pexels/Pixabay/GIPHY/Tenor/Freesound）；客户端切流 `cloud-cdn` + 灰度开关 + 离线降级 | 客户端在无任何第三方 API Key 且屏蔽上游域名的环境下，仍能通过我方 CDN 与 Proxy 正常检索、验签、按需下载并安装单个模板 |
| **M8** | 体验打磨、搜索增强与治理 | 混合搜索（关键词 + 同义词/中英映射 + 可选向量检索）；设置页缓存用量查看与一键清理；一键导出 `CREDITS.md` 归因文档；匿名指标（搜索无结果率、安装成功率） | 中英文混合搜索“暗黑登录表单”可精准命中；缓存超限自动 LRU 淘汰 |

---

## 8. 测试与验收矩阵

| 类别 | 测试文件 / 范围 | 核心断言 |
|------|-----------------|----------|
| 契约单测 | `contracts/asset-library.test.ts`、`contracts/spatial-pin.test.ts` | Zod 严格校验；`PinComposerHub` 旧数据向后兼容（默认 `[]`）；`formatPinComposerHubLines` 正确输出 |
| 安全单测 | `services/asset-library/security.test.ts` | 拦截 SVG `<script>` / `onload` / `javascript:`；拦截篡改签名与错误 SHA-256；拦截内网 SSRF URL；禁止镜像 `free_api_no_redistribute` |
| 缓存与路由单测 | `services/asset-library/cache.test.ts`、`router.test.ts` | L2 命中时不发网络请求；ETag 304 复用；LRU 淘汰；上游失败自动降级到缓存/`bundled`；`dev` 与 `prod` 模式无缝切换 |
| 适配器契约测试 | `services/asset-library/providers/*.test.ts` | 每个 Provider 使用录制的 fixture JSON 验证输出符合 `AssetIndexEntry` 与 `InstallRecipe` |
| UI 组件测试 | `workbench/src/components/AssetLibrary/*.test.tsx`、`ComposerStageDock.test.tsx` | 7 槽位渲染、Badge 计数、License 标签、空态跳转 Marketplace、键盘无障碍与 `:focus-visible` |
| 端到端闭环 | Mock + Real Local API | 安装 Kit → 挂载 Composer → Agent 调用 `asset_search` / `asset_get` / `asset_install` → 落盘用户项目 + 生成 `asset-lock.json` |

---

## 9. 开放问题与待定决策

1. **云端托管选型**：默认推荐 **Cloudflare R2 + Workers + CDN**（零出口流量费，极其适合静态素材分发）；如主要面向国内用户，需评估国内加速域名/备案或 OSS + 国内 CDN 双活方案。
2. **React Bits 与 unDraw 的上线分发策略**：上线前（M7）需法务/产品确认——React Bits 保持“仅索引链接 + 强提示”还是替换为纯 MIT 同效区块；unDraw 确认是否允许镜像。
3. **非开源 API 网关额度**：上线后 Unsplash / Pexels / GIPHY / Tenor 的商业配额申请需提前 2–4 周准备，并决定免费用户 vs. 付费用户的每日检索/下载上限。
4. **LoopGraph 接线复用**：`LOOP_SATELLITE_KINDS` 中已有 `"pack"`，实现 M3 时确认是直接复用 `"pack"` 还是新增独立的 `"asset"` / `"asset_list"`（建议新增 `"asset"` 以与 `skill` / `mcp` 语义对称）。

---

## 10. 修订记录

| 日期 | 变更 |
|------|------|
| 2026-12-18 | 初稿：锁定核心诉求、Composer 独立 `assets` 槽位决策、开发/上线双阶段按需分发与云端适配架构、全量 30 类 60+ 素材库接入矩阵、以及 M0–M8 完整实施路线图。 |
