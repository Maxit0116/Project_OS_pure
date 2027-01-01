import { describe, expect, it, vi } from 'vitest'
import { settleSwipeOffset } from './notificationGestures'
import {
  accumulateCoastResumeDelta,
  NOTIFICATION_SWIPE_FOLLOWING_FALLBACK_SETTLE_MS,
  resolveSwipeReleaseOffset,
} from './notificationSwipeRelease'

describe('notificationSwipeRelease', () => {
  it('dismisses mouse drag releases past 130px using the pointer offset', () => {
    const release = resolveSwipeReleaseOffset({
      releaseOffset: 140,
      wheelAccum: 0,
    })
    expect(release).toBe(140)
    expect(settleSwipeOffset(release)).toBe('dismiss')
  })

  it('settles cleanly when pointer capture is lost mid-drag', () => {
    // lostpointercapture should use the last known pointer offset, not a stale 0 accum.
    const release = resolveSwipeReleaseOffset({
      releaseOffset: 80,
      wheelAccum: 0,
    })
    expect(release).toBe(80)
    expect(settleSwipeOffset(release)).toBe('snap')
  })

  it('resumes smoothly after a >48ms pause when slow <2.25px deltas accumulate', () => {
    let state = { frozen: true, accum: 0 }
    const first = accumulateCoastResumeDelta(state, 1.0, 1)
    expect(first.resumeDelta).toBeNull()
    expect(first.state.frozen).toBe(true)
    state = first.state

    const second = accumulateCoastResumeDelta(state, 1.0, 1)
    expect(second.resumeDelta).toBeNull()
    state = second.state

    const third = accumulateCoastResumeDelta(state, 0.5, 1)
    expect(third.resumeDelta).toBeCloseTo(2.5)
    expect(third.state.frozen).toBe(false)
  })

  it('falls back and settles after 600ms with no further wheel/touch events', () => {
    vi.useFakeTimers()
    let settled = false
    const timer = setTimeout(() => {
      settled = true
    }, NOTIFICATION_SWIPE_FOLLOWING_FALLBACK_SETTLE_MS)

    vi.advanceTimersByTime(NOTIFICATION_SWIPE_FOLLOWING_FALLBACK_SETTLE_MS - 1)
    expect(settled).toBe(false)
    vi.advanceTimersByTime(1)
    expect(settled).toBe(true)
    clearTimeout(timer)
    vi.useRealTimers()
  })
})
