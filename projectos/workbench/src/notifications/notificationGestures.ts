/**
 * Shared Mac-style notification gesture helpers.
 * Trackpad two-finger horizontal swipe drives follow + dismiss;
 * mouse wheel (incl. Shift+wheel) never does.
 */

import {
  NOTIFICATION_MIN_LINGER_MS,
  NOTIFICATION_SWIPE_DISMISS_THRESHOLD_PX,
  NOTIFICATION_SWIPE_LEFT_MAX_PX,
  NOTIFICATION_SWIPE_LEFT_TRAVEL_CAP_PX,
  NOTIFICATION_SWIPE_RIGHT_TRAVEL_MAX_PX,
} from './notificationCenterTypes'

/**
 * Idle debounce settle when native trackpad contact IPC is unavailable.
 * Brief mid-swipe pauses must not snap back; silence after lift must settle.
 */
export const NOTIFICATION_GESTURE_SETTLE_MS = 180
/** Vertical scroll wins unless horizontal delta clearly dominates. */
export const NOTIFICATION_WHEEL_HORIZONTAL_RATIO = 0.6
/** Ignore sub-pixel trackpad noise so the card does not shimmer in place. */
export const NOTIFICATION_SWIPE_NOISE_PX = 0.35
/**
 * Opposite-direction micro deltas are treated as noise once a direction is locked.
 * Intentional reverses still pass as soon as they exceed this threshold.
 */
export const NOTIFICATION_SWIPE_REVERSE_NOISE_PX = 1.75
/** After settle, ignore leftover momentum wheel so the card does not yank back out. */
export const NOTIFICATION_SWIPE_MOMENTUM_LOCKOUT_MS = 90
/**
 * After the snap animation completes, macOS momentum events can still arrive for
 * up to ~1-2 seconds and would restart the following phase (visible micro-motion
 * from home).  Absorb them silently for this window.  A fresh live contact (new
 * intentional swipe) clears this lockout immediately so back-to-back swipes are
 * never blocked.
 */
export const NOTIFICATION_SWIPE_POST_SNAP_LOCKOUT_MS = 400
/**
 * Hold the card still until horizontal intent is clear.
 * Stops a light swipe from twitching the wrong way on the first noisy pixels.
 */
export const NOTIFICATION_SWIPE_COMMIT_PX = 3.5
/** Cap one follow step so a coalesced flick cannot teleport the card. */
export const NOTIFICATION_SWIPE_MAX_STEP_PX = 28
/** Above this speed (~1800 px/s) a short flick is damped instead of overshooting. */
export const NOTIFICATION_SWIPE_FLICK_VELOCITY = 1.8
/**
 * Fast rightward flick (px/ms) commits dismiss even slightly below the distance
 * threshold — Mac Notification Center style.
 */
export const NOTIFICATION_SWIPE_FLICK_COMMIT_VELOCITY = 0.55
/** Minimum travel fraction of threshold required for a velocity flick commit. */
export const NOTIFICATION_SWIPE_FLICK_COMMIT_MIN_RATIO = 0.55
/**
 * @deprecated Brittle 48ms coast-freeze removed. Kept so older tests can import
 * the name; prefer native NSEventPhase or NOTIFICATION_GESTURE_SETTLE_MS.
 */
export const NOTIFICATION_SWIPE_MOTION_IDLE_MS = 180
/** Delta that counts as real motion (resume after a coast freeze). */
export const NOTIFICATION_SWIPE_MOTION_RESUME_PX = 2.25
/**
 * Legacy threshold kept for tests / callers. Snap-back no longer switches to a
 * spring: overshoot (cubic-bezier y>1) read as a two-stage "收回→弹出→回位".
 */
export const NOTIFICATION_SWIPE_SHORT_SNAP_PX = 48

/**
 * Single snap-back curve for every release distance.
 * Ease-out only — never overshoot past home (that looked like a second bounce).
 * Softer than (0.22, 1, 0.36, 1): less front-loaded so the magnetic pull feels gentler.
 */
