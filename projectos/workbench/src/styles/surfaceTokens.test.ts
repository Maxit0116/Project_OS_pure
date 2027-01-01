import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

describe('4-level surface luminance tokens', () => {
  const css = readFileSync(resolve(__dirname, './tokens.css'), 'utf8')

  it('defines canvas/chrome/panel/elevated + hairline borders for dark and light', () => {
    for (const token of [
      '--surface-canvas',
      '--surface-chrome',
      '--surface-panel',
      '--surface-elevated',
      '--border-subtle',
      '--border-default',
    ]) {
      const matches = css.split(token).length - 1
      expect(matches, `${token} should appear in dark and light themes`).toBeGreaterThanOrEqual(2)
    }
  })

  it('aliases tech surfaces onto the luminance scale', () => {
    expect(css).toContain('--tech-bg-canvas: var(--surface-canvas)')
    expect(css).toContain('--tech-bg-chrome: var(--surface-chrome)')
    expect(css).toContain('--tech-bg-elevated: var(--surface-elevated)')
  })
})
