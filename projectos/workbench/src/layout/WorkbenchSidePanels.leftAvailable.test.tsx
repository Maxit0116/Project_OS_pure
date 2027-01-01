import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import WorkbenchSidePanels from './WorkbenchSidePanels'
import type { PanelPresence } from '../hooks/usePanelPresence'

const source = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), 'WorkbenchSidePanels.tsx'),
  'utf8',
)

const mountedLeft: PanelPresence = {
  mounted: true,
  phase: 'exit',
  onAnimationEnd: () => undefined,
}

const mountedRight: PanelPresence = {
  mounted: false,
  phase: 'idle',
  onAnimationEnd: () => undefined,
}

describe('WorkbenchSidePanels leftAvailable hard unmount', () => {
  it('omits the left SidePanel shell and resize handle when leftAvailable is false', () => {
    // Even if preference presence is still mid-exit (mounted), unavailable tabs
    // must not keep an empty drawer shell / resize handle in the DOM.
    const html = renderToStaticMarkup(
      <WorkbenchSidePanels
        left={mountedLeft}
        right={mountedRight}
        leftAvailable={false}
      />,
    )
    expect(html).toBe('')
    expect(html).not.toContain('data-workbench-side-panel-content')
    expect(html).not.toContain('data-zone')
  })

  it('still mounts the left shell when leftAvailable and left.mounted', () => {
    // SSR store snapshot is function-map, so LeftPanel content renders.
    const html = renderToStaticMarkup(
      <WorkbenchSidePanels
        left={{ ...mountedLeft, phase: 'idle' }}
        right={mountedRight}
        leftAvailable={true}
      />,
    )
    expect(html).toContain('data-workbench-side-panel-content')
    expect(html).toContain('data-zone="map-node-detail"')
  })

  it('requires leftAvailable && left.mounted before rendering the outer rail', () => {
    expect(source).toContain('leftAvailable')
    expect(source).toContain('showLeftSidePanel')
    expect(source).toContain('leftAvailable && left.mounted')
  })
})
