import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import BrowserOverlay from './BrowserOverlay'

describe('BrowserOverlay', () => {
  it('stays unmounted until the desktop overlay opens', () => {
    // renderToStaticMarkup reads the Zustand server snapshot (initial state),
    // so this covers the closed / non-desktop path. Open/close sidebar rules
    // are covered in overlaySidebarFocus.test.ts.
    expect(renderToStaticMarkup(<BrowserOverlay />)).toBe('')
  })
})
