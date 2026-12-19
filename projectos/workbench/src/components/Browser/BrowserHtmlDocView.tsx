import { useCallback, useEffect, useRef } from 'react'
import { FileCode2 } from 'lucide-react'
import { useI18n } from '../../i18n'
import { useBrowserStore } from '../../state/browserStore'
import EmptyState from '../ui/EmptyState'
import { attachHtmlDocNavigation } from './browserHtmlDocNavigation'
import styles from './BrowserPanel.module.css'

/** Renders the active agent/user HTML document in the Browser center pane. */
export default function BrowserHtmlDocView() {
  const { ts } = useI18n()
  const doc = useBrowserStore((s) => s.getActiveHtmlDoc())
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const cleanupNavRef = useRef<(() => void) | null>(null)

  const handleLoad = useCallback(() => {
    cleanupNavRef.current?.()
    cleanupNavRef.current = null
    const contentDoc = iframeRef.current?.contentDocument
    if (!contentDoc) return
    cleanupNavRef.current = attachHtmlDocNavigation(contentDoc)
  }, [])

  useEffect(() => {
    return () => {
      cleanupNavRef.current?.()
      cleanupNavRef.current = null
    }
  }, [doc?.id, doc?.html])

  if (!doc) {
    return (
      <EmptyState
        icon={<FileCode2 size={16} strokeWidth={1.5} aria-hidden />}
        title={ts('browser.sidebar.docsEmptyTitle')}
        description={ts('browser.sidebar.docsEmpty')}
      />
    )
  }

  return (
    <iframe
      key={doc.id}
      ref={iframeRef}
      className={styles.htmlDocFrame}
      title={doc.title}
      sandbox="allow-scripts allow-same-origin"
      srcDoc={doc.html}
      onLoad={handleLoad}
      data-browser-html-doc={doc.id}
    />
  )
}
