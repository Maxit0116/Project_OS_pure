import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { ChevronLeft, ChevronRight, ZoomOut, ZoomIn, Scan } from 'lucide-react'
import { useI18n } from '../../i18n'
import { useDiagramGraphStore } from '../../state/diagramGraphStore'
import DiagramFallbackMockBanner from './DiagramFallbackMockBanner'
import { isDiagramFallbackMock } from './diagramFallbackMock'
import {
  DIAGRAM_MAX_ZOOM,
  DIAGRAM_MIN_ZOOM,
  applyEdgeRubberBand,
  clampDiagramZoom,
  collectMountedWindowIds,
  computeAnchoredScroll,
  computeWheelZoom,
  continuousTrackTranslatePx,
  isHorizontalGesture,
  isPinchZoomWheel,
  resolveDiagramNeighbors,
  shouldCommitPagerSwipe,
} from './diagramStageSwipe'
import styles from './DiagramStagePager.module.css'

interface Props {
  orderedDiagramIds: string[]
}

type DragSession = {
  pointerId: number
  startX: number
  startY: number
  lastX: number
  lastT: number
  velocity: number
  axis: 'undecided' | 'horizontal' | 'vertical'
}

interface GestureEventLike extends Event {
  scale: number
  clientX?: number
  clientY?: number
}

interface ZoomAnchor {
  x: number
  y: number
}

interface PendingZoomAnchor {
  pageId: string
  prevZoom: number
  nextZoom: number
  anchorX: number
  anchorY: number
  prevScrollLeft: number
  prevScrollTop: number
}

const MIN_ZOOM = DIAGRAM_MIN_ZOOM
const MAX_ZOOM = DIAGRAM_MAX_ZOOM
const ZOOM_STEP = 0.25
/** Crisp magnetic pull curve (fast attraction, subtle tactile settle, no cartoon bounce). */
const TRACK_COMMIT_EASING = 'cubic-bezier(0.2, 0.94, 0.24, 1)'
const TRACK_RETURN_EASING = 'cubic-bezier(0.22, 1.03, 0.32, 1)'
const WHEEL_SETTLE_MS = 140
const WHEEL_LOCK_IDLE_MS = 200
const WHEEL_FLICK_VELOCITY = 0.85
const WHEEL_FLICK_MIN_OFFSET = 28

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function clampZoom(value: number): number {
  return Math.round(clampDiagramZoom(value, MIN_ZOOM, MAX_ZOOM) * 100) / 100
}

function isInteractiveDiagramHtml(html: string | null | undefined): boolean {
  if (!html) return false
  return /\bdata-(?:explore-root|diagram-explore|diagram-controls)\b/.test(html)
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  return target.isContentEditable
}

interface PageFrameProps {
  id: string
  html: string | null | undefined
  title: string
  placeholder: string
  zoom: number
  interactive: boolean
  registerIframe: (id: string, node: HTMLIFrameElement | null) => void
  onIframeLoad: (id: string) => void
}

const PageFrame = memo(function PageFrame({
  id,
  html,
  title,
  placeholder,
  zoom,
  interactive,
  registerIframe,
  onIframeLoad,
}: PageFrameProps) {
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    setLoaded(false)
  }, [html])

  const handleRef = useCallback(
    (node: HTMLIFrameElement | null) => {
      registerIframe(id, node)
    },
    [id, registerIframe],
  )

  const handleLoad = useCallback(() => {
    setLoaded(true)
    onIframeLoad(id)
  }, [id, onIframeLoad])

  if (html) {
    return (
      <iframe
        ref={handleRef}
        className={[
          styles.iframe,
          interactive ? styles.iframeInteractive : '',
          loaded ? styles.iframeLoaded : styles.iframeLoading,
        ]
          .filter(Boolean)
          .join(' ')}
        style={zoom !== 1 ? { zoom } : undefined}
        title={title}
        sandbox="allow-scripts allow-same-origin"
        srcDoc={html}
        onLoad={handleLoad}
        data-diagram-graph-frame=""
      />
    )
  }
  return (
    <div className={styles.placeholder} aria-hidden>
      {placeholder}
    </div>
  )
})

