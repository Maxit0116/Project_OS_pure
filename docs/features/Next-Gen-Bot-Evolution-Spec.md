# Next-Gen Bot Evolution Spec（下一代专职 Bot 演进规格）

**状态**：M1 Track 1 — Architecture Spec + Core Domain Contracts（2026-12-31）  
**范围**：定义 Next-Gen Specialist Bot 的双轨演进、隐私默认、可验证履历、Marketplace 定位，以及 **主动领域顾问（Proactive Domain Advisor）** 的契约面。本文件是并行 M1 里程碑的权威规格；运行时实现分属 Track 2–4。  
**产品定位一句话**：专职 Agent 不只是「等用户下任务再执行」，而是带着可演进的领域经验与可验证履历，在关键拐点主动指出 **Unknown Unknowns**，最终决策权 100% 留在人类开发者手中。

**权威交叉引用（既有 Pure 锚点）**：

| 文档 / 代码 | 关系 |
|-------------|------|
| [`Specialist-Agent-Talent-Library-Dev-Plan.md`](./Specialist-Agent-Talent-Library-Dev-Plan.md) | Template / Instance / Run 三层身份**不变**；本规格把 Template 升格为可版本演进的 `SpecialistBlueprint` |
| [`Specialist-Agent-Domain-Playbook-Dev-Plan.md`](./Specialist-Agent-Domain-Playbook-Dev-Plan.md) | Domain Playbook + Decision Ledger + Coverage Tracker 是顾问引擎的规则与账本根基 |
| [`Specialized-Agent-Workforce-Dev-Plan.md`](./Specialized-Agent-Workforce-Dev-Plan.md) | Workforce Instance CRUD / runtime light 注入不变；本规格叠加经验层与顾问层 |
| [`Marketplace-Installed-Agent-Compose-Dev-Plan.md`](./Marketplace-Installed-Agent-Compose-Dev-Plan.md) / `services/workforce-agent-assemble.ts` | NL 装配入口与 Catalog 匹配仍是创建专职的入口；Blueprint 安装后仍走 assemble → workforce Definition |
| `services/harness/experience-distiller.ts` | `ExperienceUnit`、`redactForExperience`、`auditExperiencePrivacy`、`promoteExperienceUnit` 是经验沉淀与隐私防火墙的 Phase 1 后端 |
| `contracts/domain-playbook.ts` | Playbook Topic / DecisionClass / LocalizedText 契约保持兼容；顾问卡引用 `playbookId` + `topicId` |
| M1 Track 2 `experience-store.ts`（并行） | 三层 Overlay 经验存储与两阶段召回 |
| M1 Track 3 `proactive-advisory-engine.ts`（并行） | 拐点触发、Evidence Card、反噪声预算 |
| M1 Track 4 `verified-track-record.ts`（并行） | 签名交付回执与可验证履历聚合 |

**契约落地**：`projectos/services/next-gen-bot/contracts.ts`

---

## 0. 讨论锁定的产品决策（Terran · 2026-12-31）

| ID | 决策 | 含义 |
|----|------|------|
| **NG-D1** | 首发垂直 = 软件工程 / Coding Specialist | 硬客观验收：`compile` / `unit_test` / `DiffVerifier`；非编码垂直本阶段**只作抽象兼容参考**，不建重运行时 |
| **NG-D2** | 双轨演进（Dual Evolution） | **(a)** 官方策展 Blueprint 吸收 opt-in 脱敏跨用户经验 → 版本发布 + 非破坏 Overlay 升级；**(b)** 个人私有养成 → 可验证履历 → 可选打包上架 Marketplace |
| **NG-D3** | 可验证履历分阶段 | Phase 1：本地签名客观交付回执 + 独立用户/项目去重加权；Phase 2：官方公开基准套件认证徽章 |
| **NG-D4** | 隐私默认 = 100% 本地私有 | `allowCrossUserExport: false`；跨用户抽象经验贡献必须显式 opt-in + 自动脱敏 + `auditExperiencePrivacy` 闸门 |
| **NG-D5** | Marketplace 首发定位 | 官方策展 + 免费社区分享（留存护城河）；schema **预留**定价 / 分成 / 私有经验包许可字段，本阶段不实现收费结算 |
| **NG-D6** | 主动领域顾问是核心差异化 | 5 个高杠杆拐点 × 4 段 Evidence Card × `Prototype/MVP/Production` 严谨度适配 × 反噪声配额 × Dismissal→Decision Ledger 抑制；**最终决策权 100% 在人** |
| **NG-D7** | 抽象不得硬编码「只会写代码」 | 契约用 `domainKind` / `objectiveVerifierKinds` / 参考原型（Reference Archetypes）表达领域差异；编码是首发实现，不是宇宙中心 |

