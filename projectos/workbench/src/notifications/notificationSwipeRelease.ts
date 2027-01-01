import {
  NOTIFICATION_SWIPE_MOTION_RESUME_PX,
  type SwipeDirection,
} from './notificationGestures'

/**
 * Watchdog settle while a trackpad gesture is mid-follow with no further
 * wheel/contact activity. Re-armed on every active contact or wheel event —
 * never cleared by live contact — so a missed NSEventPhaseEnded cannot leave
 * the card permanently stuck mid-swipe.
 */
export const NOTIFICATION_SWIPE_FOLLOWING_FALLBACK_SETTLE_MS = 550

/**
 * Prefer the explicit release offset (pointer drag) when the follow accumulator
 * was never updated — otherwise freezeFollowAtRelease would settle from 0.
 */
export function resolveSwipeReleaseOffset(options: {
  releaseOffset: number
  wheelAccum: number
}): number {
  const { releaseOffset, wheelAccum } = options
  if (Number.isFinite(releaseOffset)) return releaseOffset
  return Number.isFinite(wheelAccum) ? wheelAccum : 0
}

export interface CoastResumeState {
  frozen: boolean
  accum: number
}

/**
 * While fingers stay on the trackpad after a coast freeze, accumulate same-
 * direction micro-deltas and resume once they cross the motion threshold —
 * instead of discarding every sub-2.25px event forever.
 */
export function accumulateCoastResumeDelta(
  state: CoastResumeState,
  delta: number,
  direction: SwipeDirection,
): { state: CoastResumeState; resumeDelta: number | null } {
  if (!state.frozen) {
    return { state: { frozen: false, accum: 0 }, resumeDelta: null }
  }
  if (delta === 0) {
    return { state, resumeDelta: null }
  }
  const deltaSign = Math.sign(delta) as SwipeDirection | 0
  const sameDirection =
    direction === 0 || deltaSign === 0 || deltaSign === direction
  if (!sameDirection) {
    // Intentional reverse: clear freeze immediately with this delta.
    return {
      state: { frozen: false, accum: 0 },
      resumeDelta: delta,
    }
  }
  const accum = state.accum + delta
  if (Math.abs(accum) >= NOTIFICATION_SWIPE_MOTION_RESUME_PX) {
    return {
      state: { frozen: false, accum: 0 },
      resumeDelta: accum,
    }
  }
  return { state: { frozen: true, accum }, resumeDelta: null }
}
