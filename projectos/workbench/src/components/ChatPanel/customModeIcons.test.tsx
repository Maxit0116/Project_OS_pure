import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { CustomModeIcon, loadCustomModeIcon } from './customModeIcons'

describe('CustomModeIcon', () => {
  it('maps checklist to a lucide svg', () => {
    const html = renderToStaticMarkup(<CustomModeIcon icon="checklist" />)
    expect(html).toContain('svg')
  })

  it('supports Project OS icons and additional Lucide icons', async () => {
    expect(renderToStaticMarkup(<CustomModeIcon icon="projectos-session-graph" />)).toContain('<svg')
    expect(await loadCustomModeIcon('anchor')).toBeDefined()
    expect(await loadCustomModeIcon('FileSearch')).toBeDefined()
    expect(await loadCustomModeIcon('not-a-real-icon')).toBeUndefined()
    expect(renderToStaticMarkup(<CustomModeIcon icon="not-a-real-icon" />)).toContain('lucide-puzzle')
  })

  it('falls back to literal glyph when unknown', () => {
    const html = renderToStaticMarkup(<CustomModeIcon icon="★" />)
    expect(html).toContain('★')
  })
})
