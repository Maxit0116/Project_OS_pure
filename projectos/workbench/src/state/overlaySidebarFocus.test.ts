import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  chromePatchForCenterTab,
  clearLeftPanelOverlaySnapshot,
  graphTabVisibility,
  isOverlaySidebarFocusActive,
  noteLeftPanelChangeDuringOverlay,
  peekLeftPanelOverlaySnapshot,
  resetOverlaySidebarFocusForTests,
  shouldForceOpenLeftPanelOnTab,
  syncLeftPanelWithOverlayTransition,
} from './overlaySidebarFocus'
import { useChatSessionStore } from './chatSessionStore'
import { useWorkbenchStore } from './workbenchStore'

afterEach(() => {
  resetOverlaySidebarFocusForTests()
  useChatSessionStore.setState({
    canvasOverlay: 'none',
    browserOverlayOpen: false,
    sessionGraphOpen: false,
    loopGraphOpen: false,
    organizationOpen: false,
    spatialCaptureOpen: false,
    agentFlowOpen: false,
    githubGraphOpen: false,
    marketplaceOpen: false,
    diagramGraphOpen: false,
    wireframePackOpen: false,
    reminderGraphOpen: false,
  })
  useWorkbenchStore.setState({
    leftPanelOpen: true,
    settingsOpen: false,
    settingsFocusView: null,
    centerTab: 'function-map',
    openCenterTabs: ['function-map', 'code'],
    centerTabHistory: ['function-map'],
  })
})

describe('overlaySidebarFocus pure helpers', () => {
  it('no longer force-opens left panel on tab switch (preference is preserved)', () => {
    expect(shouldForceOpenLeftPanelOnTab('function-map')).toBe(false)
    expect(shouldForceOpenLeftPanelOnTab('code')).toBe(false)
    expect(shouldForceOpenLeftPanelOnTab('sessions')).toBe(false)
    expect(shouldForceOpenLeftPanelOnTab('organization')).toBe(false)
    expect(shouldForceOpenLeftPanelOnTab('spatial-captures')).toBe(false)
    expect(shouldForceOpenLeftPanelOnTab('github-graph')).toBe(false)
  })

  it('shows embedded graphs only on their center tab', () => {
    expect(graphTabVisibility('organization', 'none')).toEqual({
      sessionGraphOpen: false,
      loopGraphOpen: false,
      organizationOpen: true,
    })
    expect(graphTabVisibility('loops', 'none')).toEqual({
      sessionGraphOpen: false,
      loopGraphOpen: true,
      organizationOpen: false,
    })
    expect(graphTabVisibility('sessions', 'none')).toEqual({
      sessionGraphOpen: true,
      loopGraphOpen: false,
      organizationOpen: false,
    })
    // Floating overlays no longer cover center tabs.
    expect(graphTabVisibility('loops', 'browser')).toEqual({
      sessionGraphOpen: false,
      loopGraphOpen: true,
      organizationOpen: false,
    })
    expect(graphTabVisibility('code', 'none')).toEqual({
      sessionGraphOpen: false,
      loopGraphOpen: false,
      organizationOpen: false,
    })
  })

  it('snapshots and collapses on overlay enter, restores on exit', () => {
    let leftOpen = true
    const api = {
      getLeftPanelOpen: () => leftOpen,
      setLeftPanelOpen: (open: boolean) => {
        leftOpen = open
      },
    }

    syncLeftPanelWithOverlayTransition('none', 'diagram', api)
    expect(peekLeftPanelOverlaySnapshot()).toBe(true)
    expect(leftOpen).toBe(false)
    expect(isOverlaySidebarFocusActive()).toBe(true)

    syncLeftPanelWithOverlayTransition('diagram', 'none', api)
    expect(leftOpen).toBe(true)
    expect(peekLeftPanelOverlaySnapshot()).toBe(null)
  })

  it('keeps snapshot across overlay→overlay switches', () => {
    let leftOpen = true
    const api = {
      getLeftPanelOpen: () => leftOpen,
      setLeftPanelOpen: (open: boolean) => {
        leftOpen = open
      },
    }

    syncLeftPanelWithOverlayTransition('none', 'session', api)
    expect(leftOpen).toBe(false)
    syncLeftPanelWithOverlayTransition('session', 'marketplace', api)
    expect(leftOpen).toBe(false)
    expect(peekLeftPanelOverlaySnapshot()).toBe(true)

    syncLeftPanelWithOverlayTransition('marketplace', 'none', api)
    expect(leftOpen).toBe(true)
  })

  it('honors manual override while overlay is open', () => {
    let leftOpen = true
    const api = {
      getLeftPanelOpen: () => leftOpen,
      setLeftPanelOpen: (open: boolean) => {
        leftOpen = open
      },
    }

    syncLeftPanelWithOverlayTransition('none', 'agent-flow', api)
    expect(leftOpen).toBe(false)

    noteLeftPanelChangeDuringOverlay(true)
    leftOpen = true

    syncLeftPanelWithOverlayTransition('agent-flow', 'none', api)
    expect(leftOpen).toBe(true)
    expect(peekLeftPanelOverlaySnapshot()).toBe(null)
  })

  it('suppresses restore for center-tab chrome transitions', () => {
    let leftOpen = true
    const api = {
      getLeftPanelOpen: () => leftOpen,
      setLeftPanelOpen: (open: boolean) => {
        leftOpen = open
      },
    }
    const dismiss = vi.fn(() => {
      syncLeftPanelWithOverlayTransition('settings', 'none', api)
    })

    syncLeftPanelWithOverlayTransition('none', 'settings', api)
    expect(leftOpen).toBe(false)

    const patch = chromePatchForCenterTab('code', dismiss, () => true)
    expect(dismiss).toHaveBeenCalled()
    expect(patch).toEqual({})
    expect(peekLeftPanelOverlaySnapshot()).toBe(null)
    // Restore was suppressed — preference stays as-is; visibility is derived.
    expect(leftOpen).toBe(false)
  })

  it('preserves sidebar preference for captures/browser chrome patches', () => {
    const dismiss = vi.fn()
    clearLeftPanelOverlaySnapshot()
    const patch = chromePatchForCenterTab('spatial-captures', dismiss, () => false)
    expect(patch).toEqual({})
    expect(dismiss).not.toHaveBeenCalled()
  })

  it('does not mutate leftPanelOpen when switching to sessions', () => {
    clearLeftPanelOverlaySnapshot()
    const patch = chromePatchForCenterTab('sessions', vi.fn(), () => false)
    expect(patch).toEqual({})
  })
})