---

## 1. 问题陈述与非目标

### 1.1 今天缺什么

| 缺口 | 现状 | Next-Gen 回答 |
|------|------|---------------|
| 专职会「长大」吗？ | Template 安装后 instructions 基本静态；经验蒸馏停在 harness 侧候选 | Blueprint 版本演进 + Instance 私有 Overlay 养成 |
| 别人能不能信这个 Agent？ | Marketplace listing 靠文案与 trustTier | Phase 1 签名客观回执履历；Phase 2 官方基准徽章 |
| 经验会不会泄漏？ | Distiller 已有脱敏/审计，但缺「默认本地 + 显式贡献」产品闸门 | `PrivacyContributionPolicy` 默认拒绝导出 |
| Agent 会不会主动帮我想到盲区？ | Domain Playbook 提案仍偏「对齐闸门内」 | 5 拐点主动顾问 + Evidence Card + 反 Clippy 预算 |
| 升级官方包会不会冲掉我的私货？ | 无正式 Overlay 策略 | `OverlayResolutionPolicy`：Blueprint 升级永不覆盖 private/team 层 |

### 1.2 明确不做（M1）

1. 不推倒 Talent Library / Workforce / Playbook / Alignment Card / Agent Memory。  
2. 不做非编码垂直的重型运行时（游戏策划 / 电商运营 / 产品增长仅 Reference Archetypes）。  
3. 不做真实支付、结算、分成账本（仅 schema 预留）。  
4. 不做跨设备云端经验同步默认开启（默认本地；云同步若未来出现必须另开产品决策）。  
5. 不让顾问引擎绕过 harness 审批或自动改生产代码而不经人确认。  
6. 本 Track **不**创建 `experience-store.ts` / `proactive-advisory-engine.ts` / `verified-track-record.ts` / `index.ts`（并行所有权）。

---

## 2. 核心对象模型（Identity Stack）

沿用 Talent Library 的 **Template ≠ Instance ≠ Run**，并显式命名 Next-Gen 层：

```text
SpecialistBlueprint  (策展/版本化的「物种」— Template 升级面)
        │ install / fork
        ▼
SpecialistInstance   (用户本地养成的「个体」— workforce Definition 绑定面)
        │ engage
        ▼
EngagementRun        (一次项目协作会话/任务闭环 — AgentRun 观察面可投影)
```

| 对象 | EN | 中文 | 稳定性 | 携带状态 |
|------|----|------|--------|----------|
| `SpecialistBlueprint` | Blueprint | 专职蓝图 | 版本化、可发布 | 策展经验包引用、Playbook refs、官方元数据 |
| `SpecialistInstance` | Instance | 专职实例 | 用户本地 / 可导出包 | 私有经验 Overlay、决策偏好、履历句柄 |
| `EngagementRun` | Engagement Run | 协作回合 | 一次任务/里程碑 | 严谨度、拐点事件、客观验收信号 |

**不变量**：

1. Blueprint **从不**携带用户私有 run 状态或未脱敏源码路径。  
2. Instance 可脱离 Blueprint 独立养成（纯个人 nurturing），也可跟踪某 Blueprint 版本做非破坏 Overlay 升级。  
3. EngagementRun 的成功定义必须挂到 **客观验证信号**（见 §5），禁止仅用 LLM 自评。

