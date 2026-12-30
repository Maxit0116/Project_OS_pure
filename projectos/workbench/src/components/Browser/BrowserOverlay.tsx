import { useCallback, useEffect, useState } from 'react'
import { Globe, X } from 'lucide-react'
import { sessionGraphShieldCssInsets } from '@contracts/index'
import { isDesktopApp } from '../../data/clientMode'
import { useI18n } from '../../i18n'
import { setPersistentPanelVisibility } from '../../layout/persistentPanelInert'
import { useBottomDockStore } from '../../state/bottomDockStore'
import { useChatSessionStore } from '../../state/chatSessionStore'
import { useWorkbenchStore } from '../../state/workbenchStore'
import { GraphOverlayFrame } from '../GraphOverlay/GraphOverlayFrame'
import { isMainPromptComposerOpen } from '../MainPrompt/mainPromptContext'
import GraphOverlayHeaderTitle from '../GraphOverlay/GraphOverlayHeaderTitle'
import headerStyles from '../GraphOverlay/graphOverlayHeader.module.css'
import BrowserPanel from './BrowserPanel'
import BrowserSidebar from './BrowserSidebar'
import BrowserHtmlDocSampleToolbar from './sample/BrowserHtmlDocSampleToolbar'
import { useBrowserHtmlDocSampleStore } from './sample/browserHtmlDocSampleStore'
import styles from './BrowserOverlay.module.css'

/**
 * Browser overlay chrome + Stage Manager left rail + panel.
 * Exported for markup tests without desktop / mount gates.
 */
export function BrowserOverlayContent({ onClose }: { onClose: () => void }) {
  const { ts } = useI18n()
  const sampleEnabled = useBrowserHtmlDocSampleStore((s) => s.enabled)

  return (
    <div
      className={styles.body}
      data-browser-html-doc-sample={sampleEnabled ? 'on' : 'off'}
    >
      <header className={headerStyles.chrome} data-graph-overlay-chrome="">
        <GraphOverlayHeaderTitle label={ts('centerTabs.browser')}>
          <Globe size={16} aria-hidden />
          <h2 className={styles.title}>{ts('centerTabs.browser')}</h2>
        </GraphOverlayHeaderTitle>
        <div className={headerStyles.trailing}>
          <BrowserHtmlDocSampleToolbar />
          <button
            type="button"
            className={styles.closeButton}
            aria-label={ts('common.close')}
            title={ts('common.close')}
            onClick={onClose}
          >
            <X size={16} aria-hidden />
          </button>
        </div>
      </header>
      <div className={styles.content}>
        <BrowserSidebar />
        <div className={styles.main}>
          <BrowserPanel />
        </div>
      </div>
    </div>
  )
}

/**
 * Browser is a center floating overlay, mutually exclusive with the other
 * canvas overlays. BrowserPanel (and its sidebar) stay mounted after the first
 * open so closing and reopening does not reload the page. The workbench left
 * panel keeps the center-tab sidebar — BrowserSidebar is a Stage Manager rail
 * inside this overlay (hover to expand, leave to collapse).
 */
export default function BrowserOverlay() {
  const open = useChatSessionStore((s) => s.canvasOverlay === 'browser')
  const setBrowserOverlayOpen = useChatSessionStore((s) => s.setBrowserOverlayOpen)
  const leftPanelOpen = useWorkbenchStore((s) => s.leftPanelOpen)
  const rightPanelOpen = useWorkbenchStore((s) => s.rightPanelOpen)
  const panelResizing = useWorkbenchStore((s) => s.panelResizing)
  const terminalOpen = useBottomDockStore((s) => s.open)
  const { ts } = useI18n()
  const [everOpened, setEverOpened] = useState(open)
  // `open` keeps the first paint mounted; `everOpened` keeps the panel alive after close.
  const mounted = open || everOpened

  useEffect(() => {
    if (open) setEverOpened(true)
  }, [open])

  const hostRef = useCallback((element: HTMLDivElement | null) => {
    setPersistentPanelVisibility(element, open)
  }, [open])

  useEffect(() => {
    if (!open) return undefined
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (isMainPromptComposerOpen()) return
      const target = event.target as HTMLElement | null
      const typing =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      if (typing) return
      setBrowserOverlayOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, setBrowserOverlayOpen])

  if (!isDesktopApp() || !mounted) return null

  const shield = sessionGraphShieldCssInsets({
    leftOpen: leftPanelOpen,
    rightOpen: rightPanelOpen,
    terminalOpen,
  })

  return (
    <div
      ref={hostRef}
      className={open ? styles.hostOpen : styles.hostClosed}
      aria-hidden={!open}
      data-browser-overlay={open ? 'open' : 'kept-alive'}
      data-prompt-surface="browser"
    >
      <GraphOverlayFrame
        shield={shield}
        resizing={panelResizing}
        label={ts('centerTabs.browser')}
      >
        <BrowserOverlayContent onClose={() => setBrowserOverlayOpen(false)} />
      </GraphOverlayFrame>
    </div>
  )
}
