/**
 * Shared Mac-style notification gesture helpers.
 * Trackpad two-finger horizontal swipe drives dismiss/Clear;
 * mouse wheel (incl. Shift+wheel) never does.
 */

import { NOTIFICATION_MIN_LINGER_MS } from './notificationCenterTypes'

export const NOTIFICATION_GESTURE_SETTLE_MS = 120
/** Vertical scroll wins unless horizontal delta clearly dominates. */
export const NOTIFICATION_WHEEL_HORIZONTAL_RATIO = 0.6

export type NotificationSwipeMode = 'stack' | 'toast'

export function clampSwipeOffset(
  offset: number,
  mode: NotificationSwipeMode,
  options?: { allowLeft?: boolean; maxRight?: number; maxLeft?: number },
): number {
  const maxRight = options?.maxRight ?? (mode === 'toast' ? 160 : 180)
  const maxLeft =
    options?.allowLeft === false ? 0 : (options?.maxLeft ?? -72)
  return Math.max(maxLeft, Math.min(maxRight, offset))
}

/**
 * True when the wheel event looks like a trackpad horizontal swipe,
 * not a mouse wheel (or Shift+wheel remapped to deltaX).
 */
export function isTrackpadHorizontalSwipe(
  event: Pick<WheelEvent, 'deltaX' | 'deltaY' | 'deltaMode' | 'shiftKey'>,
  horizontalRatio = NOTIFICATION_WHEEL_HORIZONTAL_RATIO,
): boolean {
  if (event.shiftKey) return false
  // DOM_DELTA_LINE / PAGE ≈ discrete mouse wheel; trackpads use pixels.
  if (event.deltaMode !== 0) return false
  if (Math.abs(event.deltaX) < Math.abs(event.deltaY) * horizontalRatio) return false
  return Math.abs(event.deltaX) > 0
}

export function canGestureDismiss(createdAt: number, now = Date.now()): boolean {
  return now - createdAt >= NOTIFICATION_MIN_LINGER_MS
}
