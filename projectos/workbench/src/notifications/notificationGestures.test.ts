import { describe, expect, it } from 'vitest'
import {
  NOTIFICATION_SWIPE_LEFT_TRAVEL_CAP_PX,
  NOTIFICATION_SWIPE_PAINT_GUTTER_PX,
} from './notificationCenterTypes'
import {
  applySwipeDelta,
  canGestureDismiss,
  clampSwipeOffset,
  elasticLeft,
  isTrackpadHorizontalSwipe,
  offsetDeltaFromTrackpadSwipe,
  createSwipeFollowFilter,
  discardSwipeFollowPending,
  isMeaningfulSwipeDelta,
  settleSwipeOffset,
  shapeSwipeFollowDelta,
  shouldConsumeTrackpadSwipe,
  snapEasingForOffset,
  stabilizeSwipeDelta,
  swipeFollowGain,
  swipePressureRatio,
  NOTIFICATION_SNAP_EASING,
  NOTIFICATION_SNAP_SHORT_EASING,
} from './notificationGestures'

describe('notificationGestures', () => {
  it('maps natural trackpad delta so fingers and the card move the same way', () => {
    expect(offsetDeltaFromTrackpadSwipe(24)).toBe(-24)
    expect(offsetDeltaFromTrackpadSwipe(-18)).toBe(18)
  })

  it('elasticLeft provides progressive tanh resistance on the left side', () => {
    // Positive offsets pass through unchanged
    expect(elasticLeft(40, 80)).toBe(40)
    expect(elasticLeft(0, 80)).toBe(0)
    // Near 0: nearly linear
    expect(elasticLeft(-10, 80)).toBeCloseTo(-9.9, 0)
    // At the nominal limit: visual travel is ~24% shorter than raw
    expect(elasticLeft(-80, 80)).toBeCloseTo(-61, 0)
    // Well past: approaches but never equals limit
    const far = elasticLeft(-400, 80)
    expect(far).toBeGreaterThan(-80)
    expect(far).toBeLessThan(-75)
  })

  it('clamps right dismiss overshoot at full card width; left side uses elastic rubber-band', () => {
    expect(clampSwipeOffset(40, 'toast')).toBe(40)
    expect(clampSwipeOffset(200, 'toast')).toBe(200)
    expect(clampSwipeOffset(400, 'toast')).toBe(360)
    // Left side is elastic — no hard clamp; must stay between 0 and -80
    expect(clampSwipeOffset(-90, 'toast')).toBeGreaterThan(-80)
    expect(clampSwipeOffset(-90, 'toast')).toBeLessThan(0)
    expect(clampSwipeOffset(220, 'stack')).toBe(220)
    expect(clampSwipeOffset(-120, 'stack')).toBeGreaterThan(-80)
    expect(clampSwipeOffset(-120, 'stack')).toBeLessThan(0)
  })

  it('commits right dismiss after crossing the 96px settle threshold', () => {
    expect(settleSwipeOffset(95)).toBe('snap')
    expect(settleSwipeOffset(96)).toBe('dismiss')
    expect(settleSwipeOffset(-40)).toBe('snap')
    expect(settleSwipeOffset(160, { canDismissRight: false })).toBe('snap')
  })

  it('commits a fast rightward flick slightly below the distance threshold', () => {
    expect(settleSwipeOffset(55, { velocityPxPerMs: 0.7 })).toBe('dismiss')
    expect(settleSwipeOffset(40, { velocityPxPerMs: 0.7 })).toBe('snap')
    expect(settleSwipeOffset(55, { velocityPxPerMs: 0.2 })).toBe('snap')
  })

  it('swipePressureRatio returns 0–1 as offset approaches dismiss threshold', () => {
    expect(swipePressureRatio(0)).toBe(0)
    expect(swipePressureRatio(-40)).toBe(0)
    expect(swipePressureRatio(48)).toBeCloseTo(0.5, 1)
    expect(swipePressureRatio(96)).toBe(1)
    expect(swipePressureRatio(200)).toBe(1) // clamped at 1
  })

  describe('applySwipeDelta — incremental sech² elastic model', () => {
    it('right swipe: linear up to full card width, no resistance', () => {
      expect(applySwipeDelta(50, 0, 'toast')).toBe(50)
      expect(applySwipeDelta(200, 0, 'toast')).toBe(200)
      expect(applySwipeDelta(200, 0, 'stack')).toBe(200)
      expect(applySwipeDelta(400, 0, 'stack')).toBe(360)
      // Right from deep left position: full speed (the defining no-dead-zone property)
      expect(applySwipeDelta(10, -100, 'toast')).toBe(-90)
      expect(applySwipeDelta(10, -50, 'toast')).toBe(-40)
    })

    it('left swipe near origin: nearly linear (resistance ≈ 1)', () => {
      const result = applySwipeDelta(-10, 0, 'toast')
      // sech²(0) = 1, so nearly 1:1
      expect(result).toBeCloseTo(-10, 0)
    })

    it('left swipe mid rubber-band: noticeably shorter than raw', () => {
      // At depth=80 (1×limit): sech²(1) ≈ 0.42 — only 42% of raw movement
      const result = applySwipeDelta(-10, -80, 'toast')
      expect(result).toBeGreaterThan(-84.3)  // less than full 10px
      expect(result).toBeCloseTo(-80 - 10 * (1 - Math.tanh(1) ** 2), 2)
    })

    it('left swipe deep rubber-band: very slow, card still moves (no hard stop)', () => {
      // At depth=160 (2×limit): sech²(2) ≈ 0.07 — still perceptibly moving
      const result = applySwipeDelta(-10, -160, 'toast')
      expect(result).toBeGreaterThan(-161)  // moved less than 1px but DID move
      expect(result).toBeLessThan(-160)
    })

    it('caps left travel without shrinking the rubber-band range', () => {
      expect(applySwipeDelta(-400, -239.9, 'toast')).toBe(-NOTIFICATION_SWIPE_LEFT_TRAVEL_CAP_PX)
      expect(NOTIFICATION_SWIPE_PAINT_GUTTER_PX).toBeGreaterThan(NOTIFICATION_SWIPE_LEFT_TRAVEL_CAP_PX)
    })

    it('monotonically increasing resistance — deeper = more compressed', () => {
      const d0 = applySwipeDelta(-10, 0, 'toast') - 0           // delta near 0
      const d40 = applySwipeDelta(-10, -40, 'toast') - (-40)   // delta at depth 40
      const d80 = applySwipeDelta(-10, -80, 'toast') - (-80)   // delta at depth 80
      // All negative (moving left)
      expect(d0).toBeLessThan(0)
      expect(d40).toBeLessThan(0)
      expect(d80).toBeLessThan(0)
      // Each step compresses more: |d0| > |d40| > |d80|
      expect(Math.abs(d0)).toBeGreaterThan(Math.abs(d40))
      expect(Math.abs(d40)).toBeGreaterThan(Math.abs(d80))
    })
  })

  it('drops reverse micro-deltas so the card does not jitter at the rubber-band wall', () => {
    expect(stabilizeSwipeDelta(0.2, 0)).toEqual({ delta: 0, direction: 0 })
    expect(stabilizeSwipeDelta(-8, 0)).toEqual({ delta: -8, direction: -1 })
    expect(stabilizeSwipeDelta(1.2, -1)).toEqual({ delta: 0, direction: -1 })
    expect(stabilizeSwipeDelta(3, -1)).toEqual({ delta: 3, direction: 1 })
  })

  it('keeps consuming a locked horizontal swipe even if one frame is diagonal', () => {
    const noisy = { deltaX: 4, deltaY: 12, deltaMode: 0, shiftKey: false }
    expect(shouldConsumeTrackpadSwipe(noisy, false)).toBe(false)
    expect(shouldConsumeTrackpadSwipe(noisy, true)).toBe(true)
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

  describe('shapeSwipeFollowDelta — short swipe stays proportional', () => {
    it('holds the card still until horizontal intent is committed', () => {
      const first = shapeSwipeFollowDelta(createSwipeFollowFilter(0), 1.4, 16)
      expect(first.delta).toBe(0)
      expect(first.filter.committed).toBe(false)
      const second = shapeSwipeFollowDelta(first.filter, 1.2, 32)
      expect(second.delta).toBe(0)
      expect(second.filter.committed).toBe(false)
    })

    it('a light committed swipe only moves the overflow past the slop', () => {
      const shaped = shapeSwipeFollowDelta(createSwipeFollowFilter(0), -8, 16)
      expect(shaped.filter.committed).toBe(true)
      expect(shaped.delta).toBeCloseTo(-4.5, 5)
    })

    it('keeps a slow deliberate long swipe nearly 1:1 after commit', () => {
      let filter = createSwipeFollowFilter(0)
      let visual = 0
      let now = 0
      for (let i = 0; i < 20; i += 1) {
        now += 16
        const shaped = shapeSwipeFollowDelta(filter, 6, now)
        filter = shaped.filter
        visual += shaped.delta
      }
      // 20 * 6 = 120 raw; minus 3.5 slop; slow gain stays 1
      expect(visual).toBeCloseTo(116.5, 5)
    })

    it('damps a high-velocity flick so the card does not overshoot the fingers', () => {
      expect(swipeFollowGain(6, 16)).toBe(1)
      expect(swipeFollowGain(40, 16)).toBeLessThan(0.75)
      const shaped = shapeSwipeFollowDelta(createSwipeFollowFilter(0), 40, 16)
      expect(shaped.delta).toBeLessThan(28)
      expect(shaped.delta).toBeGreaterThan(8)
    })

    it('caps one frame and drops leftover so later idle frames cannot catch up', () => {
      let filter = createSwipeFollowFilter(0)
      filter = shapeSwipeFollowDelta(filter, 6, 16).filter
      const shaped = shapeSwipeFollowDelta(filter, 40, 48)
      expect(Math.abs(shaped.delta)).toBeLessThanOrEqual(28)
      expect(shaped.filter.pending).toBe(0)
      const idle = shapeSwipeFollowDelta(shaped.filter, 0, 64)
      expect(idle.delta).toBe(0)
    })

    it('does not invent catch-up travel on zero-delta noise after a short swipe', () => {
      const shaped = shapeSwipeFollowDelta(createSwipeFollowFilter(0), -8, 16)
      expect(shaped.delta).toBeCloseTo(-4.5, 5)
      const noise = shapeSwipeFollowDelta(shaped.filter, 0, 32)
      expect(noise.delta).toBe(0)
      const frozen = discardSwipeFollowPending(shaped.filter)
      expect(frozen.pending).toBe(0)
      expect(shapeSwipeFollowDelta(frozen, 0, 48).delta).toBe(0)
    })

    it('treats coasting micro deltas as non-meaningful after a short swipe', () => {
      expect(isMeaningfulSwipeDelta(0.8)).toBe(false)
      expect(isMeaningfulSwipeDelta(2.5)).toBe(true)
      expect(snapEasingForOffset(-12)).toBe(NOTIFICATION_SNAP_EASING)
      expect(snapEasingForOffset(80)).toBe(NOTIFICATION_SNAP_EASING)
      expect(NOTIFICATION_SNAP_SHORT_EASING).toBe(NOTIFICATION_SNAP_EASING)
    })
  })

  it('enforces a short post-appear gesture guard', () => {
    const createdAt = 1_000
    expect(canGestureDismiss(createdAt, 1_200)).toBe(false)
    expect(canGestureDismiss(createdAt, 1_400)).toBe(true)
  })
})