describe('overlay sidebar focus integration', () => {
  it('routes canvas overlays onto unified center tabs without floating chrome', () => {
    useWorkbenchStore.setState({
      leftPanelOpen: true,
      centerTab: 'function-map',
      openCenterTabs: ['function-map', 'code'],
    })
    useChatSessionStore.getState().setCanvasOverlay('diagram')
    expect(useWorkbenchStore.getState().centerTab).toBe('diagram-graph')
    expect(useChatSessionStore.getState().diagramGraphOpen).toBe(true)
    expect(useChatSessionStore.getState().canvasOverlay).toBe('none')
    // Former overlay surfaces no longer collapse the left rail.
    expect(useWorkbenchStore.getState().leftPanelOpen).toBe(true)
  })

  it('opens settings / marketplace / agent-flow as center tabs', () => {
    useWorkbenchStore.setState({ leftPanelOpen: true })

    useWorkbenchStore.getState().setSettingsOpen(true)
    expect(useWorkbenchStore.getState().centerTab).toBe('settings')
    expect(useWorkbenchStore.getState().settingsOpen).toBe(true)
    expect(useChatSessionStore.getState().canvasOverlay).toBe('none')

    useWorkbenchStore.getState().setSettingsOpen(false)
    expect(useWorkbenchStore.getState().openCenterTabs.includes('settings')).toBe(false)

    useChatSessionStore.getState().setMarketplaceOpen(true)
    expect(useWorkbenchStore.getState().centerTab).toBe('marketplace')
    useChatSessionStore.getState().setMarketplaceOpen(false)
    expect(useChatSessionStore.getState().marketplaceOpen).toBe(false)

    useChatSessionStore.getState().presentAgentFlow()
    expect(useWorkbenchStore.getState().centerTab).toBe('agent-flow')
    useChatSessionStore.getState().closeAgentFlow()
    expect(useChatSessionStore.getState().agentFlowOpen).toBe(false)
  })

  it('routes legacy session and loop overlays onto center tabs', () => {
    useWorkbenchStore.setState({
      leftPanelOpen: true,
      centerTab: 'function-map',
      openCenterTabs: ['function-map', 'code'],
    })
    useChatSessionStore.getState().setCanvasOverlay('session')
    expect(useWorkbenchStore.getState().centerTab).toBe('sessions')
    expect(useChatSessionStore.getState().canvasOverlay).toBe('none')
    expect(useChatSessionStore.getState().sessionGraphOpen).toBe(true)
    expect(useWorkbenchStore.getState().leftPanelOpen).toBe(true)

    useChatSessionStore.getState().setCanvasOverlay('loop')
    expect(useWorkbenchStore.getState().centerTab).toBe('loops')
    expect(useChatSessionStore.getState().loopGraphOpen).toBe(true)
    expect(useChatSessionStore.getState().organizationOpen).toBe(false)
    expect(useChatSessionStore.getState().sessionGraphOpen).toBe(false)

    useWorkbenchStore.getState().setCenterTab('code')
    expect(useChatSessionStore.getState().canvasOverlay).toBe('none')
    expect(useWorkbenchStore.getState().centerTab).toBe('code')
    expect(useChatSessionStore.getState().loopGraphOpen).toBe(false)
    expect(useWorkbenchStore.getState().leftPanelOpen).toBe(true)
  })

  it('does not force-open sidebar for spatial-captures', () => {
    useWorkbenchStore.setState({ leftPanelOpen: false, centerTab: 'function-map' })
    useWorkbenchStore.getState().setCenterTab('spatial-captures')
    expect(useChatSessionStore.getState().canvasOverlay).toBe('none')
    expect(useWorkbenchStore.getState().centerTab).toBe('spatial-captures')
    expect(useWorkbenchStore.getState().leftPanelOpen).toBe(false)
  })

  it('does not open the browser tab outside the desktop app', () => {
    useWorkbenchStore.setState({
      leftPanelOpen: true,
      centerTab: 'function-map',
      openCenterTabs: ['function-map', 'code'],
    })
    useChatSessionStore.getState().setBrowserOverlayOpen(true)
    expect(useChatSessionStore.getState().browserOverlayOpen).toBe(false)
    expect(useWorkbenchStore.getState().centerTab).toBe('function-map')
  })

  it('switches from sessions to browser as a peer center tab', () => {
    useWorkbenchStore.setState({
      leftPanelOpen: true,
      centerTab: 'sessions',
      openCenterTabs: ['function-map', 'code', 'sessions'],
    })
    useChatSessionStore.getState().syncCenterTabBridges('sessions')
    // Browser is desktop-only; when unavailable the call is a no-op.
    useChatSessionStore.getState().setCanvasOverlay('browser')
    if (useChatSessionStore.getState().browserOverlayOpen) {
      expect(useWorkbenchStore.getState().centerTab).toBe('browser')
      expect(useChatSessionStore.getState().sessionGraphOpen).toBe(false)
    } else {
      expect(useWorkbenchStore.getState().centerTab).toBe('sessions')
    }
  })

  it('keeps pure overlay sidebar helpers available for remaining transient surfaces', () => {
    let leftOpen = true
    const api = {
      getLeftPanelOpen: () => leftOpen,
      setLeftPanelOpen: (open: boolean) => {
        leftOpen = open
      },
    }
    syncLeftPanelWithOverlayTransition('none', 'wireframe', api)
    expect(leftOpen).toBe(false)
    noteLeftPanelChangeDuringOverlay(true)
    leftOpen = true
    syncLeftPanelWithOverlayTransition('wireframe', 'none', api)
    expect(leftOpen).toBe(true)
  })
})
