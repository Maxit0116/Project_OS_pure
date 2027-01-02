import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  ORG_V2_HTTP_ROUTES,
  ORG_V2_IPC_METHODS,
  ORG_V2_PUSH_EVENT_TYPES,
  organizationV2Client,
} from './client/organizationV2Client'
import { mapDomainDecisionCard, mapSteeringAck } from './client/a4Mappers'
import CleanCloneWorkspace from './Drawer/CleanCloneWorkspace'
import OrganizationV2Canvas from './OrganizationV2Canvas'
import EnterprisePrimitivesStrip from './Triage/EnterprisePrimitivesStrip'
import { DEFAULT_ORG_V2_FIXTURE } from './state/fixtures'
import { useOrganizationV2Store } from './state/organizationV2Store'
import { ORG_V2_SEMANTIC_NODE_CAP } from './state/types'
import { selectVisibleSemanticBudget } from './state/organizationV2Store'

describe('Organization v2 Wave 3 final audit', () => {
  beforeEach(() => {
    useOrganizationV2Store.getState().resetToFixtures()
    useOrganizationV2Store.getState().stopEventSubscription()
  })

  it('A4 contract surface: HTTP routes, IPC methods, and push event names stay aligned', () => {
    expect(ORG_V2_HTTP_ROUTES.organization).toBe('/api/organization-v2/organization')
    expect(ORG_V2_HTTP_ROUTES.clonesCreate).toBe('/api/organization-v2/clones/create')
    expect(ORG_V2_HTTP_ROUTES.steer).toBe('/api/organization-v2/steer')
    expect(ORG_V2_HTTP_ROUTES.charterPromote).toBe('/api/organization-v2/charter/promote')
    expect(ORG_V2_HTTP_ROUTES.briefing).toBe('/api/organization-v2/briefing')
    expect(ORG_V2_HTTP_ROUTES.eventsRecent).toBe('/api/organization-v2/events/recent')

    expect(ORG_V2_IPC_METHODS.getOrganizationV2).toBe('getOrganizationV2')
    expect(ORG_V2_IPC_METHODS.steerOrganizationV2Clone).toBe('steerOrganizationV2Clone')
    expect(ORG_V2_IPC_METHODS.createOrganizationV2Clone).toBe('createOrganizationV2Clone')
    expect(ORG_V2_IPC_METHODS.resolveOrganizationV2DecisionCard).toBe(
      'resolveOrganizationV2DecisionCard',
    )
    expect(ORG_V2_IPC_METHODS.streamOrganizationV2Events).toBe('streamOrganizationV2Events')

    expect(ORG_V2_PUSH_EVENT_TYPES).toEqual([
      'clone.status',
      'clone.tool_log',
      'clone.spawned',
      'steering.ack',
      'decision.upsert',
      'blackboard.upsert',
      'blackboard.update',
      'gate.status',
      'war_room.status',
      'budget.warning',
      'budget.alert',
    ])
  })

  it('MVP 1: Organization Tab mounts Org v2 canvas (not Loops) with dual view + triage', () => {
    const html = renderToStaticMarkup(<OrganizationV2Canvas />)
    expect(html).toContain('data-organization-v2-canvas')
    expect(html).toContain('data-executive-triage-strip')
    expect(html).toContain('data-enterprise-primitives')
    expect(html).not.toContain('data-organization-level')
    expect(html).not.toContain('data-loop-graph-overlay')
  })

  it('MVP 2+9: Rule Diff preview + Launch Clone drops satellite and focuses it', async () => {
    await useOrganizationV2Store
      .getState()
      .beginSpawnClone('nbp_project_os_engineer', '启动分身 with API tweaks')
    const preview = useOrganizationV2Store.getState().ruleDiffPreview
    expect(preview).toBeTruthy()
    for (const row of preview?.rows ?? []) {
      if (row.conflict) {
        useOrganizationV2Store.getState().toggleRuleDiffRowKeepParent(row.fingerprint, true)
      }
    }
    const launchedId = await useOrganizationV2Store.getState().launchCloneFromRuleDiff()
    const state = useOrganizationV2Store.getState()
    expect(launchedId).toBeTruthy()
    expect(state.selectedCloneId).toBe(launchedId)
    expect(state.zoom).toBe('L2')
    expect(state.focusDrawerMode).toBe('clean_clone')
    expect(state.snapshot.clones.some((c) => c.id === launchedId)).toBe(true)
  })

  it('MVP 3: Clean Clone Workspace separates logs/chat, never disables input, shows badges', async () => {
    const clone = DEFAULT_ORG_V2_FIXTURE.clones.find((c) => c.id === 'clone_agent_v14_loop')!
    const html = renderToStaticMarkup(<CleanCloneWorkspace clone={clone} />)
    expect(html).toContain('data-live-execution-strip')
    expect(html).toContain('data-clone-decision-chat')
    expect(html).toContain('data-never-disabled-input')
    expect(html).not.toMatch(/data-never-disabled-input[^>]*disabled=""/)
    expect(html.indexOf('data-live-execution-strip')).toBeLessThan(
      html.indexOf('data-clone-decision-chat'),
    )
    expect(html).toContain('data-clone-primitives')
    expect(html).toContain('data-primitive="budget"')

    await useOrganizationV2Store.getState().sendCloneSteer(clone.id, '立刻先别改 API')
    await useOrganizationV2Store.getState().sendCloneSteer(clone.id, '做完这个再跑验证')
    await useOrganizationV2Store.getState().sendCloneSteer(clone.id, '同时开一个 graph UI 分身')
    const updated = useOrganizationV2Store
      .getState()
      .snapshot.clones.find((c) => c.id === 'clone_agent_v14_loop')!
    const classes = updated.messages.map((m) => m.steeringClass).filter(Boolean)
    expect(classes).toContain('live_steer')
    expect(classes).toContain('append')
    expect(classes).toContain('auto_fork')
  })

  it('MVP 4: steering ACK path maps A4 SteeringAck payload fields', () => {
    const mapped = mapSteeringAck({
      accepted: true,
      latencyMs: 12,
      event: {
        schemaVersion: 1,
        id: 'steer_ack_1',
        orgId: 'org_project_os',
        cloneId: 'clone_agent_v14_loop',
        class: 'live_steer',
        text: 'hot inject',
        badge: 'hot_injected',
        createdAt: new Date().toISOString(),
      },
    })
    expect(mapped.class).toBe('live_steer')
    expect(mapped.ackLabel).toBe('hot_injected')
    expect(mapped.eventId).toBe('steer_ack_1')
  })

  it('MVP 5+7: Verification gate circuit-open, budget alerts, privacy opt-out remain visible', () => {
    const html = renderToStaticMarkup(<EnterprisePrimitivesStrip />)
    expect(html).toContain('data-enterprise-primitives')
    expect(html).toContain('data-gate-status="circuit_open"')
    expect(html).toContain('data-budget-level="soft"')
    expect(html).toContain('data-primitive="blackboard"')
    expect(html).toContain('data-primitive="war_room"')

    const engineer = DEFAULT_ORG_V2_FIXTURE.blueprints.find((b) => b.id === 'nbp_project_os_engineer')
    expect(engineer?.privacyOptIn).toBe(false)
    expect(
      DEFAULT_ORG_V2_FIXTURE.orgRules.some((r) => r.overridePolicy === 'forbid_override'),
    ).toBe(true)
  })

  it('MVP 6: Decision Card three actions resolve through client (follow_up alias supported)', async () => {
    const id = DEFAULT_ORG_V2_FIXTURE.decisions[0].id
    await useOrganizationV2Store.getState().resolveDecision(id, 'ask_more')
    expect(useOrganizationV2Store.getState().snapshot.decisions.find((d) => d.id === id)?.status).toBe(
      'deferred',
    )

    const domainMapped = mapDomainDecisionCard({
      schemaVersion: 1,
      id: 'dc_alias',
      orgId: 'org_project_os',
      variant: 'advisory',
      severity: 'recommended',
      title: { en: 'Alias', zh: '别名' },
      body: { en: 'body', zh: '正文' },
      spotlight: {},
      actions: [{ id: 'follow_up', label: { en: 'Follow-up', zh: '追问' } }],
      status: 'open',
      createdAt: new Date().toISOString(),
    })
    expect(domainMapped.actions[0]?.id).toBe('ask_more')
  })

  it('MVP 8: no OrganizationLevel / dead model imports remain in Org v2 tree', async () => {
    const modules = [
      './OrganizationV2Canvas',
      './state/organizationV2Store',
      './client/organizationV2Client',
    ]
    for (const mod of modules) {
      const loaded = await import(mod)
      expect(JSON.stringify(Object.keys(loaded))).not.toMatch(/OrganizationLevel/i)
    }
  })

  it('MVP 10 + G2: semantic node budget ≤40 and mock client still works offline', async () => {
    useOrganizationV2Store.getState().expandPod('pod_engineering')
    const budget = selectVisibleSemanticBudget(useOrganizationV2Store.getState())
    expect(budget.nodes.length).toBeLessThanOrEqual(ORG_V2_SEMANTIC_NODE_CAP)

    const snapshot = await organizationV2Client.getSnapshot()
    expect(snapshot.id).toBe('org_project_os')
    expect(snapshot.gates.length).toBeGreaterThan(0)
    expect(snapshot.warRooms.length).toBeGreaterThan(0)
  })

  it('applies A4 push events into store projections', () => {
    useOrganizationV2Store.getState().applyPushEvent({
      type: 'clone.tool_log',
      cloneId: 'clone_agent_v14_loop',
      chunk: 'npm run lint:icons',
      ts: '2026-01-02T12:00:00.000Z',
    })
    useOrganizationV2Store.getState().applyPushEvent({
      type: 'budget.alert',
      cloneId: 'clone_agent_v14_loop',
      level: 'hard',
      tokenUsage: 120_000,
      softTokenLimit: 80_000,
      hardTokenLimit: 120_000,
      ts: '2026-01-02T12:01:00.000Z',
    })
    useOrganizationV2Store.getState().applyPushEvent({
      type: 'gate.status',
      gate: {
        schemaVersion: 1,
        id: 'gate_new',
        orgId: 'org_project_os',
        cloneId: 'clone_graph_ui',
        cleanContextSpec: {
          mode: 'fresh_worktree',
          pinnedInputUris: [],
          forbidSharedChatHistory: true,
        },
        verifierBlueprintId: 'nbp_qa_sentinel',
        maxRetries: 2,
        attemptCount: 2,
        status: 'circuit_open',
        createdAt: '2026-01-02T12:00:00.000Z',
        updatedAt: '2026-01-02T12:01:00.000Z',
      },
      ts: '2026-01-02T12:01:00.000Z',
    })

    const state = useOrganizationV2Store.getState().snapshot
    const clone = state.clones.find((c) => c.id === 'clone_agent_v14_loop')!
    expect(clone.toolLog.at(-1)?.summary).toContain('lint:icons')
    expect(clone.status).toBe('paused')
    expect(state.budgetAlerts[0]?.level).toBe('hard')
    expect(state.gates.some((g) => g.id === 'gate_new' && g.status === 'circuit_open')).toBe(true)
  })

  it('icon uniqueness contract: Org v2 does not introduce ad-hoc SVG icon duplicates', () => {
    // Wave 3 uses CSS badges + existing lucide center-tab icons only.
    // lint:icons is the hard gate; this keeps the Org tree free of inline <svg> icons.
    const canvas = renderToStaticMarkup(<OrganizationV2Canvas />)
    expect(canvas).not.toMatch(/<svg[\s>]/i)
  })
})
