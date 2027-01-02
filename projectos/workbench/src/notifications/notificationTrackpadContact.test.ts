import { describe, expect, it } from 'vitest'
import {
  NS_EVENT_PHASE_BEGAN,
  NS_EVENT_PHASE_CANCELLED,
  NS_EVENT_PHASE_CHANGED,
  NS_EVENT_PHASE_ENDED,
  NS_EVENT_PHASE_NONE,
  NS_EVENT_PHASE_STATIONARY,
  isTrackpadContactActive,
  isTrackpadContactEnded,
  isTrackpadMomentum,
} from './notificationTrackpadContact'

describe('notificationTrackpadContact', () => {
  it('treats began, stationary, and changed as still operating', () => {
    expect(isTrackpadContactActive(NS_EVENT_PHASE_BEGAN)).toBe(true)
    expect(isTrackpadContactActive(NS_EVENT_PHASE_STATIONARY)).toBe(true)
    expect(isTrackpadContactActive(NS_EVENT_PHASE_CHANGED)).toBe(true)
    expect(isTrackpadContactActive(NS_EVENT_PHASE_ENDED)).toBe(false)
  })

  it('ends operating state only after fingers leave or cancel', () => {
    expect(isTrackpadContactEnded(NS_EVENT_PHASE_ENDED)).toBe(true)
    expect(isTrackpadContactEnded(NS_EVENT_PHASE_CANCELLED)).toBe(true)
    expect(isTrackpadContactEnded(NS_EVENT_PHASE_STATIONARY)).toBe(false)
  })

  it('ignores post-lift momentum as contact', () => {
    expect(
      isTrackpadMomentum({ phase: NS_EVENT_PHASE_NONE, momentumPhase: NS_EVENT_PHASE_CHANGED }),
    ).toBe(true)
    expect(
      isTrackpadMomentum({ phase: NS_EVENT_PHASE_CHANGED, momentumPhase: NS_EVENT_PHASE_NONE }),
    ).toBe(false)
  })
})
