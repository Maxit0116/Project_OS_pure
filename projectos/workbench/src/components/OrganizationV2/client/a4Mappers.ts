/**
 * Map A4 domain contracts ↔ Organization v2 UI projections.
 * Domain authority: projectos/contracts/organization-v2.ts (origin/agent).
 */
import type {
  BlackboardEntry,
  CharterRule as DomainCharterRule,
  DecisionCard,
  MissionClone,
  NextGenBotBlueprint,
  Organization,
  DepartmentPod,
  SteeringAck,
  VerificationGate,
  EphemeralWarRoom,
  OrgV2PushEvent,
} from '../../../../../contracts/organization-v2'
import type {
  BlueprintId,
  CharterRule,
  CloneId,
  DecisionActionId,
  LocalizedText,
  OrgBlackboardBadge,
  OrgBlueprint,
  OrgBudgetAlert,
  OrgClone,
  OrgDecisionCard,
  OrgGateBadge,
  OrgPod,
  OrgWarRoomBadge,
  OrganizationSnapshot,
  PodId,
  RuleId,
  SteeringClass,
  SteeringEventId,
  ToolLogEntry,
} from '../state/types'

export type SteerCloneResult = {
  class: SteeringClass
  eventId: SteeringEventId
  forkedClone?: OrgClone
  decisionCard?: OrgDecisionCard
  ackLabel: 'hot_injected' | 'queued_next' | 'forked_parallel' | 'conflict'
}

function asLocalized(value: string | LocalizedText | undefined, fallback = '—'): LocalizedText {
  if (!value) return { en: fallback, zh: fallback }
  if (typeof value === 'string') return { en: value, zh: value }
  return value
}

function asId<T extends string>(value: string): T {
  return value as T
}

function fingerprintFor(rule: Pick<DomainCharterRule, 'kind' | 'statement'> | CharterRule): string {
  if ('fingerprint' in rule && typeof rule.fingerprint === 'string' && rule.fingerprint) {
    return rule.fingerprint
  }
  return `${rule.kind}:${rule.statement.toLowerCase().replace(/\s+/g, '_')}`
}

export function mapDomainCharterRule(rule: DomainCharterRule): CharterRule {
  return {
    id: asId<RuleId>(rule.id),
    tier: rule.tier,
    kind: rule.kind,
    statement: rule.statement,
    overridePolicy: rule.overridePolicy,
    enabled: rule.enabled,
    fingerprint: fingerprintFor(rule),
  }
}

export function mapUiCharterRuleToDomain(
  rule: CharterRule,
  scopeId: string,
  now = new Date().toISOString(),
): DomainCharterRule {
  return {
    schemaVersion: 1,
    id: rule.id,
    tier: rule.tier,
    scopeId: scopeId as DomainCharterRule['scopeId'],
    kind: rule.kind,
    statement: rule.statement,
    overridePolicy: rule.overridePolicy,
    enabled: rule.enabled,
    createdAt: now,
    updatedAt: now,
  }
}

export function mapDomainDecisionCard(card: DecisionCard): OrgDecisionCard {
  const actions = card.actions.map((action) => ({
    id: (action.id === 'follow_up' ? 'ask_more' : action.id) as DecisionActionId,
    label: action.label,
  }))
  const recommended =
    actions.find((a) => a.id === 'accept')?.label ??
    actions[0]?.label ??
    asLocalized(card.body.en.slice(0, 80))
  return {
    id: asId(card.id),
    variant: card.variant,
    severity: card.severity,
    title: card.title,
    body: card.body,
    recommendedOption: recommended,
    rationale: {
      en: card.sourceRefs?.join(' · ') || card.body.en,
      zh: card.sourceRefs?.join(' · ') || card.body.zh,
    },
    status: card.status,
    spotlight: {
      podId: card.spotlight.podId
        ? asId<PodId>(card.spotlight.podId)
        : card.podId
          ? asId<PodId>(card.podId)
          : undefined,
      blueprintId: card.spotlight.blueprintId
        ? asId<BlueprintId>(card.spotlight.blueprintId)
        : undefined,
      cloneId: card.spotlight.cloneId
        ? asId<CloneId>(card.spotlight.cloneId)
        : card.cloneId
          ? asId<CloneId>(card.cloneId)
          : undefined,
    },
    actions: actions.length
      ? actions
      : [
          { id: 'accept', label: { en: 'Accept', zh: '采纳' } },
          { id: 'reject', label: { en: 'Reject', zh: '驳回' } },
          { id: 'ask_more', label: { en: 'Follow-up', zh: '追问' } },
        ],
  }
}

