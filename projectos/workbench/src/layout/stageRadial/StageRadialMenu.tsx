import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { createPortal } from 'react-dom'
import {
  AnimatePresence,
  motion,
  useMotionTemplate,
  useMotionValue,
  useReducedMotion,
} from 'motion/react'
import Icon from '../../components/ui/Icon'
import { useI18n } from '../../i18n'
import { countUnreadNotifications } from '../../notifications/openReminderNotifications'
import { useChatSessionStore } from '../../state/chatSessionStore'
import { useCollaborationChatStore } from '../../state/collaborationChatStore'
import { useNotificationCenterStore } from '../../state/notificationCenterStore'
import { selectDiffReviewAttention } from '../../state/pendingChangesDrawer'
import { useReminderGraphStore } from '../../state/reminderGraphStore'
import { useWorkbenchStore } from '../../state/workbenchStore'
import {
  cartesianToPolar,
  clampHubPoint,
  defaultStageRadialAnchor,
  defaultStageRadialAnchorRatios,
  describeArcSectorSelectFrame,
  describeRoundedArcSector,
  hitPrimarySector,
  hitSecondaryAction,
  hitZoneForRadius,
  pointFromAnchorRatios,
  polarToCartesian,
  secondaryActionAngle,
  secondarySubArcRange,
  sectorAngleRange,
  sectorMidAngle,
  STAGE_RADIAL_R_DASH_TRACK,
  STAGE_RADIAL_R_PRIMARY_INNER,
  STAGE_RADIAL_R_PRIMARY_OUTER,
  STAGE_RADIAL_R_SECONDARY_INNER,
  STAGE_RADIAL_R_SECONDARY_OUTER,
  STAGE_RADIAL_SECTOR_COUNT,
  anchorRatiosFromPoint,
  type AnchorRatios,
  type Point,
} from './radialGeometry'
import {
  buildStageRadialSectors,
  resolveActiveStageHub,
  type StageRadialSector,
} from './stageRadialConfig'
import {
  STAGE_RADIAL_COLLAPSE_DELAY_MS,
  STAGE_RADIAL_DRAG_THRESHOLD_PX,
  STAGE_RADIAL_POST_DRAG_SUPPRESS_MS,
  resolveCollapsedPillRelease,
} from './stageRadialInteraction'
import { invokeMainPrompt } from '../../components/MainPrompt/invokeMainPrompt'
import { useMainPromptStore } from '../../state/mainPromptStore'
import { useVoiceAssistantStore } from '../../state/voiceAssistantStore'
import styles from './StageRadialMenu.module.css'

const STAGE_RADIAL_ANCHOR_STORAGE_KEY = 'projectos_stage_radial_anchor'
const DIAL_SIZE = 320
const DIAL_CENTER = DIAL_SIZE / 2

/** Snappy expand / collapse — low mass, critically damped-ish. */
const springExpand = { type: 'spring' as const, stiffness: 520, damping: 34, mass: 0.72 }
const springSoft = { type: 'spring' as const, stiffness: 480, damping: 36, mass: 0.7 }

function readStoredAnchor(): AnchorRatios | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(STAGE_RADIAL_ANCHOR_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<AnchorRatios>
    if (
      typeof parsed.rx === 'number' &&
      typeof parsed.ry === 'number' &&
      Number.isFinite(parsed.rx) &&
      Number.isFinite(parsed.ry)
    ) {
      return {
        rx: Math.min(1, Math.max(0, parsed.rx)),
        ry: Math.min(1, Math.max(0, parsed.ry)),
      }
    }
  } catch {
    /* ignore corrupt storage */
  }
  return null
}

function persistAnchor(ratios: AnchorRatios): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(STAGE_RADIAL_ANCHOR_STORAGE_KEY, JSON.stringify(ratios))
  } catch {
    /* quota / private mode */
  }
}

function viewportSize(): { width: number; height: number } {
  if (typeof window === 'undefined') return { width: 1280, height: 800 }
  return { width: window.innerWidth, height: window.innerHeight }
}

function resolveHubPoint(ratios: AnchorRatios | null): Point {
  const vp = viewportSize()
  const base = ratios ? pointFromAnchorRatios(ratios, vp) : defaultStageRadialAnchor(vp)
  return clampHubPoint(base, vp)
}

interface PreviewModel {
  key: string
  title: string
  detail?: string
}

