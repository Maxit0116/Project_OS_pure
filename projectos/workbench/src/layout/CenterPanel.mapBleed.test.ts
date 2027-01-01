import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const cssPath = join(dirname(fileURLToPath(import.meta.url)), 'CenterPanel.module.css')
const css = readFileSync(cssPath, 'utf8')

/** Collect rule bodies whose selector list mentions `needle`. */
function ruleBodiesFor(selectorNeedle: string, source: string): string[] {
  const bodies: string[] = []
  const re = /([^{}@]+)\{([^}]*)\}/g
  for (const match of source.matchAll(re)) {
    const selectors = match[1] ?? ''
    const body = match[2] ?? ''
    if (selectors.includes(selectorNeedle)) bodies.push(body)
  }
  return bodies
}

describe('CenterPanel mapBleed function-map background', () => {
  it('scopes opaque function-map tabPane backgrounds to .panel:not(.mapBleed)', () => {
    expect(css).toMatch(
      /\.panel:not\(\.mapBleed\)\s+\.tabPane\[data-center-tab-slot='function-map'\]/,
    )
    expect(css).toMatch(/\.panel:not\(\.mapBleed\)\s+\.tabPane\[data-view='function-map'\]/)

    const opaqueBlock = css.match(
      /\.panel:not\(\.mapBleed\)\s+\.tabPane\[data-center-tab-slot='function-map'\],\s*\.panel:not\(\.mapBleed\)\s+\.tabPane\[data-view='function-map'\]\s*\{[^}]*\}/s,
    )
    expect(opaqueBlock?.[0]).toMatch(
      /background:\s*var\(--surface-canvas,\s*var\(--color-bg-map\)\)/,
    )

    // Any background on these selectors must be gated by `.panel:not(.mapBleed)`.
    // Unscoped backgrounds tie specificity with `.mapBleed .tabPane` and win by source order,
    // occluding FunctionMapBleedLayer (z-index 2) under the z-index 3 chrome stack.
    for (const needle of [
      "data-center-tab-slot='function-map'",
      "data-view='function-map'",
    ]) {
      for (const match of css.matchAll(/([^{}@]+)\{([^}]*)\}/g)) {
        const selectors = match[1] ?? ''
        const body = match[2] ?? ''
        if (!selectors.includes(needle)) continue
        if (!/background\s*:/.test(body)) continue
        expect(selectors).toMatch(/\.panel:not\(\.mapBleed\)/)
      }
    }
  })

  it('keeps .mapBleed .tabPane transparent so FunctionMapBleedLayer is never occluded', () => {
    const bleedBodies = ruleBodiesFor('.mapBleed .tabPane', css)
    expect(bleedBodies.length).toBeGreaterThan(0)
    expect(bleedBodies.some((body) => /background:\s*transparent/.test(body))).toBe(true)
  })
})
