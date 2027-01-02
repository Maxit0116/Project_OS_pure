# 01 · 领域模型与宪章

**状态**：规格冻结 · 实现就绪  
**读者**：Backend / Frontend  
**上游**：[`00-overview-and-first-principles.md`](./00-overview-and-first-principles.md)  
**下游**：[`02-backend-architecture-and-steering.md`](./02-backend-architecture-and-steering.md) · [`03-frontend-uiux-spec.md`](./03-frontend-uiux-spec.md)

---

## 1. 持久化根布局（Clean Break）

所有 Org v2 权威状态落在工作区：

```text
.projectos/organization-v2/
  org.json                         # Organization 根文档
  pods/
    {podId}.json                   # DepartmentPod
  blueprints/
    {blueprintId}.json             # NextGenBotBlueprint（本地投影 + 绑定）
  clones/
    {cloneId}.json                 # MissionClone
  charters/
    org-rules.json                 # Org 级 CharterRule[]
    pods/{podId}.json
    blueprints/{blueprintId}.json
  playbooks/
    {playbookLoopId}.json          # PlaybookLoop
  blackboard/
    {entryId}.json                 # BlackboardEntry（或按日分片，见 §9）
  contracts/
    {contractId}.json              # ArtifactContract
  gates/
    {gateId}.json                  # VerificationGate
  decisions/
    {decisionCardId}.json          # DecisionCard
  war-rooms/
    {warRoomId}.json               # EphemeralWarRoom
  steering/
    {cloneId}.jsonl                # SteeringEvent 追加日志
  index.json                       # 快速枚举（可选缓存，可重建）
```

**禁止**把 Org v2 权威字段写进：

- `.projectos/agent-definitions/*.json`（遗留 Workforce）  
- `.projectos/specialist/state.json`（遗留 Playbook UI 状态）  
- Loop Graph 文档（`.projectos/loop-graphs/`）——Loops 仍可被 Clone **引用**，但不是 Org 真相源  

### 与 Next-Gen Bot 身份栈的映射

| Org v2 | Next-Gen Bot（`origin/agent` · `contracts.ts`） |
|--------|-----------------------------------------------|
| `NextGenBotBlueprint` | 包装 / 引用 `SpecialistBlueprint`（`blueprintRef`） |
| Blueprint 本地养成投影 | `SpecialistInstance`（`instanceId`） |
| `MissionClone` 的一次执行切片 | `EngagementRun`（可选 `engagementRunId`） |
| 经验回流 | `ExperienceStore` private/team layers |
| 履历回流 | `VerifiedTrackRecordService` receipts |

---

## 2. 公共标量与枚举

```ts
/** ISO-8601 timestamp string */
export type IsoTimestamp = string;

export type OrgId = `org_${string}`;
export type PodId = `pod_${string}`;
export type BlueprintId = `nbp_${string}`;
export type CloneId = `clone_${string}`;
export type RuleId = `rule_${string}`;
export type PlaybookLoopId = `ploop_${string}`;
export type ContractId = `ac_${string}`;
export type GateId = `gate_${string}`;
export type BlackboardEntryId = `bb_${string}`;
export type DecisionCardId = `dc_${string}`;
export type WarRoomId = `wr_${string}`;
export type SteeringEventId = `steer_${string}`;

export type LocalizedText = {
  en: string;
  zh: string;
};

export type BudgetPolicy = {
  /** Soft ceiling; Coordinator warns via DecisionCard */
  softTokenLimit: number;
  /** Hard ceiling; Workers pause + Conflict/Budget card */
  hardTokenLimit: number;
  /** Optional USD estimate ceiling */
  softCostUsd?: number;
  hardCostUsd?: number;
  /** ISO date or duration from clone start, e.g. "PT24H" */
  defaultDeadline?: string;
};

export type PrivacyBoundary = {
  /** Align NG-D4 — default false */
  allowCrossUserExport: boolean;
  requireExplicitOptIn: boolean;
  requireAutomatedRedaction: boolean;
  requirePrivacyAuditGate: boolean;
};
```

---

## 3. Organization / DepartmentPod

