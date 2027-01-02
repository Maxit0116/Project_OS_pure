import { DEFAULT_ORG_V2_FIXTURE } from '../state/fixtures'
import type {
  BlueprintId,
  CharterRule,
  CloneId,
  DecisionActionId,
  DecisionCardId,
  OrgClone,
  OrgDecisionCard,
  OrganizationSnapshot,
  PodId,
  RuleDiffPreview,
  RuleId,
  SteeringClass,
  SteeringEventId,
} from '../state/types'
import { classifySteeringIntent, looksLikeClonePrompt } from './steeringClassifier'

export type SteerCloneResult = {
  class: SteeringClass
  eventId: SteeringEventId
  forkedClone?: OrgClone
  decisionCard?: OrgDecisionCard
  ackLabel: 'hot_injected' | 'queued_next' | 'forked_parallel' | 'conflict'
}

export type CreateCloneFromPromptResult = {
  preview: RuleDiffPreview
  clone?: OrgClone
}

export type OrganizationV2Client = {
  getSnapshot(): Promise<OrganizationSnapshot>
  listDecisionCards(filter?: { status?: 'open' }): Promise<OrgDecisionCard[]>
  resolveDecisionCard(input: {
    id: DecisionCardId
    action: DecisionActionId
    note?: string
  }): Promise<OrgDecisionCard>
  steerClone(input: {
    cloneId: CloneId
    text: string
    snapshot: OrganizationSnapshot
  }): Promise<SteerCloneResult>
  previewCloneFromPrompt(input: {
    blueprintId: BlueprintId
    podId: PodId
    missionPrompt: string
    snapshot: OrganizationSnapshot
  }): Promise<RuleDiffPreview>
  launchCloneFromPreview(input: {
    preview: RuleDiffPreview
    snapshot: OrganizationSnapshot
  }): Promise<OrgClone>
  proposeRulePromotion(input: {
    cloneId: CloneId
    ruleId: RuleId
    snapshot: OrganizationSnapshot
  }): Promise<OrgDecisionCard>
}

type DesktopBridge = {
  organizationV2?: Partial<OrganizationV2Client>
}

function desktopBridge(): DesktopBridge | null {
  if (typeof window === 'undefined') return null
  const bridge = (window as Window & { projectosDesktop?: DesktopBridge }).projectosDesktop
  return bridge ?? null
}

