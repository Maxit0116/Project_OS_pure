import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { NOTIFICATION_SWIPE_SNAP_MS } from '../notifications/notificationCenterTypes'
import {
  NOTIFICATION_GESTURE_SETTLE_MS,
  NOTIFICATION_SWIPE_MOMENTUM_LOCKOUT_MS,
  NOTIFICATION_SWIPE_POST_SNAP_LOCKOUT_MS,
  applySwipeDelta,
  canGestureDismiss,
  clampSwipeOffset,
  createSwipeFollowFilter,
  discardSwipeFollowPending,
  isMeaningfulSwipeDelta,
  offsetDeltaFromTrackpadSwipe,
  roundSwipeOffset,
  settleSwipeOffset,
  shapeSwipeFollowDelta,
  shouldConsumeTrackpadSwipe,
  snapEasingForOffset,
  stabilizeSwipeDelta,
  swipePressureRatio,
  type SwipeFollowFilter,
  type NotificationSwipeMode,
  type SwipeDirection,
} from '../notifications/notificationGestures'
import {
  NOTIFICATION_SWIPE_FOLLOWING_FALLBACK_SETTLE_MS,
  resolveSwipeReleaseOffset,
} from '../notifications/notificationSwipeRelease'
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
  /**
   * When set, dismiss eligibility is evaluated with live `Date.now()` at
   * settle/release — never a stale render-time boolean.
   */
  createdAt?: number
  onDismissRight: () => void
  /** Paint the live follow transform on the swipe surface in the same frame as the wheel event. */
  followTransform?: (offset: number) => string
}

function trackpadBridge() {
  return window.projectOS?.trackpad
}

/**
 * Pointer drag + trackpad horizontal wheel (Mac Notification Center feel):
 * - Window-level wheel capture once swipe engages (card may slide out from under cursor)
 * - Watchdog settle timer re-armed on every wheel/contact; blur forces settle
 * - Native contact phases drive 1:1 follow; momentum / ended settle immediately
 * - Mouse pointer drag can take over any non-exiting card
 */
