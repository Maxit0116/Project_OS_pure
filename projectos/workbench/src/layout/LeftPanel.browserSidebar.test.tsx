import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import LeftPanel from './LeftPanel'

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
})