```ts
export type Organization = {
  schemaVersion: 1;
  id: OrgId;
  projectId: string;
  name: LocalizedText;
  /** Command Map camera defaults */
  defaultView: "command_map" | "roster_credentials";
  budgetPolicy: BudgetPolicy;
  privacy: PrivacyBoundary;
  podIds: PodId[];
  /** Optional link to ExperienceStore teamLayer.orgId */
  experienceTeamOrgId?: string | null;
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
};

export type ProtocolTemplateId =
  | "lead_brief_daily"
  | "artifact_handoff_strict"
  | "verify_then_merge"
  | "war_room_burst"
  | "custom";

export type DepartmentPod = {
  schemaVersion: 1;
  id: PodId;
  orgId: OrgId;
  name: LocalizedText;
  description?: LocalizedText;
  /** Lead = Always-Available Coordinator for this pod */
  leadBotId: BlueprintId;
  protocolTemplate: ProtocolTemplateId;
  budgetPolicy: BudgetPolicy;
  /** Member blueprints (not clones) */
  memberBlueprintIds: BlueprintId[];
  /** Active clones currently attributed to this pod */
  activeCloneIds: CloneId[];
  playbookLoopIds: PlaybookLoopId[];
  /** Canvas layout hint — not charter */
  layout?: { x: number; y: number; colorToken?: string };
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
};
```

---

## 4. NextGenBotBlueprint / MissionClone

### 4.1 Blueprint（原型）

```ts
export type BotNodeZones = {
  /** Zone A — identity & domain */
  identity: {
    displayName: LocalizedText;
    domainKind:
      | "software_engineering"
      | "game_design"
      | "ecommerce_operations"
      | "product_growth"
      | "general_domain";
    roleLabel: LocalizedText;
  };
  /** Zone B — capabilities binding */
  capabilities: {
    skillIds: string[];
    mcpServerIds: string[];
    objectiveVerifierKinds: string[];
    playbookIds: string[];
  };
  /** Zone C — credentials / track record summary (projection) */
  credentials: {
    instanceId?: string;
    trackRecordAgentId?: string;
    trustTier?:
      | "sandbox_only"
      | "single_tenant"
      | "emerging"
      | "established"
      | "high_confidence";
    lastReceiptAt?: IsoTimestamp;
  };
  /** Zone D — charter & protocol defaults */
  charter: {
    defaultRuleIds: RuleId[];
    rigorDefault: "prototype" | "mvp" | "production";
  };
};

export type NextGenBotBlueprint = {
  schemaVersion: 1;
  id: BlueprintId;
  orgId: OrgId;
  /** FK into Next-Gen Bot SpecialistBlueprint.id when synced */
  specialistBlueprintId?: string;
  specialistBlueprintVersion?: string;
  /** Local nurturing instance (NextGenSpecialistRuntime) */
  specialistInstanceId?: string;
  /** Legacy import only — do not write as authority */
  legacyWorkforceDefinitionId?: string;
  zones: BotNodeZones;
  /** One-sentence seed used by Prompt Clone */
  oneSentencePrompt: string;
  evolutionChannel: "official_curated" | "private_nurtured" | "forked";
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
};
```

L2 四区节点 UI **必须**映射 `zones.identity | capabilities | credentials | charter`，禁止再使用旧 specialist-agent 单列节点布局。

### 4.2 MissionClone（任务分身）

```ts
export type MissionCloneStatus =
  | "draft"
  | "provisioning"      // worktree / sandbox allocating
  | "running"
  | "awaiting_human"    // DecisionCard / Conflict Gate
  | "verifying"         // VerificationGate in flight
  | "paused"
  | "succeeded"
  | "failed"
  | "cancelled"
  | "archived";

export type WorktreeBinding = {
  /** Path under .projectos/agent-worktrees/ or harness worktree id */
  worktreeId: string;
  branchName: string;
  baseRef: string;
  repoRoot: string;
};

export type MissionClone = {
  schemaVersion: 1;
  id: CloneId;
  orgId: OrgId;
  podId: PodId;
  blueprintId: BlueprintId;
  title: string;
  /** Natural-language mission brief (may differ from blueprint seed) */
  missionPrompt: string;
  status: MissionCloneStatus;
  worktree?: WorktreeBinding;
  /** Optional EngagementRun projection */
  engagementRunId?: string;
  budgetPolicy: BudgetPolicy;
  deadlineAt?: IsoTimestamp;
  /** Rule diff applied on top of resolved charter */
  clonePatchRuleIds: RuleId[];
  parentCloneId?: CloneId;          // Auto-Fork lineage
  warRoomId?: WarRoomId;
  tokenUsage?: { input: number; output: number; total: number };
  costUsdEstimate?: number;
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
  closedAt?: IsoTimestamp;
};
```