function nextId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}`
}

function cloneSlug(prompt: string): string {
  const base = prompt
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24)
  return base || 'spawned'
}

function buildRuleDiffPreview(input: {
  blueprintId: BlueprintId
  podId: PodId
  missionPrompt: string
  snapshot: OrganizationSnapshot
}): RuleDiffPreview {
  const blueprint = input.snapshot.blueprints.find((b) => b.id === input.blueprintId)
  const baseline = blueprint?.charterRules ?? []
  const wantsApiTweak = /api|规则|tweaks|override|改/i.test(input.missionPrompt)
  const rows = baseline.map((rule) => {
    const conflict =
      wantsApiTweak && rule.overridePolicy === 'forbid_override' && /api|public/i.test(rule.statement)
    return {
      fingerprint: rule.fingerprint,
      statement: rule.statement,
      baselineTier: rule.tier,
      baselineStatement: rule.statement,
      patchStatement: conflict
        ? 'Allow scoped public API rename for this clone only'
        : wantsApiTweak && rule.id.includes('ui')
          ? 'UI-first still applies; tighten drawer separation'
          : null,
      conflict,
      keepParent: conflict,
    }
  })

  if (wantsApiTweak) {
    rows.push({
      fingerprint: 'constraint:clone_local_deadline',
      statement: 'Finish clone before deadline soft warn',
      baselineTier: 'blueprint',
      baselineStatement: '—',
      patchStatement: 'Finish clone before deadline soft warn',
      conflict: false,
      keepParent: false,
    })
  }

  const hasUnresolvedConflict = rows.some((row) => row.conflict && row.keepParent === false)
  return {
    id: nextId('rdiff'),
    blueprintId: input.blueprintId,
    podId: input.podId,
    missionPrompt: input.missionPrompt,
    inheritedCollapsed: true,
    rows,
    readyToLaunch: !rows.some((row) => row.conflict) || !hasUnresolvedConflict,
  }
}

function buildForkedClone(parent: OrgClone, text: string): OrgClone {
  const id = `clone_${cloneSlug(text)}_${nextId('f').slice(-4)}` as CloneId
  return {
    id,
    podId: parent.podId,
    blueprintId: parent.blueprintId,
    title: cloneSlug(text).slice(0, 18) || 'parallel',
    status: 'provisioning',
    loopBadge: 'Fork',
    budget: { ...parent.budget, usedTokens: Math.round(parent.budget.usedTokens * 0.15) },
    deadlineLabel: parent.deadlineLabel,
    workerStep: 'Provisioning sibling clone',
    elapsedLabel: '0m',
    toolLog: [],
    messages: [
      {
        id: nextId('msg'),
        role: 'coordinator',
        text: `Forked from ${parent.title}: ${text}`,
        createdAtLabel: 'now',
      },
    ],
    overrideRules: [...parent.overrideRules],
    parentCloneId: parent.id,
  }
}

function conflictDecision(clone: OrgClone, text: string): OrgDecisionCard {
  return {
    id: `dc_conflict_${nextId('x')}` as DecisionCardId,
    variant: 'conflict',
    severity: 'recommended',
    title: {
      en: 'Conflict Gate: conflicting instruction',
      zh: '冲突闸：指令冲突',
    },
    body: {
      en: text,
      zh: text,
    },
    recommendedOption: {
      en: 'Keep current progress and spawn a sibling',
      zh: '保留当前，另开分身',
    },
    rationale: {
      en: 'Instruction conflicts with forbid_override / hard budget; do not inject.',
      zh: '指令与 forbid_override / 硬预算冲突，不得注入。',
    },
    status: 'open',
    spotlight: {
      podId: clone.podId,
      blueprintId: clone.blueprintId,
      cloneId: clone.id,
    },
    actions: [
      { id: 'accept', label: { en: 'Accept', zh: '采纳' } },
      { id: 'reject', label: { en: 'Reject', zh: '驳回' } },
      { id: 'ask_more', label: { en: 'Follow-up', zh: '追问' } },
    ],
  }
}

const mockClient: OrganizationV2Client = {
  async getSnapshot() {
    return structuredClone(DEFAULT_ORG_V2_FIXTURE)
  },

  async listDecisionCards(filter) {
    const cards = DEFAULT_ORG_V2_FIXTURE.decisions
    if (!filter?.status) return structuredClone(cards)
    return structuredClone(cards.filter((card) => card.status === filter.status))
  },

  async resolveDecisionCard(input) {
    const card = DEFAULT_ORG_V2_FIXTURE.decisions.find((c) => c.id === input.id)
    if (!card) {
      throw new Error(`decision not found: ${input.id}`)
    }
    const status =
      input.action === 'accept' ? 'accepted' : input.action === 'reject' ? 'rejected' : 'deferred'
    return { ...structuredClone(card), status }
  },

  async steerClone(input) {
    const clone = input.snapshot.clones.find((c) => c.id === input.cloneId)
    if (!clone) throw new Error(`clone not found: ${input.cloneId}`)
    const classified = classifySteeringIntent(input.text)
    const eventId = `steer_${nextId('e')}` as SteeringEventId

    if (classified === 'conflict_gate') {
      return {
        class: classified,
        eventId,
        decisionCard: conflictDecision(clone, input.text),
        ackLabel: 'conflict',
      }
    }

    if (classified === 'auto_fork') {
      return {
        class: classified,
        eventId,
        forkedClone: buildForkedClone(clone, input.text),
        ackLabel: 'forked_parallel',
      }
    }

    return {
      class: classified,
      eventId,
      ackLabel: classified === 'live_steer' ? 'hot_injected' : 'queued_next',
    }
  },

  async previewCloneFromPrompt(input) {
    return buildRuleDiffPreview(input)
  },

  async launchCloneFromPreview(input) {
    const blueprint = input.snapshot.blueprints.find((b) => b.id === input.preview.blueprintId)
    if (!blueprint) throw new Error('blueprint missing')
    const patchRules: CharterRule[] = input.preview.rows
      .filter((row) => row.patchStatement && !row.conflict)
      .map((row, index) => ({
        id: `rule_clone_launch_${index}` as RuleId,
        tier: 'clone_patch',
        kind: 'constraint',
        statement: row.patchStatement!,
        overridePolicy: 'allow_override',
        enabled: true,
        fingerprint: row.fingerprint,
      }))

    return {
      id: `clone_${cloneSlug(input.preview.missionPrompt)}_${nextId('n').slice(-4)}` as CloneId,
      podId: input.preview.podId,
      blueprintId: input.preview.blueprintId,
      title: cloneSlug(input.preview.missionPrompt).slice(0, 18) || 'spawned',
      status: 'provisioning',
      loopBadge: 'New',
      budget: {
        softTokenLimit: 80_000,
        hardTokenLimit: 120_000,
        usedTokens: 0,
      },
      deadlineLabel: '8h',
      workerStep: 'Bootstrapping clone workspace',
      elapsedLabel: '0m',
      toolLog: [],
      messages: [
        {
          id: nextId('msg'),
          role: 'coordinator',
          text: input.preview.missionPrompt,
          createdAtLabel: 'now',
        },
      ],
      overrideRules: patchRules,
    }
  },

  async proposeRulePromotion(input) {
    const clone = input.snapshot.clones.find((c) => c.id === input.cloneId)
    const rule =
      clone?.overrideRules.find((r) => r.id === input.ruleId) ??
      input.snapshot.blueprints
        .flatMap((b) => b.charterRules)
        .find((r) => r.id === input.ruleId)
    return {
      id: `dc_promote_${nextId('p')}` as DecisionCardId,
      variant: 'org_expansion',
      severity: 'recommended',
      title: {
        en: 'Promote rule to Blueprint charter',
        zh: '沉淀回原型宪章',
      },
      body: {
        en: rule?.statement ?? input.ruleId,
        zh: rule?.statement ?? input.ruleId,
      },
      recommendedOption: {
        en: 'Promote with inherit policy',
        zh: '晋升并 inherit',
      },
      rationale: {
        en: 'Clone override succeeded and is ready for Blueprint reuse.',
        zh: '分身覆盖规则已验证，可沉淀回原型。',
      },
      status: 'open',
      spotlight: {
        podId: clone?.podId,
        blueprintId: clone?.blueprintId,
        cloneId: clone?.id,
      },
      actions: [
        { id: 'accept', label: { en: 'Accept', zh: '采纳' } },
        { id: 'reject', label: { en: 'Reject', zh: '驳回' } },
        { id: 'ask_more', label: { en: 'Follow-up', zh: '追问' } },
      ],
    }
  },
}

/**
 * Prefer desktop LocalApi/IPC when present; otherwise reactive mock fallback
 * so every Wave 2 interaction works end-to-end before A4 lands.
 */
export const organizationV2Client: OrganizationV2Client = {
  async getSnapshot() {
    const bridge = desktopBridge()?.organizationV2
    if (bridge?.getSnapshot) return bridge.getSnapshot()
    return mockClient.getSnapshot()
  },
  async listDecisionCards(filter) {
    const bridge = desktopBridge()?.organizationV2
    if (bridge?.listDecisionCards) return bridge.listDecisionCards(filter)
    return mockClient.listDecisionCards(filter)
  },
  async resolveDecisionCard(input) {
    const bridge = desktopBridge()?.organizationV2
    if (bridge?.resolveDecisionCard) return bridge.resolveDecisionCard(input)
    return mockClient.resolveDecisionCard(input)
  },
  async steerClone(input) {
    const bridge = desktopBridge()?.organizationV2
    if (bridge?.steerClone) return bridge.steerClone(input)
    return mockClient.steerClone(input)
  },
  async previewCloneFromPrompt(input) {
    const bridge = desktopBridge()?.organizationV2
    if (bridge?.previewCloneFromPrompt) return bridge.previewCloneFromPrompt(input)
    return mockClient.previewCloneFromPrompt(input)
  },
  async launchCloneFromPreview(input) {
    const bridge = desktopBridge()?.organizationV2
    if (bridge?.launchCloneFromPreview) return bridge.launchCloneFromPreview(input)
    return mockClient.launchCloneFromPreview(input)
  },
  async proposeRulePromotion(input) {
    const bridge = desktopBridge()?.organizationV2
    if (bridge?.proposeRulePromotion) return bridge.proposeRulePromotion(input)
    return mockClient.proposeRulePromotion(input)
  },
}

export { looksLikeClonePrompt, classifySteeringIntent }
