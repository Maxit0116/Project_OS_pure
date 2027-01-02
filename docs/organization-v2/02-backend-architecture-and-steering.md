# 02 · 后端架构与热转向

**状态**：规格冻结 · 实现就绪  
**读者**：Backend  
**上游**：[`01-domain-model-and-charter.md`](./01-domain-model-and-charter.md)  
**下游**：[`03-frontend-uiux-spec.md`](./03-frontend-uiux-spec.md) · [`04-cleanup-and-roadmap.md`](./04-cleanup-and-roadmap.md)

---

## 1. 设计目标

1. **组合而非重写** Next-Gen Bot M1+M2（`origin/agent`）——经验、顾问、履历内核保持权威。  
2. **Coordinator <1s 响应**；Worker 隔离、可托管、可转向。  
3. **四类 Live Steering Router** 成为人机协作的主控制面。  
4. **五类企业原语**有明确执行引擎与失败语义。  
5. 对 `projectos/workbench` 暴露稳定的 IPC / HTTP / WebSocket 契约。

---

## 2. 模块地图（目标 × 已存在）

```mermaid
flowchart TB
  subgraph Workbench
    UI[Organization Canvas / Clone Workspace]
  end

  subgraph OrgV2["projectos/services/organization-v2/*  NEW"]
    API[OrgV2ApiFacade]
    Coord[CoordinatorService]
    Router[SteeringRouter]
    Prim[PrimitivesEngine]
    Prov[CloneProvisioner]
    Gov[BudgetDeadlineGovernor]
    Store[OrgV2Store .projectos/organization-v2]
  end

  subgraph NextGen["origin/agent already landed"]
    RT[NextGenSpecialistRuntime]
    ES[ExperienceStore]
    ADV[ProactiveAdvisoryEngine]
    VTR[VerifiedTrackRecordService]
    HTTP[next-gen-bot-routes /api/next-gen-bot]
  end

  subgraph Harness["origin/agent harness"]
    LSQ[LiveSteeringQueue]
    WT[worktree / sandbox managers]
    XCH[experience-compounding-hook]
  end

  UI <--> API
  API --> Coord
  Coord --> Router
  Coord --> Prim
  Coord --> Prov
  Coord --> Gov
  Coord --> Store
  Coord --> RT
  Router --> LSQ
  Prov --> WT
  Prim --> ADV
  Prim --> VTR
  RT --> ES
  XCH --> ES
```

### 2.1 必须引用的真实路径（`origin/agent`）

| 能力 | 路径 |
|------|------|
| 契约与解析 | `projectos/services/next-gen-bot/contracts.ts` |
| 经验层 | `projectos/services/next-gen-bot/experience-store.ts` |
| 顾问引擎 | `projectos/services/next-gen-bot/proactive-advisory-engine.ts` |
| 履历 | `projectos/services/next-gen-bot/verified-track-record.ts` |
| 统一运行时 | `projectos/services/next-gen-bot/specialist-runtime.ts` |
| Barrel | `projectos/services/next-gen-bot/index.ts` |
| ADR / 记忆同步 | `projectos/services/next-gen-bot/adr-memory-sync.ts` |
| M2-B HTTP | `projectos/services/project-os-local-api/next-gen-bot-routes.ts` |
| 热转向队列 | `projectos/services/harness/turn-checkpoint-steering.ts`（`LiveSteeringQueue`） |
| 经验蒸馏 | `projectos/services/harness/experience-distiller.ts` |
| 仓库经验钩子 | `projectos/services/harness/experience-compounding-hook.ts` |
| Worktree | `projectos/services/harness/worktree.ts` · `projectos/services/agent-tool-loop/sandbox/worktree-manager.ts` |
| 委派协调 | `projectos/services/agent-tool-loop/delegation/coordinator.ts`（`SubagentWorktreeCoordinator`） |
| 角色路由 | `projectos/services/harness/role-model-router.ts` |

### 2.2 建议新建路径（落地 PR，非本 PR）

