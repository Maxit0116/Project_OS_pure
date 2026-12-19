import { useEffect, useMemo, useRef, useState } from 'react'
import { FlaskConical, ListChecks, Pin, PinOff } from 'lucide-react'
import { getActiveLabSession } from '../../../../services/product-lab/index'
import { useI18n } from '../../i18n'
import {
  applyLabAutoExpandIfPending,
  isLabDesktopRevealed,
  LAB_DESKTOP_COLLAPSE_DELAY_MS,
  LAB_DESKTOP_EDGE_ZONE_PX,
  noteStencilCollapsed,
  noteStencilExpanded,
  requestLabHoverCollapse,
  requestLabHoverOpen,
  setLabDesktopPinned,
  type LabDesktopPanelState,
} from './labDesktopPanelController'
import {
  emptyLabDesktopSnapshot,
  type LabDesktopCommand,
  type LabDesktopSnapshot,
} from './labDesktopSync'
import {
  isLabDesktopHitPoint,
  LAB_DESKTOP_HIT_ATTR,
  shouldCaptureLabDesktopPointer,
} from './labDesktopPointerPassthrough'
import { labAcceptanceChecksVisible } from './labAcceptanceChecklist'
import ProductLabPanelBody from './ProductLabPanelBody'
import styles from './LabDesktopPanel.module.css'

interface Props {
  /** True while Spatial Pin capture owns the overlay (never click-through). */
  captureActive?: boolean
  /** StencilLibrary currently visually revealed — Lab must not expand at once. */
  stencilRevealed?: boolean
  /** Fired when Lab reveal changes (for Overlay mutual exclusion). */
  onRevealChange?: (revealed: boolean) => void
}

/** Require a few consecutive misses before releasing capture (hit-test flicker). */
const CAPTURE_MISS_STREAK_RELEASE = 3

function isLabDesktopSnapshot(value: unknown): value is LabDesktopSnapshot {
  if (!value || typeof value !== 'object') return false
  const record = value as Partial<LabDesktopSnapshot>
  return typeof record.revision === 'number' && typeof record.sessionActive === 'boolean'
}

