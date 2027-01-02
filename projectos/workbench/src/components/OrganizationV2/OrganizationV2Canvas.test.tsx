import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it } from 'vitest'
import OrganizationV2Canvas from './OrganizationV2Canvas'
import { selectVisibleSemanticBudget, useOrganizationV2Store } from './state/organizationV2Store'
import { ORG_V2_SEMANTIC_NODE_CAP } from './state/types'

describe('OrganizationV2Canvas', () => {
  beforeEach(() => {
    useOrganizationV2Store.getState().resetToFixtures()
  })

  it('renders the command map without legacy OrganizationLevel markers', () => {
    // SSR reads Zustand's initial snapshot; keep this assertion on default fixtures only.
    const html = renderToStaticMarkup(<OrganizationV2Canvas />)
    expect(html).toContain('data-organization-v2-canvas')
    expect(html).toContain('data-organization-command-map')
    expect(html).toContain('data-pod-card="pod_engineering"')
    expect(html).toContain('data-view-toggle="roster_credentials"')
    expect(html).not.toContain('data-organization-level')
  })

  it('expands a pod in place from L1 to L2 with Engineering clones', () => {
    expect(useOrganizationV2Store.getState().zoom).toBe('L1')
    useOrganizationV2Store.getState().expandPod('pod_engineering')

    const state = useOrganizationV2Store.getState()
    expect(state.zoom).toBe('L2')
    expect(state.expandedPodId).toBe('pod_engineering')
    expect(state.snapshot.clones.map((c) => c.id)).toEqual(
      expect.arrayContaining(['clone_agent_v14_loop', 'clone_graph_ui']),
    )

    const budget = selectVisibleSemanticBudget(state)
    expect(budget.nodes.length).toBeLessThanOrEqual(ORG_V2_SEMANTIC_NODE_CAP)
    expect(budget.nodes.some((n) => n.kind === 'blueprint' && n.id === 'nbp_project_os_engineer')).toBe(
      true,
    )
    expect(budget.nodes.some((n) => n.kind === 'clone' && n.id === 'clone_agent_v14_loop')).toBe(true)
  })

  it('toggles Roster & Credentials view mode', () => {
    useOrganizationV2Store.getState().setViewMode('roster_credentials')
    expect(useOrganizationV2Store.getState().viewMode).toBe('roster_credentials')
    expect(
      useOrganizationV2Store.getState().snapshot.blueprints.some((b) => b.id === 'nbp_project_os_engineer'),
    ).toBe(true)
  })

  it('opens Wave 2 drawer modes for blueprint and clone selection', () => {
    useOrganizationV2Store.getState().expandPod('pod_engineering')
    useOrganizationV2Store.getState().selectClone('clone_graph_ui')
    expect(useOrganizationV2Store.getState().focusDrawerMode).toBe('clean_clone')
    expect(useOrganizationV2Store.getState().selectedCloneId).toBe('clone_graph_ui')

    useOrganizationV2Store.getState().selectBlueprint('nbp_project_os_engineer')
    expect(useOrganizationV2Store.getState().focusDrawerMode).toBe('blueprint_archive')
    expect(useOrganizationV2Store.getState().selectedBlueprintId).toBe('nbp_project_os_engineer')
  })

  it('renders executive triage strip on the canvas shell', () => {
    const html = renderToStaticMarkup(<OrganizationV2Canvas />)
    expect(html).toContain('data-executive-triage-strip')
  })
})
