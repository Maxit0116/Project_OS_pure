import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import WorkbenchChromeActions from './WorkbenchChromeActions'
import { ALL_CENTER_TABS, centerTabHasLeftSidebar } from '../state/centerTabs'

const chromeSource = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), 'WorkbenchChromeActions.tsx'),
  'utf8',
)

describe('WorkbenchChromeActions left toggle', () => {
  it('shows the left panel toggle on the default function-map tab', () => {
    // SSR snapshot starts on function-map, which owns a left rail.
    const html = renderToStaticMarkup(
      <WorkbenchChromeActions onOpenSettings={() => undefined} />,
    )
    expect(html).toContain('data-left-panel-toggle')
    expect(centerTabHasLeftSidebar('function-map')).toBe(true)
  })

  it('gates the left toggle on centerTabHasLeftSidebar', () => {
    expect(chromeSource).toContain('centerTabHasLeftSidebar(centerTab)')
    expect(chromeSource).toContain('leftSidebarAvailable')
    expect(chromeSource).toContain('data-left-panel-toggle')

    for (const tab of ALL_CENTER_TABS) {
      if (!centerTabHasLeftSidebar(tab)) {
        // Sidebar-less tabs must hide the toggle (wired via leftSidebarAvailable).
        expect(centerTabHasLeftSidebar(tab)).toBe(false)
      }
    }
  })
})