```text
projectos/contracts/organization-v2.ts
projectos/services/organization-v2/
  index.ts
  store.ts
  charter-resolve.ts
  coordinator-service.ts
  steering-router.ts
  primitives-engine.ts
  clone-provisioner.ts
  budget-governor.ts
  next-gen-bridge.ts
  api-facade.ts
  ws-events.ts
projectos/services/project-os-local-api/organization-v2-routes.ts
```

---

## 3. Coordinator vs Worker

### 3.1 职责切割

| | Always-Available Coordinator | Background Worker |
|--|------------------------------|-------------------|
| 进程模型 | 前台会话；可与 Lead Bot / 人类线程绑定 | 隔离 worktree / sandbox / cloud agent |
| 延迟预算 | **p95 < 1s** 回 ACK / badge / 决策卡投影 | 无界（受预算与截止约束） |
| 可写状态 | Charter 提案、Blackboard、DecisionCard、SteeringEvent | 代码、制品、验证结果、回执 |
| 失败隔离 | 不得被 Worker OOM/挂起拖死 | 失败升级为 gate / decision，不阻塞输入框 |

### 3.2 请求路径（人类消息）

```text
Human message
  → OrgV2ApiFacade.appendCloneMessage / steer
  → CoordinatorService.handleHumanTurn  (<1s)
       1. persist chat turn (clean decision thread)
       2. SteeringRouter.classify(intent)
       3. apply class (inject / queue / fork / raise card)
       4. return SteeringAck + optional DecisionCard draft
  → Worker continues independently
```

**硬规则**：Worker 忙碌 **不得** 返回 429 式「输入禁用」。最多返回 `accepted: true` + badge。

### 3.3 Clone 供给（Provision）

`CloneProvisioner`：

1. 解析 Blueprint → `NextGenSpecialistRuntime.createInstance` 或复用 `specialistInstanceId`。  
2. 分配 worktree（复用 harness `worktree-manager` / `.projectos/agent-worktrees/`）。  
3. 写入 `MissionClone` + 初始 `clonePatch` rules。  
4. 启动 Worker runner（本地 loop 或 cloud agent 句柄）。  
5. 订阅工具日志 → WebSocket `clone.tool_log`（前端 Live Execution Strip）。

---

## 4. 四类 Live Steering Router

### 4.1 分类输入

```ts
export type SteerClassifyInput = {
  cloneId: CloneId;
  text: string;
  cloneStatus: MissionCloneStatus;
  resolvedCharter: ResolvedCharter;
  openDecisionCardIds: DecisionCardId[];
  /** Optional model assist — must degrade to heuristics if offline */
  modelHint?: {
    intent:
      | "correct_current_step"
      | "add_followup"
      | "parallelize"
      | "contradict_hard_constraint"
      | "unknown";
    confidence: number;
  };
};
```

### 4.2 分类规则（确定性优先）

| 条件 | Class |
|------|-------|
| 明确修正当前步骤 / 「现在改成…」「先别…」「立刻…」且不违反 `forbid_override` 硬约束 | `live_steer` |
| 「做完这个再…」「下一步…」「追加…」 | `append` |
| 「同时…」「另开一个…」「并行…」或触及不同 branch/track | `auto_fork` |
| 与 `forbid_override` / hard budget / 已打开 conflict 卡矛盾；或 modelHint.contradict + confidence≥阈值 | `conflict_gate` |
| 低置信 / 歧义 | `conflict_gate` **或** 向用户发 ask_more 决策卡（不得猜） |

阈值建议：`modelHint.confidence < 0.55` → 不自动 `live_steer`，改 `append` 或 `conflict_gate`。

### 4.3 各类协议

#### Live Steer（`⚡ 已热注入`）

1. 写 `SteeringEvent { class: "live_steer", badge: "hot_injected", priority: "urgent" }`。  
2. 调用该 Clone Worker 绑定的 `LiveSteeringQueue.enqueue({ text, priority: "urgent" })`。  
3. Worker 在当前 tool call 结束后 `drainForNextStep()`，把  
   `[URGENT mid-run steering id=…]` 注入下一模型步。  
