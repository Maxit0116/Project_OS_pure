import { describe, expect, it } from 'vitest'
import { resolveInitialArchitectureLevel } from './initialArchitectureLevel'

describe('resolveInitialArchitectureLevel', () => {
  it('opens on context even when graph.defaultLevel is component', () => {
    expect(
      resolveInitialArchitectureLevel({
        availableLevels: ['context', 'container', 'component', 'code'],
        architecture: {
          notation: 'c4',
          defaultLevel: 'component',
          layers: [],
        },
      }),
    ).toBe('context')
  })

  it('opens cached graphs on context when that layer exists', () => {
    expect(
      resolveInitialArchitectureLevel({
        availableLevels: ['context', 'component'],
        architecture: {
          notation: 'c4',
          defaultLevel: 'component',
          layers: [],
        },
      }),
    ).toBe('context')
  })

  it('resets to context when switching repos (fresh provider state)', () => {
    // Remounting FunctionMapProvider with a new projectId key re-runs this resolver.
    expect(
      resolveInitialArchitectureLevel({
        availableLevels: ['context', 'container', 'component'],
        architecture: {
          notation: 'c4',
          defaultLevel: 'component',
          layers: [],
        },
        selectedFileOwnerId: null,
      }),
    ).toBe('context')
  })

  it('preserves jumping to code when navigating with a selected file owner', () => {
    expect(
      resolveInitialArchitectureLevel({
        availableLevels: ['context', 'container', 'component', 'code'],
        architecture: {
          notation: 'c4',
          defaultLevel: 'component',
          layers: [],
        },
        selectedFileOwnerId: 'component_auth',
      }),
    ).toBe('code')
  })

  it('falls back when context is unavailable', () => {
    expect(
      resolveInitialArchitectureLevel({
        availableLevels: ['container', 'component'],
        architecture: {
          notation: 'c4',
          defaultLevel: 'component',
          layers: [],
        },
      }),
    ).toBe('component')
  })
})