#### 状态机

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> provisioning: confirm
  provisioning --> running: ready
  running --> awaiting_human: decision_or_conflict
  running --> verifying: gate_triggered
  awaiting_human --> running: human_resolve
  awaiting_human --> paused: defer
  verifying --> running: gate_pass
  verifying --> awaiting_human: gate_fail_escalate
  running --> succeeded: objective_met
  running --> failed: hard_fail
  running --> paused: pause
  paused --> running: resume
  succeeded --> archived
  failed --> archived
  cancelled --> archived
  draft --> cancelled
  running --> cancelled: human_cancel
```

---

## 5. CharterRule 与四级解析

```ts
export type CharterTier = "org" | "pod" | "blueprint" | "clone_patch";

export type CharterRuleKind =
  | "constraint"      // must / must_not
  | "protocol"        // how to hand off / brief
  | "budget"          // token/cost/time
  | "privacy"
  | "verification"    // when to raise VerificationGate
  | "communication";  // war room / blackboard norms

export type OverridePolicy =
  | "inherit"           // child may refine but not weaken
  | "allow_override"    // child may replace
  | "forbid_override";  // child patch rejected if conflicts

export type CharterRule = {
  schemaVersion: 1;
  id: RuleId;
  tier: CharterTier;
  scopeId: OrgId | PodId | BlueprintId | CloneId;
  kind: CharterRuleKind;
  /** One-sentence normative statement */
  statement: string;
  overridePolicy: OverridePolicy;
  /** For promotion proposals */
  promotedFromRuleId?: RuleId;
  enabled: boolean;
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
};

export type ResolvedCharter = {
  rules: CharterRule[];
  /** ruleId → winning tier */
  winners: Record<RuleId, CharterTier>;
  conflicts: Array<{
    ruleId: RuleId;
    reason: string;
    requiresDecisionCard: boolean;
  }>;
};
```

### 解析算法（实现契约）

```ts
/**
 * Resolve charter for a MissionClone.
 * Precedence walk: org → pod → blueprint → clone_patch.
 * Conflict rules:
 *  - forbid_override parent + conflicting child → conflict (DecisionCard)
 *  - inherit parent + child weakens normative force → conflict
 *  - allow_override → child replaces parent for same rule key
 * Rule key = kind + normalized statement fingerprint (implementation-defined)
 */
export function resolveCharter(input: {
  orgRules: CharterRule[];
  podRules: CharterRule[];
  blueprintRules: CharterRule[];
  clonePatchRules: CharterRule[];
}): ResolvedCharter;
```

伪代码：

```text
layers = [org, pod, blueprint, clone_patch]
map = empty
for layer in layers:
  for rule in layer where enabled:
    key = fingerprint(rule.kind, rule.statement)
    if key not in map:
      map[key] = rule
    else:
      parent = map[key]
      if parent.overridePolicy == forbid_override and conflicts(parent, rule):
        emit conflict → DecisionCard(org_expansion|conflict)
      else if parent.overridePolicy == inherit and weakens(parent, rule):
        emit conflict
      else if parent.overridePolicy == allow_override or compatible_refine:
        map[key] = rule  # child wins
return { rules: values(map), winners, conflicts }
```

**向上晋升**：Clone / Pod 上标记 `promotedFromRuleId` 的成功规则，经 Lead Bot 聚合成 `DecisionCard` variant `org_expansion`（或专用 `charter_promotion`，见 §10），人类采纳后写入上层 `charters/`。

---

## 6. PlaybookLoop

```ts
export type PlaybookLoopStep = {
  id: string;
  title: LocalizedText;
  /** blueprint role hint */
  actor: "lead" | "member" | "verifier" | "human";
  artifactContractId?: ContractId;
  verificationGateId?: GateId;
  blackboardKeys?: string[];
};