4. ACK 前端 `<1s`。

#### Append（`⏭ 已排入下一步`）

1. 写 `SteeringEvent { class: "append", badge: "queued_next", priority: "normal" }`。  
2. `LiveSteeringQueue.enqueue({ priority: "normal" })` **或** Clone 本地 FIFO（若 Worker 未进入 tool loop）。  
3. ACK。

#### Auto-Fork（`🔀 已另开并行分身`）

1. 从当前 Clone 快照 charter + mission，应用意图中的 track/scope patch。  
2. `CloneProvisioner.fork(parentCloneId, patch)` → 新 `MissionClone`。  
3. 写 `SteeringEvent { class: "auto_fork", forkedCloneId, badge: "forked_parallel" }`。  
4. 可选：父 Clone 继续原任务；若用户意图是「改道」，再跟一条父级 `live_steer`「停止 X」。  
5. ACK + 返回新 cloneId 供相机聚光。

#### Conflict Gate

1. 写 `SteeringEvent { class: "conflict_gate" }`。  
2. 创建 `DecisionCard { variant: "conflict", severity: … }`。  
3. Clone → `awaiting_human`（若冲突阻断继续）。  
4. **不**注入 Worker，直到人类 `accept | reject | ask_more`。

### 4.4 与既有 `LiveSteeringQueue` 的边界

`LiveSteeringQueue`（`turn-checkpoint-steering.ts`）**只**解决进程内 FIFO + urgent 优先。  
Org Router **必须**做意图分类、审计、Fork、DecisionCard；禁止把四类语义压缩成只有 `normal|urgent`。

---

## 5. 五类企业原语执行引擎

`PrimitivesEngine` 方法契约：

### 5.1 Artifact Contract

```ts
validateAndDeliver(contractId: ContractId, artifactUri: string): Promise<{
  ok: boolean;
  failedChecks: string[];
}>;
```

- 按 `payloadSchemaId` + `acceptanceChecks` 跑。  
- 失败 → 生产者 Clone 收结构化错误；可选自动开 War Room。  
- 成功 → Blackboard 发 `artifact_ref`；消费者 Clone 收 `contract.delivered` 事件。

### 5.2 Verification Gate（干净上下文 + 2-strike）

```ts
runGate(gateId: GateId): Promise<VerificationGate>;
```

流程：

1. 按 `cleanContextSpec` 开 **新鲜** worktree / sandbox / clean thread（禁止带共享脏聊天）。  
2. 仅挂载 `pinnedInputUris`。  
3. 用 `verifierBlueprintId` 对应 Instance 跑客观验收（优先 `objectiveVerifierKinds`：compile / unit_test / diff_verifier）。  
4. pass → Clone 回 `running`/`succeeded` 路径。  
5. fail → `attemptCount++`；若 `< maxRetries`（默认 2）→ 允许修复后再跑；若达上限 → `circuit_open` + DecisionCard(`approval`/`conflict`) **升级人审**。

### 5.3 Shared Blackboard pub/sub

```ts
publish(entry: BlackboardEntry): Promise<void>;
subscribe(filter: { orgId; podId?; keyPrefix? }, cb): Unsubscribe;
```

- 持久化到 `.projectos/organization-v2/blackboard/`。  
- WebSocket 广播 `blackboard.upsert`。  
- TTL 到期由 Governor 扫描删除。

### 5.4 Executive Briefings & Decision Cards

Lead Bot（Pod `leadBotId`）周期或事件触发：

1. 聚合：活跃 Clone 状态、预算、开放闸门、顾问拐点（`ProactiveAdvisoryEngine.evaluateInflection`）。  
2. 映射为 `DecisionCard`（`advisory` 对齐顾问 severity；预算映射 `budget`；扩编映射 `org_expansion`）。  
3. 反噪声：沿用顾问引擎 `maxCardsPerInflection` 思维——Triage Strip **默认最多同时强调 3 张**高杠杆卡，其余进抽屉。

人的动作：

