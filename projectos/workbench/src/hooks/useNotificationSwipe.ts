import { useCallback, useEffect, useRef, useState } from 'react'
import {
  NOTIFICATION_GESTURE_SETTLE_MS,
  clampSwipeOffset,
  isTrackpadHorizontalSwipe,
  type NotificationSwipeMode,
} from '../notifications/notificationGestures'
import {
  NOTIFICATION_SWIPE_DELETE_REVEAL_PX,
  NOTIFICATION_SWIPE_DISMISS_THRESHOLD_PX,
} from '../notifications/notificationCenterTypes'

export type NotificationSwipePhase = 'idle' | 'exiting-right' | 'exiting-left'

interface Options {
  mode: NotificationSwipeMode
  enabled?: boolean
  /** When false, right-swipe threshold is ignored (e.g. muted / linger gate). */
  canDismissRight?: boolean
  /** Toast = right dismiss only; stack also reveals Clear on the left. */
  allowLeftReveal?: boolean
  onDismissRight: () => void
  onRevealLeft?: () => void
  onResetLeft?: () => void
}

/**
 * Pointer drag + trackpad horizontal wheel for Mac-like notification cards.
 */
export function useNotificationSwipe({
  mode,
  enabled = true,
  canDismissRight = true,
  allowLeftReveal = false,
  onDismissRight,
  onRevealLeft,
  onResetLeft,
}: Options) {
  const [offset, setOffset] = useState(0)
  const [phase, setPhase] = useState<NotificationSwipePhase>('idle')
  const [clearOpen, setClearOpen] = useState(false)
  const dragStartX = useRef<number | null>(null)
  const dragStartOffset = useRef(0)
  const wheelAccum = useRef(0)
  const wheelSettleTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const suppressClick = useRef(false)

  const maxLeft = allowLeftReveal ? -NOTIFICATION_SWIPE_DELETE_REVEAL_PX : 0

  const clamp = useCallback(
    (value: number) =>
      clampSwipeOffset(value, mode, {
        allowLeft: allowLeftReveal,
        maxLeft,
      }),
    [allowLeftReveal, maxLeft, mode],
  )

  const closeClear = useCallback(() => {
    setClearOpen(false)
    setOffset(0)
    wheelAccum.current = 0
    onResetLeft?.()
  }, [onResetLeft])

  const settleFromOffset = useCallback(
    (next: number) => {
      if (canDismissRight && next >= NOTIFICATION_SWIPE_DISMISS_THRESHOLD_PX) {
        setPhase('exiting-right')
        onDismissRight()
        return
      }
      if (
        allowLeftReveal &&
        next <= -NOTIFICATION_SWIPE_DELETE_REVEAL_PX * 0.45
      ) {
        setClearOpen(true)
        setOffset(-NOTIFICATION_SWIPE_DELETE_REVEAL_PX)
        wheelAccum.current = -NOTIFICATION_SWIPE_DELETE_REVEAL_PX
        onRevealLeft?.()
        return
      }
      closeClear()
    },
    [allowLeftReveal, canDismissRight, closeClear, onDismissRight, onRevealLeft],
  )

  const handleWheel = useCallback(
    (event: React.WheelEvent<HTMLElement>) => {
      if (!enabled || phase !== 'idle') return
      if (!isTrackpadHorizontalSwipe(event.nativeEvent)) return
      event.preventDefault()
      event.stopPropagation()
      const base = clearOpen ? -NOTIFICATION_SWIPE_DELETE_REVEAL_PX : wheelAccum.current
      // Toast: only accumulate rightward intent.
      const delta = mode === 'toast' ? Math.max(0, event.deltaX) : event.deltaX
      if (mode === 'toast' && event.deltaX <= 0) {
        wheelAccum.current = 0
        setOffset(0)
        return
      }
      const next = clamp(base + delta)
      wheelAccum.current = next
      setOffset(next)
      if (wheelSettleTimer.current) clearTimeout(wheelSettleTimer.current)
      if (canDismissRight && next >= NOTIFICATION_SWIPE_DISMISS_THRESHOLD_PX) {
        setPhase('exiting-right')
        onDismissRight()
        return
      }
      wheelSettleTimer.current = setTimeout(() => {
        settleFromOffset(wheelAccum.current)
      }, NOTIFICATION_GESTURE_SETTLE_MS)
    },
    [
      canDismissRight,
      clamp,
      clearOpen,
      enabled,
      mode,
      onDismissRight,
      phase,
      settleFromOffset,
    ],
  )

  const handlePointerDown = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      if (!enabled || phase !== 'idle') return
      if (event.button !== 0) return
      const target = event.target as HTMLElement
      if (target.closest('[data-no-swipe]')) return
      dragStartX.current = event.clientX
      dragStartOffset.current = clearOpen ? -NOTIFICATION_SWIPE_DELETE_REVEAL_PX : 0
      suppressClick.current = false
      event.currentTarget.setPointerCapture(event.pointerId)
    },
    [clearOpen, enabled, phase],
  )

  const handlePointerMove = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      if (dragStartX.current === null) return
      let delta = event.clientX - dragStartX.current + dragStartOffset.current
      if (mode === 'toast') delta = Math.max(0, delta)
      const next = clamp(delta)
      if (Math.abs(next) > 4) suppressClick.current = true
      setOffset(next)
    },
    [clamp, mode],
  )

  const handlePointerUp = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      if (dragStartX.current === null) return
      let delta = event.clientX - dragStartX.current + dragStartOffset.current
      if (mode === 'toast') delta = Math.max(0, delta)
      const next = clamp(delta)
      dragStartX.current = null
      try {
        event.currentTarget.releasePointerCapture(event.pointerId)
      } catch {
        /* already released */
      }
      settleFromOffset(next)
    },
    [clamp, mode, settleFromOffset],
  )

  useEffect(() => {
    return () => {
      if (wheelSettleTimer.current) clearTimeout(wheelSettleTimer.current)
    }
  }, [])

  const beginExitLeft = useCallback(() => {
    setClearOpen(false)
    setPhase('exiting-left')
  }, [])

  const beginExitRight = useCallback(() => {
    setClearOpen(false)
    setPhase('exiting-right')
  }, [])

  const shouldIgnoreClick = useCallback(() => {
    if (clearOpen) {
      closeClear()
      return true
    }
    if (suppressClick.current || Math.abs(offset) > 4) return true
    return false
  }, [clearOpen, closeClear, offset])

  return {
    offset,
    phase,
    clearOpen,
    closeClear,
    beginExitLeft,
    beginExitRight,
    shouldIgnoreClick,
    swipeHandlers: {
      onWheel: handleWheel,
      onPointerDown: handlePointerDown,
      onPointerMove: handlePointerMove,
      onPointerUp: handlePointerUp,
      onPointerCancel: handlePointerUp,
    },
  }
}
