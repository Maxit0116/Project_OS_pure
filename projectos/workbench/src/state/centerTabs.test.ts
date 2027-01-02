import { describe, expect, it } from 'vitest'
import {
  ALL_CENTER_TABS,
  CENTER_TABS_WITH_LEFT_SIDEBAR,
  centerTabFromCanvasOverlay,
  centerTabHasLeftSidebar,
  cycleOpenTab,
  effectiveLeftPanelOpen,
  ensureTabOpen,
  initialOpenCenterTabs,
  isPinnedCenterTab,
  pushTabHistory,
  removeOpenTab,
  reorderTabs,
  resolveFallbackTab,
  type CenterTab,
} from './centerTabs'

describe('centerTabs helpers', () => {
  it('starts with pinned function-map and code', () => {
    expect(initialOpenCenterTabs()).toEqual(['function-map', 'code'])
    expect(isPinnedCenterTab('function-map')).toBe(true)
    expect(isPinnedCenterTab('sessions')).toBe(false)
  })

  it('gates left sidebar availability across every center tab', () => {
    const withSidebar = new Set<CenterTab>(CENTER_TABS_WITH_LEFT_SIDEBAR)
    for (const tab of ALL_CENTER_TABS) {
      expect(centerTabHasLeftSidebar(tab)).toBe(withSidebar.has(tab))
    }
    expect([...withSidebar].sort()).toEqual(
      [
        'code',
        'function-map',
        'loops',
        'organization',
        'sessions',
        'spatial-captures',
      ].sort(),
    )
    expect(centerTabHasLeftSidebar('github-graph')).toBe(false)
    expect(centerTabHasLeftSidebar('reminder-graph')).toBe(false)
    expect(centerTabHasLeftSidebar('diagram-graph')).toBe(false)
    expect(centerTabHasLeftSidebar('agent-flow')).toBe(false)
    expect(centerTabHasLeftSidebar('marketplace')).toBe(false)
    expect(centerTabHasLeftSidebar('browser')).toBe(false)
    expect(centerTabHasLeftSidebar('settings')).toBe(false)
  })

  it('derives effective left panel open without mutating preference', () => {
    expect(effectiveLeftPanelOpen(true, 'code')).toBe(true)
    expect(effectiveLeftPanelOpen(false, 'code')).toBe(false)
    expect(effectiveLeftPanelOpen(true, 'github-graph')).toBe(false)
    expect(effectiveLeftPanelOpen(true, 'settings')).toBe(false)
    expect(effectiveLeftPanelOpen(false, 'settings')).toBe(false)
  })

  it('ensures dynamic tabs append and pinned stay present', () => {
    expect(ensureTabOpen(['function-map', 'code'], 'sessions')).toEqual([
      'function-map',
      'code',
      'sessions',
    ])
    expect(ensureTabOpen(['function-map', 'code', 'sessions'], 'sessions')).toEqual([
      'function-map',
      'code',
      'sessions',
    ])
  })

  it('refuses to remove pinned tabs', () => {
    expect(removeOpenTab(['function-map', 'code', 'browser'], 'function-map')).toEqual([
      'function-map',
      'code',
      'browser',
    ])
    expect(removeOpenTab(['function-map', 'code', 'browser'], 'browser')).toEqual([
      'function-map',
      'code',
    ])
  })

  it('falls back through history then last open tab', () => {
    const open = ['function-map', 'code', 'sessions'] as const
    expect(resolveFallbackTab(open, ['browser', 'sessions', 'code'], 'sessions')).toBe('code')
    expect(resolveFallbackTab(['function-map'], ['sessions'], 'sessions')).toBe('function-map')
  })

  it('reorders and cycles open tabs', () => {
    expect(reorderTabs(['function-map', 'code', 'browser'], 2, 1)).toEqual([
      'function-map',
      'browser',
      'code',
    ])
    expect(cycleOpenTab(['function-map', 'code', 'browser'], 'code', 1)).toBe('browser')
    expect(cycleOpenTab(['function-map', 'code', 'browser'], 'function-map', -1)).toBe('browser')
  })

  it('maps legacy canvas overlays onto center tabs', () => {
    expect(centerTabFromCanvasOverlay('browser')).toBe('browser')
    expect(centerTabFromCanvasOverlay('spatial')).toBe('spatial-captures')
    expect(centerTabFromCanvasOverlay('diagram')).toBe('diagram-graph')
    expect(centerTabFromCanvasOverlay('wireframe')).toBe('diagram-graph')
    expect(centerTabFromCanvasOverlay('none')).toBeNull()
  })

  it('dedupes history with most-recent first', () => {
    expect(pushTabHistory(['code', 'function-map'], 'sessions')).toEqual([
      'sessions',
      'code',
      'function-map',
    ])
    expect(pushTabHistory(['sessions', 'code'], 'sessions')).toEqual(['sessions', 'code'])
  })
})
