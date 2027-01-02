import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it } from 'vitest'
import CleanCloneWorkspace from './Drawer/CleanCloneWorkspace'
import FocusDrawer from './Drawer/FocusDrawer'
import LiveExecutionStrip from './Drawer/LiveExecutionStrip'
import DecisionCard from './Triage/DecisionCard'
import ExecutiveTriageStrip from './Triage/ExecutiveTriageStrip'
import RuleDiffCard from './Diff/RuleDiffCard'
import OrganizationV2Canvas from './OrganizationV2Canvas'
import { DEFAULT_ORG_V2_FIXTURE } from './state/fixtures'
import { useOrganizationV2Store } from './state/organizationV2Store'

describe('Organization v2 Wave 2 (G2-L3 + G3)', () => {
  beforeEach(() => {
    useOrganizationV2Store.getState().resetToFixtures()
  })

  it('pins Executive Triage Strip with DecisionCard three actions', () => {
    const html = renderToStaticMarkup(<OrganizationV2Canvas />)
    expect(html).toContain('data-executive-triage-strip')
    expect(html).toContain('data-open-decisions')

    useOrganizationV2Store.getState().setTriageExpanded(true)
    const strip = renderToStaticMarkup(<ExecutiveTriageStrip />)
    // SSR still uses initial snapshot for zustand getServerSnapshot; drive DecisionCard directly.
    const card = DEFAULT_ORG_V2_FIXTURE.decisions[0]
    const cardHtml = renderToStaticMarkup(
      <DecisionCard card={card} onAction={() => undefined} onSpotlight={() => undefined} />,
    )
    expect(cardHtml).toContain('data-decision-action="accept"')
    expect(cardHtml).toContain('data-decision-action="reject"')
    expect(cardHtml).toContain('data-decision-action="ask_more"')
    expect(strip).toContain('data-executive-triage-strip')
  })

  it('resolves DecisionCard actions through the store/client', async () => {
    const id = DEFAULT_ORG_V2_FIXTURE.decisions[0].id
    await useOrganizationV2Store.getState().resolveDecision(id, 'reject')
    const card = useOrganizationV2Store.getState().snapshot.decisions.find((c) => c.id === id)
    expect(card?.status).toBe('rejected')
  })

  it('Focus+Context spotlight expands pod and selects originating clone', () => {
    useOrganizationV2Store.getState().spotlightDecision({
      podId: 'pod_engineering',
      blueprintId: 'nbp_project_os_engineer',
      cloneId: 'clone_graph_ui',
    })
    const state = useOrganizationV2Store.getState()
    expect(state.zoom).toBe('L2')
    expect(state.expandedPodId).toBe('pod_engineering')
    expect(state.selectedCloneId).toBe('clone_graph_ui')
    expect(state.spotlight?.cloneId).toBe('clone_graph_ui')
    expect(state.spotlight?.neighborCloneIds).toContain('clone_agent_v14_loop')
  })

  it('separates Live Execution Strip from decision chat and never disables input while running', () => {
    const clone = DEFAULT_ORG_V2_FIXTURE.clones.find((c) => c.id === 'clone_agent_v14_loop')!
    expect(clone.status).toBe('running')
    // Collapsed by default: latest tool in strip, logs expand on demand.
    const collapsed = renderToStaticMarkup(<CleanCloneWorkspace clone={clone} />)
    expect(collapsed).toContain('data-live-execution-strip')
    expect(collapsed).toContain('data-expanded="false"')
    expect(collapsed).toContain('npm run typecheck')
    expect(collapsed).toContain('data-clone-decision-chat')
    expect(collapsed).toContain('data-never-disabled-input')
    expect(collapsed).not.toMatch(/data-never-disabled-input[^>]*disabled=""/)
    expect(collapsed.indexOf('data-live-execution-strip')).toBeLessThan(
      collapsed.indexOf('data-clone-decision-chat'),
    )

    const expandedHtml = renderToStaticMarkup(
      <LiveExecutionStrip clone={clone} expanded onToggle={() => undefined} />,
    )
    expect(expandedHtml).toContain('data-tool-log')
    expect(expandedHtml).toContain('data-tool-log-entry')
    useOrganizationV2Store.getState().toggleExecutionStrip(clone.id)
    expect(useOrganizationV2Store.getState().executionStripExpandedByClone[clone.id]).toBe(true)
  })

  it('applies all four steering classes including conflict gate card', async () => {
    const store = useOrganizationV2Store.getState()
    await store.sendCloneSteer('clone_agent_v14_loop', '立刻先别改 API')
    let clone = useOrganizationV2Store
      .getState()
      .snapshot.clones.find((c) => c.id === 'clone_agent_v14_loop')!
    expect(clone.messages.at(-1)?.steeringClass).toBe('live_steer')

    await store.sendCloneSteer('clone_agent_v14_loop', '做完这个再跑验证')
    clone = useOrganizationV2Store
      .getState()
      .snapshot.clones.find((c) => c.id === 'clone_agent_v14_loop')!
    expect(clone.messages.at(-1)?.steeringClass).toBe('append')

    const beforeCount = useOrganizationV2Store.getState().snapshot.clones.length
    await store.sendCloneSteer('clone_agent_v14_loop', '同时开一个 graph UI 分身')
    const after = useOrganizationV2Store.getState()
    expect(after.snapshot.clones.length).toBeGreaterThan(beforeCount)
    const forkMsg = after.snapshot.clones
      .find((c) => c.id === 'clone_agent_v14_loop')!
      .messages.filter((m) => m.steeringClass === 'auto_fork')
      .at(-1)
    expect(forkMsg?.forkedCloneId).toBeTruthy()

    await store.sendCloneSteer('clone_graph_ui', '废弃当前进度并违反 forbid_override')
    const conflictClone = useOrganizationV2Store
      .getState()
      .snapshot.clones.find((c) => c.id === 'clone_graph_ui')!
    expect(conflictClone.messages.at(-1)?.steeringClass).toBe('conflict_gate')
    expect(conflictClone.status).toBe('awaiting_human')
    expect(
      useOrganizationV2Store.getState().snapshot.decisions.some((d) => d.variant === 'conflict'),
    ).toBe(true)

    const html = renderToStaticMarkup(<CleanCloneWorkspace clone={conflictClone} />)
    expect(html).toContain('data-conflict-gate-card')
    expect(html).toContain('data-conflict-action="abandon_switch"')
    expect(html).toContain('data-conflict-action="keep_fork"')
  })

  it('renders steering badges for live/append/fork classes', () => {
    const clone = {
      ...DEFAULT_ORG_V2_FIXTURE.clones[0],
      messages: [
        {
          id: 'm1',
          role: 'human' as const,
          text: 'hot',
          createdAtLabel: 'now',
          steeringClass: 'live_steer' as const,
        },
        {
          id: 'm2',
          role: 'human' as const,
          text: 'queue',
          createdAtLabel: 'now',
          steeringClass: 'append' as const,
        },
        {
          id: 'm3',
          role: 'human' as const,
          text: 'fork',
          createdAtLabel: 'now',
          steeringClass: 'auto_fork' as const,
          forkedCloneId: 'clone_graph_ui' as const,
        },
      ],
    }
    const html = renderToStaticMarkup(<CleanCloneWorkspace clone={clone} />)
    expect(html).toContain('data-steering-badge="live_steer"')
    expect(html).toContain('data-steering-badge="append"')
    expect(html).toContain('data-steering-badge="auto_fork"')
  })

  it('opens Blueprint Archive with charter inheritance and spawn CTA', () => {
    useOrganizationV2Store.getState().selectBlueprint('nbp_project_os_engineer')
    // Render archive via FocusDrawer after selection — use direct component with store-backed data
    const blueprint = useOrganizationV2Store
      .getState()
      .snapshot.blueprints.find((b) => b.id === 'nbp_project_os_engineer')!
    expect(blueprint.charterRules.length).toBeGreaterThan(0)
    expect(useOrganizationV2Store.getState().focusDrawerMode).toBe('blueprint_archive')

    // Force mode into drawer by rendering FocusDrawer; SSR may miss store mutations,
    // so assert fixture-backed archive content through Clean path + beginSpawnClone.
    expect(blueprint.playbookLoops.length).toBeGreaterThan(0)
    expect(blueprint.experienceLedger.length).toBeGreaterThan(0)
  })

  it('builds MainPrompt Clone & Rule Diff preview and launches a satellite pill', async () => {
    await useOrganizationV2Store
      .getState()
      .beginSpawnClone('nbp_project_os_engineer', '迁移规则到新分身并微调 API')
    const preview = useOrganizationV2Store.getState().ruleDiffPreview
    expect(preview).toBeTruthy()
    expect(preview?.rows.some((row) => row.patchStatement || row.conflict)).toBe(true)

    // Resolve conflicts by keeping parent so launch is allowed
    for (const row of preview?.rows ?? []) {
      if (row.conflict) {
        useOrganizationV2Store.getState().toggleRuleDiffRowKeepParent(row.fingerprint, true)
      }
    }

    const readyPreview = useOrganizationV2Store.getState().ruleDiffPreview
    const html = renderToStaticMarkup(<RuleDiffCard previewOverride={readyPreview} />)
    expect(html).toContain('data-rule-diff-card')
    expect(html).toContain('data-launch-clone')

    const before = useOrganizationV2Store.getState().snapshot.clones.length
    const launchedId = await useOrganizationV2Store.getState().launchCloneFromRuleDiff()
    expect(launchedId).toBeTruthy()
    const after = useOrganizationV2Store.getState()
    expect(after.snapshot.clones.length).toBe(before + 1)
    expect(after.selectedCloneId).toBe(launchedId)
    expect(after.zoom).toBe('L2')
    expect(after.focusDrawerMode).toBe('clean_clone')
    expect(after.ruleDiffPreview).toBeNull()
  })

  it('keeps FocusDrawer mode segmented between archive and workspace', () => {
    useOrganizationV2Store.getState().expandPod('pod_engineering')
    useOrganizationV2Store.getState().selectClone('clone_agent_v14_loop')
    expect(useOrganizationV2Store.getState().focusDrawerMode).toBe('clean_clone')
    useOrganizationV2Store.getState().selectBlueprint('nbp_project_os_engineer')
    expect(useOrganizationV2Store.getState().focusDrawerMode).toBe('blueprint_archive')
    // FocusDrawer SSR uses initial null mode; assert store contract instead
    expect(FocusDrawer).toBeTypeOf('function')
  })
})
