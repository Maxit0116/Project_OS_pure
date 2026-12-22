import { describe, expect, it } from 'vitest'

import { isDiagramFallbackMock } from './diagramFallbackMock'

describe('isDiagramFallbackMock', () => {
  it('is true when the structured flag is set', () => {
    expect(isDiagramFallbackMock({ isFallbackMock: true })).toBe(true)
  })

  it('detects legacy sample HTML without the flag', () => {
    expect(
      isDiagramFallbackMock(
        {},
        '<svg></svg><text>Generated without a live model (mock / fallback)</text>',
      ),
    ).toBe(true)
  })

  it('is false for live model diagrams', () => {
    expect(isDiagramFallbackMock({}, '<svg><title>Architecture</title></svg>')).toBe(
      false,
    )
    expect(isDiagramFallbackMock(undefined, null)).toBe(false)
  })
})
