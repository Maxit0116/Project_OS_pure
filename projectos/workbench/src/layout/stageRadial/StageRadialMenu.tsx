import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import Icon from '../../components/ui/Icon'
import { useI18n } from '../../i18n'
import { countUnreadNotifications } from '../../notifications/openReminderNotifications'
import { useChatSessionStore } from '../../state/chatSessionStore'
import { useNotificationCenterStore } from '../../state/notificationCenterStore'
import { selectDiffReviewAttention } from '../../state/pendingChangesDrawer'
import { useWorkbenchStore } from '../../state/workbenchStore'
import {
  cartesianToPolar,
  clampExpandedDialCenter,
  clampHubPoint,
  defaultStageRadialAnchor,
  defaultStageRadialAnchorRatios,
  describeRoundedArcSector,
  hitPrimarySector,
  hitSecondaryAction,
  hitZoneForRadius,
  pointFromAnchorRatios,
  polarToCartesian,
  secondaryActionAngle,
  sectorAngleRange,
  sectorMidAngle,
  STAGE_RADIAL_R_DASH_TRACK,
  STAGE_RADIAL_R_PRIMARY_INNER,
  STAGE_RADIAL_R_PRIMARY_OUTER,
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
} from './stageRadialInteraction'
import styles from './StageRadialMenu.module.css'

const STAGE_RADIAL_ANCHOR_STORAGE_KEY = 'projectos_stage_radial_anchor'
const DIAL_SIZE = 320
const DIAL_CENTER = DIAL_SIZE / 2

const springExpand = { type: 'spring' as const, stiffness: 420, damping: 28, mass: 0.85 }
const springSoft = { type: 'spring' as const, stiffness: 380, damping: 32, mass: 0.9 }
const springSettle = { type: 'spring' as const, stiffness: 520, damping: 36 }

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

