import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useChatSessionStore } from '../../../state/chatSessionStore'
import { useDiagramGraphStore } from '../../../state/diagramGraphStore'
import { useWireframePackStore } from '../../../state/wireframePackStore'
import { useWorkbenchStore } from '../../../state/workbenchStore'
import {
  activateSampleWorkspaceHydration,
  teardownSampleWorkspaceHydration,
} from '../../../sampleWorkspace/SampleWorkspaceHydrator'
import { readCommittedWireframePackFixtures } from '../../../sampleWorkspace/committedSampleViewSignals'
import { useDiagramGraphSampleStore } from './diagramGraphSampleStore'

describe('Diagram Graph · 线稿 in sample-ui-workbench hydration', () => {
  beforeEach(async () => {
    await teardownSampleWorkspaceHydration()
    useDiagramGraphSampleStore.getState().disable()
    useWireframePackStore.getState().clear()
    useDiagramGraphStore.getState().clear()
    useChatSessionStore.setState({ diagramGraphOpen: false })
  })

  afterEach(async () => {
    useDiagramGraphSampleStore.getState().disable()
    useWireframePackStore.getState().clear()
    await teardownSampleWorkspaceHydration()
  })

  it('keeps disk wireframe packs when opening Diagram Graph, switching to 线稿, and reopening', async () => {
    const fixtures = readCommittedWireframePackFixtures()
    expect(fixtures.ok, fixtures.reason).toBe(true)
    const teamBoard = fixtures.packs.find((pack) => pack.id === 'wfp_sample_team_board')
    expect(teamBoard).toBeTruthy()

    await activateSampleWorkspaceHydration({
      projectId: 'sample-ui-workbench',
      uiSampleWorkspace: true,
    })
    expect(useDiagramGraphSampleStore.getState().enabled).toBe(true)
    expect(useDiagramGraphSampleStore.getState().scenario).toBe('gallery')

    // Simulate disk-loaded packs that WireframePackWorkspace would have selected.
    useWireframePackStore.setState({
      packs: fixtures.index!.packs,
      currentPack: teamBoard!,
      currentScreenId: null,
      expandedPackIds: [teamBoard!.id],
      error: null,
      busy: false,
    })

    // Open Diagram Graph (overlay remount applies sample with preserveSelection).
    useChatSessionStore.getState().setDiagramGraphOpen(true)
    useDiagramGraphSampleStore.getState().applyToWorkbench()
    expect(useDiagramGraphStore.getState().surfaceMode).toBe('diagram')
    expect(useWireframePackStore.getState().currentPack?.id).toBe('wfp_sample_team_board')

    // Switch to 「线稿」and browse screens.
    useDiagramGraphStore.getState().setSurfaceMode('wireframe')
    useDiagramGraphStore.getState().setTypeHint('ui-wireframe')
    expect(useDiagramGraphStore.getState().surfaceMode).toBe('wireframe')
    expect(useWireframePackStore.getState().currentPack?.screens.length).toBeGreaterThanOrEqual(4)

    const firstScreen = teamBoard!.screens[0]!
    const secondScreen = teamBoard!.screens[1]!
    useWireframePackStore.getState().selectScreen(firstScreen.id)
    expect(useWireframePackStore.getState().currentScreenId).toBe(firstScreen.id)
    useWireframePackStore.getState().selectScreen(secondScreen.id)
    expect(useWireframePackStore.getState().currentScreenId).toBe(secondScreen.id)

    // Close and reopen — gallery remount must not wipe the pack or force diagram mode
    // while the user was already on wireframe.
    useChatSessionStore.getState().setDiagramGraphOpen(false)
    useChatSessionStore.getState().setDiagramGraphOpen(true)
    useDiagramGraphSampleStore.getState().applyToWorkbench()

    expect(useDiagramGraphStore.getState().surfaceMode).toBe('wireframe')
    expect(useWireframePackStore.getState().currentPack?.id).toBe('wfp_sample_team_board')
    expect(useWireframePackStore.getState().currentScreenId).toBe(secondScreen.id)
    expect(useWireframePackStore.getState().packs.length).toBeGreaterThan(0)
  })

  it('does not clear wireframe store when gallery enable runs after disk packs load', async () => {
    const fixtures = readCommittedWireframePackFixtures()
    const pack = fixtures.packs[0]!
    useWorkbenchStore.setState({
      project: {
        projectId: 'sample-ui-workbench',
        uiSampleWorkspace: true,
      } as never,
    })
    useWireframePackStore.setState({
      packs: fixtures.index!.packs,
      currentPack: pack,
      currentScreenId: pack.screens[0]?.id ?? null,
      error: null,
      busy: false,
    })

    useDiagramGraphSampleStore.getState().enable('gallery', {
      linkSessions: true,
      openOverlay: false,
    })

    expect(useWireframePackStore.getState().currentPack?.id).toBe(pack.id)
    expect(useWireframePackStore.getState().packs.length).toBeGreaterThan(0)
  })
})
