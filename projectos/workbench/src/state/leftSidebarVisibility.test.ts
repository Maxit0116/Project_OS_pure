import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  executeAppMenuCommand,
  resetAppMenuCommandGuardForTests,
} from '../appMenu/menuCommands'
import {
  ALL_CENTER_TABS,
  centerTabHasLeftSidebar,
  effectiveLeftPanelOpen,
} from './centerTabs'
import { resetOverlaySidebarFocusForTests } from './overlaySidebarFocus'
import { useWorkbenchStore } from './workbenchStore'

beforeEach(() => {
  vi.stubGlobal('window', {
    innerWidth: 1440,
    innerHeight: 900,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  resetOverlaySidebarFocusForTests()
  resetAppMenuCommandGuardForTests()
  useWorkbenchStore.setState({
    phase: 'ready',
    project: { projectId: 'p', name: 'Demo', rootPath: '/tmp/demo' } as never,
    centerTab: 'function-map',
    openCenterTabs: ['function-map', 'code'],
    centerTabHistory: ['function-map'],
    leftPanelOpen: true,
    settingsOpen: false,
    settingsFocusView: null,
  })
})

describe('left sidebar visibility gating', () => {
  it('keeps leftPanelOpen preference while hiding on sidebar-less tabs', () => {
    useWorkbenchStore.setState({ leftPanelOpen: true, centerTab: 'code' })
    expect(effectiveLeftPanelOpen(true, 'code')).toBe(true)

    useWorkbenchStore.getState().setCenterTab('github-graph')
    const afterGraph = useWorkbenchStore.getState()
    expect(afterGraph.centerTab).toBe('github-graph')
    expect(afterGraph.leftPanelOpen).toBe(true)
    expect(effectiveLeftPanelOpen(afterGraph.leftPanelOpen, afterGraph.centerTab)).toBe(false)
    expect(centerTabHasLeftSidebar(afterGraph.centerTab)).toBe(false)

    useWorkbenchStore.getState().setCenterTab('code')
    const restored = useWorkbenchStore.getState()
    expect(restored.centerTab).toBe('code')
    expect(restored.leftPanelOpen).toBe(true)
    expect(effectiveLeftPanelOpen(restored.leftPanelOpen, restored.centerTab)).toBe(true)
  })

  it('preserves a closed preference across sidebar-less tabs', () => {
    useWorkbenchStore.setState({ leftPanelOpen: false, centerTab: 'code' })
    useWorkbenchStore.getState().setCenterTab('settings')
    expect(useWorkbenchStore.getState().leftPanelOpen).toBe(false)
    useWorkbenchStore.getState().setCenterTab('function-map')
    expect(useWorkbenchStore.getState().leftPanelOpen).toBe(false)
    expect(effectiveLeftPanelOpen(false, 'function-map')).toBe(false)
  })

  it('no-ops left panel toggle on sidebar-less tabs without corrupting preference', () => {
    useWorkbenchStore.setState({
      leftPanelOpen: true,
      centerTab: 'settings',
      openCenterTabs: ['function-map', 'code', 'settings'],
    })

    executeAppMenuCommand({ id: 'toggle-left-panel' })
    expect(useWorkbenchStore.getState().leftPanelOpen).toBe(true)

    useWorkbenchStore.getState().setLeftPanelOpen(false)
    expect(useWorkbenchStore.getState().leftPanelOpen).toBe(true)

    useWorkbenchStore.setState({ centerTab: 'github-graph' })
    executeAppMenuCommand({ id: 'toggle-left-panel' })
    expect(useWorkbenchStore.getState().leftPanelOpen).toBe(true)
  })

  it('still toggles left panel on tabs that own a left rail', () => {
    useWorkbenchStore.setState({ leftPanelOpen: true, centerTab: 'code' })
    executeAppMenuCommand({ id: 'toggle-left-panel' })
    expect(useWorkbenchStore.getState().leftPanelOpen).toBe(false)
    resetAppMenuCommandGuardForTests()
    executeAppMenuCommand({ id: 'toggle-left-panel' })
    expect(useWorkbenchStore.getState().leftPanelOpen).toBe(true)
  })

  it('marks exactly five tabs as left-sidebar owners', () => {
    const owners = ALL_CENTER_TABS.filter(centerTabHasLeftSidebar)
    expect(owners.sort()).toEqual(
      [
        'code',
        'function-map',
        'loops',
        'organization',
        'sessions',
        'spatial-captures',
      ].sort(),
    )
  })

  it('hard-unmounts presence for sidebar-less tabs instead of CSS-hiding an exit shell', async () => {
    const { resolveLeftPanelPresence, UNMOUNTED_PANEL_PRESENCE } = await import(
      '../hooks/usePanelPresence'
    )
    const midExit = {
      mounted: true,
      phase: 'exit' as const,
      onAnimationEnd: () => undefined,
    }
    for (const tab of [
      'github-graph',
      'reminder-graph',
      'diagram-graph',
      'agent-flow',
      'marketplace',
      'browser',
      'settings',
    ] as const) {
      expect(centerTabHasLeftSidebar(tab)).toBe(false)
      expect(effectiveLeftPanelOpen(true, tab)).toBe(false)
      expect(resolveLeftPanelPresence(false, midExit)).toBe(UNMOUNTED_PANEL_PRESENCE)
    }
  })
})