export const NOTIFICATION_SNAP_EASING = 'cubic-bezier(0.33, 1, 0.68, 1)' as const
/** @deprecated Alias of NOTIFICATION_SNAP_EASING — one curve for all snaps. */
export const NOTIFICATION_SNAP_SHORT_EASING = NOTIFICATION_SNAP_EASING

export function snapEasingForOffset(_offset: number): string {
  return NOTIFICATION_SNAP_EASING
}

/** True when a stabilized delta is large enough to count as intentional motion. */
export function isMeaningfulSwipeDelta(delta: number): boolean {
  return Math.abs(delta) >= NOTIFICATION_SWIPE_MOTION_RESUME_PX
}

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
  void mode
  const elasticLimit = options?.maxLeft != null ? -options.maxLeft : NOTIFICATION_SWIPE_LEFT_MAX_PX
  const maxRight = options?.maxRight ?? NOTIFICATION_SWIPE_RIGHT_TRAVEL_MAX_PX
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
  void mode
  if (rawDelta >= 0) {
    // Right swipe: smooth 1:1 travel up to full card width (no early hard wall).
    return Math.min(
      NOTIFICATION_SWIPE_RIGHT_TRAVEL_MAX_PX,
      currentVisualOffset + rawDelta,
    )
  }
  // Left swipe: elastic resistance based on current visual depth.
  const depth = Math.max(0, -currentVisualOffset)
  const limit = NOTIFICATION_SWIPE_LEFT_MAX_PX
  // sech²(x) = 1 − tanh²(x): 1 at the origin, asymptotes toward 0.
  const resistance = 1 - Math.tanh(depth / limit) ** 2
  const next = currentVisualOffset + rawDelta * resistance
  // Soft absolute floor — prevents absurd values after extreme continuous left swipes.
  // This caps travel only; it is not a display/clip boundary.
  return Math.max(-NOTIFICATION_SWIPE_LEFT_TRAVEL_CAP_PX, next)
}

export function roundSwipeOffset(offset: number): number {
  return Math.round(offset * 100) / 100
}

export type SwipeDirection = -1 | 0 | 1

/**
 * Drop trackpad sign noise that would otherwise reverse the card by 1px
 * at the rubber-band wall or the right travel cap.
 */
export function stabilizeSwipeDelta(
  rawDelta: number,
  direction: SwipeDirection,
): { delta: number; direction: SwipeDirection } {
  const abs = Math.abs(rawDelta)
  if (abs < NOTIFICATION_SWIPE_NOISE_PX) {
    return { delta: 0, direction }
  }
  const nextDirection: SwipeDirection = rawDelta > 0 ? 1 : -1
  if (direction !== 0 && nextDirection !== direction && abs < NOTIFICATION_SWIPE_REVERSE_NOISE_PX) {
    return { delta: 0, direction }
  }
  return { delta: rawDelta, direction: nextDirection }
}

/**
 * Start a swipe only when the wheel is clearly horizontal.
 * Once locked, keep consuming pixel wheel events so a noisy diagonal frame
 * cannot drop motion and then jump on the next accepted event.
 */