---

## 3. Dual Evolution Model（双轨演进）

### 3.1 Track A — Centralized Official / Curated Evolution（官方策展演进）

```text
opt-in 用户贡献（已脱敏 ExperienceUnit）
        │ privacy audit gate
        ▼
官方策展管道（人工/半自动合并）
        │
        ▼
SpecialistBlueprint vN  →  vN+1 发布
        │
        ▼
用户 Instance OverlayResolutionPolicy.resolve()
   - blueprintLayer 替换为 vN+1
   - teamLayer / privateLayer / suppressedUnitIds 完整保留
```

**非破坏 Overlay 升级（NG-D2a）**：`blueprint v1.0 → v1.1` **永远不得**覆盖或删除 `private_verified` 经验、本地 suppressions、或用户覆盖项。冲突时 private/team 胜出；Blueprint 只提供「地板经验」。

### 3.2 Track B — Personal Private Nurturing & Packaging（个人养成与打包）

```text
本地 EngagementRun + 客观验收
        │ distill (experience-distiller)
        ▼
privateLayer ExperienceUnit（默认不可导出）
        │ 养成 / 调参 / Decision Ledger
        ▼
可选：package SpecialistInstance → MarketplaceListingMetadata
        │ 显式 opt-in + audit
        ▼
社区免费分享 或（未来）带预留定价字段的发布
```

两条轨道 **同时一等公民**：官方 Blueprint 负责冷启动与行业地板；个人 Instance 负责飞轮与差异化履历。

---

## 4. Vertical Scope & Reference Archetypes（垂直范围与参考原型）

### 4.1 Launch vertical — Software Engineering / Coding

| 项 | 值 |
|----|----|
| `domainKind` | `software_engineering` |
| 硬客观验收 `objectiveVerifierKinds` | `compile` · `unit_test` · `diff_verifier`（对齐 harness DiffVerifier） |
| 辅助信号（非唯一成功条件） | `ci_passed` · `user_accepted` · `zero_rollback` |
| 装配入口 | `workforce-agent-assemble.ts` + Talent Library coding 岗位 |

### 4.2 Reference-only archetypes（参考原型 · 不建重运行时）

用于契约回归：**同一套 Blueprint / Instance / Advisor / Receipt 抽象在非编码域仍合法**。

| Archetype ID | 显示名 | 示例软验收（非 DiffVerifier） | Playbook 邻域 |
|--------------|--------|-------------------------------|---------------|
| `game_designer` | Game Designer / 游戏策划 | `checklist_coverage` · `human_review` · `playtest_metric` | 未来游戏垂直（非本里程碑） |
| `ecommerce_operations` | E-Commerce Operations / 电商运营 | `checklist_coverage` · `metric_gate` · `human_review` | 现有 `ecommerce` Domain Playbook |
| `product_growth` | Product Growth / 产品增长 | `metric_gate` · `experiment_result` · `human_review` | 增长实验清单（参考） |

**设计检查**：任何把 `diff_verifier` 写死为「唯一合法验收」的 API 都视为契约违规。编码垂直可以 **默认推荐** 硬验收集合，但 schema 必须允许其它 `objectiveVerifierKinds`。

---

## 5. Verifiable Resume（可验证履历 · 分阶段）

### 5.1 Phase 1 — Lightweight verifiable

- **DeliveryReceipt（交付回执）**：对客观裁决载荷做规范 JSON 序列化后 HMAC-SHA256 / SHA-256 完整性签名（本地密钥，契约只描述字段，不嵌入密钥）。  
- **客观信号字段**（示例）：`ciPassed` · `testsPassed` · `verifierPassed` · `userAccepted` · `zeroRollback`。  
- **Anti-gaming**：独立用户 / 独立项目去重 + 对数递减权重；sandbox 自测与真实交付分离计数。  
- **Redacted Case Card**：只暴露问题类别、domain/stack tags、抽象 approach、客观裁决——零私有仓库名 / 绝对路径 / 源码。

