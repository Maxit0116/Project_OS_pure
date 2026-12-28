import { useCallback, useEffect, useRef, useState } from 'react'
import { FileCode2 } from 'lucide-react'
import { useI18n } from '../../i18n'
import { useBrowserStore } from '../../state/browserStore'
import type { BrowserHtmlDoc } from '../../state/browserStore'
import EmptyState from '../ui/EmptyState'
import { attachHtmlDocNavigation } from './browserHtmlDocNavigation'
import styles from './BrowserPanel.module.css'

/** If an iframe never fires `load`, swap anyway so the old doc can't stick forever. */
const SWAP_FALLBACK_MS = 1500

interface FrameProps {
  doc: BrowserHtmlDoc
  /** Visible, interactive frame. Non-visible frames are pre-rendering offscreen. */
  visible: boolean
  /** Sits on top of the stage (the doc being replaced) until the next one is ready. */
  front: boolean
  onReady?: (docId: string) => void
}

function HtmlDocFrame({ doc, visible, front, onReady }: FrameProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const cleanupNavRef = useRef<(() => void) | null>(null)
  const rafRef = useRef<number[]>([])

  const cancelRaf = useCallback(() => {
    for (const id of rafRef.current) cancelAnimationFrame(id)
    rafRef.current = []
  }, [])

  const handleLoad = useCallback(() => {
    cleanupNavRef.current?.()
    cleanupNavRef.current = null
    const contentDoc = iframeRef.current?.contentDocument
    if (contentDoc) {
      cleanupNavRef.current = attachHtmlDocNavigation(contentDoc)
    }
    if (!onReady) return
    // Wait two frames so the new document has actually been painted before we
    // reveal it; otherwise the iframe's own white backdrop flashes through.
    cancelRaf()
    const first = requestAnimationFrame(() => {
      const second = requestAnimationFrame(() => onReady(doc.id))
      rafRef.current.push(second)
    })
    rafRef.current.push(first)
  }, [cancelRaf, doc.id, onReady])

  useEffect(() => {
    return () => {
      cancelRaf()
      cleanupNavRef.current?.()
      cleanupNavRef.current = null
    }
  }, [cancelRaf])

  const className = [
    styles.htmlDocFrame,
    visible ? '' : styles.htmlDocFramePending,
    front ? styles.htmlDocFrameFront : '',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <iframe
      ref={iframeRef}
      className={className}
      title={doc.title}
      sandbox="allow-scripts allow-same-origin"
      srcDoc={doc.html}
      onLoad={handleLoad}
      aria-hidden={visible ? undefined : true}
      tabIndex={visible ? undefined : -1}
      data-browser-html-doc={doc.id}
    />
  )
}

/**
 * Renders the active agent/user HTML document in the Browser center pane.
 *
 * Switching docs used to remount a fresh iframe (`key={doc.id}`), which showed
 * the iframe's default white backdrop until `srcDoc` had been parsed and
 * painted — a visible white flash. Instead we double-buffer: the incoming doc
 * loads underneath the outgoing one, and the outgoing frame is only removed
 * once the incoming one has painted.
 */
export default function BrowserHtmlDocView() {
  const { ts } = useI18n()
  const doc = useBrowserStore((s) => s.getActiveHtmlDoc())
  const htmlDocs = useBrowserStore((s) => s.htmlDocs)
  /**
   * Id of the doc whose iframe has finished painting and is on screen.
   * Starts null so even the first doc is revealed only after it paints.
   */
  const [shownId, setShownId] = useState<string | null>(null)

  const activeId = doc?.id ?? null
  const handleReady = useCallback((docId: string) => setShownId(docId), [])

  useEffect(() => {
    if (!activeId || shownId === activeId) return
    const timer = window.setTimeout(() => setShownId(activeId), SWAP_FALLBACK_MS)
    return () => window.clearTimeout(timer)
  }, [activeId, shownId])

  if (!doc) {
    return (
      <EmptyState
        icon={<FileCode2 size={16} strokeWidth={1.75} aria-hidden />}
        title={ts('browser.sidebar.docsEmptyTitle')}
        description={ts('browser.sidebar.docsEmpty')}
      />
    )
  }

  const targetReady = shownId === doc.id
  const outgoing =
    !targetReady && shownId ? htmlDocs.find((item) => item.id === shownId) : undefined

  return (
    <div className={styles.htmlDocStage}>
      {/* Stable keys: the target frame keeps its DOM node when it becomes the
          only frame, so it is never reloaded at swap time. */}
      {outgoing ? <HtmlDocFrame key={outgoing.id} doc={outgoing} visible front /> : null}
      <HtmlDocFrame
        key={doc.id}
        doc={doc}
        visible={targetReady}
        front={false}
        onReady={handleReady}
      />
    </div>
  )
}