export default function LabDesktopPanel({
  captureActive = false,
  stencilRevealed = false,
  onRevealChange,
}: Props) {
  const { ts } = useI18n()
  const [railActive, setRailActive] = useState(false)
  const [snapshot, setSnapshot] = useState<LabDesktopSnapshot>(
    emptyLabDesktopSnapshot(),
  )
  const collapseTimerRef = useRef<number | null>(null)
  const panelRef = useRef(snapshot.panel)
  const captureActiveRef = useRef(captureActive)
  const stencilRevealedRef = useRef(stencilRevealed)
  const capturePointerRef = useRef(false)
  const missStreakRef = useRef(0)

  useEffect(() => {
    panelRef.current = snapshot.panel
  }, [snapshot.panel])

  useEffect(() => {
    captureActiveRef.current = captureActive
    resetCaptureTracking()
  }, [captureActive])

  useEffect(() => {
    stencilRevealedRef.current = stencilRevealed
  }, [stencilRevealed])

  function setOverlayPointerCapture(capture: boolean) {
    if (!capture && captureActiveRef.current) return
    if (capturePointerRef.current === capture) return
    capturePointerRef.current = capture
    if (capture) {
      missStreakRef.current = 0
      void window.projectOS?.labDesktop?.setIgnoreMouseEvents?.(false)
      return
    }
    void window.projectOS?.labDesktop?.setIgnoreMouseEvents?.(true, {
      forward: true,
    })
  }

  function resetCaptureTracking() {
    // Main may have forced click-through; drop local cache so the next hit re-sends IPC.
    capturePointerRef.current = false
    missStreakRef.current = 0
  }

  function syncPointerCaptureFromPoint(clientX: number, clientY: number) {
    const overInteractive = isLabDesktopHitPoint(clientX, clientY)
    if (overInteractive) {
      missStreakRef.current = 0
      setOverlayPointerCapture(shouldCaptureLabDesktopPointer(true))
      return
    }

    missStreakRef.current += 1
    if (missStreakRef.current < CAPTURE_MISS_STREAK_RELEASE) {
      return
    }
    setOverlayPointerCapture(shouldCaptureLabDesktopPointer(false))
  }

  function publishPanel(nextPanel: LabDesktopPanelState) {
    setSnapshot((prev) => {
      const next = {
        ...prev,
        panel: nextPanel,
        revision: prev.revision + 1,
      }
      window.projectOS?.labDesktop?.publishSnapshot?.(next)
      return next
    })
  }

  function sendCommand(command: LabDesktopCommand) {
    window.projectOS?.labDesktop?.sendCommand?.(command)
  }

  function clearCollapseTimer() {
    if (collapseTimerRef.current != null) {
      window.clearTimeout(collapseTimerRef.current)
      collapseTimerRef.current = null
    }
  }

  function openFromEdge() {
    if (stencilRevealedRef.current) return
    clearCollapseTimer()
    setOverlayPointerCapture(true)
    const next = requestLabHoverOpen(panelRef.current)
    publishPanel(next)
    sendCommand({ type: 'requestHoverOpen' })
  }

  function scheduleCollapse() {
    clearCollapseTimer()
    collapseTimerRef.current = window.setTimeout(() => {
      collapseTimerRef.current = null
      const next = requestLabHoverCollapse(panelRef.current)
      publishPanel(next)
      sendCommand({ type: 'requestHoverCollapse' })
      if (!next.pinned && !isLabDesktopRevealed(next)) {
        setOverlayPointerCapture(false)
      }
    }, LAB_DESKTOP_COLLAPSE_DELAY_MS)
  }

  useEffect(() => {
    const bridge = window.projectOS?.labDesktop
    if (!bridge) return

    const railDisp = bridge.onRailPresent?.((payload) => {
      if (typeof payload.captureActive === 'boolean') {
        captureActiveRef.current = payload.captureActive
      }
      setRailActive(payload.active)
      resetCaptureTracking()
      if (payload.active) {
        void bridge.getSnapshot?.().then((value) => {
          if (isLabDesktopSnapshot(value)) {
            let panel = value.panel
            if (panel.pendingAutoExpand) {
              panel = applyLabAutoExpandIfPending(panel)
              const next = { ...value, panel, revision: value.revision + 1 }
              setSnapshot(next)
              bridge.publishSnapshot?.(next)
              sendCommand({ type: 'applyAutoExpand' })
              // Hit-testing owns capture; do not leave the whole screen hot.
              return
            }
            setSnapshot(value)
          }
        })
      } else {
        setOverlayPointerCapture(false)
      }
    })

    const snapDisp = bridge.onSnapshot?.((value) => {
      if (!isLabDesktopSnapshot(value)) return
      setSnapshot(value)
    })

    const endedDisp = bridge.onCaptureEnded?.(() => {
      captureActiveRef.current = false
      resetCaptureTracking()
      setOverlayPointerCapture(false)
    })

    void bridge.getSnapshot?.().then((value) => {
      if (isLabDesktopSnapshot(value) && value.sessionActive) {
        setRailActive(true)
        setSnapshot(value)
      }
    })

    return () => {
      railDisp?.dispose()
      snapDisp?.dispose()
      endedDisp?.dispose()
      clearCollapseTimer()
      setOverlayPointerCapture(false)
    }
  }, [])

  // Forwarded mousemove hit-testing: panel consumes events only when the
  // cursor is over the edge/drawer; otherwise desktop apps stay clickable.
  // Paused during Spatial Pin capture, which owns the full overlay surface.
  useEffect(() => {
    if (!railActive || captureActive) return

    const onMove = (event: MouseEvent) => {
      syncPointerCaptureFromPoint(event.clientX, event.clientY)
    }

    window.addEventListener('mousemove', onMove, { passive: true })
    return () => {
      window.removeEventListener('mousemove', onMove)
    }
  }, [railActive, captureActive])

  useEffect(() => {
    if (!railActive) return
    if (stencilRevealed) {
      const next = noteStencilExpanded(panelRef.current)
      if (next !== panelRef.current) {
        publishPanel(next)
        sendCommand({ type: 'noteStencilExpanded' })
      }
      if (!captureActive) {
        setOverlayPointerCapture(false)
      }
      return
    }
    const next = noteStencilCollapsed(panelRef.current)
    if (next !== panelRef.current) {
      publishPanel(next)
      sendCommand({ type: 'noteStencilCollapsed' })
    }
  }, [stencilRevealed, railActive, captureActive])

  const revealed = isLabDesktopRevealed(snapshot.panel)

  useEffect(() => {
    onRevealChange?.(revealed)
  }, [revealed, onRevealChange])

  const session = useMemo(() => {
    if (!snapshot.document) return null
    return getActiveLabSession(snapshot.document)
  }, [snapshot.document])

  const findings = useMemo(() => {
    if (!session || !snapshot.document) return []
    return snapshot.document.findings.filter(
      (finding) => finding.sessionId === session.id,
    )
  }, [session, snapshot.document])

  if (!railActive || !snapshot.sessionActive || !session || session.status === 'ended') {
    return null
  }

  const pinned = snapshot.panel.pinned
  const hitProps = { [LAB_DESKTOP_HIT_ATTR]: 'true' as const }
  const acceptanceMode = labAcceptanceChecksVisible(session)
  const openFindingCount = findings.filter(
    (finding) =>
      finding.status === 'open' || finding.status === 'verified_still_broken',
  ).length
  const checklistCount = session.acceptanceChecklist?.length ?? 0

  return (
    <div
      className={`${styles.root}${revealed ? ` ${styles.rootOpen}` : ''}`}
      style={{ ['--lab-edge' as string]: `${LAB_DESKTOP_EDGE_ZONE_PX}px` }}
      data-testid="lab-desktop-panel"
      data-revealed={revealed ? 'true' : 'false'}
      data-pinned={pinned ? 'true' : 'false'}
    >
      <div
        className={styles.edgeZone}
        aria-hidden={!revealed}
        title={ts('productLab.desktop.edgeHint')}
        onPointerEnter={openFromEdge}
        onPointerLeave={scheduleCollapse}
        onPointerDown={(event) => {
          event.stopPropagation()
          setOverlayPointerCapture(true)
        }}
        {...hitProps}
      >
        <span className={styles.edgeGrip} />
      </div>

      <aside
        className={styles.drawer}
        aria-label={ts('productLab.title')}
        aria-hidden={!revealed}
        onPointerEnter={openFromEdge}
        onPointerLeave={scheduleCollapse}
        onPointerDown={(event) => {
          event.stopPropagation()
          // Force IPC re-assert in case main flipped click-through under us.
          capturePointerRef.current = false
          setOverlayPointerCapture(true)
        }}
        {...hitProps}
      >
        <header className={styles.header}>
          <div className={styles.titleBlock}>
            <div className={styles.titleRow}>
              <h2 className={styles.title}>
                <FlaskConical size={14} strokeWidth={1.75} aria-hidden />
                <span>{ts('productLab.title')}</span>
              </h2>
              <span className={styles.phaseChip}>
                {ts(
                  `productLab.cardPhase.${session.cardPhase}` as 'productLab.cardPhase.experiencing',
                )}
              </span>
            </div>
          </div>
          <div className={styles.headerActions}>
            <button
              type="button"
              className={`${styles.pinBtn}${pinned ? ` ${styles.pinBtnActive}` : ''}`}
              aria-label={
                pinned
                  ? ts('productLab.desktop.unpin')
                  : ts('productLab.desktop.pin')
              }
              aria-pressed={pinned}
              title={
                pinned
                  ? ts('productLab.desktop.unpin')
                  : ts('productLab.desktop.pin')
              }
              tabIndex={revealed ? 0 : -1}
              onPointerDown={(event) => {
                event.stopPropagation()
                capturePointerRef.current = false
                setOverlayPointerCapture(true)
              }}
              onClick={(event) => {
                event.stopPropagation()
                const next = setLabDesktopPinned(panelRef.current, !pinned)
                publishPanel(next)
                sendCommand({ type: 'setPanelPinned', pinned: !pinned })
                capturePointerRef.current = false
                setOverlayPointerCapture(true)
              }}
            >
              {pinned ? (
                <Pin size={14} strokeWidth={2} aria-hidden />
              ) : (
                <PinOff size={14} strokeWidth={2} aria-hidden />
              )}
              <span>
                {pinned
                  ? ts('productLab.desktop.unpinAction')
                  : ts('productLab.desktop.pinAction')}
              </span>
            </button>
          </div>
        </header>

        <div className={styles.toolbar} aria-label={ts('productLab.desktop.toolbar')}>
          <span className={styles.toolbarStat}>
            <ListChecks size={12} strokeWidth={2} aria-hidden />
            {acceptanceMode
              ? ts('productLab.desktop.statAcceptance', { count: checklistCount })
              : ts('productLab.desktop.statChecklist', { count: checklistCount })}
          </span>
          <span className={styles.toolbarStat}>
            {ts('productLab.desktop.statFindings', { count: openFindingCount })}
          </span>
          {pinned ? (
            <span className={styles.toolbarPinned}>
              {ts('productLab.desktop.pinnedBadge')}
            </span>
          ) : null}
        </div>

        {snapshot.lastJumpDetail ? (
          <p className={styles.jumpDetail}>{snapshot.lastJumpDetail}</p>
        ) : null}

        <div className={styles.body}>
          <ProductLabPanelBody
            session={session}
            findings={findings}
            noteDraft={snapshot.noteDraft}
            draftDebugListIds={snapshot.draftDebugListIds}
            hasWebPreview={Boolean(session.previewUrl)}
            compact
            hideFooter
            onNoteDraftChange={(value) => {
              setSnapshot((prev) => ({
                ...prev,
                noteDraft: value,
                revision: prev.revision + 1,
              }))
              sendCommand({ type: 'setNoteDraft', value })
            }}
            onRecordManualFinding={() =>
              sendCommand({ type: 'recordManualFinding' })
            }
            onToggleAcceptanceItem={(itemId, done) =>
              sendCommand({ type: 'toggleAcceptanceItem', itemId, done })
            }
            onAddAcceptanceItem={(text) =>
              sendCommand({ type: 'addAcceptanceItem', text })
            }
            onUpdateAcceptanceItemText={(itemId, text) =>
              sendCommand({ type: 'updateAcceptanceItemText', itemId, text })
            }
            onRemoveAcceptanceItem={(itemId) =>
              sendCommand({ type: 'removeAcceptanceItem', itemId })
            }
            onDismissFinding={(findingId) =>
              sendCommand({ type: 'dismissFinding', findingId })
            }
          />
        </div>
      </aside>
    </div>
  )
}
