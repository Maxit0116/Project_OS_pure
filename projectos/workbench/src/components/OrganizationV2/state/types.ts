/** Wave 1 frontend projections — align with docs/organization-v2 domain model. */

export type LocalizedText = { en: string; zh: string }

export type OrgId = `org_${string}`
export type PodId = `pod_${string}`
export type BlueprintId = `nbp_${string}`
export type CloneId = `clone_${string}`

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
}

export type OrganizationSnapshot = {
  id: OrgId
  name: LocalizedText
  defaultView: OrgViewMode
  pods: OrgPod[]
  blueprints: OrgBlueprint[]
  clones: OrgClone[]
}

/** Hard viewport budget for semantic nodes (pods + blueprints + clone pills). */
export const ORG_V2_SEMANTIC_NODE_CAP = 40