export function shouldConsumeTrackpadSwipe(
  event: Pick<WheelEvent, 'deltaX' | 'deltaY' | 'deltaMode' | 'shiftKey'>,
  locked: boolean,
): boolean {
  if (event.shiftKey) return false
  if (event.deltaMode !== 0) return false
  if (locked) return event.deltaX !== 0 || event.deltaY !== 0
  return isTrackpadHorizontalSwipe(event)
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
 * a fast rightward flick can commit slightly below the distance threshold;
 * otherwise (including any left travel) snap back to rest.
 */
export function settleSwipeOffset(
  offset: number,
  options?: {
    canDismissRight?: boolean
    threshold?: number
    /** Instantaneous rightward velocity in px/ms at release. */
    velocityPxPerMs?: number
  },
): SwipeSettleResult {
  const canDismissRight = options?.canDismissRight ?? true
  if (!canDismissRight) return 'snap'
  const threshold = options?.threshold ?? NOTIFICATION_SWIPE_DISMISS_THRESHOLD_PX
  if (offset >= threshold) return 'dismiss'
  const velocity = options?.velocityPxPerMs ?? 0
  if (
    velocity >= NOTIFICATION_SWIPE_FLICK_COMMIT_VELOCITY &&
    offset >= threshold * NOTIFICATION_SWIPE_FLICK_COMMIT_MIN_RATIO
  ) {
    return 'dismiss'
  }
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

export type SwipeFollowFilter = {
  committed: boolean
  rawTravel: number
  pending: number
  lastTs: number | null
}

export function createSwipeFollowFilter(now: number | null = null): SwipeFollowFilter {
  return { committed: false, rawTravel: 0, pending: 0, lastTs: now }
}

/**
 * Slow / deliberate deltas stay ~1:1. Fast flick bursts are reduced so a light
 * two-finger swipe cannot throw the card farther than the fingers travelled.
 */
export function swipeFollowGain(absDelta: number, dtMs: number): number {
  const dt = Math.min(32, Math.max(8, dtMs || 16))
  const velocity = absDelta / dt
  const over = Math.max(0, velocity - NOTIFICATION_SWIPE_FLICK_VELOCITY)
  return 1 / (1 + over * 0.85)
}

function clampFollowStep(value: number): number {
  if (value > NOTIFICATION_SWIPE_MAX_STEP_PX) return NOTIFICATION_SWIPE_MAX_STEP_PX
  if (value < -NOTIFICATION_SWIPE_MAX_STEP_PX) return -NOTIFICATION_SWIPE_MAX_STEP_PX
  return value
}

/**
 * Shape one stabilized trackpad delta for live follow.
 * - Ignore travel until COMMIT so direction matches the actual short swipe
 * - Damp high-velocity bursts
 * - Cap one frame so a coalesced flick cannot teleport
 * - Never bank leftover for later frames: idle / noise / post-release
 *   wheel events must not "complete" the swipe after the fingers stop
 */
export function shapeSwipeFollowDelta(
  filter: SwipeFollowFilter,
  stabilizedDelta: number,
  now: number,
): { delta: number; filter: SwipeFollowFilter } {
  const next: SwipeFollowFilter = { ...filter }
  const dt = next.lastTs == null ? 16 : now - next.lastTs
  next.lastTs = now

  // Zero-delta frames (noise, axis lock, idle) must not invent catch-up travel.
  if (stabilizedDelta === 0) {
    return { delta: 0, filter: next }
  }

  if (!next.committed) {
    next.rawTravel += stabilizedDelta
    if (Math.abs(next.rawTravel) < NOTIFICATION_SWIPE_COMMIT_PX) {
      return { delta: 0, filter: next }
    }
    next.committed = true
    const sign = next.rawTravel > 0 ? 1 : -1
    const overflow = next.rawTravel - sign * NOTIFICATION_SWIPE_COMMIT_PX
    next.pending = overflow * swipeFollowGain(Math.abs(next.rawTravel), dt)
  } else {
    next.rawTravel += stabilizedDelta
    next.pending += stabilizedDelta * swipeFollowGain(Math.abs(stabilizedDelta), dt)
  }

  if (next.pending === 0) return { delta: 0, filter: next }

  const step = clampFollowStep(next.pending)
  // Drop remainder in this frame. Banking it for the next event made short
  // swipes keep sliding after the fingers stopped ("补全" then snap back).
  next.pending = 0
  return { delta: step, filter: next }
}

/** Drop unapplied follow remainder so release cannot invent extra travel. */
export function discardSwipeFollowPending(filter: SwipeFollowFilter): SwipeFollowFilter {
  if (filter.pending === 0) return filter
  return { ...filter, pending: 0 }
}
