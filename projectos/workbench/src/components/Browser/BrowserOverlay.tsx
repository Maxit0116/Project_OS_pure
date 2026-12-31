import { Globe } from 'lucide-react'
import { isDesktopApp } from '../../data/clientMode'
import { useI18n } from '../../i18n'
import GraphOverlayHeaderTitle from '../GraphOverlay/GraphOverlayHeaderTitle'
import headerStyles from '../GraphOverlay/graphOverlayHeader.module.css'
import BrowserPanel from './BrowserPanel'
import BrowserSidebar from './BrowserSidebar'
import BrowserHtmlDocSampleToolbar from './sample/BrowserHtmlDocSampleToolbar'
import { useBrowserHtmlDocSampleStore } from './sample/browserHtmlDocSampleStore'
import styles from './BrowserOverlay.module.css'

/**
 * Browser workspace chrome + Stage Manager left rail + panel.
 * Mounted inside CenterPanel as a persistent closable tab.
 */
export function BrowserOverlayContent() {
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
 * Desktop-only Browser center tab. CenterPanel owns mount/inert lifecycle so
 * the webview survives tab switches until the tab is closed.
 */
export default function BrowserOverlay() {
  const { ts } = useI18n()
  if (!isDesktopApp()) return null

  return (
    <section
      className={styles.embeddedSurface}
      role="region"
      aria-label={ts('centerTabs.browser')}
      data-browser-overlay="open"
      data-prompt-surface="browser"
    >
      <BrowserOverlayContent />
    </section>
  )
}
