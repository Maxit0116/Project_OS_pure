import { describe, expect, it } from 'vitest'
import {
  invertStackFlip,
  stackMotionDurationMs,
  NOTIFICATION_STACK_MOTION_MS,
  NOTIFICATION_STACK_MOTION_STAGGER_MS,
} from './notificationStackMotion'

describe('notificationStackMotion', () => {
  it('inverts a tucked stacked card onto its expanded list slot', () => {
    const first = { left: 400, top: 120, width: 307, height: 80, opacity: 0.64 }
    const last = { left: 400, top: 248, width: 320, height: 96, opacity: 1 }
    const invert = invertStackFlip(first, last)
    expect(invert.transform).toBe('translate(0px, -128px) scale(0.959375, 0.8333333333333334)')
    expect(invert.opacity).toBeCloseTo(0.64)
  })

  it('adds a short stagger so later cards finish after the front card', () => {
    expect(stackMotionDurationMs(1)).toBe(NOTIFICATION_STACK_MOTION_MS)
    expect(stackMotionDurationMs(4)).toBe(
      NOTIFICATION_STACK_MOTION_MS + 3 * NOTIFICATION_STACK_MOTION_STAGGER_MS,
    )
  })
})