export default function DiagramStagePager({ orderedDiagramIds }: Props) {
  const { ts } = useI18n()
  const currentArtifactId = useDiagramGraphStore((s) => s.currentArtifactId)
  const currentHtml = useDiagramGraphStore((s) => s.currentHtml)
  const artifacts = useDiagramGraphStore((s) => s.artifacts)
  const previewCache = useDiagramGraphStore((s) => s.previewCache)
  const busy = useDiagramGraphStore((s) => s.busy)
  const ensuring = useDiagramGraphStore((s) => s.ensuring)
  const error = useDiagramGraphStore((s) => s.error)
  const selectArtifact = useDiagramGraphStore((s) => s.selectArtifact)
  const warmupArtifact = useDiagramGraphStore((s) => s.warmupArtifact)
  const currentIsFallbackMock = useMemo(() => {
    const meta = artifacts.find((item) => item.id === currentArtifactId)
    return isDiagramFallbackMock(meta, currentHtml)
  }, [artifacts, currentArtifactId, currentHtml])

  const viewportRef = useRef<HTMLDivElement>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const pageNodesRef = useRef(new Map<string, HTMLDivElement>())
  const iframeNodesRef = useRef(new Map<string, HTMLIFrameElement>())
  const iframeWheelCleanupsRef = useRef(new Map<string, () => void>())

  const dragRef = useRef<DragSession | null>(null)
  const viewportWidthRef = useRef(0)
  const displayIndexRef = useRef(0)
  const offsetRef = useRef(0)
  const animatingRef = useRef(false)
  const committedTargetIdRef = useRef<string | null>(null)
  const rafRef = useRef<number | null>(null)
  const transitionFallbackRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const transitionCleanupRef = useRef<(() => void) | null>(null)

  // Trackpad wheel gesture & macOS momentum-tail filtering.
  const wheelSettleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const wheelIdleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const wheelLockedRef = useRef(false)
  const wheelLastTimeRef = useRef(0)
  const wheelLastDeltaXRef = useRef(0)
  const wheelVelocityRef = useRef(0)

  const [zoom, setZoom] = useState(1)
  const [animating, setAnimating] = useState(false)
  const zoomRef = useRef(1)
  const pendingZoomAnchorRef = useRef<PendingZoomAnchor | null>(null)
  const gestureStartZoomRef = useRef<number | null>(null)

  const neighbors = resolveDiagramNeighbors(orderedDiagramIds, currentArtifactId)
  const activeIndex = neighbors.index >= 0 ? neighbors.index : 0
  const hasPrev = neighbors.prevId != null
  const hasNext = neighbors.nextId != null
  const canZoom = Boolean(currentArtifactId && currentHtml && !busy && !ensuring)
  const canPage = Boolean(canZoom && (hasPrev || hasNext))

  const mountedPages = useMemo(() => {
    // Refine creates a new artifact id. Until the rail syncs, keep the stage on
    // the current (updated) diagram instead of a stale sibling window.
    if (currentArtifactId && currentHtml && neighbors.index < 0) {
      return [{ id: currentArtifactId, index: 0 }]
    }
    const windowPages = collectMountedWindowIds(orderedDiagramIds, neighbors.index, 1)
    if (windowPages.length > 0) return windowPages
    if (currentArtifactId && currentHtml) {
      return [{ id: currentArtifactId, index: 0 }]
    }
    return []
  }, [orderedDiagramIds, neighbors.index, currentArtifactId, currentHtml])

  const setPagingDom = useCallback((active: boolean) => {
    const vp = viewportRef.current
    if (!vp) return
    vp.dataset.paging = active ? 'true' : 'false'
    vp.classList.toggle(styles.viewportPaging, active)
  }, [])

  const applyTrackTransform = useCallback(
    (index: number, offsetPx: number, transitionCss: string | null) => {
      const track = trackRef.current
      if (!track) return
      const width = viewportWidthRef.current
      const x = width > 0 ? continuousTrackTranslatePx(index, width, offsetPx) : offsetPx
      track.style.transition =
        transitionCss && !prefersReducedMotion() ? transitionCss : 'none'
      track.style.transform = `translate3d(${x}px, 0, 0)`
    },
    [],
  )

  const scheduleTrackPaint = useCallback(() => {
    if (rafRef.current != null) return
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null
      applyTrackTransform(displayIndexRef.current, offsetRef.current, null)
    })
  }, [applyTrackTransform])

  const cancelPendingTransition = useCallback(() => {
    if (transitionFallbackRef.current) {
      clearTimeout(transitionFallbackRef.current)
      transitionFallbackRef.current = null
    }
    transitionCleanupRef.current?.()
    transitionCleanupRef.current = null
  }, [])

  const animateTrackTo = useCallback(
    (
      targetIndex: number,
      targetOffsetPx: number,
      kind: 'commit' | 'return',
      onDone?: () => void,
    ) => {
      cancelPendingTransition()
      if (rafRef.current != null) {
        window.cancelAnimationFrame(rafRef.current)
        rafRef.current = null
      }
      const width = viewportWidthRef.current
      const currentX =
        width > 0
          ? continuousTrackTranslatePx(displayIndexRef.current, width, offsetRef.current)
          : offsetRef.current
      const targetX =
        width > 0 ? continuousTrackTranslatePx(targetIndex, width, targetOffsetPx) : targetOffsetPx
      const travelRatio = width > 0 ? Math.min(1, Math.abs(targetX - currentX) / width) : 0
      const durationMs = Math.round(
        kind === 'commit' ? 200 + travelRatio * 110 : 170 + travelRatio * 100,
      )
      const easing = kind === 'commit' ? TRACK_COMMIT_EASING : TRACK_RETURN_EASING

      displayIndexRef.current = targetIndex
      offsetRef.current = targetOffsetPx

      const track = trackRef.current
      const reduced = prefersReducedMotion()
      if (!track || !width || reduced || Math.abs(targetX - currentX) < 0.5) {
        applyTrackTransform(targetIndex, targetOffsetPx, null)
        animatingRef.current = false
        setAnimating(false)
        setPagingDom(false)
        onDone?.()
        return
      }

      animatingRef.current = true
      setAnimating(true)
      applyTrackTransform(targetIndex, targetOffsetPx, `transform ${durationMs}ms ${easing}`)

      let finished = false
      const finish = () => {
        if (finished) return
        finished = true
        cancelPendingTransition()
        if (trackRef.current) trackRef.current.style.transition = 'none'
        animatingRef.current = false
        setAnimating(false)
        setPagingDom(false)
        onDone?.()
      }

      const onEnd = (event: TransitionEvent) => {
        if (event.target !== track || event.propertyName !== 'transform') return
        finish()
      }
      track.addEventListener('transitionend', onEnd)
      transitionCleanupRef.current = () => track.removeEventListener('transitionend', onEnd)
      transitionFallbackRef.current = setTimeout(finish, durationMs + 60)
    },
    [applyTrackTransform, cancelPendingTransition, setPagingDom],
  )

  useLayoutEffect(() => {
    const node = viewportRef.current
    if (!node) return
    const measure = () => {
      const nextWidth = node.clientWidth
      if (nextWidth === viewportWidthRef.current) return
      viewportWidthRef.current = nextWidth
      if (!animatingRef.current) {
        applyTrackTransform(displayIndexRef.current, offsetRef.current, null)
      }
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [applyTrackTransform])

  // Keep track aligned when selection changes externally (rail click, folder switch).
  useLayoutEffect(() => {
    zoomRef.current = 1
    pendingZoomAnchorRef.current = null
    gestureStartZoomRef.current = null
    setZoom(1)
    if (committedTargetIdRef.current && committedTargetIdRef.current === currentArtifactId) {
      // Track is already smoothly animating to this target index; do not interrupt it.
      displayIndexRef.current = activeIndex
      return
    }
    cancelPendingTransition()
    if (rafRef.current != null) {
      window.cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
    displayIndexRef.current = activeIndex
    offsetRef.current = 0
    animatingRef.current = false
    setAnimating(false)
    setPagingDom(false)
    applyTrackTransform(activeIndex, 0, null)
    if (currentArtifactId) {
      const pageNode = pageNodesRef.current.get(currentArtifactId)
      if (pageNode) pageNode.scrollTop = 0
    }
  }, [activeIndex, applyTrackTransform, cancelPendingTransition, currentArtifactId, setPagingDom])

  useLayoutEffect(() => {
    const pending = pendingZoomAnchorRef.current
    pendingZoomAnchorRef.current = null
    if (!pending) return
    const page = pageNodesRef.current.get(pending.pageId)
    if (!page) return
    page.scrollLeft = computeAnchoredScroll(
      pending.prevScrollLeft,
      pending.anchorX,
      pending.prevZoom,
      pending.nextZoom,
    )
    page.scrollTop = computeAnchoredScroll(
      pending.prevScrollTop,
      pending.anchorY,
      pending.prevZoom,
      pending.nextZoom,
    )
  }, [zoom])

  // Prefetch adjacent sibling diagrams so they stay mounted and warm offscreen.
  useEffect(() => {
    if (!canZoom) gestureStartZoomRef.current = null
  }, [canZoom])

  useEffect(() => {
    if (!canPage) return
    if (neighbors.prevId) void warmupArtifact(neighbors.prevId)
    if (neighbors.nextId) void warmupArtifact(neighbors.nextId)
  }, [canPage, neighbors.prevId, neighbors.nextId, warmupArtifact])

  useEffect(() => {
    return () => {
      cancelPendingTransition()
      if (rafRef.current != null) window.cancelAnimationFrame(rafRef.current)
      if (wheelSettleTimerRef.current) clearTimeout(wheelSettleTimerRef.current)
      if (wheelIdleTimerRef.current) clearTimeout(wheelIdleTimerRef.current)
      for (const cleanup of iframeWheelCleanupsRef.current.values()) cleanup()
      iframeWheelCleanupsRef.current.clear()
    }
  }, [cancelPendingTransition])

  const finishCommit = useCallback(
    (direction: -1 | 1) => {
      const targetId = direction < 0 ? neighbors.nextId : neighbors.prevId
      const targetIndex = activeIndex - direction
      if (!targetId || targetIndex < 0 || targetIndex >= orderedDiagramIds.length) {
        animateTrackTo(activeIndex, 0, 'return')
        return
      }
      committedTargetIdRef.current = targetId
      setPagingDom(true)
      animateTrackTo(targetIndex, 0, 'commit', () => {
        if (committedTargetIdRef.current === targetId) {
          committedTargetIdRef.current = null
        }
      })
      void selectArtifact(targetId, { preserveComposerSheet: true })
    },
    [
      activeIndex,
      animateTrackTo,
      neighbors.nextId,
      neighbors.prevId,
      orderedDiagramIds.length,
      selectArtifact,
      setPagingDom,
    ],
  )

  const settleOffset = useCallback(
    (velocityPxPerMs: number): boolean => {
      const width = viewportWidthRef.current
      if (!width || animatingRef.current) return false
      const decision = shouldCommitPagerSwipe(offsetRef.current, width, velocityPxPerMs)
      if (decision === 0) {
        animateTrackTo(displayIndexRef.current, 0, 'return')
        return false
      }
      const canGo = decision < 0 ? hasNext : hasPrev
      if (!canGo) {
        animateTrackTo(displayIndexRef.current, 0, 'return')
        return false
      }
      finishCommit(decision)
      return true
    },
    [animateTrackTo, finishCommit, hasNext, hasPrev],
  )

  const settleOffsetRef = useRef(settleOffset)
  settleOffsetRef.current = settleOffset

  const resetWheelIdleTimer = useCallback(() => {
    if (wheelIdleTimerRef.current) clearTimeout(wheelIdleTimerRef.current)
    wheelIdleTimerRef.current = setTimeout(() => {
      wheelLockedRef.current = false
      wheelLastDeltaXRef.current = 0
      wheelVelocityRef.current = 0
    }, WHEEL_LOCK_IDLE_MS)
  }, [])

  const handleHorizontalWheel = useCallback(
    (event: WheelEvent, scrollContainer?: HTMLElement | null) => {
      if (!canPage) return

      const now = performance.now()
      const dx = event.deltaX
      const dy = event.deltaY
      const absDx = Math.abs(dx)
      const absDy = Math.abs(dy)
      const inActiveSwipe = Math.abs(offsetRef.current) > 0.25

      const scheduleWheelSettle = () => {
        if (wheelSettleTimerRef.current) clearTimeout(wheelSettleTimerRef.current)
        wheelSettleTimerRef.current = setTimeout(() => {
          wheelLastTimeRef.current = 0
          wheelVelocityRef.current = 0
          const committed = settleOffsetRef.current(0)
          if (committed) {
            wheelLockedRef.current = true
            resetWheelIdleTimer()
          }
        }, WHEEL_SETTLE_MS)
      }

      // Once a horizontal swipe is underway, stay axis-locked so gentle or
      // slightly diagonal ticks never hijack or snap back mid-drag.
      if (!inActiveSwipe) {
        if (absDx < 0.5 || absDx < absDy * 0.85) return
        const activePage = currentArtifactId ? pageNodesRef.current.get(currentArtifactId) : null
        const scroller = scrollContainer ?? activePage
        if (scroller && scroller.scrollWidth > scroller.clientWidth + 1) {
          if (dx < 0 && scroller.scrollLeft > 0) return
          if (dx > 0 && scroller.scrollLeft + scroller.clientWidth < scroller.scrollWidth - 1) {
            return
          }
        }
      } else if (absDx === 0) {
        event.preventDefault()
        scheduleWheelSettle()
        return
      }

      // Swallow macOS momentum tail after a committed page flip.
      if (wheelLockedRef.current) {
        event.preventDefault()
        const prevDx = wheelLastDeltaXRef.current
        const reversed = prevDx !== 0 && Math.sign(dx) !== Math.sign(prevDx) && absDx >= 4
        const spiked =
          !animatingRef.current && absDx > Math.max(14, Math.abs(prevDx) * 2.2)
        if (!reversed && !spiked) {
          wheelLastDeltaXRef.current = dx
          resetWheelIdleTimer()
          return
        }
        wheelLockedRef.current = false
      }

      if (animatingRef.current) {
        event.preventDefault()
        resetWheelIdleTimer()
        return
      }

      const width = viewportWidthRef.current
      if (!width) return

      const nextOffset = applyEdgeRubberBand(offsetRef.current - dx, width, hasPrev, hasNext)
      event.preventDefault()

      const dt = wheelLastTimeRef.current > 0 ? Math.max(4, now - wheelLastTimeRef.current) : 16
      const instantVelocity = -dx / dt
      wheelVelocityRef.current =
        wheelLastTimeRef.current > 0 && now - wheelLastTimeRef.current < 100
          ? wheelVelocityRef.current * 0.45 + instantVelocity * 0.55
          : instantVelocity
      wheelLastTimeRef.current = now
      wheelLastDeltaXRef.current = dx

      offsetRef.current = nextOffset
      setPagingDom(true)
      scheduleTrackPaint()

      // Only commit mid-gesture on a fast intentional flick; slow drags stay 1:1
      // under the user's fingers so they can peek or drag back, snapping on release.
      const absOffset = Math.abs(nextOffset)
      const absVel = Math.abs(wheelVelocityRef.current)
      const wantsDirection: -1 | 1 | 0 =
        nextOffset < 0 ? -1 : nextOffset > 0 ? 1 : 0
      const canGo = wantsDirection < 0 ? hasNext : wantsDirection > 0 ? hasPrev : false

      if (
        canGo &&
        wantsDirection !== 0 &&
        absOffset >= WHEEL_FLICK_MIN_OFFSET &&
        absVel >= WHEEL_FLICK_VELOCITY
      ) {
        if (wheelSettleTimerRef.current) {
          clearTimeout(wheelSettleTimerRef.current)
          wheelSettleTimerRef.current = null
        }
        wheelLockedRef.current = true
        resetWheelIdleTimer()
        finishCommit(wantsDirection)
        return
      }

      scheduleWheelSettle()
    },
    [
      canPage,
      currentArtifactId,
      finishCommit,
      hasNext,
      hasPrev,
      resetWheelIdleTimer,
      scheduleTrackPaint,
      setPagingDom,
    ],
  )

  const commitZoom = useCallback(
    (nextRaw: number, anchor?: ZoomAnchor) => {
      const prevZoom = zoomRef.current
      const nextZoom = clampDiagramZoom(nextRaw, MIN_ZOOM, MAX_ZOOM)
      if (Math.abs(nextZoom - prevZoom) < 0.0001) return
      if (currentArtifactId) {
        const page = pageNodesRef.current.get(currentArtifactId)
        if (page) {
          const ax = anchor?.x ?? page.clientWidth / 2
          const ay = anchor?.y ?? page.clientHeight / 2
          const existing = pendingZoomAnchorRef.current
          if (existing && existing.pageId === currentArtifactId) {
            if (Math.abs(nextZoom - existing.prevZoom) < 0.0001) {
              pendingZoomAnchorRef.current = null
            } else {
              existing.nextZoom = nextZoom
              existing.anchorX = ax
              existing.anchorY = ay
            }
          } else {
            pendingZoomAnchorRef.current = {
              pageId: currentArtifactId,
              prevZoom,
              nextZoom,
              anchorX: ax,
              anchorY: ay,
              prevScrollLeft: page.scrollLeft,
              prevScrollTop: page.scrollTop,
            }
          }
        }
      }
      zoomRef.current = nextZoom
      setZoom(nextZoom)
    },
    [currentArtifactId],
  )

  const resolveZoomAnchor = useCallback(
    (
      clientX: number | undefined,
      clientY: number | undefined,
      sourceIframe?: HTMLIFrameElement | null,
    ): ZoomAnchor | undefined => {
      if (clientX == null || clientY == null || !currentArtifactId) return undefined
      const page = pageNodesRef.current.get(currentArtifactId)
      if (!page) return undefined
      const pageRect = page.getBoundingClientRect()
      if (sourceIframe) {
        const iframeRect = sourceIframe.getBoundingClientRect()
        return {
          x: iframeRect.left - pageRect.left + clientX * zoomRef.current,
          y: iframeRect.top - pageRect.top + clientY * zoomRef.current,
        }
      }
      return {
        x: clientX - pageRect.left,
        y: clientY - pageRect.top,
      }
    },
    [currentArtifactId],
  )

  const handleWheel = useCallback(
    (
      event: WheelEvent,
      scrollContainer?: HTMLElement | null,
      sourceIframe?: HTMLIFrameElement | null,
    ) => {
      if (isPinchZoomWheel(event)) {
        if (!canZoom) return
        event.preventDefault()
        if (animatingRef.current || gestureStartZoomRef.current != null) return
        const nextZoom = computeWheelZoom(
          zoomRef.current,
          event.deltaY,
          event.deltaMode,
          MIN_ZOOM,
          MAX_ZOOM,
        )
        commitZoom(nextZoom, resolveZoomAnchor(event.clientX, event.clientY, sourceIframe))
        return
      }
      handleHorizontalWheel(event, scrollContainer)
    },
    [canZoom, commitZoom, handleHorizontalWheel, resolveZoomAnchor],
  )

  const handleGestureStart = useCallback(
    (event: Event) => {
      if (!canZoom) return
      event.preventDefault()
      gestureStartZoomRef.current = zoomRef.current
    },
    [canZoom],
  )

  const handleGestureChange = useCallback(
    (event: Event, sourceIframe?: HTMLIFrameElement | null) => {
      if (!canZoom) return
      event.preventDefault()
      const gesture = event as GestureEventLike
      const startZoom = gestureStartZoomRef.current ?? zoomRef.current
      gestureStartZoomRef.current = startZoom
      if (animatingRef.current || !Number.isFinite(gesture.scale)) return
      commitZoom(
        startZoom * gesture.scale,
        resolveZoomAnchor(gesture.clientX, gesture.clientY, sourceIframe),
      )
    },
    [canZoom, commitZoom, resolveZoomAnchor],
  )

  const handleGestureEnd = useCallback(() => {
    gestureStartZoomRef.current = null
  }, [])

  const handleWheelRef = useRef(handleWheel)
  handleWheelRef.current = handleWheel
  const handleGestureStartRef = useRef(handleGestureStart)
  handleGestureStartRef.current = handleGestureStart
  const handleGestureChangeRef = useRef(handleGestureChange)
  handleGestureChangeRef.current = handleGestureChange
  const handleGestureEndRef = useRef(handleGestureEnd)
  handleGestureEndRef.current = handleGestureEnd

  useEffect(() => {
    const node = viewportRef.current
    if (!node) return undefined
    const onWheelNative = (event: WheelEvent) => {
      handleWheelRef.current(event)
    }
    const onGestureStart = (event: Event) => {
      handleGestureStartRef.current(event)
    }
    const onGestureChange = (event: Event) => {
      handleGestureChangeRef.current(event)
    }
    const onGestureEnd = () => {
      handleGestureEndRef.current()
    }
    node.addEventListener('wheel', onWheelNative, { passive: false })
    node.addEventListener('gesturestart', onGestureStart, { passive: false })
    node.addEventListener('gesturechange', onGestureChange, { passive: false })
    node.addEventListener('gestureend', onGestureEnd)
    return () => {
      node.removeEventListener('wheel', onWheelNative)
      node.removeEventListener('gesturestart', onGestureStart)
      node.removeEventListener('gesturechange', onGestureChange)
      node.removeEventListener('gestureend', onGestureEnd)
    }
  }, [])

  const registerIframe = useCallback((id: string, node: HTMLIFrameElement | null) => {
    if (node) {
      iframeNodesRef.current.set(id, node)
    } else {
      iframeNodesRef.current.delete(id)
      iframeWheelCleanupsRef.current.get(id)?.()
      iframeWheelCleanupsRef.current.delete(id)
    }
  }, [])

  const handleIframeLoad = useCallback((id: string) => {
    iframeWheelCleanupsRef.current.get(id)?.()
    iframeWheelCleanupsRef.current.delete(id)
    const iframe = iframeNodesRef.current.get(id)
    const html = iframe?.getAttribute('srcdoc')
    if (!isInteractiveDiagramHtml(html)) return
    const win = iframe?.contentWindow
    if (!win) return
    try {
      const onIframeWheel = (event: WheelEvent) => {
        const docEl = win.document.scrollingElement as HTMLElement | null
        handleWheelRef.current(event, docEl, iframe)
      }
      const onIframeGestureStart = (event: Event) => {
        handleGestureStartRef.current(event)
      }
      const onIframeGestureChange = (event: Event) => {
        handleGestureChangeRef.current(event, iframe)
      }
      const onIframeGestureEnd = () => {
        handleGestureEndRef.current()
      }
      win.addEventListener('wheel', onIframeWheel, { passive: false })
      win.addEventListener('gesturestart', onIframeGestureStart, { passive: false })
      win.addEventListener('gesturechange', onIframeGestureChange, { passive: false })
      win.addEventListener('gestureend', onIframeGestureEnd)
      iframeWheelCleanupsRef.current.set(id, () => {
        try {
          win.removeEventListener('wheel', onIframeWheel)
          win.removeEventListener('gesturestart', onIframeGestureStart)
          win.removeEventListener('gesturechange', onIframeGestureChange)
          win.removeEventListener('gestureend', onIframeGestureEnd)
        } catch {
          // ignore
        }
      })
    } catch {
      // ignore cross-origin failures
    }
  }, [])

  const fitZoom = useCallback(() => {
    const width = viewportWidthRef.current
    if (!width || !currentArtifactId) {
      commitZoom(1)
      return
    }
    const iframe = iframeNodesRef.current.get(currentArtifactId)
    try {
      const svg = iframe?.contentDocument?.querySelector('svg')
      const vb = svg?.getAttribute('viewBox')
      const parts = vb?.trim().split(/[\s,]+/).map(Number)
      const intrinsicWidth = parts && parts.length === 4 && parts[2]! > 0 ? parts[2]! + 64 : 0
      if (intrinsicWidth > 0) {
        commitZoom(clampZoom(Math.min(1, (width - 32) / intrinsicWidth)))
        return
      }
    } catch {
      // ignore
    }
    commitZoom(1)
  }, [commitZoom, currentArtifactId])

  useEffect(() => {
    if (!canPage) return undefined
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
      if (isEditableTarget(event.target) || animatingRef.current) return
      if (event.key === 'ArrowLeft' && hasPrev) {
        event.preventDefault()
        finishCommit(1)
      } else if (event.key === 'ArrowRight' && hasNext) {
        event.preventDefault()
        finishCommit(-1)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [canPage, finishCommit, hasNext, hasPrev])

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!canPage || event.button !== 0 || animatingRef.current) return
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastT: performance.now(),
      velocity: 0,
      axis: 'undecided',
    }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    const dx = event.clientX - drag.startX
    const dy = event.clientY - drag.startY
    if (drag.axis === 'undecided') {
      if (!isHorizontalGesture(dx, dy)) {
        if (Math.abs(dy) >= 6 && Math.abs(dy) > Math.abs(dx)) {
          drag.axis = 'vertical'
        }
        return
      }
      drag.axis = 'horizontal'
      setPagingDom(true)
    }
    if (drag.axis !== 'horizontal') return
    event.preventDefault()
    const now = performance.now()
    const dt = now - drag.lastT
    if (dt > 0) drag.velocity = (event.clientX - drag.lastX) / dt
    drag.lastX = event.clientX
    drag.lastT = now
    offsetRef.current = applyEdgeRubberBand(dx, viewportWidthRef.current, hasPrev, hasNext)
    scheduleTrackPaint()
  }

  const endPointer = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    dragRef.current = null
    try {
      event.currentTarget.releasePointerCapture(event.pointerId)
    } catch {
      // ignore
    }
    if (drag.axis !== 'horizontal') {
      setPagingDom(false)
      return
    }
    settleOffset(drag.velocity)
  }

  const showEmpty = !currentHtml && !busy && !ensuring && !error
  const previewTitle = ts('chat.diagramGraph.preview')
  const swipeHint = ts('chat.diagramGraph.stageSwipeHint')

  return (
    <div
      ref={viewportRef}
      className={styles.viewport}
      data-diagram-stage-pager=""
      data-paging="false"
      aria-label={ts('chat.diagramGraph.stagePager')}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endPointer}
      onPointerCancel={endPointer}
    >
      <div
        ref={trackRef}
        className={styles.track}
        data-diagram-stage-track=""
      >
        {mountedPages.map(({ id, index }) => {
          const isCurrent = id === currentArtifactId
          const html = isCurrent ? currentHtml : previewCache[id]?.html ?? null
          const interactive = isInteractiveDiagramHtml(html)
          return (
            <div
              key={id}
              ref={(node) => {
                if (node) pageNodesRef.current.set(id, node)
                else pageNodesRef.current.delete(id)
              }}
              className={styles.page}
              style={{ transform: `translate3d(${index * 100}%, 0, 0)` }}
              aria-hidden={!isCurrent}
              data-diagram-stage-current={isCurrent ? '' : undefined}
            >
              <PageFrame
                id={id}
                html={html}
                title={previewTitle}
                placeholder={swipeHint}
                zoom={isCurrent ? zoom : 1}
                interactive={interactive}
                registerIframe={registerIframe}
                onIframeLoad={handleIframeLoad}
              />
            </div>
          )
        })}
      </div>

      {showEmpty ? <div className={styles.empty}>{ts('chat.diagramGraph.empty')}</div> : null}

      {currentHtml && currentIsFallbackMock && !(busy || ensuring) ? (
        <DiagramFallbackMockBanner />
      ) : null}

      {currentHtml && orderedDiagramIds.length > 1 && !(busy || ensuring) ? (
        <div
          className={styles.pagerBar}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            className={styles.zoomBtn}
            aria-label={ts('chat.diagramGraph.prevDiagram')}
            disabled={!hasPrev || animating}
            onClick={() => finishCommit(1)}
          >
            <ChevronLeft size={14} strokeWidth={1.75} aria-hidden />
          </button>
          <span className={styles.pagerReadout}>
            {neighbors.index >= 0 ? neighbors.index + 1 : 1} / {orderedDiagramIds.length}
          </span>
          <button
            type="button"
            className={styles.zoomBtn}
            aria-label={ts('chat.diagramGraph.nextDiagram')}
            disabled={!hasNext || animating}
            onClick={() => finishCommit(-1)}
          >
            <ChevronRight size={14} strokeWidth={1.75} aria-hidden />
          </button>
        </div>
      ) : null}

      {currentHtml && !(busy || ensuring) ? (
        <div
          className={styles.zoomBar}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            className={styles.zoomBtn}
            aria-label={ts('chat.diagramGraph.zoomOut')}
            disabled={zoom <= MIN_ZOOM}
            onClick={() => commitZoom(clampZoom(zoomRef.current - ZOOM_STEP))}
          >
            <ZoomOut size={14} strokeWidth={1.75} aria-hidden />
          </button>
          <button
            type="button"
            className={styles.zoomReadout}
            aria-label={ts('chat.diagramGraph.zoomReset')}
            onClick={() => commitZoom(1)}
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            className={styles.zoomBtn}
            aria-label={ts('chat.diagramGraph.zoomIn')}
            disabled={zoom >= MAX_ZOOM}
            onClick={() => commitZoom(clampZoom(zoomRef.current + ZOOM_STEP))}
          >
            <ZoomIn size={14} strokeWidth={1.75} aria-hidden />
          </button>
          <span className={styles.zoomDivider} aria-hidden />
          <button
            type="button"
            className={styles.zoomBtn}
            aria-label={ts('chat.diagramGraph.zoomFit')}
            onClick={fitZoom}
          >
            <Scan size={12} strokeWidth={1.75} aria-hidden />
          </button>
        </div>
      ) : null}

      {busy || ensuring ? (
        <div className={styles.loading}>{ts('chat.diagramGraph.generating')}</div>
      ) : null}
      {error && !(busy || ensuring) ? <div className={styles.error}>{error}</div> : null}
    </div>
  )
}
