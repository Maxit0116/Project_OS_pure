import { Fragment, useEffect, useMemo, useRef } from 'react'
import { useWorkbenchStore } from '../../state/workbenchStore'
import { useActivityStore } from '../../state/activityStore'
import { useTerminalStore } from '../../state/terminalStore'
import { useBottomDockStore } from '../../state/bottomDockStore'
import { useI18n } from '../../i18n'
import type { PanelPresence } from '../../hooks/usePanelPresence'
import PanelResizeHandle from '../layout/PanelResizeHandle'
import {
  TERMINAL_MIN_HEIGHT,
  maxTerminalHeight,
} from '../../layout/panelLayout'
import TerminalPaneView from '../Terminal/TerminalPaneView'
import BottomDockViewTabs from './BottomDockViewTabs'
import ActivityView from './ActivityView'
import ServicesView from './ServicesView'
import DiagnosticsView from './DiagnosticsView'
import { isDesktopApp } from '../../data/clientMode'
import { effectiveLeftPanelOpen } from '../../state/centerTabs'
import styles from './BottomDockPanel.module.css'

interface Props {
  centerSideInset?: boolean
  presence: PanelPresence
}

export default function BottomDockPanel({ centerSideInset, presence }: Props) {
  const activeView = useBottomDockStore((s) => s.activeView)
  const closePanel = useBottomDockStore((s) => s.closePanel)
  const splitDirection = useTerminalStore((s) => s.splitDirection)
  const panes = useTerminalStore((s) => s.panes)
  const initIpcListeners = useTerminalStore((s) => s.initIpcListeners)
  const leftPanelOpen = useWorkbenchStore((s) => s.leftPanelOpen)
  const centerTab = useWorkbenchStore((s) => s.centerTab)
  const rightPanelOpen = useWorkbenchStore((s) => s.rightPanelOpen)
  const panelResizing = useWorkbenchStore((s) => s.panelResizing)
  const settingsOpen = useWorkbenchStore((s) => s.settingsOpen)
  const terminalHeight = useWorkbenchStore((s) => s.terminalHeight)
  const adjustTerminalHeight = useWorkbenchStore((s) => s.adjustTerminalHeight)
  const activityEntries = useActivityStore((s) => s.entries)
  const systemLines = useMemo(
    () =>
      activityEntries
        .filter((entry) => entry.channel === 'system')
        .map((entry) => entry.title),
    [activityEntries],
  )
  const { ts } = useI18n()
  const bodyRef = useRef<HTMLPreElement>(null)
  const isNative = isDesktopApp()
  const { mounted, phase, onAnimationEnd } = presence

  useEffect(() => {
    initIpcListeners()
  }, [initIpcListeners])

  useEffect(() => {
    if (!isNative && mounted && bodyRef.current && activeView === 'terminal') {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight
    }
  }, [systemLines, mounted, isNative, activeView])

  if (!mounted) {
    return null
  }

  const splitClass =
    splitDirection === 'vertical'
      ? styles.splitVertical
      : splitDirection === 'horizontal'
        ? styles.splitHorizontal
        : ''

  const motionClass =
    phase === 'exit' ? styles.shellMotionExit : phase === 'enter' ? styles.shellMotionEnter : ''

  return (
    <div
      className={`${styles.shell} ${styles.expanded} ${phase === 'exit' ? styles.shellExiting : ''} ${centerSideInset && effectiveLeftPanelOpen(leftPanelOpen, centerTab) ? styles.yieldLeftPanel : ''} ${rightPanelOpen ? styles.yieldRightPanel : ''} ${panelResizing ? styles.shellResizing : ''}`}
      data-bottom-dock
      data-prompt-surface={
        activeView === 'activity'
          ? 'bottom-activity'
          : activeView === 'services'
            ? 'bottom-services'
            : activeView === 'diagnostics'
              ? 'bottom-diagnostics'
              : 'bottom-terminal'
      }
    >
      <div className={`${styles.shellMotion} ${motionClass}`} onAnimationEnd={onAnimationEnd}>
        <div className={`${styles.shellChrome} glass-panel-edge-bottom`}>
          <BottomDockViewTabs onClosePanel={closePanel} />
          <div className={styles.viewBody} role="tabpanel">
            {activeView === 'terminal' ? (
              isNative ? (
                <div className={`${styles.splitGrid} ${splitClass}`}>
                  {panes.map((pane, index) => (
                    <Fragment key={pane.id}>
                      {index > 0 ? <div className={styles.paneDivider} aria-hidden /> : null}
                      <div className={styles.paneWrap}>
                        <TerminalPaneView
                          paneId={pane.id}
                          panelMounted={mounted}
                          panelResizing={panelResizing}
                          terminalHeight={terminalHeight}
                          showPanelActions={index === 0}
                          onClosePanel={closePanel}
                        />
                      </div>
                    </Fragment>
                  ))}
                </div>
              ) : (
                <pre ref={bodyRef} className={styles.body}>
                  {systemLines.length === 0 ? (
                    <span className={styles.placeholder}>{ts('terminal.empty')}</span>
                  ) : (
                    systemLines.join('\n')
                  )}
                </pre>
              )
            ) : activeView === 'activity' ? (
              <ActivityView />
            ) : activeView === 'services' ? (
              <ServicesView />
            ) : activeView === 'diagnostics' ? (
              <DiagnosticsView />
            ) : null}
          </div>
        </div>
      </div>

      {phase !== 'exit' ? (
        <PanelResizeHandle
          edge="north"
          onDelta={adjustTerminalHeight}
          value={terminalHeight}
          min={TERMINAL_MIN_HEIGHT}
          max={maxTerminalHeight(typeof window === 'undefined' ? 800 : window.innerHeight)}
          ariaLabel={ts('resize.terminal')}
          disabled={settingsOpen}
        />
      ) : null}
    </div>
  )
}
