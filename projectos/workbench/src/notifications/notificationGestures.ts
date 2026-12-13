/**
 * Shared Mac-style notification gesture helpers.
 * Trackpad two-finger horizontal swipe drives follow + dismiss;
 * mouse wheel (incl. Shift+wheel) never does.
 */

import {
  NOTIFICATION_MIN_LINGER_MS,
  NOTIFICATION_SWIPE_DISMISS_THRESHOLD_PX,
  NOTIFICATION_SWIPE_LEFT_MAX_PX,
} from './notificationCenterTypes'

/**
 * Fallback settle delay when native trackpad contact is unavailable.
 * Long enough to survive a brief mid-swipe pause without snapping back prematurely.
 */
export const NOTIFICATION_GESTURE_SETTLE_MS = 480
/** Vertical scroll wins unless horizontal delta clearly dominates. */
export const NOTIFICATION_WHEEL_HORIZONTAL_RATIO = 0.6

/**
 * CSS cubic-bezier for the snap-back spring.
 * Slight overshoot (springiness) replicates macOS notification spring physics.
 */
export const NOTIFICATION_SNAP_EASING = 'cubic-bezier(0.34, 1.56, 0.64, 1)' as const

export type NotificationSwipeMode = 'stack' | 'toast'

/**
 * Map a WheelEvent deltaX onto card translation.
 * macOS natural trackpad: fingers left → positive deltaX. The card follows the fingers.
 */
export function offsetDeltaFromTrackpadSwipe(deltaX: number): number {
  return -deltaX
}

/**
 * Elastic rubber-band clamp for the left side (negative offsets).
 *
 * Uses tanh so resistance is progressive — nearly linear near 0, asymptotically
 * approaches `limitPx` without ever hard-stopping. This replicates macOS
 * Notification Center's "pressure feel" when you try to swipe a card too far left.
 *
 * @example
 *   elasticLeft(-40, 80) ≈ -34  (some resistance)
 *   elasticLeft(-80, 80) ≈ -61  (clear resistance, ~24% shorter than raw)
 *   elasticLeft(-200, 80) ≈ -78 (very slow, approaching soft limit)
 */
export function elasticLeft(raw: number, limitPx: number): number {
  if (raw >= 0) return raw
  const x = -raw
  return -(limitPx * Math.tanh(x / limitPx))
}

export function clampSwipeOffset(
  offset: number,
  mode: NotificationSwipeMode,
  options?: { maxRight?: number; maxLeft?: number },
): number {
  const elasticLimit = options?.maxLeft != null ? -options.maxLeft : NOTIFICATION_SWIPE_LEFT_MAX_PX
  const maxRight = options?.maxRight ?? (mode === 'toast' ? 160 : 180)
  // Left side: elastic rubber-band (never truly hard-stops)
  const clamped = offset < 0 ? elasticLeft(offset, elasticLimit) : Math.min(offset, maxRight)
  return clamped
}

/**
 * Apply a **single trackpad wheel delta** to the current card offset using
 * incremental sech² resistance — the derivative of tanh.
 *
 * ### Why this model, not `elasticLeft(accumulated_total)`
 *
 * The one-shot clamp approach stores elastic values in `wheelAccum` and re-applies
 * the elastic formula on the *next* event, compressing an already-compressed number.
 * This "double elastic" makes the card reach an apparent hard stop at ~½ the intended
 * limit, and reversing direction barely moves the card (a large dead zone).
 *
 * The incremental model fixes both:
 * - `wheelAccum` **is** the visual position — no separate clamp step.
 * - Each left-delta is scaled by `sech²(depth / limit)`, which approaches 0 smoothly
 *   instead of hard-stopping.  Integral over infinite left travel = `limit * tanh(∞)`
 *   = `limit`, so the asymptote is still the same `NOTIFICATION_SWIPE_LEFT_MAX_PX` limit.
 * - Reversing (right delta) has **zero resistance** — card responds immediately,
 *   no dead zone.
 *
 * ```
 * depth 0   → resistance 1.00  (full speed)
 * depth 40  → resistance 0.79  (slight slowdown)
 * depth 80  → resistance 0.42  (clear elastic feel — the "pressure wall")
 * depth 120 → resistance 0.14  (almost stopped)
 * depth 160 → resistance 0.04  (nearly at limit, still perceptibly moving)
 * ```
 *
 * Use this for **wheel events** (incremental deltas).
 * Use `clampSwipeOffset` for **pointer drag** (applied once to the full raw travel).
 */
export function applySwipeDelta(
  rawDelta: number,
  currentVisualOffset: number,
  mode: NotificationSwipeMode,
): number {
  if (rawDelta >= 0) {
    // Right swipe: no resistance; cap at the dismiss-travel maximum.
    const maxRight = mode === 'toast' ? 160 : 180
    return Math.min(maxRight, currentVisualOffset + rawDelta)
  }
  // Left swipe: elastic resistance based on current visual depth.
  const depth = Math.max(0, -currentVisualOffset)
  const limit = NOTIFICATION_SWIPE_LEFT_MAX_PX
  // sech²(x) = 1 − tanh²(x): 1 at the origin, asymptotes toward 0.
  const resistance = 1 - Math.tanh(depth / limit) ** 2
  const next = currentVisualOffset + rawDelta * resistance
  // Soft absolute floor — prevents absurd values after extreme continuous left swipes.
  return Math.max(-(limit * 3), next)
}

/**
 * Returns a 0–1 ratio of how far along the right-swipe dismiss journey the card is.
 * 0 = at rest or swiping left, 1 = at or past dismiss threshold.
 * Used for progressive visual feedback ("pressure feel").
 */
export function swipePressureRatio(offset: number, threshold = NOTIFICATION_SWIPE_DISMISS_THRESHOLD_PX): number {
  if (offset <= 0) return 0
  return Math.min(1, offset / threshold)
}

export type SwipeSettleResult = 'dismiss' | 'snap'

/**
 * Commit only on release/settle: right past threshold dismisses;
 * otherwise (including any left travel) snap back to rest.
 */
export function settleSwipeOffset(
  offset: number,
  options?: { canDismissRight?: boolean; threshold?: number },
): SwipeSettleResult {
  const canDismissRight = options?.canDismissRight ?? true
  const threshold = options?.threshold ?? NOTIFICATION_SWIPE_DISMISS_THRESHOLD_PX
  if (canDismissRight && offset >= threshold) return 'dismiss'
  return 'snap'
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
