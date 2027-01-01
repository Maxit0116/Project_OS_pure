/**
 * Pure session helpers for Mac Notification Center swipe physics.
 * Kept free of React/DOM so unit tests can lock the fatal stuck-mid-swipe cases.
 */

import { canGestureDismiss } from './notificationGestures'
import { NOTIFICATION_SWIPE_FOLLOWING_FALLBACK_SETTLE_MS } from './notificationSwipeRelease'

export type SwipeSessionPhase =
  | 'idle'
  | 'following'
  | 'snapping'
  | 'exiting-right'
  | 'exiting-left'

export interface NotificationSwipeSession {
  phase: SwipeSessionPhase
  swipeActive: boolean
  gestureLocked: boolean
  windowWheelCapture: boolean
  contactHeld: boolean
  sawContactThisGesture: boolean
  releaseLocked: boolean
  /** Milliseconds remaining on the settle watchdog; null when disarmed. */
  watchdogRemainingMs: number | null
}

export function createNotificationSwipeSession(
  phase: SwipeSessionPhase = 'idle',
): NotificationSwipeSession {
  return {
    phase,
    swipeActive: false,
    gestureLocked: false,
    windowWheelCapture: false,
    contactHeld: false,
    sawContactThisGesture: false,
    releaseLocked: false,
    watchdogRemainingMs: null,
  }
}

/** Once a horizontal wheel swipe engages, capture further wheels on window. */
export function engageWindowWheelCapture(
  session: NotificationSwipeSession,
): NotificationSwipeSession {
  if (session.phase === 'exiting-right' || session.phase === 'exiting-left') {
    return session
  }
  return {
    ...session,
    swipeActive: true,
    gestureLocked: true,
    phase: session.phase === 'idle' || session.phase === 'snapping' ? 'following' : session.phase,
    windowWheelCapture: true,
  }
}

/**
 * Active trackpad contact must RE-ARM the watchdog, never clear it.
 * Clearing here was FATAL Root Cause B (stuck mid-swipe with no settle timer).
 */
export function onTrackpadContactActive(
  session: NotificationSwipeSession,
  settleMs = NOTIFICATION_SWIPE_FOLLOWING_FALLBACK_SETTLE_MS,
): NotificationSwipeSession {
  return {
    ...session,
    contactHeld: true,
    sawContactThisGesture: true,
    watchdogRemainingMs: settleMs,
  }
}

/** Wheel activity while following also re-arms the watchdog. */
export function onWheelActivityWhileFollowing(
  session: NotificationSwipeSession,
  settleMs = NOTIFICATION_SWIPE_FOLLOWING_FALLBACK_SETTLE_MS,
): NotificationSwipeSession {
  const next = engageWindowWheelCapture(session)
  return {
    ...next,
    watchdogRemainingMs: settleMs,
  }
}

export function shouldForceSettleOnBlur(session: NotificationSwipeSession): boolean {
  if (session.phase === 'exiting-right' || session.phase === 'exiting-left') return false
  return session.swipeActive || session.phase === 'following'
}

export function forceSettleFromBlur(
  session: NotificationSwipeSession,
): NotificationSwipeSession {
  if (!shouldForceSettleOnBlur(session)) return session
  return {
    ...session,
    contactHeld: false,
    gestureLocked: false,
    windowWheelCapture: false,
    watchdogRemainingMs: null,
    releaseLocked: true,
    swipeActive: false,
    phase: 'snapping',
  }
}

/**
 * Mouse pointer drag may take over any non-exiting card — never permanently
 * blocked by a stale trackpad gestureLocked after a missed touch-end.
 */
export function canMouseDragTakeOver(session: NotificationSwipeSession): boolean {
  return session.phase !== 'exiting-right' && session.phase !== 'exiting-left'
}

export function beginMouseDragTakeover(
  session: NotificationSwipeSession,
): NotificationSwipeSession {
  if (!canMouseDragTakeOver(session)) return session
  return {
    ...session,
    gestureLocked: false,
    contactHeld: false,
    sawContactThisGesture: false,
    releaseLocked: false,
    windowWheelCapture: false,
    watchdogRemainingMs: null,
    swipeActive: false,
  }
}

/**
 * Live dismiss eligibility — evaluate with Date.now() at settle time, not a
 * stale boolean captured when the enter animation scheduled at 240ms.
 */
export function liveCanDismissRight(options: {
  createdAt: number
  now?: number
  muted?: boolean
  canDismissRight?: boolean
}): boolean {
  if (options.muted) return true
  if (options.canDismissRight === false) return false
  return canGestureDismiss(options.createdAt, options.now ?? Date.now())
}

/**
 * Simulate wheel deltas arriving on window after the card has translated out
 * from under the stationary cursor (FATAL Root Cause A).
 */
export function applyWindowWheelDeltas(
  session: NotificationSwipeSession,
  deltas: number[],
  applyDelta: (current: number, delta: number) => number,
  startOffset = 0,
): { session: NotificationSwipeSession; offset: number } {
  let next = engageWindowWheelCapture(session)
  let offset = startOffset
  for (const delta of deltas) {
    offset = applyDelta(offset, delta)
    next = onWheelActivityWhileFollowing(next)
  }
  return { session: next, offset }
}

/** Advance the watchdog clock; settle when it elapses with no re-arm. */
export function advanceWatchdog(
  session: NotificationSwipeSession,
  elapsedMs: number,
): { session: NotificationSwipeSession; settled: boolean } {
  if (session.watchdogRemainingMs == null) {
    return { session, settled: false }
  }
  const remaining = session.watchdogRemainingMs - elapsedMs
  if (remaining > 0) {
    return {
      session: { ...session, watchdogRemainingMs: remaining },
      settled: false,
    }
  }
  return {
    session: {
      ...session,
      watchdogRemainingMs: null,
      contactHeld: false,
      gestureLocked: false,
      windowWheelCapture: false,
      releaseLocked: true,
      swipeActive: false,
      phase: 'snapping',
    },
    settled: true,
  }
}