function deadlineLabel(deadlineAt?: string): string | undefined {
  if (!deadlineAt) return undefined
  const ms = Date.parse(deadlineAt) - Date.now()
  if (!Number.isFinite(ms)) return undefined
  if (ms <= 0) return 'overdue'
  const hours = Math.round(ms / 3_600_000)
  if (hours < 48) return `${Math.max(1, hours)}h`
  return `${Math.round(hours / 24)}d`
}

export function mapDomainClone(
  clone: MissionClone,
  extras?: {
    toolLog?: ToolLogEntry[]
    messages?: OrgClone['messages']
    overrideRules?: CharterRule[]
    workerStep?: string
    elapsedLabel?: string
    loopBadge?: string
  },
): OrgClone {
  const used = clone.tokenUsage?.total ?? 0
  return {
    id: asId<CloneId>(clone.id),
    podId: asId<PodId>(clone.podId),
    blueprintId: asId<BlueprintId>(clone.blueprintId),
    title: clone.title,
    status: clone.status,
    loopBadge: extras?.loopBadge,
    budget: {
      softTokenLimit: clone.budgetPolicy.softTokenLimit,
      hardTokenLimit: clone.budgetPolicy.hardTokenLimit,
      usedTokens: used,
    },
    deadlineLabel: deadlineLabel(clone.deadlineAt),
    workerStep: extras?.workerStep ?? clone.missionPrompt.slice(0, 80),
    elapsedLabel: extras?.elapsedLabel ?? '—',
    toolLog: extras?.toolLog ?? [],
    messages: extras?.messages ?? [
      {
        id: `msg_${clone.id}_mission`,
        role: 'coordinator',
        text: clone.missionPrompt,
        createdAtLabel: 'live',
      },
    ],
    overrideRules: extras?.overrideRules ?? [],
    parentCloneId: clone.parentCloneId ? asId<CloneId>(clone.parentCloneId) : undefined,
  }
}

export function mapDomainPod(pod: DepartmentPod, cloneTokenUsage = 0): OrgPod {
  return {
    id: asId<PodId>(pod.id),
    name: pod.name,
    description: pod.description,
    leadBotId: asId<BlueprintId>(pod.leadBotId),
    memberBlueprintIds: pod.memberBlueprintIds.map((id) => asId<BlueprintId>(id)),
    activeCloneIds: pod.activeCloneIds.map((id) => asId<CloneId>(id)),
    budget: {
      softTokenLimit: pod.budgetPolicy.softTokenLimit,
      hardTokenLimit: pod.budgetPolicy.hardTokenLimit,
      usedTokens: cloneTokenUsage,
    },
    advisoryCount: 0,
    colorToken: pod.layout?.colorToken,
  }
}

export function mapDomainBlueprint(
  bp: NextGenBotBlueprint,
  podId: PodId,
  charterRules: CharterRule[] = [],
): OrgBlueprint {
  const identity = bp.zones.identity
  const credentials = bp.zones.credentials
  const capabilities = bp.zones.capabilities
  return {
    id: asId<BlueprintId>(bp.id),
    podId,
    displayName: identity.displayName,
    roleLabel: identity.roleLabel,
    domainKind: identity.domainKind,
    trustTier: credentials.trustTier ?? 'sandbox_only',
    verifiedCredentialLabel: credentials.trackRecordAgentId ?? 'Verified',
    verifiedRuns: 0,
    charterRuleCount: charterRules.length || bp.zones.charter.defaultRuleIds.length,
    recentExperienceDelta: 0,
    pendingAdvisorAlerts: 0,
    skillIds: capabilities.skillIds,
    privacyOptIn: false,
    passRate: 0,
    experienceCount: 0,
    oneSentencePrompt: asLocalized(bp.oneSentencePrompt),
    versionLabel: bp.specialistBlueprintVersion ?? 'v1',
    charterRules,
    playbookLoops: [],
    experienceLedger: [],
    historicalClones: [],
  }
}

export function mapSteeringAck(ack: SteeringAck): SteerCloneResult {
  const cls = ack.event.class as SteeringClass
  const badge = ack.event.badge
  const ackLabel =
    badge ??
    (cls === 'live_steer'
      ? 'hot_injected'
      : cls === 'append'
        ? 'queued_next'
        : cls === 'auto_fork'
          ? 'forked_parallel'
          : 'conflict')
  return {
    class: cls,
    eventId: asId<SteeringEventId>(ack.event.id),
    forkedClone: ack.forkedClone ? mapDomainClone(ack.forkedClone) : undefined,
    decisionCard: ack.decisionCard ? mapDomainDecisionCard(ack.decisionCard) : undefined,
    ackLabel: ackLabel === 'conflict' ? 'conflict' : ackLabel,
  }
}

