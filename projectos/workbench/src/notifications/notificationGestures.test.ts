import { describe, expect, it } from 'vitest'
import {
  applySwipeDelta,
  canGestureDismiss,
  clampSwipeOffset,
  elasticLeft,
  isTrackpadHorizontalSwipe,
  offsetDeltaFromTrackpadSwipe,
  settleSwipeOffset,
  swipePressureRatio,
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

  it('clamps right dismiss overshoot; left side uses elastic rubber-band', () => {
    expect(clampSwipeOffset(40, 'toast')).toBe(40)
    expect(clampSwipeOffset(200, 'toast')).toBe(160)
    // Left side is elastic — no hard clamp; must stay between 0 and -80
    expect(clampSwipeOffset(-90, 'toast')).toBeGreaterThan(-80)
    expect(clampSwipeOffset(-90, 'toast')).toBeLessThan(0)
    expect(clampSwipeOffset(220, 'stack')).toBe(180)
    expect(clampSwipeOffset(-120, 'stack')).toBeGreaterThan(-80)
    expect(clampSwipeOffset(-120, 'stack')).toBeLessThan(0)
  })

  it('commits right dismiss only after crossing the 130px settle threshold', () => {
    expect(settleSwipeOffset(129)).toBe('snap')
    expect(settleSwipeOffset(130)).toBe('dismiss')
    expect(settleSwipeOffset(-40)).toBe('snap')
    expect(settleSwipeOffset(160, { canDismissRight: false })).toBe('snap')
  })

  it('swipePressureRatio returns 0–1 as offset approaches dismiss threshold', () => {
    expect(swipePressureRatio(0)).toBe(0)
    expect(swipePressureRatio(-40)).toBe(0)
    expect(swipePressureRatio(65)).toBeCloseTo(0.5, 1)
    expect(swipePressureRatio(130)).toBe(1)
    expect(swipePressureRatio(200)).toBe(1) // clamped at 1
  })

  describe('applySwipeDelta — incremental sech² elastic model', () => {
    it('right swipe: linear up to cap, no resistance', () => {
      expect(applySwipeDelta(50, 0, 'toast')).toBe(50)
      // maxRight for toast = 160
      expect(applySwipeDelta(200, 0, 'toast')).toBe(160)
      // maxRight for stack = 180
      expect(applySwipeDelta(200, 0, 'stack')).toBe(180)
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
