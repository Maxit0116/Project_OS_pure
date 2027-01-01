import { describe, expect, it } from 'vitest'
import { applySwipeDelta, settleSwipeOffset } from './notificationGestures'
import { NOTIFICATION_MIN_LINGER_MS } from './notificationCenterTypes'
import { NOTIFICATION_SWIPE_FOLLOWING_FALLBACK_SETTLE_MS } from './notificationSwipeRelease'
import {
  advanceWatchdog,
  applyWindowWheelDeltas,
  beginMouseDragTakeover,
  canMouseDragTakeOver,
  createNotificationSwipeSession,
  engageWindowWheelCapture,
  forceSettleFromBlur,
  liveCanDismissRight,
  onTrackpadContactActive,
  onWheelActivityWhileFollowing,
  shouldForceSettleOnBlur,
} from './notificationSwipeSession'

describe('notificationSwipeSession', () => {
  it('continues driving the card from window wheel after it slides out from under the cursor', () => {
    const started = engageWindowWheelCapture(createNotificationSwipeSession())
    expect(started.windowWheelCapture).toBe(true)

    // Simulate: pointer was on the left half; card translated 80px right and left the cursor.
    // Subsequent deltas arrive on window (not the surface) and must still dismiss.
    const { session, offset } = applyWindowWheelDeltas(
      started,
      [40, 40, 40, 40],
      (current, delta) => applySwipeDelta(delta, current, 'stack'),
      80,
    )

    expect(session.windowWheelCapture).toBe(true)
    expect(session.phase).toBe('following')
    expect(offset).toBeGreaterThanOrEqual(96)
    expect(settleSwipeOffset(offset)).toBe('dismiss')
  })

  it('re-arms (never clears) the watchdog on active trackpad contact', () => {
    let session = engageWindowWheelCapture(createNotificationSwipeSession())
    session = onWheelActivityWhileFollowing(session, 550)
    expect(session.watchdogRemainingMs).toBe(550)

    // FATAL Root Cause B: active contact used to clearWheelSettleTimer().
    // It must re-arm instead.
    session = onTrackpadContactActive(session, NOTIFICATION_SWIPE_FOLLOWING_FALLBACK_SETTLE_MS)
    expect(session.watchdogRemainingMs).toBe(NOTIFICATION_SWIPE_FOLLOWING_FALLBACK_SETTLE_MS)
    expect(session.contactHeld).toBe(true)

    const mid = advanceWatchdog(session, 200)
    expect(mid.settled).toBe(false)
    expect(mid.session.watchdogRemainingMs).toBe(
      NOTIFICATION_SWIPE_FOLLOWING_FALLBACK_SETTLE_MS - 200,
    )

    // Another contact pulse re-arms fully.
    const rearmed = onTrackpadContactActive(mid.session)
    expect(rearmed.watchdogRemainingMs).toBe(NOTIFICATION_SWIPE_FOLLOWING_FALLBACK_SETTLE_MS)

    const settled = advanceWatchdog(rearmed, NOTIFICATION_SWIPE_FOLLOWING_FALLBACK_SETTLE_MS)
    expect(settled.settled).toBe(true)
    expect(settled.session.phase).toBe('snapping')
    expect(settled.session.windowWheelCapture).toBe(false)
  })

  it('forces settle on window blur so a card cannot stay stuck mid-swipe', () => {
    const following = onWheelActivityWhileFollowing(
      engageWindowWheelCapture(createNotificationSwipeSession()),
    )
    expect(shouldForceSettleOnBlur(following)).toBe(true)
    const settled = forceSettleFromBlur(following)
    expect(settled.phase).toBe('snapping')
    expect(settled.windowWheelCapture).toBe(false)
    expect(settled.watchdogRemainingMs).toBeNull()
    expect(settled.gestureLocked).toBe(false)
  })

  it('does not freeze during slow trackpad pauses while contact remains held', () => {
    let session = engageWindowWheelCapture(createNotificationSwipeSession())
    session = onTrackpadContactActive(session)
    // Slow pause: watchdog remains armed, phase stays following (no coast freeze).
    const paused = advanceWatchdog(session, 120)
    expect(paused.settled).toBe(false)
    expect(paused.session.phase).toBe('following')
    expect(paused.session.contactHeld).toBe(true)
    expect(paused.session.windowWheelCapture).toBe(true)
  })

  it('allows mouse drag takeover after a stuck trackpad gestureLock', () => {
    let session = engageWindowWheelCapture(createNotificationSwipeSession())
    session = {
      ...session,
      gestureLocked: true,
      swipeActive: true,
      phase: 'following',
    }
    expect(canMouseDragTakeOver(session)).toBe(true)
    const taken = beginMouseDragTakeover(session)
    expect(taken.gestureLocked).toBe(false)
    expect(taken.windowWheelCapture).toBe(false)
    expect(taken.releaseLocked).toBe(false)
  })

  it('evaluates dismiss eligibility with live Date.now() at settle time', () => {
    const createdAt = 1_000
    // Stale render-time boolean at 240ms would be false (240 < 300).
    expect(liveCanDismissRight({ createdAt, now: createdAt + 240 })).toBe(false)
    // Live evaluation at settle (e.g. 400ms later) must allow dismiss.
    expect(
      liveCanDismissRight({
        createdAt,
        now: createdAt + NOTIFICATION_MIN_LINGER_MS + 50,
      }),
    ).toBe(true)
  })
})