export function useNotificationSwipe({
  mode,
  enabled = true,
  canDismissRight = true,
  createdAt,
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
  const lastMeaningfulMotionAt = useRef(0)
  const lastMotionSample = useRef<{ t: number; x: number } | null>(null)
  const releaseVelocity = useRef(0)
  /**
   * Once release settles into snap/dismiss, ignore leftover coast wheels until
   * the animation finishes (or a fresh two-finger contact re-grabs).
   */
  const releaseLocked = useRef(false)
  const snapFromOffset = useRef(0)
  const followTransformRef = useRef(followTransform)
  followTransformRef.current = followTransform
  const canDismissRightRef = useRef(canDismissRight)
  canDismissRightRef.current = canDismissRight
  const createdAtRef = useRef(createdAt)
  createdAtRef.current = createdAt
  const windowWheelAttached = useRef(false)
  const surfaceWheelAttached = useRef(false)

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

  const noteMotionSample = useCallback((nextOffset: number, now = performance.now()) => {
    const prev = lastMotionSample.current
    if (prev && now > prev.t) {
      releaseVelocity.current = (nextOffset - prev.x) / (now - prev.t)
    }
    lastMotionSample.current = { t: now, x: nextOffset }
  }, [])

  const resolveCanDismissRight = useCallback(() => {
    if (createdAtRef.current != null) {
      return canGestureDismiss(createdAtRef.current, Date.now()) && canDismissRightRef.current
    }
    return canDismissRightRef.current
  }, [])

  const freezeFollowAtRelease = useCallback(() => {
    followFilter.current = discardSwipeFollowPending(followFilter.current)
    // Trust the follow accumulator — matrix.m41 can include stack scale/translateY
    // and would mis-read the swipe offset in Notification Center cards.
    const visual = roundSwipeOffset(wheelAccum.current)
    paintFollow(visual)
    return visual
  }, [paintFollow])

  const finishSnap = useCallback(() => {
    clearSnapTimer()
    const node = surfaceNode.current
    if (node) {
      // Stop the CSS transition before React transitions to idle.
      // Do NOT clear node.style.transform here — the value is already translateX(0).
      node.style.transition = 'none'
      node.style.animation = 'none'
      void node.offsetWidth
    }
    snapFromOffset.current = 0
    releaseLocked.current = false
    releaseVelocity.current = 0
    lastMotionSample.current = null
    // Trackpad swipes never fire pointerdown, so a leftover suppressClick
    // would permanently swallow the next click-to-expand.
    suppressClick.current = false
    // sawContactThisGesture was kept true throughout the snap animation to block
    // momentum DOM events (see finishTrackpadGesture).  Reset it here now that
    // the card has settled.
    sawContactThisGesture.current = false
    gestureLocked.current = false
    // macOS momentum events continue for up to ~1-2 s after finger lift.
    wheelLockoutUntil.current = performance.now() + NOTIFICATION_SWIPE_POST_SNAP_LOCKOUT_MS
    setOffset(0)
    setPhase((current) => (current === 'snapping' ? 'idle' : current))
    if (node) {
      requestAnimationFrame(() => {
        if (surfaceNode.current !== node) return
        if (phaseRef.current !== 'idle') return
        node.style.transition = ''
        node.style.animation = ''
      })
    }
  }, [clearSnapTimer])

  const snapBackFrom = useCallback(
    (fromOffset: number) => {
      releaseLocked.current = true
      gestureLocked.current = false
      swipeDirection.current = 0
      lastMeaningfulMotionAt.current = 0
      releaseVelocity.current = 0
      lastMotionSample.current = null
      resetFollowFilter()
      wheelLockoutUntil.current = performance.now() + NOTIFICATION_SWIPE_MOMENTUM_LOCKOUT_MS
      const from = roundSwipeOffset(fromOffset)
      snapFromOffset.current = from
      clearSnapTimer()

      const node = surfaceNode.current
      if (node) {
        const compose = followTransformRef.current
        const startPose = compose ? compose(from) : `translateX(${from}px)`
        const endPose = compose ? compose(0) : `translateX(0px)`
        const easing = snapEasingForOffset(from)
        node.style.transition = 'none'
        node.style.animation = 'none'
        node.style.transform = startPose
        void node.offsetWidth
        node.style.transition = `transform ${NOTIFICATION_SWIPE_SNAP_MS}ms ${easing}, opacity ${Math.round(NOTIFICATION_SWIPE_SNAP_MS * 0.85)}ms ease-out`
        node.style.transform = endPose
      }
      wheelAccum.current = 0
      setOffset(0)
      setPhase('snapping')
      snapTimer.current = setTimeout(() => {
        snapTimer.current = null
        finishSnap()
      }, NOTIFICATION_SWIPE_SNAP_MS + 32)
    },
    [clearSnapTimer, finishSnap, resetFollowFilter],
  )

  const settleFromOffset = useCallback(
    (next: number) => {
      const synced = resolveSwipeReleaseOffset({
        releaseOffset: next,
        wheelAccum: wheelAccum.current,
      })
      wheelAccum.current = synced
      const releaseOffset = freezeFollowAtRelease()
      const settleOffset = Number.isFinite(releaseOffset) ? releaseOffset : synced
      if (
        settleSwipeOffset(settleOffset, {
          canDismissRight: resolveCanDismissRight(),
          velocityPxPerMs: releaseVelocity.current,
        }) === 'dismiss'
      ) {
        releaseLocked.current = true
        gestureLocked.current = false
        swipeDirection.current = 0
        lastMeaningfulMotionAt.current = 0
        releaseVelocity.current = 0
        lastMotionSample.current = null
        resetFollowFilter()
        wheelLockoutUntil.current = performance.now() + NOTIFICATION_SWIPE_MOMENTUM_LOCKOUT_MS
        setOffset(settleOffset)
        setPhase('exiting-right')
        onDismissRight()
        return
      }
      snapBackFrom(settleOffset)
    },
    [freezeFollowAtRelease, onDismissRight, resetFollowFilter, resolveCanDismissRight, snapBackFrom],
  )

  const finishTrackpadGestureRef = useRef<() => void>(() => undefined)

  const finishTrackpadGesture = useCallback(() => {
    if (!swipeActive.current) return
    if (phaseRef.current === 'exiting-right' || phaseRef.current === 'exiting-left') return
    if (dragStartX.current !== null) return
    clearWheelSettleTimer()
    contactHeld.current = false
    // Keep sawContactThisGesture=true until finishSnap so the sawContact guard
    // in applyWheelSwipe blocks ALL momentum DOM events for the snap duration.
    releaseLocked.current = true
    settleFromOffset(wheelAccum.current)
    endSwipe()
  }, [clearWheelSettleTimer, endSwipe, settleFromOffset])
  finishTrackpadGestureRef.current = finishTrackpadGesture

  const armFollowingFallbackSettle = useCallback(() => {
    clearWheelSettleTimer()
    wheelSettleTimer.current = setTimeout(() => {
      wheelSettleTimer.current = null
      if (releaseLocked.current) return
      if (phaseRef.current !== 'following') return
      // Missed native touch-end safety net: force settle even if contact looks held.
      contactHeld.current = false
      finishTrackpadGestureRef.current()
    }, NOTIFICATION_SWIPE_FOLLOWING_FALLBACK_SETTLE_MS)
  }, [clearWheelSettleTimer])

  const applyFollowStep = useCallback(
    (shapedDelta: number) => {
      if (releaseLocked.current) return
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
      noteMotionSample(next)
      paintFollow(next)
      setOffset(next)
      setPhase('following')
      if (Math.abs(next) > 4) suppressClick.current = true
    },
    [mode, noteMotionSample, paintFollow],
  )

  const attachWindowWheelCaptureRef = useRef<() => void>(() => undefined)
  const detachWindowWheelCaptureRef = useRef<() => void>(() => undefined)

  const applyWheelSwipe = useCallback(
    (event: WheelEvent) => {
      if (!enabled) return false
      if (phaseRef.current === 'exiting-right' || phaseRef.current === 'exiting-left') return false
      if (dragStartX.current !== null) return false
      if (!shouldConsumeTrackpadSwipe(event, gestureLocked.current)) return false
      event.preventDefault()
      event.stopPropagation()
      if (performance.now() < wheelLockoutUntil.current) {
        if (nativeContactAvailable.current && contactHeld.current) {
          wheelLockoutUntil.current = 0
        } else {
          return true
        }
      }
      // After fingers lift, leftover momentum must not keep sliding a short swipe.
      if (
        nativeContactAvailable.current &&
        sawContactThisGesture.current &&
        !contactHeld.current
      ) {
        return true
      }
      // Settling / snapping: absorb coast noise. Only a live two-finger contact
      // may cancel the return and re-grab (never residual deceleration wheels).
      if (releaseLocked.current) {
        if (!nativeContactAvailable.current || !contactHeld.current) return true
        releaseLocked.current = false
      }
      if (phaseRef.current === 'snapping') {
        if (!nativeContactAvailable.current || !contactHeld.current) return true
        const visualOffset = readVisualOffset(offset)
        clearSnapTimer()
        wheelAccum.current = visualOffset
        lastMeaningfulMotionAt.current = performance.now()
        releaseLocked.current = false
        resetFollowFilter()
        setOffset(visualOffset)
        setPhase('following')
      }
      beginSwipe()
      gestureLocked.current = true
      // Once engaged, capture wheel on window so the card can slide out from under the cursor.
      attachWindowWheelCaptureRef.current()
      const now = performance.now()
      const stabilized = stabilizeSwipeDelta(
        offsetDeltaFromTrackpadSwipe(event.deltaX),
        swipeDirection.current,
      )
      swipeDirection.current = stabilized.direction

      if (isMeaningfulSwipeDelta(stabilized.delta)) {
        lastMeaningfulMotionAt.current = now
      }

      // Native contact available: trust NSEventPhase. Never freeze mid-gesture
      // while fingers are down; ignore trailing momentum after lift (handled above).
      // Without native contact: clean idle-debounce settle (no 48ms freeze-cutoff).
      const shaped = shapeSwipeFollowDelta(
        followFilter.current,
        stabilized.delta,
        now,
      )
      followFilter.current = shaped.filter
      if (isMeaningfulSwipeDelta(shaped.delta)) {
        lastMeaningfulMotionAt.current = now
      }
      applyFollowStep(shaped.delta)

      // Always re-arm a settle watchdog — never permanently delete it while active.
      if (nativeContactAvailable.current && (contactHeld.current || sawContactThisGesture.current)) {
        armFollowingFallbackSettle()
      } else {
        clearWheelSettleTimer()
        wheelSettleTimer.current = setTimeout(() => {
          wheelSettleTimer.current = null
          if (releaseLocked.current) return
          finishTrackpadGestureRef.current()
        }, NOTIFICATION_GESTURE_SETTLE_MS)
      }
      return true
    },
    [
      applyFollowStep,
      armFollowingFallbackSettle,
      beginSwipe,
      clearSnapTimer,
      clearWheelSettleTimer,
      enabled,
      offset,
      readVisualOffset,
      resetFollowFilter,
    ],
  )

  const applyWheelSwipeRef = useRef(applyWheelSwipe)
  applyWheelSwipeRef.current = applyWheelSwipe

  const onSurfaceWheel = useCallback((event: WheelEvent) => {
    applyWheelSwipeRef.current(event)
  }, [])

  const onWindowWheel = useCallback((event: WheelEvent) => {
    if (
      !swipeActive.current &&
      phaseRef.current !== 'following' &&
      phaseRef.current !== 'snapping'
    ) {
      detachWindowWheelCaptureRef.current()
      return
    }
    applyWheelSwipeRef.current(event)
  }, [])

  const detachWindowWheelCapture = useCallback(() => {
    if (!windowWheelAttached.current) return
    windowWheelAttached.current = false
    window.removeEventListener('wheel', onWindowWheel, true)
    // Restore surface listening so the next swipe can start on the card.
    if (surfaceNode.current && !surfaceWheelAttached.current) {
      surfaceNode.current.addEventListener('wheel', onSurfaceWheel, { passive: false })
      surfaceWheelAttached.current = true
    }
  }, [onSurfaceWheel, onWindowWheel])
  detachWindowWheelCaptureRef.current = detachWindowWheelCapture

  const attachWindowWheelCapture = useCallback(() => {
    if (windowWheelAttached.current) return
    windowWheelAttached.current = true
    if (surfaceNode.current && surfaceWheelAttached.current) {
      surfaceNode.current.removeEventListener('wheel', onSurfaceWheel)
      surfaceWheelAttached.current = false
    }
    window.addEventListener('wheel', onWindowWheel, { passive: false, capture: true })
  }, [onSurfaceWheel, onWindowWheel])
  attachWindowWheelCaptureRef.current = attachWindowWheelCapture

  const bindSwipeSurface = useCallback(
    (node: HTMLElement | null) => {
      if (surfaceNode.current && surfaceWheelAttached.current) {
        surfaceNode.current.removeEventListener('wheel', onSurfaceWheel)
        surfaceWheelAttached.current = false
      }
      surfaceNode.current = node
      if (node && !windowWheelAttached.current) {
        node.addEventListener('wheel', onSurfaceWheel, { passive: false })
        surfaceWheelAttached.current = true
      }
    },
    [onSurfaceWheel],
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
      const target = event.target as HTMLElement
      if (target.closest('[data-no-swipe]')) return

      // Mouse drag may take over any non-exiting card — never permanently blocked
      // by a stale trackpad gestureLocked / missed touch-end.
      if (gestureLocked.current || swipeActive.current) {
        clearWheelSettleTimer()
        detachWindowWheelCapture()
        contactHeld.current = false
        sawContactThisGesture.current = false
        gestureLocked.current = false
        releaseLocked.current = false
        endSwipe()
      }

      if (phaseRef.current === 'snapping') clearSnapTimer()
      dragStartX.current = event.clientX
      dragStartOffset.current = offset
      wheelAccum.current = offset
      releaseVelocity.current = 0
      lastMotionSample.current = { t: performance.now(), x: offset }
      suppressClick.current = false
      event.currentTarget.setPointerCapture(event.pointerId)
    },
    [
      clearSnapTimer,
      clearWheelSettleTimer,
      detachWindowWheelCapture,
      enabled,
      endSwipe,
      offset,
    ],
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
      wheelAccum.current = next
      noteMotionSample(next)
      paintFollow(next)
      setPhase('following')
      setOffset(next)
    },
    [beginSwipe, clamp, noteMotionSample, paintFollow],
  )

  const settlePointerDrag = useCallback(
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
      detachWindowWheelCapture()
      wheelAccum.current = delta
      settleFromOffset(delta)
      endSwipe()
    },
    [clamp, detachWindowWheelCapture, endSwipe, settleFromOffset],
  )

  const handlePointerUp = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      settlePointerDrag(event)
    },
    [settlePointerDrag],
  )

  const handleLostPointerCapture = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      // Capture can be lost without pointerup (OS gesture, window blur, etc.).
      settlePointerDrag(event)
    },
    [settlePointerDrag],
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
      if (isTrackpadMomentum(payload)) {
        if (swipeActive.current && !releaseLocked.current) {
          finishTrackpadGestureRef.current()
        }
        return
      }
      if (isTrackpadContactActive(payload.phase)) {
        contactHeld.current = true
        sawContactThisGesture.current = true
        // Re-arm (never clear) the watchdog while fingers remain down.
        armFollowingFallbackSettle()
        return
      }
      if (isTrackpadContactEnded(payload.phase)) {
        finishTrackpadGestureRef.current()
      }
    })
    return () => {
      disposed = true
      subscription.dispose()
    }
  }, [armFollowingFallbackSettle, enabled])

  useEffect(() => {
    if (!enabled) return undefined
    const forceSettle = () => {
      if (!swipeActive.current && phaseRef.current !== 'following') return
      if (phaseRef.current === 'exiting-right' || phaseRef.current === 'exiting-left') return
      contactHeld.current = false
      if (dragStartX.current !== null) {
        // Pointer capture should already settle via lostpointercapture; still unlock.
        dragStartX.current = null
        gestureLocked.current = false
        detachWindowWheelCapture()
        settleFromOffset(wheelAccum.current)
        endSwipe()
        return
      }
      finishTrackpadGestureRef.current()
      detachWindowWheelCapture()
    }
    const onBlur = () => forceSettle()
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') forceSettle()
    }
    window.addEventListener('blur', onBlur)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('blur', onBlur)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [detachWindowWheelCapture, enabled, endSwipe, settleFromOffset])

  useEffect(() => {
    return () => {
      clearWheelSettleTimer()
      clearSnapTimer()
      resetFollowFilter()
      detachWindowWheelCapture()
      if (surfaceNode.current && surfaceWheelAttached.current) {
        surfaceNode.current.removeEventListener('wheel', onSurfaceWheel)
        surfaceWheelAttached.current = false
        surfaceNode.current = null
      }
      endSwipe()
    }
  }, [
    clearSnapTimer,
    clearWheelSettleTimer,
    detachWindowWheelCapture,
    endSwipe,
    onSurfaceWheel,
    resetFollowFilter,
  ])

  // When settle finishes (snap/dismiss), drop window capture so the next gesture
  // starts from the card surface again.
  useEffect(() => {
    if (phase === 'following') return
    detachWindowWheelCapture()
  }, [detachWindowWheelCapture, phase])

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

  const transitionStyle = useMemo((): CSSProperties => {
    switch (phase) {
      case 'following':
        return { transition: 'none', animation: 'none', cursor: 'grabbing' }
      case 'snapping':
        return { animation: 'none' }
      case 'idle':
        return { animation: 'none' }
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
      onLostPointerCapture: handleLostPointerCapture,
      onTransitionEnd: handleTransitionEnd,
    },
  }
}
