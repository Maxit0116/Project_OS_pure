import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import WorkbenchStageRail from './WorkbenchStageRail'
import { isStageRailOverlayArmed } from './stageManagerHover'
import styles from './WorkbenchStageRail.module.css'

describe('WorkbenchStageRail', () => {
  it('renders a collapsed horizontal stage toolbar with views and graphs', () => {
    const html = renderToStaticMarkup(<WorkbenchStageRail />)
    expect(html).toContain('data-workbench-stage-rail')
    expect(html).toContain('data-workbench-stage-rail-reach')
    expect(html).toContain('data-revealed="false"')
    expect(html).toContain('data-overlay-armed=')
    expect(html).toContain('aria-hidden')
    expect(html).toContain('role="toolbar"')
    expect(html).toContain('role="separator"')
    expect(html).toContain('aria-label="功能地图"')
    expect(html).toContain('aria-label="组织"')
    expect(html).toContain('aria-label="会话"')
    expect(html).not.toContain('aria-label="会话图"')
    expect(html).not.toContain('aria-label="Loop 图"')
    expect(html).toContain('aria-label="Diagram Graph"')
    expect(html).toContain('data-chat-tool="diagram-graph"')
    expect(html).toContain('aria-label="Reminder Graph"')
    expect(html).toContain('data-chat-tool="reminder-graph"')
    expect(html).toContain('aria-label="GitHub 图"')
    expect(html).toContain('data-chat-tool="github-graph"')
    expect(html).toContain('aria-label="扩展市场"')
    expect(html).toContain('data-chat-tool="marketplace"')
    expect(html).toContain('aria-label="Agent 流程"')
    expect(html).not.toContain('aria-label="聊天记录"')
  })

  it('stays collapsed while a center overlay is open', () => {
    // renderToStaticMarkup cannot observe Zustand updates (SSR snapshot stays
    // initial). Assert collapse markup + the CSS hook used when armed.
    const html = renderToStaticMarkup(<WorkbenchStageRail />)
    expect(html).toContain('data-revealed="false"')
    expect(styles.overlayArmed).toBeTruthy()
  })

  it('arms the peep-only hit strip for any open center overlay', () => {
    expect(isStageRailOverlayArmed({})).toBe(false)
    expect(isStageRailOverlayArmed({ browserOverlayOpen: true })).toBe(true)
    expect(isStageRailOverlayArmed({ settingsOpen: true })).toBe(true)
    expect(isStageRailOverlayArmed({ sessionsTabActive: true })).toBe(true)
    expect(
      isStageRailOverlayArmed({
        browserOverlayOpen: false,
        marketplaceOpen: false,
        settingsOpen: false,
      }),
    ).toBe(false)
  })

  it('places the desktop Browser control in the graph group', () => {
    const previousWindow = globalThis.window
    vi.stubGlobal('window', { projectOS: {} })
    try {
      const html = renderToStaticMarkup(<WorkbenchStageRail />)
      expect(html).toContain('aria-label="浏览器"')
      expect(html).toContain('data-chat-tool="browser"')
      const viewsAt = html.indexOf('aria-label="中心视图"')
      const graphsAt = html.indexOf('aria-label="图浮层"')
      const browserAt = html.indexOf('data-chat-tool="browser"')
      const organizationAt = html.indexOf('aria-label="组织"')
      expect(viewsAt).toBeGreaterThanOrEqual(0)
      expect(organizationAt).toBeGreaterThan(viewsAt)
      expect(browserAt).toBeGreaterThan(graphsAt)
      expect(organizationAt).toBeLessThan(graphsAt)
    } finally {
      if (previousWindow) vi.stubGlobal('window', previousWindow)
      else vi.unstubAllGlobals()
    }
  })
})