export type PlaybookLoop = {
  schemaVersion: 1;
  id: PlaybookLoopId;
  orgId: OrgId;
  podId?: PodId;
  name: LocalizedText;
  description?: LocalizedText;
  steps: PlaybookLoopStep[];
  /** Template protocol binding */
  protocolTemplate: ProtocolTemplateId;
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
};
```

---

## 7. 五类企业协作原语的数据形状

### 7.1 ArtifactContract

```ts
export type ArtifactContract = {
  schemaVersion: 1;
  id: ContractId;
  orgId: OrgId;
  name: LocalizedText;
  /** JSON Schema or zod-describe id for payload validation */
  payloadSchemaId: string;
  requiredFields: string[];
  acceptanceChecks: Array<{
    id: string;
    type: "json_schema" | "command" | "diff_verifier" | "human_checklist";
    spec: string;
  }>;
  producerCloneId?: CloneId;
  consumerCloneIds: CloneId[];
  status: "open" | "delivered" | "accepted" | "rejected";
  artifactUri?: string; // path or content-addressed ref
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
};
```

### 7.2 VerificationGate

```ts
export type VerificationGate = {
  schemaVersion: 1;
  id: GateId;
  orgId: OrgId;
  cloneId: CloneId;
  /** Clean-context: fresh worktree / empty conversation / pinned inputs only */
  cleanContextSpec: {
    mode: "fresh_worktree" | "ephemeral_sandbox" | "clean_thread";
    pinnedInputUris: string[];
    forbidSharedChatHistory: boolean;
  };
  verifierBlueprintId: BlueprintId;
  maxRetries: number;          // default 2 → "2-strike"
  attemptCount: number;
  status: "pending" | "running" | "passed" | "failed" | "circuit_open";
  lastErrorSummary?: string;
  escalatedDecisionCardId?: DecisionCardId;
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
};
```

**断路**：`attemptCount >= maxRetries` 且仍失败 → `circuit_open` + 自动生成 Decision Card（severity）。

### 7.3 BlackboardEntry

```ts
export type BlackboardEntry = {
  schemaVersion: 1;
  id: BlackboardEntryId;
  orgId: OrgId;
  podId?: PodId;
  key: string;                 // namespaced, e.g. "agent.loop.progress"
  value: unknown;              // JSON-serializable
  contentType: "status" | "metric" | "artifact_ref" | "risk" | "note";
  authorCloneId?: CloneId;
  authorBlueprintId?: BlueprintId;
  ttlSeconds?: number;
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
};
```

### 7.4 DecisionCard

```ts
export type DecisionCardVariant =
  | "advisory"        // Next-Gen Proactive Advisor projection
  | "approval"        // needs explicit go / no-go
  | "conflict"        // steering / charter / merge conflict
  | "budget"          // soft/hard limit
  | "org_expansion";  // hire / promote rule / new pod / new clone

export type DecisionSeverity =
  | "irreversible_high_risk"
  | "recommended"
  | "nice_to_have";

