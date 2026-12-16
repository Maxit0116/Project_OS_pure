import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { NOTIFICATION_SWIPE_SNAP_MS } from '../notifications/notificationCenterTypes'
import {
  NOTIFICATION_GESTURE_SETTLE_MS,
  NOTIFICATION_SNAP_EASING,
  NOTIFICATION_SWIPE_MOMENTUM_LOCKOUT_MS,
  applySwipeDelta,
  clampSwipeOffset,
  createSwipeFollowFilter,
  discardSwipeFollowPending,
  offsetDeltaFromTrackpadSwipe,
  roundSwipeOffset,
  settleSwipeOffset,
  shapeSwipeFollowDelta,
  shouldConsumeTrackpadSwipe,
  stabilizeSwipeDelta,
  swipePressureRatio,
  type SwipeFollowFilter,
  type NotificationSwipeMode,
  type SwipeDirection,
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
  /** Paint the live follow transform on the swipe surface in the same frame as the wheel event. */
  followTransform?: (offset: number) => string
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
  followTransform,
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
  const gestureLocked = useRef(false)
  const swipeDirection = useRef<SwipeDirection>(0)
  const wheelLockoutUntil = useRef(0)
  const followFilter = useRef<SwipeFollowFilter>(createSwipeFollowFilter())
  const followTransformRef = useRef(followTransform)
  followTransformRef.current = followTransform

  const clamp = useCallback((value: number) => clampSwipeOffset(value, mode), [mode])

  const paintFollow = useCallback((next: number) => {
    const node = surfaceNode.current
    if (!node) return
    node.style.transition = 'none'
    node.style.animation = 'none'
    const compose = followTransformRef.current
    if (compose) node.style.transform = compose(next)
  }, [])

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

  const resetFollowFilter = useCallback(() => {
    followFilter.current = createSwipeFollowFilter()
  }, [])

  const readVisualOffset = useCallback((fallback: number) => {
    const node = surfaceNode.current
    if (!node) return fallback
    const matrix = new DOMMatrix(getComputedStyle(node).transform)
    return isNaN(matrix.m41) ? fallback : matrix.m41
  }, [])

  const freezeFollowAtRelease = useCallback(() => {
    followFilter.current = discardSwipeFollowPending(followFilter.current)
    const visual = roundSwipeOffset(readVisualOffset(wheelAccum.current))
    wheelAccum.current = visual
    paintFollow(visual)
    return visual
  }, [paintFollow, readVisualOffset])

  const finishSnap = useCallback(() => {
    clearSnapTimer()
    const node = surfaceNode.current
    if (node) node.style.animation = 'none'
    // Trackpad swipes never fire pointerdown, so a leftover suppressClick
    // would permanently swallow the next click-to-expand.
    suppressClick.current = false
    setPhase((current) => (current === 'snapping' ? 'idle' : current))
  }, [clearSnapTimer])

  const snapBackFrom = useCallback(
    (fromOffset: number) => {
      gestureLocked.current = false
      swipeDirection.current = 0
      resetFollowFilter()
      wheelLockoutUntil.current = performance.now() + NOTIFICATION_SWIPE_MOMENTUM_LOCKOUT_MS
      // Pin React + DOM to the exact release pose first (no transition), so the
      // spring starts there instead of catching up to a larger offset mid-snap.
      const from = roundSwipeOffset(fromOffset)
      wheelAccum.current = from
      paintFollow(from)
      setPhase('following')
      setOffset(from)
      clearSnapTimer()
      requestAnimationFrame(() => {
        if (phaseRef.current === 'exiting-right' || phaseRef.current === 'exiting-left') return
        wheelAccum.current = 0
        setPhase('snapping')
        setOffset(0)
        snapTimer.current = setTimeout(() => {
          snapTimer.current = null
          finishSnap()
        }, NOTIFICATION_SWIPE_SNAP_MS + 32)
      })
    },
    [clearSnapTimer, finishSnap, paintFollow, resetFollowFilter],
  )

  const settleFromOffset = useCallback(
    (next: number) => {
      const releaseOffset = freezeFollowAtRelease()
      const settleOffset = Number.isFinite(releaseOffset) ? releaseOffset : next
      if (settleSwipeOffset(settleOffset, { canDismissRight }) === 'dismiss') {
        gestureLocked.current = false
        swipeDirection.current = 0
        resetFollowFilter()
        wheelLockoutUntil.current = performance.now() + NOTIFICATION_SWIPE_MOMENTUM_LOCKOUT_MS
        setOffset(settleOffset)
        setPhase('exiting-right')
        onDismissRight()
        return
      }
      snapBackFrom(settleOffset)
    },
    [canDismissRight, freezeFollowAtRelease, onDismissRight, resetFollowFilter, snapBackFrom],
  )

  const finishTrackpadGesture = useCallback(() => {
    if (!swipeActive.current) return
    if (phaseRef.current === 'exiting-right' || phaseRef.current === 'exiting-left') return
    if (dragStartX.current !== null) return
    clearWheelSettleTimer()
    contactHeld.current = false
    sawContactThisGesture.current = false
    // Freeze before clearing filter so settle reads the true release pose.
    settleFromOffset(wheelAccum.current)
    endSwipe()
  }, [clearWheelSettleTimer, endSwipe, settleFromOffset])

  const applyFollowStep = useCallback(
    (shapedDelta: number) => {
      if (phaseRef.current === 'snapping' || phaseRef.current === 'exiting-right' || phaseRef.current === 'exiting-left') {
        return
      }
      if (shapedDelta === 0) {
        paintFollow(wheelAccum.current)
        setPhase('following')
        return
      }
      const next = roundSwipeOffset(applySwipeDelta(shapedDelta, wheelAccum.current, mode))
      wheelAccum.current = next
      paintFollow(next)
      setOffset(next)
      setPhase('following')
      if (Math.abs(next) > 4) suppressClick.current = true
    },
    [mode, paintFollow],
  )

  const applyWheelSwipe = useCallback(
    (event: WheelEvent) => {
      if (!enabled) return false
      if (phaseRef.current === 'exiting-right' || phaseRef.current === 'exiting-left') return false
      if (dragStartX.current !== null) return false
      if (!shouldConsumeTrackpadSwipe(event, gestureLocked.current)) return false
      event.preventDefault()
      event.stopPropagation()
      if (performance.now() < wheelLockoutUntil.current) return true
      // After fingers lift, leftover momentum must not keep sliding a short swipe.
      if (
        nativeContactAvailable.current &&
        sawContactThisGesture.current &&
        !contactHeld.current
      ) {
        return true
      }
      if (phaseRef.current === 'snapping') {
        // Momentum after lift must not yank the card back out of the snap.
        if (nativeContactAvailable.current && !contactHeld.current) return true
        // Read the ACTUAL visual position mid-animation so the card doesn't jump.
        const visualOffset = readVisualOffset(offset)
        clearSnapTimer()
        wheelAccum.current = visualOffset
        resetFollowFilter()
        setOffset(visualOffset)
        setPhase('following')
      }
      beginSwipe()
      gestureLocked.current = true
      const stabilized = stabilizeSwipeDelta(
        offsetDeltaFromTrackpadSwipe(event.deltaX),
        swipeDirection.current,
      )
      swipeDirection.current = stabilized.direction
      const shaped = shapeSwipeFollowDelta(
        followFilter.current,
        stabilized.delta,
        performance.now(),
      )
      followFilter.current = shaped.filter
      applyFollowStep(shaped.delta)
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
      applyFollowStep,
      beginSwipe,
      clearSnapTimer,
      clearWheelSettleTimer,
      enabled,
      finishTrackpadGesture,
      offset,
      readVisualOffset,
      resetFollowFilter,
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
      if (event.pointerType !== 'mouse') return
      if (gestureLocked.current) return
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
      paintFollow(next)
      setPhase('following')
      setOffset(next)
    },
    [beginSwipe, clamp, paintFollow],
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
      gestureLocked.current = false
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
      resetFollowFilter()
      if (surfaceNode.current) {
        surfaceNode.current.removeEventListener('wheel', onNativeWheel)
        surfaceNode.current = null
      }
      endSwipe()
    }
  }, [clearSnapTimer, clearWheelSettleTimer, endSwipe, onNativeWheel, resetFollowFilter])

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

  const handleTransitionEnd = useCallback(
    (event: React.TransitionEvent<HTMLElement>) => {
      if (event.target !== event.currentTarget) return
      if (event.propertyName !== 'transform') return
      if (phaseRef.current !== 'snapping') return
      finishSnap()
    },
    [finishSnap],
  )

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
        return { transition: 'none', animation: 'none', cursor: 'grabbing' }
      case 'snapping':
        // Spring overshoot on snap-back replicates macOS NC physics.
        return {
          animation: 'none',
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
      onTransitionEnd: handleTransitionEnd,
    },
  }
}
