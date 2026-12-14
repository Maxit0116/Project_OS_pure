import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import BrowserSidebar from './BrowserSidebar'

describe('BrowserSidebar', () => {
  it('renders Pages/Docs switching, the page list, and create/close actions', () => {
    // renderToStaticMarkup uses the Zustand server snapshot (sidebarMode: pages).
    const html = renderToStaticMarkup(<BrowserSidebar />)
    expect(html).toContain('data-browser-sidebar')
    expect(html).toContain('网页')
    expect(html).toContain('HTML 文档')
    expect(html).toContain('aria-label="网页标签"')
    expect(html).toContain('aria-label="新建标签页"')
    expect(html).toContain('aria-label="关闭标签页"')
  })
})