export type DecisionCard = {
  schemaVersion: 1;
  id: DecisionCardId;
  orgId: OrgId;
  podId?: PodId;
  cloneId?: CloneId;
  variant: DecisionCardVariant;
  severity: DecisionSeverity;
  title: LocalizedText;
  body: LocalizedText;
  /** Focus+Context camera targets on Command Map */
  spotlight: {
    podId?: PodId;
    blueprintId?: BlueprintId;
    cloneId?: CloneId;
  };
  actions: Array<{
    id: "accept" | "reject" | "ask_more" | string;
    label: LocalizedText;
  }>;
  /** Optional link to AdvisoryEvidenceCard / gate / steering */
  sourceRefs?: string[];
  status: "open" | "accepted" | "rejected" | "deferred" | "expired";
  createdAt: IsoTimestamp;
  resolvedAt?: IsoTimestamp;
  resolvedBy?: "human" | "system_timeout";
};
```

### 7.5 EphemeralWarRoom

```ts
export type EphemeralWarRoom = {
  schemaVersion: 1;
  id: WarRoomId;
  orgId: OrgId;
  podId: PodId;
  title: string;
  participantCloneIds: CloneId[];
  participantBlueprintIds: BlueprintId[];
  /** Short-lived thread id in Coordinator surface */
  threadId: string;
  status: "open" | "summarizing" | "archived";
  summaryArtifactUri?: string;
  autoArchiveAt: IsoTimestamp;
  createdAt: IsoTimestamp;
  archivedAt?: IsoTimestamp;
};
```

生命周期：`create → burst chat/structured turns → summary → auto-archive`（默认 TTL 由 Pod protocol 决定，例如 2–6h）。

---

## 8. SteeringEvent

```ts
export type SteeringClass =
  | "live_steer"
  | "append"
  | "auto_fork"
  | "conflict_gate";

export type SteeringEvent = {
  schemaVersion: 1;
  id: SteeringEventId;
  orgId: OrgId;
  cloneId: CloneId;
  class: SteeringClass;
  text: string;
  /** Maps to harness LiveSteeringQueue when class=live_steer|append */
  priority?: "normal" | "urgent";
  /** Set when auto_fork creates a sibling */
  forkedCloneId?: CloneId;
  /** Set when conflict_gate raises a card */
  decisionCardId?: DecisionCardId;
  /** UI badge key */
  badge?: "hot_injected" | "queued_next" | "forked_parallel";
  createdAt: IsoTimestamp;
  consumedAt?: IsoTimestamp;
};
```

与 `origin/agent` 已有原语的关系：

- `projectos/services/harness/turn-checkpoint-steering.ts` 的 `SteeringInstruction` / `LiveSteeringQueue` 负责 **进程内注入**。  
- Org v2 `SteeringEvent` 是 **编制级审计与 UI badge 真相源**；Router 决定 class 后，对 `live_steer` / `append` 再调用 `LiveSteeringQueue.enqueue`。

---

## 9. Blackboard 分片建议

高频写入时可用：

```text
.projectos/organization-v2/blackboard/
  by-key/{sha256(key)}.json
  journal/YYYY-MM-DD.jsonl
