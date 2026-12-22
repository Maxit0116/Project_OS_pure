import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import DiagramFallbackMockBanner from './DiagramFallbackMockBanner'

describe('DiagramFallbackMockBanner', () => {
  it('renders the unmistakable mock fallback label', () => {
    const html = renderToStaticMarkup(<DiagramFallbackMockBanner />)
    expect(html).toContain('data-diagram-fallback-mock')
    expect(html).toMatch(/示例图 · 未接入实时模型|Sample diagram · no live model/)
  })
})