| Action | 后端 |
|--------|------|
| 采纳 `accept` | 应用提案（合并规则 / 继续执行 / 雇佣 Blueprint）；`recordAdvisoryDecision` 若源自顾问 |
| 驳回 `reject` | 标记 rejected；顾问 suppress；Worker 按策略暂停或改道 |
| 追问 `ask_more` | 保持 open；Coordinator 开追问线程；**不**当 accept |

### 5.5 Ephemeral War Room

```ts
createWarRoom(input): Promise<EphemeralWarRoom>;
summarizeAndArchive(warRoomId): Promise<EphemeralWarRoom>;
```

- 创建：有限参与者 + `autoArchiveAt`。  
- 进行中：允许短结构回合 + 可选 ArtifactContract。  
- 结束：Lead/Coordinator 写 summary artifact → Blackboard → `archived`；线程只读。

---

## 6. 预算、截止、隐私

### 6.1 BudgetDeadlineGovernor

| 触发 | 行为 |
|------|------|
| soft token/cost | DecisionCard `budget` severity=recommended；可继续 |
| hard token/cost | 暂停 Workers；Card severity=irreversible_high_risk；需人 accept 提额或 cancel |
| deadline approaching (e.g. <10%) | Triage 提示 |
| deadline passed | pause + Card；**不**静默删 Clone |

计量来源：Worker runner 的 token accounting；写入 `MissionClone.tokenUsage`。

### 6.2 隐私边界

对齐 Next-Gen `PrivacyContributionPolicy` / NG-D4：

- 默认 `allowCrossUserExport: false`。  
- 经验导出走既有闸：`ExperienceStore.exportShareablePack` + M2-B  
  `POST /api/next-gen-bot/experience/export`（需 `optInConfirmed`）。  
- Org 层不得另开「静默上传」旁路。  
- War Room / Blackboard / DecisionCard 正文默认仅本地；分享前必须脱敏。

### 6.3 经验与履历回流

Clone `succeeded` 且客观信号满足时：

1. `experience-distiller` / compounding hook → private `ExperienceUnit`。  
2. `VerifiedTrackRecordService.createSignedDeliveryReceipt` → 聚合履历。  
3. 更新 Blueprint `zones.credentials` 投影。  
4. **禁止**把未验收的 ClonePatch 规则自动写进 Blueprint Charter（需 promotion Decision Card）。

---

## 7. API 契约（Workbench ↔ Backend）

### 7.1 传输分层

| 通道 | 用途 |
|------|------|
| Electron IPC → `ProjectOSLocalApi` | 桌面主路径 CRUD / steer / decide（与现有 workforce API 同风格） |
| HTTP `127.0.0.1` | 可选；`organization-v2-routes.ts` + 既有 `next-gen-bot-routes.ts` |
| WebSocket（或 IPC push） | tool_log、blackboard、decision upsert、clone status |

> 现状注意（`origin/agent`）：M2-B HTTP **尚未**挂到桌面 IPC 类；`projectos/services/project-os-local-api.ts` 无 Next-Gen 方法。Org v2 落地时应 **优先** 给 LocalApi 增加 Org + Next-Gen 方法，HTTP 作旁路/测试。

### 7.2 REST / IPC 方法面（逻辑资源）

