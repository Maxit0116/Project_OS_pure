import { describe, expect, it } from 'vitest'
import { overlayPromptSurface } from './mainPromptSurfaceRegistry'

describe('overlayPromptSurface', () => {
  it('maps a wireframe overlay to the wireframe surface', () => {
    expect(overlayPromptSurface('wireframe')).toBe('wireframe')
  })

  it('maps diagram and reminder overlays to their own surfaces', () => {
    expect(overlayPromptSurface('diagram')).toBe('diagram')
    expect(overlayPromptSurface('reminder')).toBe('reminder')
  })

  it('ignores hidden session and loop overlay keys', () => {
    expect(overlayPromptSurface('none')).toBeNull()
    expect(overlayPromptSurface('session')).toBeNull()
    expect(overlayPromptSurface('loop')).toBeNull()
  })
})
