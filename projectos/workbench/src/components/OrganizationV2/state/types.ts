/** Organization v2 frontend projections — docs/organization-v2 domain model. */

export type LocalizedText = { en: string; zh: string }

export type OrgId = `org_${string}`
export type PodId = `pod_${string}`
export type BlueprintId = `nbp_${string}`
export type CloneId = `clone_${string}`
export type RuleId = `rule_${string}`
export type PlaybookLoopId = `ploop_${string}`
export type DecisionCardId = `dc_${string}`
export type SteeringEventId = `steer_${string}`

export type OrgViewMode = 'command_map' | 'roster_credentials'
export type ZoomLevel = 'L1' | 'L2'

export type MissionCloneStatus =
  | 'draft'
  | 'provisioning'
  | 'running'
  | 'awaiting_human'
  | 'verifying'
  | 'paused'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'archived'

export type TrustTier =
  | 'sandbox_only'
  | 'single_tenant'
  | 'emerging'
  | 'established'
  | 'high_confidence'

export type BudgetHealth = {
  softTokenLimit: number
  hardTokenLimit: number
  usedTokens: number
}

export type CharterTier = 'org' | 'pod' | 'blueprint' | 'clone_patch'
export type OverridePolicy = 'allow_override' | 'inherit' | 'forbid_override'
export type CharterRuleKind =
  | 'constraint'
  | 'protocol'
  | 'budget'
  | 'privacy'
  | 'verification'
  | 'communication'

export type CharterRule = {
  id: RuleId
  tier: CharterTier
  kind: CharterRuleKind
  statement: string
  overridePolicy: OverridePolicy
  enabled: boolean
  fingerprint: string
}

export type PlaybookLoop = {
  id: PlaybookLoopId
  name: LocalizedText
  stepCount: number
}

export type ExperienceLedgerEntry = {
  id: string
  label: LocalizedText
  delta: number
  atLabel: string
}

export type HistoricalCloneSummary = {
  id: CloneId
  title: string
  outcome: 'succeeded' | 'failed' | 'cancelled' | 'archived'
  closedAtLabel: string
}

export type OrgPod = {
  id: PodId
  name: LocalizedText
  description?: LocalizedText
  leadBotId: BlueprintId
  memberBlueprintIds: BlueprintId[]
  activeCloneIds: CloneId[]
  budget: BudgetHealth
  advisoryCount: number
  colorToken?: string
}

export type OrgBlueprint = {
  id: BlueprintId
  podId: PodId
  displayName: LocalizedText
  roleLabel: LocalizedText
  domainKind: string
  trustTier: TrustTier
  /** e.g. Pass@1 */
  verifiedCredentialLabel: string
  verifiedRuns: number
  charterRuleCount: number
  recentExperienceDelta: number
  pendingAdvisorAlerts: number
  skillIds: string[]
  privacyOptIn: boolean
  passRate: number
  experienceCount: number
  oneSentencePrompt: LocalizedText
  versionLabel: string
  charterRules: CharterRule[]
  playbookLoops: PlaybookLoop[]
  experienceLedger: ExperienceLedgerEntry[]
  historicalClones: HistoricalCloneSummary[]
}

export type ToolLogEntry = {
  id: string
  tsLabel: string
  tool: string
  summary: string
}

export type SteeringClass = 'live_steer' | 'append' | 'auto_fork' | 'conflict_gate'

export type DecisionChatMessage = {
  id: string
  role: 'human' | 'coordinator' | 'system'
  text: string
  createdAtLabel: string
  steeringClass?: SteeringClass
  forkedCloneId?: CloneId
  conflictCardId?: DecisionCardId
  optimistic?: boolean
}

export type OrgClone = {
  id: CloneId
  podId: PodId
  blueprintId: BlueprintId
  title: string
  status: MissionCloneStatus
  /** Short badge like "Loop" / countdown */
  loopBadge?: string
  budget: BudgetHealth
  deadlineLabel?: string
  workerStep: string
  elapsedLabel: string
  toolLog: ToolLogEntry[]
  messages: DecisionChatMessage[]
  /** Clone-level charter overrides vs blueprint baseline */
  overrideRules: CharterRule[]
  parentCloneId?: CloneId
}

export type DecisionCardVariant =
  | 'advisory'
  | 'approval'
  | 'conflict'
  | 'budget'
  | 'org_expansion'

export type DecisionSeverity = 'irreversible_high_risk' | 'recommended' | 'nice_to_have'

export type DecisionActionId = 'accept' | 'reject' | 'ask_more'

export type OrgDecisionCard = {
  id: DecisionCardId
  variant: DecisionCardVariant
  severity: DecisionSeverity
  title: LocalizedText
  body: LocalizedText
  recommendedOption: LocalizedText
  rationale: LocalizedText
  status: 'open' | 'accepted' | 'rejected' | 'deferred' | 'expired'
  spotlight: {
    podId?: PodId
    blueprintId?: BlueprintId
    cloneId?: CloneId
  }
  actions: Array<{ id: DecisionActionId; label: LocalizedText }>
}

export type ExecutiveBriefing = {
  summary: LocalizedText
  leadBotName: LocalizedText
}

export type RuleDiffRow = {
  fingerprint: string
  statement: string
  baselineTier: CharterTier
  baselineStatement: string
  patchStatement: string | null
  conflict: boolean
  keepParent: boolean
}

export type RuleDiffPreview = {
  id: string
  blueprintId: BlueprintId
  podId: PodId
  missionPrompt: string
  inheritedCollapsed: boolean
  rows: RuleDiffRow[]
  readyToLaunch: boolean
}

export type SpotlightTarget = {
  podId?: PodId
  blueprintId?: BlueprintId
  cloneId?: CloneId
  neighborBlueprintIds: BlueprintId[]
  neighborCloneIds: CloneId[]
}

export type GateStatus =
  | 'pending'
  | 'running'
  | 'passed'
  | 'failed'
  | 'circuit_open'

export type OrgGateBadge = {
  id: string
  cloneId: CloneId
  status: GateStatus
  attemptCount: number
  maxRetries: number
  lastErrorSummary?: string
}

export type OrgBlackboardBadge = {
  id: string
  key: string
  contentType: 'status' | 'metric' | 'artifact_ref' | 'risk' | 'note'
  podId?: PodId
  authorCloneId?: CloneId
  updatedAtLabel: string
}

export type OrgWarRoomBadge = {
  id: string
  podId: PodId
  title: string
  status: 'open' | 'summarizing' | 'archived'
  participantCloneIds: CloneId[]
}

export type OrgBudgetAlert = {
  cloneId: CloneId
  level: 'soft' | 'hard'
  kind: 'warning' | 'alert'
  tokenUsage?: number
  softTokenLimit?: number
  hardTokenLimit?: number
}

export type OrganizationSnapshot = {
  id: OrgId
  name: LocalizedText
  defaultView: OrgViewMode
  pods: OrgPod[]
  blueprints: OrgBlueprint[]
  clones: OrgClone[]
  decisions: OrgDecisionCard[]
  executiveBriefing: ExecutiveBriefing
  /** Org + Pod rules for charter inheritance viewer */
  orgRules: CharterRule[]
  podRules: Record<PodId, CharterRule[]>
  /** Enterprise primitives projected for Triage / Workspace / Canvas badges */
  gates: OrgGateBadge[]
  blackboard: OrgBlackboardBadge[]
  warRooms: OrgWarRoomBadge[]
  budgetAlerts: OrgBudgetAlert[]
}

/** Hard viewport budget for semantic nodes (pods + blueprints + clone pills). */
export const ORG_V2_SEMANTIC_NODE_CAP = 40
