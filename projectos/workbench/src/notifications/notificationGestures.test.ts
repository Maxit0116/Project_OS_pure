import { describe, expect, it } from 'vitest'
import {
  canGestureDismiss,
  clampSwipeOffset,
  isTrackpadHorizontalSwipe,
} from './notificationGestures'

describe('notificationGestures', () => {
  it('clamps toast offsets to right-only by default when allowLeft false', () => {
    expect(clampSwipeOffset(-40, 'toast', { allowLeft: false })).toBe(0)
    expect(clampSwipeOffset(200, 'toast', { allowLeft: false })).toBe(160)
  })

  it('clamps stack offsets into Clear rail and archive overshoot', () => {
    expect(clampSwipeOffset(-100, 'stack')).toBe(-72)
    expect(clampSwipeOffset(200, 'stack')).toBe(180)
  })

  it('accepts pixel horizontal trackpad swipes and rejects mouse/shift wheel', () => {
    expect(
      isTrackpadHorizontalSwipe({ deltaX: 40, deltaY: 5, deltaMode: 0, shiftKey: false }),
    ).toBe(true)
    expect(
      isTrackpadHorizontalSwipe({ deltaX: 5, deltaY: 40, deltaMode: 0, shiftKey: false }),
    ).toBe(false)
    expect(
      isTrackpadHorizontalSwipe({ deltaX: 40, deltaY: 0, deltaMode: 1, shiftKey: false }),
    ).toBe(false)
    expect(
      isTrackpadHorizontalSwipe({ deltaX: 40, deltaY: 0, deltaMode: 0, shiftKey: true }),
    ).toBe(false)
  })

  it('enforces a short post-appear gesture guard', () => {
    const createdAt = 1_000
    expect(canGestureDismiss(createdAt, 1_200)).toBe(false)
    expect(canGestureDismiss(createdAt, 1_400)).toBe(true)
  })
})