### 5.2 Phase 2 — Official benchmark badges（预留）

`AgentTrackRecord.officialBenchmarkBadges[]`：标准化公开套件上的认证徽章。M1 只保留 typed 槽位，不跑官方套件。

---

## 6. Privacy Contribution Policy（隐私贡献策略）

| 规则 | 默认 |
|------|------|
| `allowCrossUserExport` | `false`（100% local private） |
| 导出前置 | `optInConfirmed === true` |
| 单元闸门 | 每条单元必须先 `redactForExperience` 再过 `auditExperiencePrivacy` |
| 失败语义 | 任一违规 → 拒绝该单元；不得静默放行 |
| 密钥 | 契约与测试禁止硬编码真实 API key；测试仅用明显假值 |

对齐 `experience-distiller.ts` 的 Phase 1 防火墙；产品闸门在 Next-Gen 层显式建模为 `PrivacyContributionPolicy`。

---

## 7. Marketplace Positioning（市场定位）

| 阶段 | 行为 |
|------|------|
| 首发 | `trustTier: curated \| community`；免费分享；官方策展为主留存 |
| Schema 预留 | `pricingModel` · `priceCents` · `currency` · `revenueShareBps` · `licenseModel` · `experiencePackLicensing` |
| 不做 | 支付网关、发票、强制付费墙 |

`MarketplaceListingMetadata` 挂在可发布的 Blueprint 或打包 Instance 上，与现有 `AgentCatalogListing` 并存：短期内 listing 可引用 `nextGen?.blueprintId` / track-record 摘要，而不强改 bundled catalog 签名流程（避免 TL-D9 重签除非另开任务）。

---

## 8. Proactive Domain Advisor（主动领域顾问）

### 8.1 与既有 Proposal Engine 的关系

| 层 | 来源 | 职责 |
|----|------|------|
| Playbook Proposal Engine | Domain Playbook DevPlan §5 | Alignment 回合内 Gap / Default-fill / Fork |
| **Proactive Advisory Engine** | 本规格 | 拐点级 Unknown Unknowns 检测 + Evidence Card + 反噪声路由 |

顾问引擎 **复用** Playbook topics 与 Decision Ledger 抑制语义，不另造第二套「永久否决」存储心智；可投影为 ledger 记录或专用 `AdvisoryDecision`（契约层两者对齐 `accepted | deferred | dismissed`）。

### 8.2 Five inflection points（五个高杠杆拐点）

| `AdvisoryInflectionPoint` | 中文 | 典型触发 |
|---------------------------|------|----------|
| `project_kickoff` | 项目启动 | 新建项目 / 首次绑定专职 / intake |
| `stage_transition` | 阶段跃迁 | rigor 或里程碑阶段变化（如 mvp→production） |
| `high_risk_structural_diff` | 高风险结构变更 | 权限、数据模型、支付、迁移、公共 API 破坏性 diff |
| `post_rollback_stuck` | 回滚后卡住 | dead-end rollback / 重复 DiffVerifier 失败 |
| `milestone_audit` | 里程碑审计 | 发布前 / 里程碑完成复盘 |

### 8.3 Four-part Evidence Card（四段证据卡）

每张 `AdvisoryEvidenceCard` **强制**包含：

1. **`observedInProject`** — 项目内具体观察（文件/节点/进度）；禁止空泛鸡汤。  
2. **`groundedIn`** — 显式出处：`domain_playbook` 或 `experience_unit` + `refId`（可附 `verifiedRunCount`）。  
3. **`costOfInaction`** — 不处理时何时、如何在后期炸掉。  
4. **`concreteOptions`** — 2–3 个可行动选项（如 `adopt_now` / `defer_to_milestone` / `dismiss_with_reason`）+ 代价估计。

### 8.4 Rigor adaptation（严谨度适配）

`ProjectRigorProfile.level`: `prototype` | `mvp` | `production`

