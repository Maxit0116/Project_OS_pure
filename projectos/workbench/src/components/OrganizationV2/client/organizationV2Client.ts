import type {
  DecisionCard,
  MissionClone,
  OrgV2PushEvent,
  SteeringAck,
} from '../../../../../contracts/organization-v2'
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
  SteeringEventId,
} from '../state/types'
import { ORG_V2_HTTP_ROUTES, ORG_V2_IPC_METHODS, ORG_V2_PUSH_EVENT_TYPES } from './a4Contract'
import {
  assembleSnapshotFromDomain,
  mapDomainCharterRule,
  mapDomainClone,
  mapDomainDecisionCard,
  mapSteeringAck,
  mapUiCharterRuleToDomain,
  type SteerCloneResult,
} from './a4Mappers'
import { classifySteeringIntent, looksLikeClonePrompt } from './steeringClassifier'

export type { SteerCloneResult }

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
  /** Subscribe to A4 push events when IPC/HTTP live backend is present. */
  subscribeEvents(
    listener: (event: OrgV2PushEvent) => void,
  ): { dispose(): void }
}

type ClientConfig = {
  projectId: string
  httpBase: string
}

let clientConfig: ClientConfig = {
  projectId: 'default',
  httpBase: '',
}

export function configureOrganizationV2Client(patch: Partial<ClientConfig>): void {
  clientConfig = { ...clientConfig, ...patch }
}

export function getOrganizationV2ClientConfig(): ClientConfig {
  return { ...clientConfig }
}

function desktopInvoke(): ((method: string, ...args: unknown[]) => Promise<unknown>) | null {
  if (typeof window === 'undefined') return null
  const bridge = window.projectOS
  if (!bridge?.invoke) return null
  return bridge.invoke.bind(bridge)
}

function hasDesktopOrgEvents(): boolean {
  if (typeof window === 'undefined') return false
  const bridge = window.projectOS as
    | (NonNullable<Window['projectOS']> & {
        onOrganizationV2Event?: (
          listener: (projectId: string, event: OrgV2PushEvent) => void,
        ) => { dispose(): void }
        organizationV2EventsSubscribe?: (projectId: string) => Promise<void>
        organizationV2EventsUnsubscribe?: (projectId: string) => Promise<void>
      })
    | undefined
  return Boolean(bridge?.onOrganizationV2Event && bridge.organizationV2EventsSubscribe)
}

async function tryIpc<T>(method: string, ...args: unknown[]): Promise<T | null> {
  const invoke = desktopInvoke()
  if (!invoke) return null
  try {
    return (await invoke(method, ...args)) as T
  } catch {
    return null
  }
}

function httpUrl(path: string, query?: Record<string, string | undefined>): string {
  const base = clientConfig.httpBase.replace(/\/$/, '')
  const url = new URL(path, base || (typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1'))
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) url.searchParams.set(key, value)
    }
  }
  return url.toString()
}

