import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { NOTIFICATION_SWIPE_SNAP_MS } from '../notifications/notificationCenterTypes'
import {
  NOTIFICATION_GESTURE_SETTLE_MS,
  NOTIFICATION_SNAP_EASING,
  applySwipeDelta,
  clampSwipeOffset,
  isTrackpadHorizontalSwipe,
  offsetDeltaFromTrackpadSwipe,
  settleSwipeOffset,
  swipePressureRatio,
  type NotificationSwipeMode,
} from '../notifications/notificationGestures'
import {
  isTrackpadContactActive,
  isTrackpadContactEnded,
  isTrackpadMomentum,
  type TrackpadContactPayload,
} from '../notifications/notificationTrackpadContact'
import {
  noteNotificationSwipeEnd,
  noteNotificationSwipeStart,
} from '../notifications/notificationSwipeInteraction'

export type NotificationSwipePhase =
  | 'idle'
  | 'following'
  | 'snapping'
  | 'exiting-right'
  | 'exiting-left'

interface Options {
  mode: NotificationSwipeMode
  enabled?: boolean
  /** When false, right-swipe past threshold snaps back instead of dismissing. */
  canDismissRight?: boolean
  onDismissRight: () => void
}

function trackpadBridge() {
  return window.projectOS?.trackpad
}

/**
 * Pointer drag + trackpad horizontal wheel:
 * - Fingers / pointer left → card left, hard stop, always snap back
 * - Fingers / pointer right → card right; dismiss only on release past threshold
 * - While two fingers stay down, the card holds the current offset
 * - Snap / fly-off run only after contact ends
 */
