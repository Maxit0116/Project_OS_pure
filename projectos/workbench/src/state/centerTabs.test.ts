import { describe, expect, it } from 'vitest'
import {
  centerTabFromCanvasOverlay,
  cycleOpenTab,
  ensureTabOpen,
  initialOpenCenterTabs,
  isPinnedCenterTab,
  pushTabHistory,
  removeOpenTab,
  reorderTabs,
  resolveFallbackTab,
} from './centerTabs'

describe('centerTabs helpers', () => {
  it('starts with pinned function-map and code', () => {
    expect(initialOpenCenterTabs()).toEqual(['function-map', 'code'])
    expect(isPinnedCenterTab('function-map')).toBe(true)
    expect(isPinnedCenterTab('sessions')).toBe(false)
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
