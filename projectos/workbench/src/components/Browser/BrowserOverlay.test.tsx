import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import BrowserOverlay, { BrowserOverlayContent } from './BrowserOverlay'

describe('BrowserOverlay', () => {
  it('stays unmounted on non-desktop builds', () => {
    // renderToStaticMarkup reads the Zustand server snapshot (initial state).
    // Browser is desktop-only; the closed / non-desktop path returns null.
    expect(renderToStaticMarkup(<BrowserOverlay />)).toBe('')
  })

  it('places Stage Manager BrowserSidebar on the inside left of the workspace', () => {
    const html = renderToStaticMarkup(<BrowserOverlayContent />)
    expect(html).toContain('data-browser-sidebar')
    expect(html).toContain('data-browser-sidebar-slot')
    expect(html).toContain('data-expanded="false"')
    expect(html).toContain('aria-label="网页标签"')
    expect(html).toContain('HTML 文档')
    // Sidebar markup appears before the main browser panel region.
    expect(html.indexOf('data-browser-sidebar-slot')).toBeLessThan(
      html.indexOf('请在此处搜索或输入网址'),
    )
  })
})
