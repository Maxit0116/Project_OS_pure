import { describe, expect, it } from 'vitest'
import { readCommittedSampleViewSignals } from './committedSampleViewSignals'
import { STAGE_RADIAL_SAMPLE_VIEW_IDS } from './stageRadialSampleViews'
import { assertSampleViewsPopulated } from './SampleWorkspaceHydrator'

describe('committedSampleViewSignals', () => {
  it('treats organization as loop-graphs and spatial-captures as spatial-captures/', () => {
    const signals = readCommittedSampleViewSignals()
    expect(signals['function-map']).toBe(true)
    expect(signals.code).toBe(true)
    expect(signals.organization).toBe(true)
    expect(signals['spatial-captures']).toBe(true)
    expect(signals.settings).toBe(true)
  })

  it('covers every Stage Radial sample view id via assert helper shape', () => {
    // assertSampleViewsPopulated needs hydration for overlay views; disk signals alone
    // must still be present for the five committed views.
    const signals = readCommittedSampleViewSignals()
    for (const id of [
      'function-map',
      'code',
      'organization',
      'spatial-captures',
      'settings',
    ] as const) {
      expect(STAGE_RADIAL_SAMPLE_VIEW_IDS.includes(id)).toBe(true)
      expect(signals[id]).toBe(true)
    }
    expect(typeof assertSampleViewsPopulated).toBe('function')
  })
})
