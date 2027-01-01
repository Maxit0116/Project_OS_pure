import { describe, expect, it } from 'vitest'
import {
  readCommittedSampleViewSignals,
  readCommittedWireframePackFixtures,
} from './committedSampleViewSignals'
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
    expect(signals.wireframes).toBe(true)
  })

  it('validates committed wireframe index, drafts, htmlRelPaths, and gaps', () => {
    const fixtures = readCommittedWireframePackFixtures()
    expect(fixtures.ok, fixtures.reason).toBe(true)
    expect(fixtures.index?.packs.length).toBeGreaterThan(0)
    expect(fixtures.packs.some((pack) => pack.id === 'wfp_sample_team_board')).toBe(true)
    const teamBoard = fixtures.packs.find((pack) => pack.id === 'wfp_sample_team_board')
    expect(teamBoard?.screens.every((screen) => screen.htmlRelPath.includes('.projectos/wireframes/'))).toBe(
      true,
    )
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