```

`index.json` 可缓存 `podIds`、`activeCloneIds`、open `DecisionCard` 计数；损坏时可全量重建。

---

## 10. 具体示例：`Project OS Engineer` 拉起双 Clone

### 10.1 Blueprint

```json
{
  "schemaVersion": 1,
  "id": "nbp_project_os_engineer",
  "orgId": "org_project_os_pure",
  "specialistBlueprintId": "coding_senior_specialist",
  "specialistBlueprintVersion": "1.0.0",
  "specialistInstanceId": "inst_software_engineering_default",
  "zones": {
    "identity": {
      "displayName": { "en": "Project OS Engineer", "zh": "Project OS 工程师" },
      "domainKind": "software_engineering",
      "roleLabel": { "en": "Full-stack systems engineer", "zh": "全栈系统工程师" }
    },
    "capabilities": {
      "skillIds": ["repo-navigation", "diff-verifier"],
      "mcpServerIds": [],
      "objectiveVerifierKinds": ["compile", "unit_test", "diff_verifier"],
      "playbookIds": ["pb_coding_core"]
    },
    "credentials": {
      "instanceId": "inst_software_engineering_default",
      "trustTier": "emerging"
    },
    "charter": {
      "defaultRuleIds": ["rule_bp_no_force_push", "rule_bp_verify_before_merge"],
      "rigorDefault": "mvp"
    }
  },
  "oneSentencePrompt": "You are Project OS Engineer: ship verified, reviewable changes across agent and graph tracks without poisoning shared context.",
  "evolutionChannel": "official_curated",
  "createdAt": "2026-01-02T00:00:00.000Z",
  "updatedAt": "2026-01-02T00:00:00.000Z"
}
```

### 10.2 一句 Prompt Clone → `agent` 24h loop 分身

用户（或 Main Prompt）提交：

> 从 Project OS Engineer 克隆一个挂在 `agent` 分支的 24 小时托管环：持续收 issue/PR 信号，预算 soft 2M tokens，硬顶 3M；未经验证不得合并。

生成：

```json
{
  "schemaVersion": 1,
  "id": "clone_agent_24h_loop",
  "orgId": "org_project_os_pure",
  "podId": "pod_engineering",
  "blueprintId": "nbp_project_os_engineer",
  "title": "agent track 24h loop",
  "missionPrompt": "24h hosted loop on agent branch; triage issues/PRs; no merge without verification gate.",
  "status": "provisioning",
  "worktree": {
    "worktreeId": "wt_agent_24h",
    "branchName": "agent",
    "baseRef": "origin/agent",
    "repoRoot": "/workspace/Project_OS_pure"
  },
  "budgetPolicy": {
    "softTokenLimit": 2000000,
    "hardTokenLimit": 3000000,
    "defaultDeadline": "PT24H"
  },
  "deadlineAt": "2026-01-03T00:00:00.000Z",
  "clonePatchRuleIds": [
    "rule_cp_agent_track_only",
    "rule_cp_24h_hosted",
    "rule_cp_verify_before_merge_strict"
  ],
  "createdAt": "2026-01-02T00:00:00.000Z",
  "updatedAt": "2026-01-02T00:00:00.000Z"
}
```

### 10.3 Rule Diff Patch → `graph` 前端分身

第二条 Prompt：

> 同样的工程师，再开一个 `graph` 前端分身：只动 workbench UI，复用验证闸，但把「允许改 contracts」改成禁止。

系统生成 **Rule Diff Card**（UI，见 03）：

| Rule | Blueprint | agent Clone | graph Clone（提案） |
|------|-----------|-------------|---------------------|
| track binding | — | `agent` only | `graph` only |
| UI scope | — | full-stack | workbench UI only |
| contracts mutation | allow w/ review | inherit | **forbid_override** |
| verify before merge | required | strict | strict（inherit） |

确认后创建 `clone_graph_frontend`，`parentCloneId` 可空（并行兄弟）或记录 `sourceSteeringEventId`。经验与履历在各自 `EngagementRun` 成功后回流到同一 `specialistInstanceId` 的 private overlay——**Clone 隔离，Instance 复利**。

---

## 11. `org.json` 最小示例

```json
{
  "schemaVersion": 1,
  "id": "org_project_os_pure",
  "projectId": "Project_OS_pure",
  "name": { "en": "Project OS Pure", "zh": "Project OS Pure" },
  "defaultView": "command_map",
  "budgetPolicy": {
    "softTokenLimit": 5000000,
    "hardTokenLimit": 8000000
  },
  "privacy": {
    "allowCrossUserExport": false,
    "requireExplicitOptIn": true,
    "requireAutomatedRedaction": true,
    "requirePrivacyAuditGate": true
  },
  "podIds": ["pod_engineering", "pod_quality", "pod_product"],
  "experienceTeamOrgId": "org_project_os_pure",
  "createdAt": "2026-01-02T00:00:00.000Z",
  "updatedAt": "2026-01-02T00:00:00.000Z"
}
```

---

## 12. 实现落点（建议文件，落地时再建）

> 下列路径为 **目标** 模块名，本 PR 不创建源码。

| 模块 | 建议路径 |
|------|----------|
| Zod / TS contracts | `projectos/contracts/organization-v2.ts` |
| Disk store | `projectos/services/organization-v2/store.ts` |
| Charter resolver | `projectos/services/organization-v2/charter-resolve.ts` |
| Clone provisioner | `projectos/services/organization-v2/clone-provisioner.ts` |
| Next-Gen bridge | `projectos/services/organization-v2/next-gen-bridge.ts` |

`next-gen-bridge` 应调用（`origin/agent`）：

- `createNextGenSpecialistRuntime` / `NextGenSpecialistRuntime`  
- `ExperienceStore` · `ProactiveAdvisoryEngine` · `VerifiedTrackRecordService`  
- 可选 HTTP：`/api/next-gen-bot/*`（M2-B）——桌面主路径优先走进程内 runtime，而非只靠 HTTP facade