```ts
// Organization
getOrganization(): Promise<Organization>
updateOrganization(patch): Promise<Organization>

// Pods / Blueprints / Clones
listPods(): Promise<DepartmentPod[]>
upsertPod(pod): Promise<DepartmentPod>
listBlueprints(): Promise<NextGenBotBlueprint[]>
upsertBlueprint(bp): Promise<NextGenBotBlueprint>
listClones(filter?: { podId?; status? }): Promise<MissionClone[]>
createCloneFromPrompt(input: {
  blueprintId: BlueprintId;
  missionPrompt: string;
  podId: PodId;
  worktree?: Partial<WorktreeBinding>;
  ruleDiff?: CharterRule[];
}): Promise<{ clone: MissionClone; ruleDiffCardId?: DecisionCardId }>
forkClone(input: { parentCloneId: CloneId; missionPrompt: string; ruleDiff?: CharterRule[] }): Promise<MissionClone>

// Charter
resolveCharter(cloneId: CloneId): Promise<ResolvedCharter>
proposeRulePromotion(ruleId: RuleId, targetTier: CharterTier): Promise<DecisionCard>

// Steering / Chat
steerClone(input: { cloneId: CloneId; text: string }): Promise<{
  event: SteeringEvent;
  decisionCard?: DecisionCard;
  forkedClone?: MissionClone;
}>
appendCloneDecisionMessage(input: { cloneId: CloneId; role: "human" | "coordinator"; text: string }): Promise<void>

// Decisions
listDecisionCards(filter?: { status?: "open" }): Promise<DecisionCard[]>
resolveDecisionCard(input: {
  id: DecisionCardId;
  action: "accept" | "reject" | "ask_more";
  note?: string;
}): Promise<DecisionCard>

// Primitives
publishBlackboard(entry: Omit<BlackboardEntry, "id" | "createdAt" | "updatedAt">): Promise<BlackboardEntry>
deliverArtifact(contractId: ContractId, artifactUri: string): Promise<{ ok: boolean }>
runVerificationGate(gateId: GateId): Promise<VerificationGate>
createWarRoom(input): Promise<EphemeralWarRoom>
archiveWarRoom(warRoomId: WarRoomId): Promise<EphemeralWarRoom>
```

### 7.3 WebSocket / Push 事件

```ts
export type OrgV2PushEvent =
  | { type: "clone.status"; cloneId: CloneId; status: MissionCloneStatus }
  | { type: "clone.tool_log"; cloneId: CloneId; chunk: string; ts: IsoTimestamp }
  | { type: "steering.ack"; event: SteeringEvent }
  | { type: "decision.upsert"; card: DecisionCard }
  | { type: "blackboard.upsert"; entry: BlackboardEntry }
  | { type: "gate.status"; gate: VerificationGate }
  | { type: "war_room.status"; room: EphemeralWarRoom }
  | { type: "budget.warning"; cloneId: CloneId; level: "soft" | "hard" };
```

### 7.4 与 Next-Gen HTTP 的共存

保留并消费：

| Method | Path |
|--------|------|
| GET/POST | `/api/next-gen-bot/specialists` |
| POST | `/api/next-gen-bot/advisories/evaluate` |
| POST | `/api/next-gen-bot/advisories/decide` |
| GET | `/api/next-gen-bot/experience` |
| POST | `/api/next-gen-bot/experience/export` |
| GET | `/api/next-gen-bot/track-record` |
| POST | `/api/next-gen-bot/track-record/receipt` |

Org 的 `next-gen-bridge` 在桌面进程内应优先 `NextGenSpecialistRuntime`；仅在外部工具/测试时打 HTTP。注意 M2-B 与 M2-A 的已知分叉（全局 AdvisoryEngine vs per-instance）——**Org 权威路径以 M2-A runtime 为准**。

---

## 8. 并发与幂等

- `steerClone` 以 `SteeringEventId` 幂等键（客户端可预生成）。  
- `resolveDecisionCard` 对非 `open` 卡返回当前快照，不重复副作用。  
- Auto-Fork 生成的 cloneId 服务端权威；客户端临时 UI 用 optimistic 标记。  
- Blackboard 同 key 的写用 `updatedAt` last-write-wins；冲突审计进 journal。

---

## 9. 测试矩阵（Backend DoD 摘要）

| 套件 | 断言 |
|------|------|
| charter-resolve | 四级继承、forbid_override 冲突、promotion |
| steering-router | 四类分类金句 + 低置信不瞎注入 |
| gate-runner | clean context 无脏历史；2-strike → circuit_open |
| budget-governor | soft 警告 / hard 暂停 |
| next-gen-bridge | createInstance 强制 `allowCrossUserExport:false`；receipt 回流 |
| api-facade | steer <1s ACK（单测用 fake clock / queue） |
| privacy | export 无 opt-in → 拒绝 |

分阶段归属见 [`04-cleanup-and-roadmap.md`](./04-cleanup-and-roadmap.md)。
