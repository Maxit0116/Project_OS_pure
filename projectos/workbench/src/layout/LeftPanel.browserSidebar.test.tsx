import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import LeftPanel from './LeftPanel'
import { ALL_CENTER_TABS, centerTabHasLeftSidebar } from '../state/centerTabs'

const leftPanelSource = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), 'LeftPanel.tsx'),
  'utf8',
)

describe('LeftPanel browser sidebar ownership', () => {
  it('does not host BrowserSidebar for the center-tab rail', () => {
    // BrowserSidebar moved into BrowserOverlay. Default SSR snapshot is
    // centerTab function-map — assert the workbench left rail never embeds
    // the browser page/docs list.
    const html = renderToStaticMarkup(<LeftPanel />)
    expect(html).not.toContain('data-browser-sidebar')
    expect(html).not.toContain('data-zone="browser-sidebar"')
    expect(html).toContain('data-zone="map-node-detail"')
    expect(html).toContain('data-testid="function-map-inspector"')
    expect(html).not.toContain('c4-node-detail-drawer')
    expect(html).not.toContain('Architecture node details')
  })

  it('guards sidebar-less tabs before any unavailable fallback', () => {
    // renderToStaticMarkup uses Zustand getServerSnapshot (initial state), so
    // live centerTab writes are invisible across static renders. Assert the
    // source-of-truth gate + that the fake fallback was removed.
    expect(leftPanelSource).toContain('centerTabHasLeftSidebar(centerTab)')
    expect(leftPanelSource).toContain('return null')
    expect(leftPanelSource).not.toContain('unavailableForTab')
    expect(leftPanelSource).not.toContain('sidebarUnavailable')
    expect(leftPanelSource).not.toContain('tree.unavailableForTab')

    for (const tab of ALL_CENTER_TABS) {
      if (centerTabHasLeftSidebar(tab)) {
        expect([
          'code',
          'function-map',
          'spatial-captures',
          'sessions',
          'organization',
          'loops',
        ]).toContain(
          tab,
        )
      } else {
        expect(centerTabHasLeftSidebar(tab)).toBe(false)
      }
    }
  })
})