/** Precompute static sector paths once — never mutate `d` on hover (layout thrash). */
function buildStaticSectorPaths(): string[] {
  return Array.from({ length: STAGE_RADIAL_SECTOR_COUNT }, (_, index) => {
    const { start, end } = sectorAngleRange(index)
    return describeRoundedArcSector(
      DIAL_CENTER,
      DIAL_CENTER,
      STAGE_RADIAL_R_PRIMARY_INNER,
      STAGE_RADIAL_R_PRIMARY_OUTER,
      start,
      end,
      8,
    )
  })
}

function buildStaticSectorFrames(): string[] {
  return Array.from({ length: STAGE_RADIAL_SECTOR_COUNT }, (_, index) => {
    const { start, end } = sectorAngleRange(index)
    return describeArcSectorSelectFrame(
      DIAL_CENTER,
      DIAL_CENTER,
      STAGE_RADIAL_R_PRIMARY_INNER,
      STAGE_RADIAL_R_PRIMARY_OUTER,
      start,
      end,
      8,
    )
  })
}

const STATIC_SECTOR_PATHS = buildStaticSectorPaths()
const STATIC_SECTOR_FRAMES = buildStaticSectorFrames()

export default function StageRadialMenu() {
  const { ts } = useI18n()
  const reduceMotion = useReducedMotion()
  const sectors = useMemo(() => buildStageRadialSectors(), [])

  const centerTab = useWorkbenchStore((s) => s.centerTab)
  const codeSubTab = useWorkbenchStore((s) => s.codeSubTab)
  const diffReviewAttention = useWorkbenchStore(selectDiffReviewAttention)
  const flowStatus = useWorkbenchStore((s) => s.flowStatus)
  const refineLoading = useWorkbenchStore((s) => s.refineLoading)

  const browserOverlayOpen = useChatSessionStore((s) => s.browserOverlayOpen)
  const githubGraphOpen = useChatSessionStore((s) => s.githubGraphOpen)
  const diagramGraphOpen = useChatSessionStore((s) => s.diagramGraphOpen)
  const reminderGraphOpen = useChatSessionStore((s) => s.reminderGraphOpen)
  const marketplaceOpen = useChatSessionStore((s) => s.marketplaceOpen)
  const agentFlowOpen = useChatSessionStore((s) => s.agentFlowOpen)
  const spatialCaptureOpen = useChatSessionStore((s) => s.spatialCaptureOpen)
  const agentFlowViewMode = useWorkbenchStore((s) => s.agentFlowViewMode)
  const reminderGraphPage = useReminderGraphStore((s) => s.page)
  const collaborationChatMode = useCollaborationChatStore((s) => s.mode)

  const unreadNotifications = useNotificationCenterStore((s) =>
    countUnreadNotifications(s.items),
  )

  const agentFlowLive = !agentFlowOpen && (flowStatus === 'running' || refineLoading)
  const activeHub = resolveActiveStageHub({
    centerTab,
    browserOverlayOpen,
    githubGraphOpen,
    diagramGraphOpen,
    reminderGraphOpen,
    marketplaceOpen,
    agentFlowOpen,
    spatialCaptureOpen,
    agentFlowViewMode,
    codeSubTab,
    reminderGraphPage,
    collaborationChatMode,
  })

  const [anchorRatios, setAnchorRatios] = useState<AnchorRatios | null>(() => readStoredAnchor())
  const [hubPoint, setHubPoint] = useState<Point>(() => resolveHubPoint(readStoredAnchor()))
  const [expanded, setExpanded] = useState(false)
  const [bloomSector, setBloomSector] = useState<number | null>(null)
  const [hoverSector, setHoverSector] = useState<number | null>(null)
  const [hoverSecondary, setHoverSecondary] = useState<number | null>(null)
  const [pressedSector, setPressedSector] = useState<number | null>(null)
  const [pressedSecondary, setPressedSecondary] = useState<number | null>(null)
  const [dragging, setDragging] = useState(false)

  const collapseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const dragRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    originX: number
    originY: number
    moved: boolean
    /** True when the press began on the collapsed pill (not dial hub). */
    fromCollapsedPill: boolean
  } | null>(null)

  const mainPromptOpen = useMainPromptStore((s) => s.open)
  const voiceListeningStatus = useVoiceAssistantStore((s) => s.listeningStatus)
  const voiceAlwaysOn = useVoiceAssistantStore((s) => s.prefs.alwaysOnListening)
  const voiceOverlayOpen = useVoiceAssistantStore((s) => s.overlayOpen)
  const shellRef = useRef<HTMLDivElement | null>(null)
  const dialRef = useRef<HTMLDivElement | null>(null)
  const lockedSectorRef = useRef<number | null>(null)
  const hubPointRef = useRef(hubPoint)
  const draggingRef = useRef(false)
  const expandedRef = useRef(false)
  const suppressExpandUntilRef = useRef(0)
  const rafDragRef = useRef(0)

  // GPU-composited position — updated imperatively during drag (no React re-render).
  // Shell is a zero-size point; do NOT apply translate(-50%, -50%) here — that would
  // shift the hub whenever a child (pill vs dial) changes width/height.
  const posX = useMotionValue(hubPoint.x)
  const posY = useMotionValue(hubPoint.y)
  const shellTransform = useMotionTemplate`translate3d(${posX}px, ${posY}px, 0)`

  hubPointRef.current = hubPoint
  expandedRef.current = expanded
  draggingRef.current = dragging

  const dragHandlersRef = useRef({
    move: (_event: PointerEvent) => {},
    end: (_event: PointerEvent) => {},
  })
  // Stable identities so addEventListener / removeEventListener always pair.
  const stableWindowDragMove = useRef((event: PointerEvent) => {
    dragHandlersRef.current.move(event)
  }).current
  const stableWindowDragEnd = useRef((event: PointerEvent) => {
    dragHandlersRef.current.end(event)
  }).current

  const clearCollapseTimer = useCallback(() => {
    if (collapseTimerRef.current) {
      clearTimeout(collapseTimerRef.current)
      collapseTimerRef.current = null
    }
  }, [])

  const collapseDial = useCallback(() => {
    clearCollapseTimer()
    setExpanded(false)
    setBloomSector(null)
    setHoverSector(null)
    setHoverSecondary(null)
    setPressedSector(null)
    setPressedSecondary(null)
    lockedSectorRef.current = null
  }, [clearCollapseTimer])

  const scheduleCollapse = useCallback(() => {
    if (draggingRef.current) return
    clearCollapseTimer()
    collapseTimerRef.current = setTimeout(() => {
      collapseTimerRef.current = null
      if (draggingRef.current) return
      collapseDial()
    }, STAGE_RADIAL_COLLAPSE_DELAY_MS)
  }, [clearCollapseTimer, collapseDial])

  const expandDial = useCallback(() => {
    if (draggingRef.current) return
    if (performance.now() < suppressExpandUntilRef.current) return
    clearCollapseTimer()
    setExpanded(true)
  }, [clearCollapseTimer])

  useEffect(() => () => clearCollapseTimer(), [clearCollapseTimer])

  useEffect(() => {
    const onResize = () => {
      if (draggingRef.current) return
      // Resize may reclamp the docked pill — never apply expanded-dial clearance
      // (that would shift hubPoint on hover near edges and cause leave flicker).
      const next = resolveHubPoint(anchorRatios ?? defaultStageRadialAnchorRatios(viewportSize()))
      setHubPoint(next)
      posX.set(next.x)
      posY.set(next.y)
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [anchorRatios, posX, posY])

  useEffect(() => {
    if (!expanded) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        collapseDial()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [expanded, collapseDial])

  /**
   * Hit-test / visual center is always the committed hubPoint.
   * Expand / collapse must never animate or rewrite x/y — only hub drag may.
   */
  const readVisualCenter = useCallback((): Point => {
    return { x: posX.get(), y: posY.get() }
  }, [posX, posY])

  const preview = useMemo((): PreviewModel => {
    const where = ts('topBar.stageRadial.whereTo')
    if (hoverSector == null) {
      return { key: 'where', title: where }
    }
    const sector = sectors[hoverSector]
    if (!sector) return { key: 'where', title: where }

    if (hoverSecondary != null && sector.secondary[hoverSecondary]) {
      const action = sector.secondary[hoverSecondary]!
      return {
        key: `sec-${sector.id}-${action.id}`,
        title: ts(action.labelKey),
      }
    }

    if (sector.id === 'inbox-chat') {
      return {
        key: 'inbox-chat',
        title: ts(sector.labelKey),
        detail:
          unreadNotifications > 0
            ? ts('notificationCenter.unreadEntry', { count: unreadNotifications })
            : ts('topBar.stageRadial.preview.noUnread'),
      }
    }
    if (sector.id === 'tools') {
      return {
        key: 'tools',
        title: ts(sector.labelKey),
        detail: diffReviewAttention
          ? ts('topBar.stageRadial.preview.diffReady')
          : ts('topBar.stageRadial.preview.diffIdle'),
      }
    }
    if (sector.id === 'agent-flow') {
      return {
        key: 'agent-flow',
        title: ts(sector.labelKey),
        detail: agentFlowLive
          ? ts('topBar.stageRadial.preview.agentRunning')
          : ts('topBar.stageRadial.preview.agentIdle'),
      }
    }

    return {
      key: sector.id,
      title: ts(sector.previewKey ?? sector.labelKey),
    }
  }, [
    agentFlowLive,
    diffReviewAttention,
    hoverSecondary,
    hoverSector,
    sectors,
    ts,
    unreadNotifications,
  ])

  const commitSector = useCallback(
    (sector: StageRadialSector) => {
      sector.run()
      collapseDial()
    },
    [collapseDial],
  )

  const commitSecondary = useCallback(
    (sector: StageRadialSector, index: number) => {
      const action = sector.secondary[index]
      if (!action) return
      action.run()
      collapseDial()
    },
    [collapseDial],
  )

  const updateHoverFromPointer = useCallback(
    (clientX: number, clientY: number) => {
      const center = readVisualCenter()
      const dx = clientX - center.x
      const dy = clientY - center.y
      const { r, thetaDeg } = cartesianToPolar(dx, dy)
      const zone = hitZoneForRadius(r)

      if (zone === 'outside') {
        // Dial shell is a square; polar "outside" includes the corners while the
        // pointer is still over the dial. Never arm collapse here — only the
        // shell's pointerleave owns leave-grace collapse.
        setHoverSecondary((prev) => (prev == null ? prev : null))
        return
      }

      clearCollapseTimer()

      if (zone === 'center') {
        lockedSectorRef.current = null
        setBloomSector((prev) => (prev == null ? prev : null))
        setHoverSector((prev) => (prev == null ? prev : null))
        setHoverSecondary((prev) => (prev == null ? prev : null))
        return
      }

      if (zone === 'ring1') {
        const sector = hitPrimarySector(thetaDeg, lockedSectorRef.current)
        lockedSectorRef.current = sector
        setHoverSector((prev) => (prev === sector ? prev : sector))
        const count = sectors[sector]?.secondary.length ?? 0
        // Bloom outer sub-arcs as soon as a multi-subpage primary is hovered.
        if (count > 1) {
          setBloomSector((prev) => (prev === sector ? prev : sector))
        } else {
          setBloomSector((prev) => (prev == null ? prev : null))
        }
        setHoverSecondary((prev) => (prev == null ? prev : null))
        return
      }

      // ring2 — keep parent bloom + hit-test angle-matched secondary sub-arcs
      const sector =
        lockedSectorRef.current ?? hitPrimarySector(thetaDeg, lockedSectorRef.current)
      lockedSectorRef.current = sector
      setHoverSector((prev) => (prev === sector ? prev : sector))
      const count = sectors[sector]?.secondary.length ?? 0
      if (count > 1) {
        setBloomSector((prev) => (prev === sector ? prev : sector))
        const nextSecondary = hitSecondaryAction(thetaDeg, sector, count)
        setHoverSecondary((prev) => (prev === nextSecondary ? prev : nextSecondary))
      } else {
        setBloomSector((prev) => (prev == null ? prev : null))
        setHoverSecondary((prev) => (prev == null ? prev : null))
      }
    },
    [clearCollapseTimer, readVisualCenter, sectors],
  )

  const onDialPointerMove = useCallback(
    (event: ReactPointerEvent) => {
      if (draggingRef.current || dragRef.current?.moved) return
      if (!expandedRef.current) return
      updateHoverFromPointer(event.clientX, event.clientY)
    },
    [updateHoverFromPointer],
  )

  const applyDragVisual = useCallback(
    (point: Point) => {
      hubPointRef.current = point
      posX.set(point.x)
      posY.set(point.y)
    },
    [posX, posY],
  )

  dragHandlersRef.current.move = (event: PointerEvent) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    event.preventDefault()
    const dx = event.clientX - drag.startX
    const dy = event.clientY - drag.startY
    if (!drag.moved) {
      if (Math.hypot(dx, dy) < STAGE_RADIAL_DRAG_THRESHOLD_PX) return
      drag.moved = true
      draggingRef.current = true
      setDragging(true)
      collapseDial()
    }
    const next = clampHubPoint(
      { x: drag.originX + dx, y: drag.originY + dy },
      viewportSize(),
    )
    // Coalesce to one visual write per frame — no React setState on the move path.
    if (rafDragRef.current) cancelAnimationFrame(rafDragRef.current)
    rafDragRef.current = requestAnimationFrame(() => {
      rafDragRef.current = 0
      applyDragVisual(next)
    })
  }

  dragHandlersRef.current.end = (event: PointerEvent) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    dragRef.current = null

    window.removeEventListener('pointermove', stableWindowDragMove)
    window.removeEventListener('pointerup', stableWindowDragEnd)
    window.removeEventListener('pointercancel', stableWindowDragEnd)

    if (rafDragRef.current) {
      cancelAnimationFrame(rafDragRef.current)
      rafDragRef.current = 0
    }

    const shell = shellRef.current
    if (shell) {
      try {
        shell.releasePointerCapture(event.pointerId)
      } catch {
        /* already released */
      }
    }

    if (drag.moved) {
      const finalPoint = hubPointRef.current
      const ratios = anchorRatiosFromPoint(finalPoint, viewportSize())
      setHubPoint(finalPoint)
      setAnchorRatios(ratios)
      persistAnchor(ratios)
      suppressExpandUntilRef.current = performance.now() + STAGE_RADIAL_POST_DRAG_SUPPRESS_MS
      draggingRef.current = false
      setDragging(false)
      return
    }
    draggingRef.current = false
    setDragging(false)

    // Click (no drag travel) on the collapsed capsule → morph open the universal prompt.
    if (
      drag.fromCollapsedPill &&
      resolveCollapsedPillRelease(drag) === 'click' &&
      !useMainPromptStore.getState().open
    ) {
      collapseDial()
      invokeMainPrompt()
    }
  }

  const beginDrag = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0) return
      event.preventDefault()
      event.stopPropagation()

      const origin = hubPointRef.current
      const fromCollapsedPill = Boolean(
        (event.currentTarget as HTMLElement).dataset.stageRadialCollapsedPill !== undefined,
      )
      dragRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        originX: origin.x,
        originY: origin.y,
        moved: false,
        fromCollapsedPill,
      }
      clearCollapseTimer()

      // Capture on the always-mounted shell so collapsing the dial mid-drag
      // never drops the pointer stream (pill/hub swap used to lose capture).
      const shell = shellRef.current
      if (shell) {
        try {
          shell.setPointerCapture(event.pointerId)
        } catch {
          /* some environments reject capture on non-active pointers */
        }
      }

      window.addEventListener('pointermove', stableWindowDragMove, { passive: false })
      window.addEventListener('pointerup', stableWindowDragEnd)
      window.addEventListener('pointercancel', stableWindowDragEnd)
    },
    [clearCollapseTimer, stableWindowDragEnd, stableWindowDragMove],
  )

  const onHubDoubleClick = useCallback(() => {
    const defaults = defaultStageRadialAnchor(viewportSize())
    const ratios = defaultStageRadialAnchorRatios(viewportSize())
    setHubPoint(defaults)
    setAnchorRatios(ratios)
    persistAnchor(ratios)
    posX.set(defaults.x)
    posY.set(defaults.y)
    collapseDial()
  }, [collapseDial, posX, posY])

  useEffect(() => {
    return () => {
      window.removeEventListener('pointermove', stableWindowDragMove)
      window.removeEventListener('pointerup', stableWindowDragEnd)
      window.removeEventListener('pointercancel', stableWindowDragEnd)
      if (rafDragRef.current) cancelAnimationFrame(rafDragRef.current)
    }
  }, [stableWindowDragEnd, stableWindowDragMove])

  useEffect(() => {
    if (!mainPromptOpen) return
    collapseDial()
  }, [collapseDial, mainPromptOpen])

  const motionTransition = reduceMotion ? { duration: 0.1 } : springExpand
  const softTransition = reduceMotion ? { duration: 0.08 } : springSoft

  const showBadge = unreadNotifications > 0
  const showLive = !showBadge && (diffReviewAttention || agentFlowLive)
  const voiceBreathing =
    !mainPromptOpen &&
    !voiceOverlayOpen &&
    voiceAlwaysOn &&
    (voiceListeningStatus === 'listening' ||
      voiceListeningStatus === 'preparing' ||
      voiceListeningStatus === 'muted')

  const activePageName = ts(activeHub.labelKey)
  // Pill stays mounted and centered; hide only while the expanded dial is up
  // (not during drag — drag collapses the dial and the pill is the live handle).
  // Also hide while the stacked prompt composer owns the morph surface.
  const pillHidden = (expanded && !dragging) || mainPromptOpen

  const tree = (
    <div className={styles.overlayHost} data-stage-radial-overlay="">
      <motion.div
        ref={shellRef}
        className={styles.interactive}
        data-workbench-stage-rail=""
        data-stage-radial-zero-anchor=""
        data-expanded={expanded ? 'true' : 'false'}
        data-dragging={dragging ? 'true' : 'false'}
        data-stage-radial-page={activeHub.sectorId}
        style={{ transform: shellTransform }}
        onPointerEnter={() => {
          if (!expandedRef.current && !draggingRef.current) expandDial()
          else clearCollapseTimer()
        }}
        onPointerLeave={() => {
          if (!draggingRef.current) scheduleCollapse()
        }}
      >
        {/*
          Collapsed pill is always mounted at the (0,0) hub — never mount/unmount
          on expand/collapse (that flash + size change caused leave flicker).
          Cross-fade with pointer-events:none while the dial is expanded.
        */}
        <button
          type="button"
          className={`${styles.pill}${pillHidden ? ` ${styles.pillHidden}` : ''}${
            voiceBreathing ? ` ${styles.pillVoiceBreathing}` : ''
          }`}
          data-stage-radial-collapsed-pill=""
          data-stage-radial-page-label={activePageName}
          data-voice-breathing={voiceBreathing ? 'true' : 'false'}
          aria-label={`${ts('topBar.stageRadial.label')}: ${activePageName}`}
          aria-expanded={expanded}
          aria-haspopup="menu"
          aria-hidden={pillHidden}
          tabIndex={pillHidden ? -1 : 0}
          title={activePageName}
          onPointerEnter={expandDial}
          onFocus={expandDial}
          onPointerDown={beginDrag}
          onDoubleClick={onHubDoubleClick}
        >
          <span className={styles.pillIconWrap}>
            <Icon name={activeHub.icon} size="md" />
            {voiceBreathing ? (
              <span
                className={`${styles.voiceBreathDot}${
                  voiceListeningStatus === 'muted' ? ` ${styles.voiceBreathDotMuted}` : ''
                }`}
                aria-hidden
              />
            ) : showLive ? (
              <span className={styles.liveDot} aria-hidden />
            ) : null}
          </span>
          <span className={styles.pillLabel}>{activePageName}</span>
          {showBadge ? (
            <span className={styles.unreadBadge} aria-hidden>
              {unreadNotifications > 99 ? '99+' : unreadNotifications}
            </span>
          ) : (
            <span className={styles.pillChevron} aria-hidden />
          )}
        </button>

        {/* No mode="wait" — dial exit and pill reveal must overlap, not gap. */}
        <AnimatePresence initial={false}>
          {expanded ? (
            <motion.div
              key="dial"
              ref={dialRef}
              className={styles.dial}
              role="menu"
              aria-label={ts('topBar.stageRadial.label')}
              data-stage-radial-expanded-dial=""
              initial={
                reduceMotion
                  ? { opacity: 0, x: '-50%', y: '-50%' }
                  : { opacity: 0, scale: 0.88, x: '-50%', y: '-50%' }
              }
              animate={{ opacity: 1, scale: 1, x: '-50%', y: '-50%' }}
              exit={
                reduceMotion
                  ? { opacity: 0, x: '-50%', y: '-50%' }
                  : { opacity: 0, scale: 0.92, x: '-50%', y: '-50%' }
              }
              transition={motionTransition}
              onPointerMove={onDialPointerMove}
            >
              <svg
                className={styles.dialSvg}
                viewBox={`0 0 ${DIAL_SIZE} ${DIAL_SIZE}`}
                aria-hidden
              >
                <circle
                  className={styles.dashTrack}
                  cx={DIAL_CENTER}
                  cy={DIAL_CENTER}
                  r={STAGE_RADIAL_R_DASH_TRACK}
                />
                {sectors.map((sector, index) => {
                  const active = hoverSector === index
                  const bloomed = bloomSector === index
                  const mid = sectorMidAngle(index)
                  const iconR =
                    (STAGE_RADIAL_R_PRIMARY_INNER + STAGE_RADIAL_R_PRIMARY_OUTER) / 2
                  const iconPos = polarToCartesian(DIAL_CENTER, DIAL_CENTER, iconR, mid)
                  const path = STATIC_SECTOR_PATHS[index] ?? ''
                  const frame = STATIC_SECTOR_FRAMES[index] ?? ''
                  const selected = pressedSector === index && pressedSecondary == null
                  const sectorScale = active || bloomed ? 1.045 : 1
                  return (
                    <g key={sector.id}>
                      <motion.path
                        d={path}
                        className={`${styles.sectorPath}${
                          active || bloomed ? ` ${styles.sectorPathActive}` : ''
                        }`}
                        role="menuitem"
                        tabIndex={-1}
                        aria-label={ts(sector.labelKey)}
                        data-stage-radial-sector={sector.id}
                        data-chat-tool={
                          sector.id === 'graphs'
                            ? 'diagram-graph'
                            : sector.id === 'plan-board'
                              ? 'reminder-graph'
                              : sector.id === 'inbox-chat'
                                ? 'reminder-notifications'
                                : sector.id === 'tools'
                                  ? 'code'
                                  : sector.id === 'agent-flow'
                                    ? 'agent-flow'
                                    : undefined
                        }
                        onPointerDown={(event) => {
                          event.stopPropagation()
                          setPressedSector(index)
                          setPressedSecondary(null)
                        }}
                        onFocus={() => {
                          setPressedSector(index)
                          setPressedSecondary(null)
                        }}
                        onClick={(event) => {
                          event.stopPropagation()
                          commitSector(sector)
                        }}
                        animate={
                          reduceMotion ? undefined : { scale: sectorScale }
                        }
                        transition={softTransition}
                        style={{ transformOrigin: `${DIAL_CENTER}px ${DIAL_CENTER}px` }}
                      />
                      <motion.path
                        d={frame}
                        className={`${styles.sectorSelectFrame}${
                          selected ? ` ${styles.sectorSelectFrameVisible}` : ''
                        }`}
                        aria-hidden
                        data-stage-radial-select-frame="sector"
                        data-stage-radial-select-sector={sector.id}
                        animate={
                          reduceMotion ? undefined : { scale: sectorScale }
                        }
                        transition={softTransition}
                        style={{
                          transformOrigin: `${DIAL_CENTER}px ${DIAL_CENTER}px`,
                          pointerEvents: 'none',
                        }}
                      />
                      <foreignObject
                        x={iconPos.x - 14}
                        y={iconPos.y - 14}
                        width={28}
                        height={28}
                        style={{ pointerEvents: 'none', overflow: 'visible' }}
                      >
                        <div
                          className={`${styles.sectorIcon}${
                            active || bloomed ? ` ${styles.sectorIconActive}` : ''
                          }`}
                          style={{ margin: 0, position: 'relative' }}
                        >
                          <Icon name={sector.icon} size="md" />
                        </div>
                      </foreignObject>
                    </g>
                  )
                })}

                {bloomSector != null &&
                sectors[bloomSector] &&
                sectors[bloomSector]!.secondary.length > 1
                  ? sectors[bloomSector]!.secondary.map((action, actionIndex) => {
                      const count = sectors[bloomSector]!.secondary.length
                      const range = secondarySubArcRange(bloomSector, actionIndex, count)
                      if (!range) return null
                      const path = describeRoundedArcSector(
                        DIAL_CENTER,
                        DIAL_CENTER,
                        STAGE_RADIAL_R_SECONDARY_INNER,
                        STAGE_RADIAL_R_SECONDARY_OUTER,
                        range.start,
                        range.end,
                        6,
                      )
                      const frame = describeArcSectorSelectFrame(
                        DIAL_CENTER,
                        DIAL_CENTER,
                        STAGE_RADIAL_R_SECONDARY_INNER,
                        STAGE_RADIAL_R_SECONDARY_OUTER,
                        range.start,
                        range.end,
                        6,
                      )
                      const angle = secondaryActionAngle(bloomSector, actionIndex, count)
                      const iconR =
                        (STAGE_RADIAL_R_SECONDARY_INNER + STAGE_RADIAL_R_SECONDARY_OUTER) / 2
                      const iconPos = polarToCartesian(DIAL_CENTER, DIAL_CENTER, iconR, angle)
                      const active = hoverSecondary === actionIndex
                      const selected = pressedSecondary === actionIndex
                      const secondaryScale = active ? 1.03 : 1
                      const toolAttr =
                        action.id === 'diagram-graph'
                          ? 'diagram-graph'
                          : action.id === 'github-graph'
                            ? 'github-graph'
                            : action.id === 'schedule' || action.id === 'teamboard'
                              ? 'reminder-graph'
                              : action.id === 'mailbox'
                                ? 'reminder-notifications'
                                : action.id === 'chat'
                                  ? 'reminder-chat'
                                  : action.id === 'code'
                                    ? 'code'
                                    : action.id === 'marketplace'
                                      ? 'marketplace'
                                      : action.id === 'browser'
                                        ? 'browser'
                                        : action.id === 'agent-timeline'
                                          ? 'agent-flow-timeline'
                                          : action.id === 'agent-pool'
                                            ? 'agent-flow-pool'
                                            : undefined
                      return (
                        <g key={`${sectors[bloomSector]!.id}-${action.id}-${actionIndex}`}>
                          <motion.path
                            d={path}
                            className={`${styles.secondaryArc}${
                              active ? ` ${styles.secondaryArcActive}` : ''
                            }`}
                            role="menuitem"
                            tabIndex={-1}
                            aria-label={ts(action.labelKey)}
                            data-chat-tool={toolAttr}
                            data-stage-radial-secondary={action.id}
                            initial={
                              reduceMotion
                                ? { opacity: 0 }
                                : { opacity: 0, scale: 0.92 }
                            }
                            animate={{ opacity: 1, scale: secondaryScale }}
                            exit={
                              reduceMotion
                                ? { opacity: 0 }
                                : { opacity: 0, scale: 0.94 }
                            }
                            transition={softTransition}
                            style={{ transformOrigin: `${DIAL_CENTER}px ${DIAL_CENTER}px` }}
                            onPointerDown={(event) => {
                              event.stopPropagation()
                              setPressedSector(bloomSector)
                              setPressedSecondary(actionIndex)
                            }}
                            onFocus={() => {
                              setPressedSector(bloomSector)
                              setPressedSecondary(actionIndex)
                            }}
                            onClick={(event) => {
                              event.stopPropagation()
                              commitSecondary(sectors[bloomSector]!, actionIndex)
                            }}
                            onPointerEnter={() => {
                              clearCollapseTimer()
                              setHoverSecondary((prev) =>
                                prev === actionIndex ? prev : actionIndex,
                              )
                            }}
                          />
                          <motion.path
                            d={frame}
                            className={`${styles.secondarySelectFrame}${
                              selected ? ` ${styles.secondarySelectFrameVisible}` : ''
                            }`}
                            aria-hidden
                            data-stage-radial-select-frame="ring"
                            data-stage-radial-select-secondary={action.id}
                            initial={
                              reduceMotion ? undefined : { scale: 0.92 }
                            }
                            animate={
                              reduceMotion ? undefined : { scale: secondaryScale }
                            }
                            exit={
                              reduceMotion ? undefined : { scale: 0.94 }
                            }
                            transition={softTransition}
                            style={{
                              transformOrigin: `${DIAL_CENTER}px ${DIAL_CENTER}px`,
                              pointerEvents: 'none',
                            }}
                          />
                          <foreignObject
                            x={iconPos.x - 12}
                            y={iconPos.y - 12}
                            width={24}
                            height={24}
                            style={{ pointerEvents: 'none', overflow: 'visible' }}
                          >
                            <div
                              className={`${styles.secondaryArcIcon}${
                                active ? ` ${styles.secondaryArcIconActive}` : ''
                              }`}
                              style={{ margin: 0, position: 'relative' }}
                            >
                              <Icon name={action.icon} size="sm" />
                              {action.id === 'mailbox' && unreadNotifications > 0 ? (
                                <span className={styles.unreadBadge} aria-hidden>
                                  {unreadNotifications > 99 ? '99+' : unreadNotifications}
                                </span>
                              ) : null}
                            </div>
                          </foreignObject>
                        </g>
                      )
                    })
                  : null}
              </svg>

              <div
                className={styles.centerHub}
                onPointerDown={beginDrag}
                onDoubleClick={onHubDoubleClick}
                tabIndex={0}
                role="button"
                aria-label={ts('topBar.stageRadial.hub')}
              >
                <div className={styles.previewStack}>
                  <AnimatePresence mode="popLayout" initial={false}>
                    <motion.div
                      key={preview.key}
                      className={styles.previewCopy}
                      initial={
                        reduceMotion ? { opacity: 0 } : { opacity: 0, y: 6 }
                      }
                      animate={{ opacity: 1, y: 0 }}
                      exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
                      transition={softTransition}
                    >
                      <span className={styles.previewTitle}>{preview.title}</span>
                      {preview.detail ? (
                        <span className={styles.previewDetail}>{preview.detail}</span>
                      ) : null}
                    </motion.div>
                  </AnimatePresence>
                </div>
              </div>

              <span className={styles.srOnly}>
                {Array.from({ length: STAGE_RADIAL_SECTOR_COUNT }, (_, i) => sectors[i]?.labelKey)
                  .filter(Boolean)
                  .map((key) => ts(key!))
                  .join(', ')}
              </span>
            </motion.div>
          ) : null}
        </AnimatePresence>
      </motion.div>
    </div>
  )

  if (typeof document === 'undefined' || !document.body) return tree
  return createPortal(tree, document.body)
}
