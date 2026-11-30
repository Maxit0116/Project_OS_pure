import { useEffect, useMemo, useRef, useState } from 'react'
import { FlaskConical, Pin, PinOff } from 'lucide-react'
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
import ProductLabPanelBody from './ProductLabPanelBody'
import styles from './LabDesktopPanel.module.css'

interface Props {
  /** StencilLibrary currently visually revealed — Lab must not expand at once. */
  stencilRevealed?: boolean
  /** Fired when Lab reveal changes (for Overlay mutual exclusion). */
  onRevealChange?: (revealed: boolean) => void
}

function isLabDesktopSnapshot(value: unknown): value is LabDesktopSnapshot {
  if (!value || typeof value !== 'object') return false
  const record = value as Partial<LabDesktopSnapshot>
  return typeof record.revision === 'number' && typeof record.sessionActive === 'boolean'
}

export default function LabDesktopPanel({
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
  const stencilRevealedRef = useRef(stencilRevealed)

  useEffect(() => {
    panelRef.current = snapshot.panel
  }, [snapshot.panel])

  useEffect(() => {
    stencilRevealedRef.current = stencilRevealed
  }, [stencilRevealed])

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
    void window.projectOS?.labDesktop?.setIgnoreMouseEvents?.(false)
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
        void window.projectOS?.labDesktop?.setIgnoreMouseEvents?.(true, {
          forward: true,
        })
      }
    }, LAB_DESKTOP_COLLAPSE_DELAY_MS)
  }

  useEffect(() => {
    const bridge = window.projectOS?.labDesktop
    if (!bridge) return

    const railDisp = bridge.onRailPresent?.((payload) => {
      setRailActive(payload.active)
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
              void bridge.setIgnoreMouseEvents?.(false)
              return
            }
            setSnapshot(value)
          }
        })
      }
    })

    const snapDisp = bridge.onSnapshot?.((value) => {
      if (!isLabDesktopSnapshot(value)) return
      setSnapshot(value)
    })

    const endedDisp = bridge.onCaptureEnded?.(() => {
      // Capture chrome cleared; keep Lab rail interactive state.
      if (panelRef.current.pinned || panelRef.current.hoverOpen) {
        void bridge.setIgnoreMouseEvents?.(false)
      } else {
        void bridge.setIgnoreMouseEvents?.(true, { forward: true })
      }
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
    }
  }, [])

  useEffect(() => {
    if (!railActive) return
    if (stencilRevealed) {
      const next = noteStencilExpanded(panelRef.current)
      if (next !== panelRef.current) {
        publishPanel(next)
        sendCommand({ type: 'noteStencilExpanded' })
      }
      return
    }
    const next = noteStencilCollapsed(panelRef.current)
    if (next !== panelRef.current) {
      publishPanel(next)
      sendCommand({ type: 'noteStencilCollapsed' })
    }
  }, [stencilRevealed, railActive])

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
        onPointerDown={(event) => event.stopPropagation()}
      >
        <span className={styles.edgeGrip} />
      </div>

      <aside
        className={styles.drawer}
        aria-label={ts('productLab.title')}
        aria-hidden={!revealed}
        onPointerEnter={openFromEdge}
        onPointerLeave={scheduleCollapse}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <header className={styles.header}>
          <div className={styles.titleBlock}>
            <h2 className={styles.title}>
              <FlaskConical size={14} strokeWidth={1.75} aria-hidden />{' '}
              {ts('productLab.title')}
            </h2>
            <p className={styles.subtitle}>
              {ts('productLab.desktop.panelHint')}
            </p>
          </div>
          <div className={styles.headerActions}>
            <button
              type="button"
              className={styles.iconBtn}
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
              onClick={() => {
                const next = setLabDesktopPinned(panelRef.current, !pinned)
                publishPanel(next)
                sendCommand({ type: 'setPanelPinned', pinned: !pinned })
                void window.projectOS?.labDesktop?.setIgnoreMouseEvents?.(false)
              }}
            >
              {pinned ? (
                <Pin size={14} strokeWidth={2} aria-hidden />
              ) : (
                <PinOff size={14} strokeWidth={2} aria-hidden />
              )}
            </button>
          </div>
        </header>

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
            onDismissFinding={(findingId) =>
              sendCommand({ type: 'dismissFinding', findingId })
            }
          />
        </div>
      </aside>
    </div>
  )
}
