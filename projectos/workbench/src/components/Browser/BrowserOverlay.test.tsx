import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import BrowserOverlay, { BrowserOverlayContent } from './BrowserOverlay'

describe('BrowserOverlay', () => {
  it('stays unmounted until the desktop overlay opens', () => {
    // renderToStaticMarkup reads the Zustand server snapshot (initial state),
    // so this covers the closed / non-desktop path. Open/close sidebar rules
    // are covered in overlaySidebarFocus.test.ts.
    expect(renderToStaticMarkup(<BrowserOverlay />)).toBe('')
  })

  it('places Stage Manager BrowserSidebar on the inside left of the floating window', () => {
    const html = renderToStaticMarkup(
      <BrowserOverlayContent onClose={vi.fn()} />,
    )
    expect(html).toContain('data-browser-sidebar')
    expect(html).toContain('data-browser-sidebar-slot')
    expect(html).toContain('data-expanded="false"')
    expect(html).toContain('data-tour="browser"')
    expect(html).toContain('aria-label="网页标签"')
    expect(html).toContain('HTML 文档')
    // Sidebar markup appears before the browser viewport chrome.
    expect(html.indexOf('data-browser-sidebar')).toBeLessThan(
      html.indexOf('data-tour="browser"'),
    )
  })
})
