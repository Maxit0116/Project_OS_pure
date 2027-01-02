import { describe, expect, it } from 'vitest'
import { DEFAULT_ORG_V2_FIXTURE } from '../state/fixtures'
import {
  buildSpotlightTarget,
  isSpotlightDimmed,
  isSpotlightFocused,
  shouldAnimateSpotlight,
} from './focusContextCamera'

describe('focusContextCamera', () => {
  it('spotlights clone with blueprint + sibling neighbors', () => {
    const spotlight = buildSpotlightTarget(DEFAULT_ORG_V2_FIXTURE, {
      cloneId: 'clone_agent_v14_loop',
    })
    expect(spotlight.podId).toBe('pod_engineering')
    expect(spotlight.blueprintId).toBe('nbp_project_os_engineer')
    expect(spotlight.cloneId).toBe('clone_agent_v14_loop')
    expect(spotlight.neighborCloneIds).toContain('clone_graph_ui')
    expect(spotlight.neighborBlueprintIds).toContain('nbp_graph_systems')
  })

  it('dims unrelated nodes while keeping focused + neighbors', () => {
    const spotlight = buildSpotlightTarget(DEFAULT_ORG_V2_FIXTURE, {
      cloneId: 'clone_agent_v14_loop',
    })
    expect(isSpotlightFocused(spotlight, 'clone', 'clone_agent_v14_loop')).toBe(true)
    expect(isSpotlightDimmed(spotlight, 'clone', 'clone_agent_v14_loop')).toBe(false)
    expect(isSpotlightDimmed(spotlight, 'clone', 'clone_graph_ui')).toBe(false)
    expect(isSpotlightDimmed(spotlight, 'clone', 'clone_vitest_sweep')).toBe(true)
    expect(isSpotlightDimmed(spotlight, 'pod', 'pod_qa')).toBe(true)
  })

  it('respects reduced motion for spotlight animation', () => {
    expect(shouldAnimateSpotlight(true)).toBe(false)
    expect(shouldAnimateSpotlight(false)).toBe(true)
  })
})
