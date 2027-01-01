import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { NOTIFICATION_SWIPE_SNAP_MS } from '../notifications/notificationCenterTypes'
import {
  NOTIFICATION_GESTURE_SETTLE_MS,
  NOTIFICATION_SWIPE_MOTION_IDLE_MS,
  NOTIFICATION_SWIPE_MOMENTUM_LOCKOUT_MS,
  NOTIFICATION_SWIPE_POST_SNAP_LOCKOUT_MS,
  applySwipeDelta,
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
  accumulateCoastResumeDelta,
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
  const lastMeaningfulMotionAt = useRef(0)
  /** After finger coast, freeze until a real push or gesture end — prevents catch-up creep. */
  const coastFrozen = useRef(false)
  /** Same-direction micro-delta accumulator while coast-frozen with fingers still down. */
  const coastResumeAccum = useRef(0)
  /**
   * Once release settles into snap/dismiss, ignore leftover coast wheels until
   * the animation finishes (or a fresh two-finger contact re-grabs). Without
   * this lock, snapBackFrom clears coastFrozen and residual 1px deltas restart
   * follow during the double-rAF prelude — the visible "补全 then return".
   */
  const releaseLocked = useRef(false)
  const snapFromOffset = useRef(0)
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
      // Clearing it to '' would create a none → translateX(0) change that the base
      // .toast { transition: transform 220ms } would animate as a second bounce.
      node.style.transition = 'none'
      node.style.animation = 'none'
      void node.offsetWidth
    }
    snapFromOffset.current = 0
    releaseLocked.current = false
    coastFrozen.current = false
    // Trackpad swipes never fire pointerdown, so a leftover suppressClick
    // would permanently swallow the next click-to-expand.
    suppressClick.current = false
    // sawContactThisGesture was kept true throughout the snap animation to block
    // momentum DOM events (see finishTrackpadGesture).  Reset it here now that
    // the card has settled.
    sawContactThisGesture.current = false
    // macOS momentum events continue for up to ~1-2 s after finger lift.
    // After the snap completes, they can restart the following phase and produce
    // a tiny visible motion from home.  Extend the lockout so they are silently
    // absorbed.  A fresh live two-finger contact clears this lockout immediately
    // (see applyWheelSwipe) so back-to-back swipes are never blocked.
    wheelLockoutUntil.current = performance.now() + NOTIFICATION_SWIPE_POST_SNAP_LOCKOUT_MS
    setOffset(0)
    setPhase((current) => (current === 'snapping' ? 'idle' : current))
    if (node) {
      requestAnimationFrame(() => {
        if (surfaceNode.current !== node) return
        if (phaseRef.current !== 'idle') return
        // Clear imperative lock — hover color transitions (border-color, background)
        // restored here via CSS .entered class (which excludes transform).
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
      coastFrozen.current = false
      resetFollowFilter()
      wheelLockoutUntil.current = performance.now() + NOTIFICATION_SWIPE_MOMENTUM_LOCKOUT_MS
      const from = roundSwipeOffset(fromOffset)
      snapFromOffset.current = from
      clearSnapTimer()

      // ── Synchronous CSS transition (no rAF) ───────────────────────────────
      //
      // Why synchronous?  On a quick light flick, macOS sends momentum DOM
      // WheelEvents in the same render frame as the finger-lift NSEvent, while
      // the contact-ended IPC callback (which calls finishTrackpadGesture →
      // snapBackFrom) runs between frames.  With the previous rAF approach there
      // was a 16 ms "hold" at the momentum-pushed position before the snap
      // animation started — the user perceived this pause as a two-stage motion
      // (drift, then snap).
      //
      // By doing the forced-reflow synchronously we start the snap animation in
      // the SAME call as the settlement decision.  The 1-frame momentum drift and
      // the snap blend into one continuous motion.
      //
      // CSS transition guarantee: set start pose → void offsetWidth (commits V1
      // to layout) → set transition + end pose → browser fires exactly one
      // transition.  No React render-timing race because inline styles take
      // precedence over class-based styles and React's async render for the
      // 'snapping' phase only sets { animation: 'none' } (which does not conflict).
      const node = surfaceNode.current
      if (node) {
        const compose = followTransformRef.current
        const startPose = compose ? compose(from) : `translateX(${from}px)`
        const endPose = compose ? compose(0) : `translateX(0px)`
        const easing = snapEasingForOffset(from)
        // 1. Commit start pose — no transition so the browser stores it as V1.
        node.style.transition = 'none'
        node.style.animation = 'none'
        node.style.transform = startPose
        void node.offsetWidth // synchronous forced layout → V1 committed
        // 2. Enable easing and move to home — browser fires exactly one transition.
        node.style.transition = `transform ${NOTIFICATION_SWIPE_SNAP_MS}ms ${easing}, opacity ${Math.round(NOTIFICATION_SWIPE_SNAP_MS * 0.85)}ms ease-out`
        node.style.transform = endPose
      }
      // 3. Sync React state.  The async render will match what we set imperatively
      //    and will not restart the already-running transition.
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
      // Pointer drags update `next` but historically skipped `wheelAccum`; sync first
      // so freezeFollowAtRelease / settle use the real release pose.
      const synced = resolveSwipeReleaseOffset({
        releaseOffset: next,
        wheelAccum: wheelAccum.current,
      })
      wheelAccum.current = synced
      const releaseOffset = freezeFollowAtRelease()
      const settleOffset = Number.isFinite(releaseOffset) ? releaseOffset : synced
      if (settleSwipeOffset(settleOffset, { canDismissRight }) === 'dismiss') {
        releaseLocked.current = true
        gestureLocked.current = false
        swipeDirection.current = 0
        lastMeaningfulMotionAt.current = 0
        coastFrozen.current = false
        coastResumeAccum.current = 0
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
    coastResumeAccum.current = 0
    // Keep sawContactThisGesture=true until finishSnap so the sawContact guard
    // in applyWheelSwipe (nativeAvailable && sawContact && !contactHeld) blocks
    // ALL momentum DOM events for the entire duration of the snap animation.
    // finishSnap resets it and extends the lockout for post-snap residuals.
    releaseLocked.current = true
    // Freeze before clearing filter so settle reads the true release pose.
    settleFromOffset(wheelAccum.current)
    endSwipe()
  }, [clearWheelSettleTimer, endSwipe, settleFromOffset])

  const armFollowingFallbackSettle = useCallback(() => {
    clearWheelSettleTimer()
    wheelSettleTimer.current = setTimeout(() => {
      wheelSettleTimer.current = null
      if (releaseLocked.current) return
      if (phaseRef.current !== 'following') return
      // Missed native touch-end safety net: force settle even if contact looks held.
      contactHeld.current = false
      finishTrackpadGesture()
    }, NOTIFICATION_SWIPE_FOLLOWING_FALLBACK_SETTLE_MS)
  }, [clearWheelSettleTimer, finishTrackpadGesture])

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
      if (performance.now() < wheelLockoutUntil.current) {
        // A new live two-finger contact immediately overrides the post-snap
        // momentum lockout so the user can start another swipe right away.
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
        coastFrozen.current = false
      }
      if (phaseRef.current === 'snapping') {
        // Snap-back must finish undisturbed. Coast / momentum wheels after a short
        // swipe used to cancel the spring and "complete" travel mid-return.
        // Only a fresh two-finger contact may re-grab the card mid-snap.
        if (!nativeContactAvailable.current || !contactHeld.current) return true
        // Read the ACTUAL visual position mid-animation so the card doesn't jump.
        const visualOffset = readVisualOffset(offset)
        clearSnapTimer()
        wheelAccum.current = visualOffset
        lastMeaningfulMotionAt.current = performance.now()
        coastFrozen.current = false
        releaseLocked.current = false
        resetFollowFilter()
        setOffset(visualOffset)
        setPhase('following')
      }
      beginSwipe()
      gestureLocked.current = true
      const now = performance.now()
      const stabilized = stabilizeSwipeDelta(
        offsetDeltaFromTrackpadSwipe(event.deltaX),
        swipeDirection.current,
      )
      swipeDirection.current = stabilized.direction

      // Finger coast after a short swipe: tiny leftover deltas must not keep
      // pushing the card ("补全") before contact ends / snap-back.
      // Coast freeze is for post-lift momentum. While fingers remain down,
      // accumulate same-direction micro-deltas and resume past the threshold.
      if (isMeaningfulSwipeDelta(stabilized.delta)) {
        coastFrozen.current = false
        coastResumeAccum.current = 0
        lastMeaningfulMotionAt.current = now
      } else if (
        gestureLocked.current &&
        (coastFrozen.current ||
          (lastMeaningfulMotionAt.current > 0 &&
            now - lastMeaningfulMotionAt.current >= NOTIFICATION_SWIPE_MOTION_IDLE_MS))
      ) {
        const fingersDown = nativeContactAvailable.current && contactHeld.current
        if (fingersDown) {
          const resumed = accumulateCoastResumeDelta(
            { frozen: true, accum: coastResumeAccum.current },
            stabilized.delta,
            swipeDirection.current,
          )
          coastFrozen.current = resumed.state.frozen
          coastResumeAccum.current = resumed.state.accum
          if (resumed.resumeDelta != null) {
            lastMeaningfulMotionAt.current = now
            const shapedResume = shapeSwipeFollowDelta(
              followFilter.current,
              resumed.resumeDelta,
              now,
            )
            followFilter.current = shapedResume.filter
            applyFollowStep(shapedResume.delta)
            armFollowingFallbackSettle()
            return true
          }
          followFilter.current = discardSwipeFollowPending(followFilter.current)
          paintFollow(wheelAccum.current)
          setPhase('following')
          armFollowingFallbackSettle()
          return true
        }

        // Post-lift momentum coast: freeze and settle — do not keep absorbing leftovers.
        coastFrozen.current = true
        coastResumeAccum.current = 0
        followFilter.current = discardSwipeFollowPending(followFilter.current)
        paintFollow(wheelAccum.current)
        setPhase('following')
        finishTrackpadGesture()
        return true
      }

      const shaped = shapeSwipeFollowDelta(
        followFilter.current,
        stabilized.delta,
        now,
      )
      followFilter.current = shaped.filter
      if (isMeaningfulSwipeDelta(shaped.delta)) {
        lastMeaningfulMotionAt.current = now
        coastFrozen.current = false
        coastResumeAccum.current = 0
      }
      applyFollowStep(shaped.delta)
      // Always arm a settle timer so a missed touch-end cannot freeze mid-swipe.
      // Live contact/wheel events re-arm; silence settles even if contact looks held.
      if (nativeContactAvailable.current && (contactHeld.current || sawContactThisGesture.current)) {
        armFollowingFallbackSettle()
      } else {
        clearWheelSettleTimer()
        wheelSettleTimer.current = setTimeout(() => {
          wheelSettleTimer.current = null
          if (releaseLocked.current) return
          finishTrackpadGesture()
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
      finishTrackpadGesture,
      offset,
      paintFollow,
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
      wheelAccum.current = offset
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
      wheelAccum.current = next
      paintFollow(next)
      setPhase('following')
      setOffset(next)
    },
    [beginSwipe, clamp, paintFollow],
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
      wheelAccum.current = delta
      settleFromOffset(delta)
      endSwipe()
    },
    [clamp, endSwipe, settleFromOffset],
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
        // Momentum phase = fingers are definitely off the trackpad.
        //
        // On quick light flicks there is a renderer event-queue race:
        // macOS sends NSEventPhaseMomentumBegan immediately after NSEventPhaseEnded.
        // The momentum DOM WheelEvent (synchronous, in-process) often arrives 1–2
        // frames BEFORE this IPC async callback, pushing wheelAccum past the actual
        // finger-release position.  Calling finishTrackpadGesture() here sets
        // releaseLocked=true so ALL subsequent momentum DOM events are blocked, capping
        // the extra drift to at most one IPC-latency window (~1 frame, ≤ 8 px).
        // Without this, the card follows the full momentum curve (20-40 px extra) and
        // the user sees a visible "drift further then return" two-stage motion.
        if (swipeActive.current && !releaseLocked.current) {
          finishTrackpadGesture()
        }
        return
      }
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
        // Transition is driven purely imperatively in snapBackFrom.
        // Only suppress the enter animation; leave transition to the DOM node.
        return { animation: 'none' }
      case 'idle':
        // Don't set `transition` here — React would permanently override CSS .entered's
        // hover color transitions. The imperative `transition:none` in finishSnap holds
        // for the commit frame; the rAF inside finishSnap then restores '' so CSS .entered
        // (border-color + background only, no transform) takes back control.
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