- 候选规则声明 `minRigor` 与 `severity`（`irreversible_high_risk` | `recommended` | `nice_to_have`）。  
- `prototype` / `mvp` 抑制纯 `production` 企业级过度工程，但 **永不抑制** `irreversible_high_risk`。  
- 路由：高风险 → `interrupt_card`；推荐 → `drawer_badge`；锦上添花 → `silent_coverage_log`。  
- 默认 `maxCardsPerInflection = 3`；排序 `severity × confidence × personalPreferenceWeight`。

### 8.5 Dismissal → Decision Ledger suppression

`AdvisoryDecision.decision`: `accepted` | `deferred` | `dismissed`  
同一 `projectStage` 下 dismiss 后该规则永久抑制；仅当 stage 升级（如 mvp→production）才重新有资格出现。  
**最终采纳 / 改代码 / 发布的权威始终在人类开发者。**

---

## 9. Overlay Resolution Policy（经验层解析策略）

三层（与 Track 2 对齐）：

| Layer | 含义 | 升级语义 |
|-------|------|----------|
| `blueprintLayer` | 策展公共经验 | 可整体替换为新 Blueprint 版本 |
| `teamLayer` | 可选组织共享 | 保留；不被 Blueprint 替换删除 |
| `privateLayer` | 用户本地 + suppressions / overrides | **最高优先级**；升级 Blueprint 必须保留 |

解析顺序（高 → 低优先）：**private → team → blueprint**。  
`suppressedUnitIds` 在 private 层生效，可屏蔽下层同 id 单元。

---

## 10. M1 文件所有权（并行里程碑）

| Track | 文件 | 职责 |
|-------|------|------|
| **1（本规格）** | `docs/features/Next-Gen-Bot-Evolution-Spec.md` · `services/next-gen-bot/contracts.ts` · `__tests__/contracts.test.ts` | 规格 + Zod 契约 |
| 2 | `experience-store.ts` + tests | Overlay 存储与召回 / 导出闸门 |
| 3 | `proactive-advisory-engine.ts` + tests | 顾问引擎 |
| 4 | `verified-track-record.ts` + tests | 签名回执与履历聚合 |
| 后续 | `index.ts` · Local API · Workbench UI | 集成面（非 M1 并行轨） |

并行轨 **暂不**互相 import `contracts.ts`，以免合并冲突；契约命名与枚举以本文件与 `contracts.ts` 为准，集成时再收敛。

---

## 11. 验收标准（Track 1）

1. 规格覆盖 NG-D1–D7，并锚定 `workforce-agent-assemble.ts`、Domain Playbook DevPlan、`experience-distiller.ts`。  
2. `contracts.ts` 导出并校验：`SpecialistBlueprint` · `SpecialistInstance` · `EngagementRun` · `OverlayResolutionPolicy` · `ProjectRigorProfile` · `AdvisoryInflectionPoint` · `AdvisoryEvidenceCard` · `AdvisoryDecision` · `DeliveryReceipt` · `AgentTrackRecord` · `MarketplaceListingMetadata` · `PrivacyContributionPolicy`。  
3. 测试覆盖：Zod 校验、默认本地隐私、非编码 Reference Archetype 兼容（不得强制 DiffVerifier）。  
4. 无真实密钥硬编码；不改动所有权外文件。

---

## 12. 术语速查

| EN | 中文 | 一句话 |
|----|------|--------|
| Specialist Blueprint | 专职蓝图 | 版本化策展模板 |
| Specialist Instance | 专职实例 | 用户本地养成个体 |
| Engagement Run | 协作回合 | 一次可验证任务闭环 |
| Experience Overlay | 经验叠层 | Blueprint/Team/Private 三层解析 |
| Evidence Card | 证据卡 | 四段结构化主动建议 |
| Delivery Receipt | 交付回执 | 签名客观验收记录 |
| Verifiable Resume / Track Record | 可验证履历 | 抗刷的客观成绩单 |
| Reference Archetype | 参考原型 | 非编码抽象兼容检查用 |
| Unknown Unknowns | 未知的未知 | 用户没想到、Playbook/经验能指出的风险与机会 |
