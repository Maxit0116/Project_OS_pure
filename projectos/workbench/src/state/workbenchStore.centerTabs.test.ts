import { afterEach, describe, expect, it } from 'vitest'
import { useChatSessionStore } from './chatSessionStore'
import { resetOverlaySidebarFocusForTests } from './overlaySidebarFocus'
import { useWorkbenchStore } from './workbenchStore'

afterEach(() => {
  resetOverlaySidebarFocusForTests()
  useWorkbenchStore.setState({
    centerTab: 'function-map',
    openCenterTabs: ['function-map', 'code'],
    centerTabHistory: ['function-map'],
    settingsOpen: false,
    settingsFocusView: null,
    leftPanelOpen: true,
    phase: 'ready',
    flowStatus: 'idle',
    refineLoading: false,
    activeRunId: null,
  })
  useChatSessionStore.getState().syncCenterTabBridges('function-map')
})

describe('workbenchStore center tab lifecycle', () => {
  it('opens dynamic tabs and activates them', () => {
    useWorkbenchStore.getState().openCenterTab('sessions')
    const state = useWorkbenchStore.getState()
    expect(state.centerTab).toBe('sessions')
    expect(state.openCenterTabs).toEqual(['function-map', 'code', 'sessions'])
    expect(useChatSessionStore.getState().sessionGraphOpen).toBe(true)
  })

  it('falls back through history when closing the active closable tab', () => {
    const wb = useWorkbenchStore.getState()
    wb.openCenterTab('sessions')
    wb.openCenterTab('browser')
    wb.openCenterTab('sessions')
    wb.closeCenterTab('sessions')
    expect(useWorkbenchStore.getState().centerTab).toBe('browser')
    expect(useWorkbenchStore.getState().openCenterTabs).toEqual([
      'function-map',
      'code',
      'browser',
    ])
  })

  it('no-ops close on pinned tabs', () => {
    useWorkbenchStore.getState().closeCenterTab('function-map')
    expect(useWorkbenchStore.getState().openCenterTabs).toEqual(['function-map', 'code'])
    expect(useWorkbenchStore.getState().centerTab).toBe('function-map')
  })

  it('reorders open tabs', () => {
    useWorkbenchStore.getState().openCenterTab('marketplace')
    useWorkbenchStore.getState().reorderCenterTabs(2, 1)
    expect(useWorkbenchStore.getState().openCenterTabs).toEqual([
      'function-map',
      'marketplace',
      'code',
    ])
  })

  it('bridges overlay helpers onto center tabs', () => {
    useChatSessionStore.getState().presentAgentFlow()
    expect(useWorkbenchStore.getState().centerTab).toBe('agent-flow')
    expect(useChatSessionStore.getState().agentFlowOpen).toBe(true)
    expect(useChatSessionStore.getState().canvasOverlay).toBe('none')

    useWorkbenchStore.getState().setSettingsOpen(true)
    expect(useWorkbenchStore.getState().centerTab).toBe('settings')
    expect(useWorkbenchStore.getState().settingsOpen).toBe(true)

    useChatSessionStore.getState().setDiagramGraphOpen(true)
    expect(useWorkbenchStore.getState().centerTab).toBe('diagram-graph')
    expect(useChatSessionStore.getState().diagramGraphOpen).toBe(true)
  })

  it('toggles overlay bridges closed when already active', () => {
    useChatSessionStore.getState().setMarketplaceOpen(true)
    expect(useWorkbenchStore.getState().centerTab).toBe('marketplace')
    useChatSessionStore.getState().toggleMarketplace()
    expect(useWorkbenchStore.getState().openCenterTabs.includes('marketplace')).toBe(false)
    expect(useChatSessionStore.getState().marketplaceOpen).toBe(false)
  })
})