export function mapGate(gate: VerificationGate): OrgGateBadge {
  return {
    id: gate.id,
    cloneId: asId<CloneId>(gate.cloneId),
    status: gate.status,
    attemptCount: gate.attemptCount,
    maxRetries: gate.maxRetries,
    lastErrorSummary: gate.lastErrorSummary,
  }
}

export function mapBlackboard(entry: BlackboardEntry): OrgBlackboardBadge {
  return {
    id: entry.id,
    key: entry.key,
    contentType: entry.contentType,
    podId: entry.podId ? asId<PodId>(entry.podId) : undefined,
    authorCloneId: entry.authorCloneId ? asId<CloneId>(entry.authorCloneId) : undefined,
    updatedAtLabel: entry.updatedAt.slice(11, 16) || entry.updatedAt,
  }
}

export function mapWarRoom(room: EphemeralWarRoom): OrgWarRoomBadge {
  return {
    id: room.id,
    podId: asId<PodId>(room.podId),
    title: room.title,
    status: room.status,
    participantCloneIds: room.participantCloneIds.map((id) => asId<CloneId>(id)),
  }
}

export function mapBudgetEvent(
  event: Extract<OrgV2PushEvent, { type: 'budget.warning' | 'budget.alert' }>,
): OrgBudgetAlert {
  return {
    cloneId: asId<CloneId>(event.cloneId),
    level: event.level,
    kind: event.type === 'budget.alert' ? 'alert' : 'warning',
    tokenUsage: event.tokenUsage,
    softTokenLimit: event.softTokenLimit,
    hardTokenLimit: event.hardTokenLimit,
  }
}

export function assembleSnapshotFromDomain(input: {
  organization: Organization
  pods: DepartmentPod[]
  blueprints: NextGenBotBlueprint[]
  clones: MissionClone[]
  decisions: DecisionCard[]
  briefing?: {
    summary: LocalizedText
    cards?: DecisionCard[]
    activeCloneCount?: number
    openDecisionCount?: number
  }
  orgRules?: CharterRule[]
  podRules?: Record<PodId, CharterRule[]>
  cloneExtras?: Record<
    string,
    {
      toolLog?: ToolLogEntry[]
      messages?: OrgClone['messages']
      overrideRules?: CharterRule[]
      workerStep?: string
      elapsedLabel?: string
      loopBadge?: string
    }
  >
  gates?: OrgGateBadge[]
  blackboard?: OrgBlackboardBadge[]
  warRooms?: OrgWarRoomBadge[]
  budgetAlerts?: OrgBudgetAlert[]
}): OrganizationSnapshot {
  const podByBlueprint = new Map<string, PodId>()
  for (const pod of input.pods) {
    for (const bpId of pod.memberBlueprintIds) {
      podByBlueprint.set(bpId, asId<PodId>(pod.id))
    }
  }

  const mappedClones = input.clones.map((clone) =>
    mapDomainClone(clone, input.cloneExtras?.[clone.id]),
  )
  const usageByPod = new Map<PodId, number>()
  for (const clone of mappedClones) {
    usageByPod.set(clone.podId, (usageByPod.get(clone.podId) ?? 0) + clone.budget.usedTokens)
  }

  const decisions = (input.briefing?.cards?.length ? input.briefing.cards : input.decisions).map(
    mapDomainDecisionCard,
  )

  const leadBot =
    input.blueprints.find((bp) => bp.id === input.pods[0]?.leadBotId) ?? input.blueprints[0]

  return {
    id: asId(input.organization.id),
    name: input.organization.name,
    defaultView: input.organization.defaultView,
    pods: input.pods.map((pod) => mapDomainPod(pod, usageByPod.get(asId<PodId>(pod.id)) ?? 0)),
    blueprints: input.blueprints.map((bp) =>
      mapDomainBlueprint(
        bp,
        podByBlueprint.get(bp.id) ??
          (input.pods[0] ? asId<PodId>(input.pods[0].id) : asId<PodId>('pod_unknown')),
        input.orgRules?.filter((r) => r.tier === 'blueprint') ?? [],
      ),
    ),
    clones: mappedClones,
    decisions,
    executiveBriefing: {
      summary: input.briefing?.summary ?? {
        en: `${input.briefing?.openDecisionCount ?? decisions.filter((d) => d.status === 'open').length} open decisions`,
        zh: `${input.briefing?.openDecisionCount ?? decisions.filter((d) => d.status === 'open').length} 张待决卡`,
      },
      leadBotName: leadBot?.zones.identity.displayName ?? { en: 'Lead Bot', zh: '主导 Bot' },
    },
    orgRules: input.orgRules ?? [],
    podRules: input.podRules ?? {},
    gates: input.gates ?? [],
    blackboard: input.blackboard ?? [],
    warRooms: input.warRooms ?? [],
    budgetAlerts: input.budgetAlerts ?? [],
  }
}
