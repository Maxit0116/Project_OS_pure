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
  })
})

describe('overlaySidebarFocus pure helpers', () => {
  it('force-opens left panel for function-map, code, sessions, and organization', () => {
    expect(shouldForceOpenLeftPanelOnTab('function-map')).toBe(true)
    expect(shouldForceOpenLeftPanelOnTab('code')).toBe(true)
    expect(shouldForceOpenLeftPanelOnTab('sessions')).toBe(true)
    expect(shouldForceOpenLeftPanelOnTab('organization')).toBe(true)
    expect(shouldForceOpenLeftPanelOnTab('spatial-captures')).toBe(false)
  })

  it('shows embedded graphs only on their center tab with no overlay', () => {
    expect(graphTabVisibility('organization', 'none')).toEqual({
      sessionGraphOpen: false,
      loopGraphOpen: true,
    })
    expect(graphTabVisibility('sessions', 'none')).toEqual({
      sessionGraphOpen: true,
      loopGraphOpen: false,
    })
    expect(graphTabVisibility('organization', 'browser')).toEqual({
      sessionGraphOpen: false,
      loopGraphOpen: false,
    })
    expect(graphTabVisibility('code', 'none')).toEqual({
      sessionGraphOpen: false,
      loopGraphOpen: false,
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
    expect(patch).toEqual({ leftPanelOpen: true })
    expect(peekLeftPanelOverlaySnapshot()).toBe(null)
    // Restore was suppressed — panel stays collapsed until tab patch applies.
    expect(leftOpen).toBe(false)
  })

  it('preserves sidebar for captures/browser chrome patches', () => {
    const dismiss = vi.fn()
    clearLeftPanelOverlaySnapshot()
    const patch = chromePatchForCenterTab('spatial-captures', dismiss, () => false)
    expect(patch).toEqual({})
    expect(dismiss).not.toHaveBeenCalled()
  })

  it('force-opens sidebar when switching to sessions', () => {
    clearLeftPanelOverlaySnapshot()
    const patch = chromePatchForCenterTab('sessions', vi.fn(), () => false)
    expect(patch).toEqual({ leftPanelOpen: true })
  })
})

describe('overlay sidebar focus integration', () => {
  it('collapses left panel when opening a canvas overlay and restores on close', () => {
    useWorkbenchStore.setState({ leftPanelOpen: true })
    useChatSessionStore.getState().setCanvasOverlay('diagram')
    expect(useWorkbenchStore.getState().leftPanelOpen).toBe(false)
    expect(useChatSessionStore.getState().diagramGraphOpen).toBe(true)

    useChatSessionStore.getState().setCanvasOverlay('none')
    expect(useWorkbenchStore.getState().leftPanelOpen).toBe(true)
  })

  it('applies the same collapse rule for settings, marketplace, and agent-flow', () => {
    useWorkbenchStore.setState({ leftPanelOpen: true })

    useWorkbenchStore.getState().setSettingsOpen(true)
    expect(useWorkbenchStore.getState().leftPanelOpen).toBe(false)
    expect(useChatSessionStore.getState().canvasOverlay).toBe('settings')

    useWorkbenchStore.getState().setSettingsOpen(false)
    expect(useWorkbenchStore.getState().leftPanelOpen).toBe(true)

    useChatSessionStore.getState().setMarketplaceOpen(true)
    expect(useWorkbenchStore.getState().leftPanelOpen).toBe(false)
    useChatSessionStore.getState().setMarketplaceOpen(false)
    expect(useWorkbenchStore.getState().leftPanelOpen).toBe(true)

    useChatSessionStore.getState().presentAgentFlow()
    expect(useWorkbenchStore.getState().leftPanelOpen).toBe(false)
    useChatSessionStore.getState().closeAgentFlow()
    expect(useWorkbenchStore.getState().leftPanelOpen).toBe(true)
  })

  it('routes legacy session and loop overlays onto center tabs', () => {
    useWorkbenchStore.setState({ leftPanelOpen: true, centerTab: 'function-map' })
    useChatSessionStore.getState().setCanvasOverlay('session')
    expect(useWorkbenchStore.getState().centerTab).toBe('sessions')
    expect(useChatSessionStore.getState().canvasOverlay).toBe('none')
    expect(useChatSessionStore.getState().sessionGraphOpen).toBe(true)
    expect(useWorkbenchStore.getState().leftPanelOpen).toBe(true)

    useChatSessionStore.getState().setCanvasOverlay('loop')
    expect(useWorkbenchStore.getState().centerTab).toBe('organization')
    expect(useChatSessionStore.getState().loopGraphOpen).toBe(true)
    expect(useChatSessionStore.getState().sessionGraphOpen).toBe(false)

    useWorkbenchStore.getState().setCenterTab('code')
    expect(useChatSessionStore.getState().canvasOverlay).toBe('none')
    expect(useWorkbenchStore.getState().centerTab).toBe('code')
    expect(useChatSessionStore.getState().loopGraphOpen).toBe(false)
    expect(useWorkbenchStore.getState().leftPanelOpen).toBe(true)
  })

  it('exits overlay but does not force-open sidebar for spatial-captures', () => {
    useWorkbenchStore.setState({ leftPanelOpen: true, centerTab: 'function-map' })
    useChatSessionStore.getState().toggleDiagramGraph()
    expect(useWorkbenchStore.getState().leftPanelOpen).toBe(false)

    useWorkbenchStore.getState().setCenterTab('spatial-captures')
    expect(useChatSessionStore.getState().canvasOverlay).toBe('none')
    expect(useWorkbenchStore.getState().centerTab).toBe('spatial-captures')
    expect(useWorkbenchStore.getState().leftPanelOpen).toBe(false)
  })

  it('does not open the browser overlay outside the desktop app', () => {
    useWorkbenchStore.setState({ leftPanelOpen: true, centerTab: 'function-map' })
    useChatSessionStore.getState().setBrowserOverlayOpen(true)
    expect(useChatSessionStore.getState().canvasOverlay).toBe('none')
    expect(useWorkbenchStore.getState().leftPanelOpen).toBe(true)
  })

  it('treats browser as a canvas overlay and hides the embedded session graph while it covers the tab', () => {
    useWorkbenchStore.setState({ leftPanelOpen: true, centerTab: 'sessions' })
    useChatSessionStore.getState().setCanvasOverlay('browser')
    expect(useChatSessionStore.getState().canvasOverlay).toBe('browser')
    expect(useChatSessionStore.getState().browserOverlayOpen).toBe(true)
    expect(useChatSessionStore.getState().sessionGraphOpen).toBe(false)
    expect(useWorkbenchStore.getState().centerTab).toBe('sessions')
    expect(useWorkbenchStore.getState().leftPanelOpen).toBe(false)

    useChatSessionStore.getState().setCanvasOverlay('none')
    expect(useChatSessionStore.getState().canvasOverlay).toBe('none')
    expect(useChatSessionStore.getState().sessionGraphOpen).toBe(true)
    expect(useWorkbenchStore.getState().leftPanelOpen).toBe(true)
  })

  it('records manual sidebar reopen as the restore target', () => {
    useWorkbenchStore.setState({ leftPanelOpen: true })
    useChatSessionStore.getState().setCanvasOverlay('reminder')
    expect(useWorkbenchStore.getState().leftPanelOpen).toBe(false)

    // Avoid reclampPanelLayout (needs window) — setState + note override directly.
    noteLeftPanelChangeDuringOverlay(true)
    useWorkbenchStore.setState({ leftPanelOpen: true })
    expect(peekLeftPanelOverlaySnapshot()).toBe(true)

    useChatSessionStore.getState().setCanvasOverlay('none')
    expect(useWorkbenchStore.getState().leftPanelOpen).toBe(true)
  })
})