export default function StageRadialMenu() {
  const { ts } = useI18n()
  const reduceMotion = useReducedMotion()
  const sectors = useMemo(() => buildStageRadialSectors(), [])

  const centerTab = useWorkbenchStore((s) => s.centerTab)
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
  })

  const [anchorRatios, setAnchorRatios] = useState<AnchorRatios | null>(() => readStoredAnchor())
  const [hubPoint, setHubPoint] = useState<Point>(() => resolveHubPoint(readStoredAnchor()))
  const [expanded, setExpanded] = useState(false)
  const [bloomSector, setBloomSector] = useState<number | null>(null)
  const [hoverSector, setHoverSector] = useState<number | null>(null)
  const [hoverSecondary, setHoverSecondary] = useState<number | null>(null)
  const [dragging, setDragging] = useState(false)

  const collapseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const dragRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    originX: number
    originY: number
    moved: boolean
  } | null>(null)
  const dialRef = useRef<HTMLDivElement | null>(null)
  const lockedSectorRef = useRef<number | null>(null)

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
    lockedSectorRef.current = null
  }, [clearCollapseTimer])

  const scheduleCollapse = useCallback(() => {
    clearCollapseTimer()
    collapseTimerRef.current = setTimeout(() => {
      collapseTimerRef.current = null
      collapseDial()
    }, STAGE_RADIAL_COLLAPSE_DELAY_MS)
  }, [clearCollapseTimer, collapseDial])

  const expandDial = useCallback(() => {
    if (dragging) return
    clearCollapseTimer()
    setExpanded(true)
  }, [clearCollapseTimer, dragging])

  useEffect(() => () => clearCollapseTimer(), [clearCollapseTimer])

  useEffect(() => {
    const onResize = () => {
      setHubPoint(resolveHubPoint(anchorRatios ?? defaultStageRadialAnchorRatios(viewportSize())))
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [anchorRatios])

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

  const displayCenter = useMemo(() => {
    if (!expanded) return hubPoint
    return clampExpandedDialCenter(
      hubPoint,
      viewportSize(),
      STAGE_RADIAL_R_SECONDARY_OUTER,
    )
  }, [expanded, hubPoint])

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

    if (sector.id === 'reminders') {
      return {
        key: 'reminders',
        title: ts(sector.labelKey),
        detail:
          unreadNotifications > 0
            ? ts('notificationCenter.unreadEntry', { count: unreadNotifications })
            : ts('topBar.stageRadial.preview.noUnread'),
      }
    }
    if (sector.id === 'code') {
      return {
        key: 'code',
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
      const dx = clientX - displayCenter.x
      const dy = clientY - displayCenter.y
      const { r, thetaDeg } = cartesianToPolar(dx, dy)
      const zone = hitZoneForRadius(r)

      if (zone === 'outside') {
        setHoverSecondary(null)
        scheduleCollapse()
        return
      }

      clearCollapseTimer()

      if (zone === 'center') {
        setBloomSector(null)
        setHoverSector(null)
        setHoverSecondary(null)
        lockedSectorRef.current = null
        return
      }

      if (zone === 'ring1') {
        const sector = hitPrimarySector(thetaDeg, lockedSectorRef.current)
        lockedSectorRef.current = sector
        setHoverSector(sector)
        setBloomSector(null)
        setHoverSecondary(null)
        return
      }

      // ring2 — bloom secondary for the locked / nearest primary
      const sector =
        lockedSectorRef.current ?? hitPrimarySector(thetaDeg, lockedSectorRef.current)
      lockedSectorRef.current = sector
      setHoverSector(sector)
      setBloomSector(sector)
      const count = sectors[sector]?.secondary.length ?? 0
      setHoverSecondary(hitSecondaryAction(thetaDeg, sector, count))
    },
    [clearCollapseTimer, displayCenter.x, displayCenter.y, scheduleCollapse, sectors],
  )

  const onDialPointerMove = useCallback(
    (event: ReactPointerEvent) => {
      if (dragging || dragRef.current?.moved) return
      if (!expanded) return
      updateHoverFromPointer(event.clientX, event.clientY)
    },
    [dragging, expanded, updateHoverFromPointer],
  )

  const beginDrag = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0) return
      event.preventDefault()
      const target = event.currentTarget
      target.setPointerCapture(event.pointerId)
      dragRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        originX: hubPoint.x,
        originY: hubPoint.y,
        moved: false,
      }
      clearCollapseTimer()
    },
    [clearCollapseTimer, hubPoint.x, hubPoint.y],
  )

  const onDragPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const drag = dragRef.current
      if (!drag || drag.pointerId !== event.pointerId) return
      const dx = event.clientX - drag.startX
      const dy = event.clientY - drag.startY
      if (!drag.moved) {
        if (Math.hypot(dx, dy) < STAGE_RADIAL_DRAG_THRESHOLD_PX) return
        drag.moved = true
        setDragging(true)
        collapseDial()
      }
      const next = clampHubPoint(
        { x: drag.originX + dx, y: drag.originY + dy },
        viewportSize(),
      )
      setHubPoint(next)
    },
    [collapseDial],
  )

  const endDrag = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const drag = dragRef.current
      if (!drag || drag.pointerId !== event.pointerId) return
      dragRef.current = null
      try {
        event.currentTarget.releasePointerCapture(event.pointerId)
      } catch {
        /* already released */
      }
      if (drag.moved) {
        const ratios = anchorRatiosFromPoint(hubPoint, viewportSize())
        setAnchorRatios(ratios)
        persistAnchor(ratios)
        setDragging(false)
        return
      }
      setDragging(false)
      // Treat as click on hub when expanded → no-op; collapsed click ignored (hover expands).
    },
    [hubPoint],
  )

  const onHubDoubleClick = useCallback(() => {
    const defaults = defaultStageRadialAnchor(viewportSize())
    const ratios = defaultStageRadialAnchorRatios(viewportSize())
    setHubPoint(defaults)
    setAnchorRatios(ratios)
    persistAnchor(ratios)
    collapseDial()
  }, [collapseDial])

  const motionTransition = reduceMotion ? { duration: 0.12 } : springExpand
  const softTransition = reduceMotion ? { duration: 0.1 } : springSoft

  const showBadge = unreadNotifications > 0
  const showLive = !showBadge && (diffReviewAttention || agentFlowLive)

  const activePageName = ts(activeHub.labelKey)

  const tree = (
    <div className={styles.overlayHost} data-stage-radial-overlay="">
      <motion.div
        className={styles.interactive}
        data-workbench-stage-rail=""
        data-expanded={expanded ? 'true' : 'false'}
        data-dragging={dragging ? 'true' : 'false'}
        data-stage-radial-page={activeHub.sectorId}
        style={{ left: displayCenter.x, top: displayCenter.y }}
        animate={{ left: displayCenter.x, top: displayCenter.y }}
        transition={reduceMotion ? { duration: 0.12 } : springSettle}
      >
        {/*
          Collapsed pill stays mounted at full opacity (never enter-from-opacity-0).
          AnimatePresence previously used mode="wait" + initial opacity 0, which left
          the resting control invisible after the expanded dial exited.
        */}
        {!expanded ? (
          <button
            type="button"
            className={styles.pill}
            data-stage-radial-collapsed-pill=""
            data-stage-radial-page-label={activePageName}
            aria-label={`${ts('topBar.stageRadial.label')}: ${activePageName}`}
            aria-expanded={false}
            aria-haspopup="menu"
            title={activePageName}
            onPointerEnter={expandDial}
            onFocus={expandDial}
            onPointerDown={beginDrag}
            onPointerMove={onDragPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onDoubleClick={onHubDoubleClick}
          >
            <span className={styles.pillIconWrap}>
              <Icon name={activeHub.icon} size="md" />
              {showLive ? <span className={styles.liveDot} aria-hidden /> : null}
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
        ) : null}

        <AnimatePresence initial={false}>
          {expanded ? (
            <motion.div
              key="dial"
              ref={dialRef}
              className={styles.dial}
              role="menu"
              aria-label={ts('topBar.stageRadial.label')}
              data-stage-radial-expanded-dial=""
              initial={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.82 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.88 }}
              transition={motionTransition}
              onPointerEnter={clearCollapseTimer}
              onPointerLeave={scheduleCollapse}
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
                  const { start, end } = sectorAngleRange(index)
                  const active = hoverSector === index
                  const bloomed = bloomSector === index
                  const mid = sectorMidAngle(index)
                  const iconR =
                    (STAGE_RADIAL_R_PRIMARY_INNER + STAGE_RADIAL_R_PRIMARY_OUTER) / 2 +
                    (active || bloomed ? 6 : 0)
                  const iconPos = polarToCartesian(DIAL_CENTER, DIAL_CENTER, iconR, mid)
                  const path = describeRoundedArcSector(
                    DIAL_CENTER,
                    DIAL_CENTER,
                    STAGE_RADIAL_R_PRIMARY_INNER,
                    STAGE_RADIAL_R_PRIMARY_OUTER + (active || bloomed ? 4 : 0),
                    start,
                    end,
                    7,
                  )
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
                            : sector.id === 'reminders'
                              ? 'reminder-graph'
                              : sector.id === 'tools'
                                ? sectors[index]?.icon === 'view.browser'
                                  ? 'browser'
                                  : 'marketplace'
                                : undefined
                        }
                        onClick={(event) => {
                          event.stopPropagation()
                          commitSector(sector)
                        }}
                        animate={
                          reduceMotion
                            ? undefined
                            : { scale: active || bloomed ? 1.02 : 1 }
                        }
                        transition={softTransition}
                        style={{ transformOrigin: `${DIAL_CENTER}px ${DIAL_CENTER}px` }}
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
                      {bloomed ? (
                        <foreignObject
                          x={polarToCartesian(DIAL_CENTER, DIAL_CENTER, iconR + 22, mid).x - 48}
                          y={polarToCartesian(DIAL_CENTER, DIAL_CENTER, iconR + 22, mid).y - 12}
                          width={96}
                          height={24}
                          style={{ pointerEvents: 'none', overflow: 'visible' }}
                        >
                          <div className={styles.sectorLabel} style={{ position: 'relative', transform: 'none' }}>
                            {ts(sector.labelKey)}
                          </div>
                        </foreignObject>
                      ) : null}
                    </g>
                  )
                })}
              </svg>

              <div
                className={styles.centerHub}
                onPointerDown={beginDrag}
                onPointerMove={onDragPointerMove}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                onDoubleClick={onHubDoubleClick}
                tabIndex={0}
                role="button"
                aria-label={ts('topBar.stageRadial.hub')}
              >
                <div className={styles.previewStack}>
                  <AnimatePresence mode="wait" initial={false}>
                    <motion.div
                      key={preview.key}
                      className={styles.previewCopy}
                      initial={
                        reduceMotion
                          ? { opacity: 0 }
                          : { opacity: 0, y: 8 }
                      }
                      animate={{ opacity: 1, y: 0 }}
                      exit={
                        reduceMotion
                          ? { opacity: 0 }
                          : { opacity: 0, y: -8 }
                      }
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

              <div className={styles.secondaryLayer}>
                <AnimatePresence>
                  {bloomSector != null && sectors[bloomSector]
                    ? sectors[bloomSector]!.secondary.map((action, actionIndex) => {
                        const angle = secondaryActionAngle(
                          bloomSector,
                          actionIndex,
                          sectors[bloomSector]!.secondary.length,
                        )
                        const pos = polarToCartesian(
                          DIAL_CENTER,
                          DIAL_CENTER,
                          (STAGE_RADIAL_R_PRIMARY_OUTER + STAGE_RADIAL_R_SECONDARY_OUTER) / 2 + 8,
                          angle,
                        )
                        const active = hoverSecondary === actionIndex
                        const toolAttr =
                          action.id === 'diagram-graph'
                            ? 'diagram-graph'
                            : action.id === 'github-graph'
                              ? 'github-graph'
                              : action.id === 'reminder-graph'
                                ? 'reminder-graph'
                                : action.id === 'marketplace'
                                  ? 'marketplace'
                                  : action.id === 'browser'
                                    ? 'browser'
                                    : undefined
                        return (
                          <motion.button
                            key={`${sectors[bloomSector]!.id}-${action.id}-${actionIndex}`}
                            type="button"
                            className={`${styles.secondaryPill}${
                              active ? ` ${styles.secondaryPillActive}` : ''
                            }`}
                            style={{ left: pos.x, top: pos.y }}
                            role="menuitem"
                            aria-label={ts(action.labelKey)}
                            data-chat-tool={toolAttr}
                            data-stage-radial-secondary={action.id}
                            initial={
                              reduceMotion
                                ? { opacity: 0 }
                                : { opacity: 0, scale: 0.85 }
                            }
                            animate={{ opacity: 1, scale: active ? 1.04 : 1 }}
                            exit={
                              reduceMotion
                                ? { opacity: 0 }
                                : { opacity: 0, scale: 0.9 }
                            }
                            transition={softTransition}
                            onClick={(event) => {
                              event.stopPropagation()
                              commitSecondary(sectors[bloomSector]!, actionIndex)
                            }}
                            onPointerEnter={() => {
                              clearCollapseTimer()
                              setHoverSecondary(actionIndex)
                            }}
                          >
                            <Icon name={action.icon} size="md" />
                            <span>{ts(action.labelKey)}</span>
                          </motion.button>
                        )
                      })
                    : null}
                </AnimatePresence>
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
