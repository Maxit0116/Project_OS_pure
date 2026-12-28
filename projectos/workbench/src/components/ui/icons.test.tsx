import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import Icon from './Icon'
import IconButton from './IconButton'
import { ICON_REGISTRY, type IconName } from './iconRegistry'

describe('workbench icons', () => {
  it('gives every main view a distinct icon', () => {
    const views = Object.entries(ICON_REGISTRY).filter(([name]) => name.startsWith('view.'))
    const icons = views.map(([, definition]) => definition.icon)
    expect(new Set(icons).size).toBe(icons.length)
  })

  it('renders every registered icon with consistent defaults', () => {
    for (const name of Object.keys(ICON_REGISTRY) as IconName[]) {
      const html = renderToStaticMarkup(<Icon name={name} />)
      expect(html).toContain('<svg')
      expect(html).toContain('width="16"')
      expect(html).toContain('aria-hidden="true"')
      if (ICON_REGISTRY[name].source !== 'brand') {
        expect(html).toContain('stroke-width="1.75"')
      }
    }
  })

  it('supports labeled icons and accessible icon buttons', () => {
    const icon = renderToStaticMarkup(<Icon name="action.refresh" size="xs" label="Refresh" />)
    expect(icon).toContain('role="img"')
    expect(icon).toContain('aria-label="Refresh"')
    expect(icon).toContain('width="12"')

    const button = renderToStaticMarkup(<IconButton name="action.delete" label="Delete" disabled />)
    expect(button).toContain('type="button"')
    expect(button).toContain('aria-label="Delete"')
    expect(button).toContain('title="Delete"')
    expect(button).toContain('disabled=""')
  })

  it('keeps the official GitHub mark for GitHub views', () => {
    expect(renderToStaticMarkup(<Icon name="view.githubGraph" />)).toContain('data-icon="github"')
  })
})