async function tryHttp<T>(
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
  query?: Record<string, string | undefined>,
): Promise<T | null> {
  if (typeof fetch !== 'function') return null
  // Only attempt HTTP when explicitly configured or same-origin /api is likely available.
  const allow =
    Boolean(clientConfig.httpBase) ||
    (typeof window !== 'undefined' && Boolean((window as Window & { __ORG_V2_HTTP__?: boolean }).__ORG_V2_HTTP__))
  if (!allow) return null
  try {
    const response = await fetch(httpUrl(path, query), {
      method,
      headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
    if (!response.ok) return null
    return (await response.json()) as T
  } catch {
    return null
  }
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

  subscribeEvents() {
    return { dispose() {} }
  },
}

async function liveGetSnapshot(): Promise<OrganizationSnapshot | null> {
  const projectId = clientConfig.projectId

  const organization =
    (await tryIpc<import('../../../../../contracts/organization-v2').Organization>(
      ORG_V2_IPC_METHODS.getOrganizationV2,
      projectId,
    )) ??
    (await tryHttp<{ organization: import('../../../../../contracts/organization-v2').Organization }>(
      'GET',
      ORG_V2_HTTP_ROUTES.organization,
    ).then((r) => r?.organization ?? null))

  if (!organization) return null

  const [pods, blueprints, clones, decisions, briefing] = await Promise.all([
    tryIpc<import('../../../../../contracts/organization-v2').DepartmentPod[]>(
      ORG_V2_IPC_METHODS.listOrganizationV2Pods,
      projectId,
    ).then(async (ipc) => {
      if (ipc) return ipc
      const http = await tryHttp<{ pods: import('../../../../../contracts/organization-v2').DepartmentPod[] }>(
        'GET',
        ORG_V2_HTTP_ROUTES.pods,
      )
      return http?.pods ?? []
    }),
    tryIpc<import('../../../../../contracts/organization-v2').NextGenBotBlueprint[]>(
      ORG_V2_IPC_METHODS.listOrganizationV2Blueprints,
      projectId,
    ).then(async (ipc) => {
      if (ipc) return ipc
      const http = await tryHttp<{
        blueprints: import('../../../../../contracts/organization-v2').NextGenBotBlueprint[]
      }>('GET', ORG_V2_HTTP_ROUTES.blueprints)
      return http?.blueprints ?? []
    }),
    tryIpc<MissionClone[]>(ORG_V2_IPC_METHODS.listOrganizationV2Clones, { projectId }).then(
      async (ipc) => {
        if (ipc) return ipc
        const http = await tryHttp<{ clones: MissionClone[] }>('GET', ORG_V2_HTTP_ROUTES.clones)
        return http?.clones ?? []
      },
    ),
    tryIpc<DecisionCard[]>(ORG_V2_IPC_METHODS.listOrganizationV2DecisionCards, {
      projectId,
      status: 'open',
    }).then(async (ipc) => {
      if (ipc) return ipc
      const http = await tryHttp<{ decisions: DecisionCard[] }>(
        'GET',
        ORG_V2_HTTP_ROUTES.decisions,
        undefined,
        { status: 'open' },
      )
      return http?.decisions ?? []
    }),
    tryIpc<{
      summary: { en: string; zh: string }
      cards: DecisionCard[]
      activeCloneCount: number
      openDecisionCount: number
    }>(ORG_V2_IPC_METHODS.getOrganizationV2ExecutiveBriefing, { projectId }).then(async (ipc) => {
      if (ipc) return ipc
      const http = await tryHttp<{
        briefing: {
          summary: { en: string; zh: string }
          cards: DecisionCard[]
          activeCloneCount: number
          openDecisionCount: number
        }
      }>('GET', ORG_V2_HTTP_ROUTES.briefing)
      return http?.briefing ?? null
    }),
  ])

  return assembleSnapshotFromDomain({
    organization,
    pods,
    blueprints,
    clones,
    decisions,
    briefing: briefing ?? undefined,
  })
}

/**
 * Prefer desktop LocalApi/IPC (A4 method names) → HTTP `/api/organization-v2/*`
 * → reactive mock fallback for standalone preview & Vitest.
 */
export const organizationV2Client: OrganizationV2Client = {
  async getSnapshot() {
    return (await liveGetSnapshot()) ?? mockClient.getSnapshot()
  },

  async listDecisionCards(filter) {
    const projectId = clientConfig.projectId
    const ipc = await tryIpc<DecisionCard[]>(ORG_V2_IPC_METHODS.listOrganizationV2DecisionCards, {
      projectId,
      status: filter?.status,
    })
    if (ipc) return ipc.map(mapDomainDecisionCard)
    const http = await tryHttp<{ decisions: DecisionCard[] }>(
      'GET',
      ORG_V2_HTTP_ROUTES.decisions,
      undefined,
      filter?.status ? { status: filter.status } : undefined,
    )
    if (http?.decisions) return http.decisions.map(mapDomainDecisionCard)
    return mockClient.listDecisionCards(filter)
  },

  async resolveDecisionCard(input) {
    const projectId = clientConfig.projectId
    const ipc = await tryIpc<DecisionCard>(ORG_V2_IPC_METHODS.resolveOrganizationV2DecisionCard, {
      projectId,
      id: input.id,
      action: input.action,
      note: input.note,
    })
    if (ipc) return mapDomainDecisionCard(ipc)
    const http = await tryHttp<{ decision: DecisionCard }>(
      'POST',
      ORG_V2_HTTP_ROUTES.decisionsResolve,
      {
        id: input.id,
        action: input.action,
        note: input.note,
      },
    )
    if (http?.decision) return mapDomainDecisionCard(http.decision)
    return mockClient.resolveDecisionCard(input)
  },

  async steerClone(input) {
    const projectId = clientConfig.projectId
    const ipc = await tryIpc<SteeringAck>(ORG_V2_IPC_METHODS.steerOrganizationV2Clone, {
      projectId,
      cloneId: input.cloneId,
      text: input.text,
    })
    if (ipc) return mapSteeringAck(ipc)

    const http = await tryHttp<SteeringAck>('POST', ORG_V2_HTTP_ROUTES.steer, {
      cloneId: input.cloneId,
      text: input.text,
    })
    if (http?.accepted && http.event) return mapSteeringAck(http)

    return mockClient.steerClone(input)
  },

  async previewCloneFromPrompt(input) {
    // Rule Diff preview is a graph-track UX composition; still works offline.
    // When live, charter resolve informs baseline statements for the focused clone.
    const relatedCloneId = input.snapshot.clones.find((c) => c.blueprintId === input.blueprintId)?.id
    if (relatedCloneId) {
      const projectId = clientConfig.projectId
      const resolved =
        (await tryIpc<import('../../../../../contracts/organization-v2').ResolvedCharter>(
          ORG_V2_IPC_METHODS.resolveOrganizationV2Charter,
          projectId,
          relatedCloneId,
        )) ??
        (
          await tryHttp<{
            resolved: import('../../../../../contracts/organization-v2').ResolvedCharter
          }>('POST', ORG_V2_HTTP_ROUTES.charterResolve, { cloneId: relatedCloneId })
        )?.resolved

      if (resolved?.rules?.length) {
        const snapshot: OrganizationSnapshot = {
          ...input.snapshot,
          blueprints: input.snapshot.blueprints.map((bp) =>
            bp.id === input.blueprintId
              ? { ...bp, charterRules: resolved.rules.map(mapDomainCharterRule) }
              : bp,
          ),
        }
        return buildRuleDiffPreview({ ...input, snapshot })
      }
    }
    return mockClient.previewCloneFromPrompt(input)
  },

  async launchCloneFromPreview(input) {
    const projectId = clientConfig.projectId
    const now = new Date().toISOString()
    const ruleDiff = input.preview.rows
      .filter((row) => row.patchStatement && !row.conflict && !row.keepParent)
      .map((row, index) =>
        mapUiCharterRuleToDomain(
          {
            id: `rule_clone_launch_${index}` as RuleId,
            tier: 'clone_patch',
            kind: 'constraint',
            statement: row.patchStatement!,
            overridePolicy: 'allow_override',
            enabled: true,
            fingerprint: row.fingerprint,
          },
          `clone_pending`,
          now,
        ),
      )

    const request = {
      projectId,
      blueprintId: input.preview.blueprintId,
      missionPrompt: input.preview.missionPrompt,
      podId: input.preview.podId,
      ruleDiff: ruleDiff.length ? ruleDiff : undefined,
    }

    const ipc = await tryIpc<{ clone: MissionClone; ruleDiffCardId?: string }>(
      ORG_V2_IPC_METHODS.createOrganizationV2Clone,
      request,
    )
    if (ipc?.clone) {
      return mapDomainClone(ipc.clone, {
        overrideRules: input.preview.rows
          .filter((row) => row.patchStatement && !row.conflict)
          .map((row, index) => ({
            id: `rule_clone_launch_${index}` as RuleId,
            tier: 'clone_patch' as const,
            kind: 'constraint' as const,
            statement: row.patchStatement!,
            overridePolicy: 'allow_override' as const,
            enabled: true,
            fingerprint: row.fingerprint,
          })),
        workerStep: 'Bootstrapping clone workspace',
        elapsedLabel: '0m',
        loopBadge: 'New',
      })
    }

    const http = await tryHttp<{ clone: MissionClone }>('POST', ORG_V2_HTTP_ROUTES.clonesCreate, {
      blueprintId: input.preview.blueprintId,
      missionPrompt: input.preview.missionPrompt,
      podId: input.preview.podId,
      ruleDiff: ruleDiff.length ? ruleDiff : undefined,
    })
    if (http?.clone) {
      return mapDomainClone(http.clone, {
        workerStep: 'Bootstrapping clone workspace',
        elapsedLabel: '0m',
        loopBadge: 'New',
      })
    }

    return mockClient.launchCloneFromPreview(input)
  },

  async proposeRulePromotion(input) {
    // Promote is HTTP-primary on A4 (`/charter/promote`); IPC may be absent.
    const http = await tryHttp<{ decision: DecisionCard }>('POST', ORG_V2_HTTP_ROUTES.charterPromote, {
      ruleId: input.ruleId,
      cloneId: input.cloneId,
      targetTier: 'blueprint',
    })
    if (http?.decision) return mapDomainDecisionCard(http.decision)
    return mockClient.proposeRulePromotion(input)
  },

  subscribeEvents(listener) {
    if (hasDesktopOrgEvents()) {
      const bridge = window.projectOS as NonNullable<Window['projectOS']> & {
        onOrganizationV2Event: (
          cb: (projectId: string, event: OrgV2PushEvent) => void,
        ) => { dispose(): void }
        organizationV2EventsSubscribe: (projectId: string) => Promise<void>
        organizationV2EventsUnsubscribe: (projectId: string) => Promise<void>
      }
      const projectId = clientConfig.projectId
      const disposable = bridge.onOrganizationV2Event((eventProjectId, event) => {
        if (eventProjectId === projectId) listener(event)
      })
      void bridge.organizationV2EventsSubscribe(projectId)
      return {
        dispose() {
          disposable.dispose()
          void bridge.organizationV2EventsUnsubscribe(projectId)
        },
      }
    }

    // Soft HTTP poll of recent events when explicitly enabled.
    if (clientConfig.httpBase || (typeof window !== 'undefined' && (window as Window & { __ORG_V2_HTTP__?: boolean }).__ORG_V2_HTTP__)) {
      let stopped = false
      let seen = new Set<string>()
      const tick = async () => {
        if (stopped) return
        const recent = await tryHttp<{ events: OrgV2PushEvent[] }>('GET', ORG_V2_HTTP_ROUTES.eventsRecent, undefined, {
          limit: '20',
        })
        for (const event of recent?.events ?? []) {
          const key = `${event.type}:${'ts' in event ? event.ts : ''}:${JSON.stringify(event).slice(0, 80)}`
          if (seen.has(key)) continue
          seen.add(key)
          listener(event)
        }
        if (seen.size > 200) seen = new Set([...seen].slice(-100))
      }
      const id = setInterval(() => void tick(), 2500)
      void tick()
      return {
        dispose() {
          stopped = true
          clearInterval(id)
        },
      }
    }

    return mockClient.subscribeEvents(listener)
  },
}

export { looksLikeClonePrompt, classifySteeringIntent, ORG_V2_PUSH_EVENT_TYPES, ORG_V2_HTTP_ROUTES, ORG_V2_IPC_METHODS }