export function useNotificationSwipe({
  mode,
  enabled = true,
  canDismissRight = true,
  onDismissRight,
}: Options) {
  const [offset, setOffset] = useState(0)
  const [phase, setPhase] = useState<NotificationSwipePhase>('idle')
  const dragStartX = useRef<number | null>(null)
  const dragStartOffset = useRef(0)
  const wheelAccum = useRef(0)
  const wheelSettleTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const snapTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const swipeActive = useRef(false)
  const suppressClick = useRef(false)
  const phaseRef = useRef(phase)
  phaseRef.current = phase
  const surfaceNode = useRef<HTMLElement | null>(null)
  const nativeContactAvailable = useRef(false)
  const contactHeld = useRef(false)
  const sawContactThisGesture = useRef(false)

  const clamp = useCallback((value: number) => clampSwipeOffset(value, mode), [mode])

  const beginSwipe = useCallback(() => {
    if (swipeActive.current) return
    swipeActive.current = true
    noteNotificationSwipeStart()
  }, [])

  const endSwipe = useCallback(() => {
    if (!swipeActive.current) return
    swipeActive.current = false
    noteNotificationSwipeEnd()
  }, [])

  const clearSnapTimer = useCallback(() => {
    if (snapTimer.current) {
      clearTimeout(snapTimer.current)
      snapTimer.current = null
    }
  }, [])

  const clearWheelSettleTimer = useCallback(() => {
    if (wheelSettleTimer.current) {
      clearTimeout(wheelSettleTimer.current)
      wheelSettleTimer.current = null
    }
  }, [])

  const snapBack = useCallback(() => {
    wheelAccum.current = 0
    setPhase('snapping')
    setOffset(0)
    clearSnapTimer()
    snapTimer.current = setTimeout(() => {
      snapTimer.current = null
      setPhase((current) => (current === 'snapping' ? 'idle' : current))
    }, NOTIFICATION_SWIPE_SNAP_MS)
  }, [clearSnapTimer])

  const settleFromOffset = useCallback(
    (next: number) => {
      if (settleSwipeOffset(next, { canDismissRight }) === 'dismiss') {
        setOffset(next)
        setPhase('exiting-right')
        onDismissRight()
        return
      }
      snapBack()
    },
    [canDismissRight, onDismissRight, snapBack],
  )

  const finishTrackpadGesture = useCallback(() => {
    if (!swipeActive.current) return
    if (phaseRef.current === 'exiting-right' || phaseRef.current === 'exiting-left') return
    if (dragStartX.current !== null) return
    clearWheelSettleTimer()
    contactHeld.current = false
    sawContactThisGesture.current = false
    settleFromOffset(wheelAccum.current)
    endSwipe()
  }, [clearWheelSettleTimer, endSwipe, settleFromOffset])

  const applyWheelSwipe = useCallback(
    (event: WheelEvent) => {
      if (!enabled) return false
      if (phaseRef.current === 'exiting-right' || phaseRef.current === 'exiting-left') return false
      if (!isTrackpadHorizontalSwipe(event)) return false
      event.preventDefault()
      event.stopPropagation()
      if (phaseRef.current === 'snapping') {
        // Read the ACTUAL visual position mid-animation so the card doesn't jump.
        const visualOffset = surfaceNode.current
          ? (() => {
              const matrix = new DOMMatrix(getComputedStyle(surfaceNode.current!).transform)
              return isNaN(matrix.m41) ? offset : matrix.m41
            })()
          : offset
        clearSnapTimer()
        wheelAccum.current = visualOffset
        setOffset(visualOffset)
        setPhase('following')
      }
      beginSwipe()
      // applySwipeDelta applies sech² resistance per-delta in VISUAL space.
      // wheelAccum always stores the visual (displayed) offset — no separate raw tracker.
      const rawDelta = offsetDeltaFromTrackpadSwipe(event.deltaX)
      const next = applySwipeDelta(rawDelta, wheelAccum.current, mode)
      wheelAccum.current = next
      setOffset(next)
      setPhase('following')
      if (Math.abs(next) > 4) suppressClick.current = true
      clearWheelSettleTimer()
      // Native contact keeps operating state through a pause. Idle settle is fallback only.
      if (nativeContactAvailable.current && (contactHeld.current || sawContactThisGesture.current)) {
        return true
      }
      wheelSettleTimer.current = setTimeout(() => {
        wheelSettleTimer.current = null
        if (contactHeld.current || sawContactThisGesture.current) return
        finishTrackpadGesture()
      }, NOTIFICATION_GESTURE_SETTLE_MS)
      return true
    },
    [
      beginSwipe,
      clamp,
      clearSnapTimer,
      clearWheelSettleTimer,
      enabled,
      finishTrackpadGesture,
      offset,
    ],
  )

  const applyWheelSwipeRef = useRef(applyWheelSwipe)
  applyWheelSwipeRef.current = applyWheelSwipe

  const onNativeWheel = useCallback((event: WheelEvent) => {
    applyWheelSwipeRef.current(event)
  }, [])

  const bindSwipeSurface = useCallback(
    (node: HTMLElement | null) => {
      if (surfaceNode.current) {
        surfaceNode.current.removeEventListener('wheel', onNativeWheel)
      }
      surfaceNode.current = node
      if (node) {
        node.addEventListener('wheel', onNativeWheel, { passive: false })
      }
    },
    [onNativeWheel],
  )

  const handleWheel = useCallback((event: React.WheelEvent<HTMLElement>) => {
    if (surfaceNode.current) return
    applyWheelSwipeRef.current(event.nativeEvent)
  }, [])

  const handlePointerDown = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      if (!enabled) return
      if (phaseRef.current === 'exiting-right' || phaseRef.current === 'exiting-left') return
      if (event.button !== 0) return
      const target = event.target as HTMLElement
      if (target.closest('[data-no-swipe]')) return
      if (phaseRef.current === 'snapping') clearSnapTimer()
      dragStartX.current = event.clientX
      dragStartOffset.current = offset
      suppressClick.current = false
      event.currentTarget.setPointerCapture(event.pointerId)
    },
    [clearSnapTimer, enabled, offset],
  )

  const handlePointerMove = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      if (dragStartX.current === null) return
      const delta = event.clientX - dragStartX.current + dragStartOffset.current
      const next = clamp(delta)
      if (Math.abs(next) > 4) {
        suppressClick.current = true
        beginSwipe()
      }
      setPhase('following')
      setOffset(next)
    },
    [beginSwipe, clamp],
  )

  const handlePointerUp = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      if (dragStartX.current === null) return
      const delta = clamp(event.clientX - dragStartX.current + dragStartOffset.current)
      dragStartX.current = null
      try {
        event.currentTarget.releasePointerCapture(event.pointerId)
      } catch {
        /* already released */
      }
      settleFromOffset(delta)
      endSwipe()
    },
    [clamp, endSwipe, settleFromOffset],
  )

  useEffect(() => {
    if (!enabled) return undefined
    const bridge = trackpadBridge()
    if (!bridge) return undefined
    let disposed = false
    void bridge.isAvailable().then((available) => {
      if (!disposed) nativeContactAvailable.current = available
    })
    const subscription = bridge.onContact((payload: TrackpadContactPayload) => {
      if (isTrackpadMomentum(payload)) return
      if (isTrackpadContactActive(payload.phase)) {
        contactHeld.current = true
        sawContactThisGesture.current = true
        clearWheelSettleTimer()
        return
      }
      if (isTrackpadContactEnded(payload.phase)) {
        finishTrackpadGesture()
      }
    })
    return () => {
      disposed = true
      subscription.dispose()
    }
  }, [clearWheelSettleTimer, enabled, finishTrackpadGesture])

  useEffect(() => {
    return () => {
      clearWheelSettleTimer()
      clearSnapTimer()
      if (surfaceNode.current) {
        surfaceNode.current.removeEventListener('wheel', onNativeWheel)
        surfaceNode.current = null
      }
      endSwipe()
    }
  }, [clearSnapTimer, clearWheelSettleTimer, endSwipe, onNativeWheel])

  const beginExitLeft = useCallback(() => {
    setPhase('exiting-left')
  }, [])

  const beginExitRight = useCallback(() => {
    setPhase('exiting-right')
  }, [])

  const shouldIgnoreClick = useCallback(() => {
    if (suppressClick.current || Math.abs(offset) > 4) return true
    return false
  }, [offset])

  /**
   * 0–1 ratio of how far along the right-swipe dismiss journey.
   * Drive progressive visual feedback ("pressure feel") in the card.
   */
  const pressureRatio = useMemo(() => swipePressureRatio(offset), [offset])

  /**
   * Inline transition style that precisely controls the CSS transition per phase.
   * Using inline style (not class switching) avoids the one-frame race condition
   * where the browser sees a simultaneous transition-property + value change and
   * skips the animation.
   */
  const transitionStyle = useMemo((): CSSProperties => {
    switch (phase) {
      case 'following':
        // Zero transition during drag — card must be pixel-perfect with finger position.
        return { transition: 'none', cursor: 'grabbing' }
      case 'snapping':
        // Spring overshoot on snap-back replicates macOS NC physics.
        return {
          transition: `transform ${NOTIFICATION_SWIPE_SNAP_MS}ms ${NOTIFICATION_SNAP_EASING}, opacity ${Math.round(NOTIFICATION_SWIPE_SNAP_MS * 0.85)}ms ease-out`,
        }
      default:
        return {}
    }
  }, [phase])

  return {
    offset,
    phase,
    pressureRatio,
    transitionStyle,
    beginExitLeft,
    beginExitRight,
    shouldIgnoreClick,
    bindSwipeSurface,
    swipeHandlers: {
      onWheel: handleWheel,
      onPointerDown: handlePointerDown,
      onPointerMove: handlePointerMove,
      onPointerUp: handlePointerUp,
      onPointerCancel: handlePointerUp,
    },
  }
}
