import { useEffect, useRef, useState } from 'react'
import { FileCode2, Globe, Plus, X } from 'lucide-react'
import { useI18n } from '../../i18n'
import { useBrowserStore, isBrowserHomeTab } from '../../state/browserStore'
import railStyles from '../GraphOverlay/graphOverlayRail.module.css'
import styles from './BrowserSidebar.module.css'

const EXPAND_DELAY_MS = 350
const COLLAPSE_DELAY_MS = 180

/**
 * Stage Manager–style left rail inside the Browser overlay.
 * Collapsed icon strip (40px) expands on hover / focus, collapses on leave.
 */
export default function BrowserSidebar() {
  const { ts } = useI18n()
  const sidebarMode = useBrowserStore((s) => s.sidebarMode)
  const setSidebarMode = useBrowserStore((s) => s.setSidebarMode)
  const tabs = useBrowserStore((s) => s.tabs)
  const activeTabId = useBrowserStore((s) => s.activeTabId)
  const switchTab = useBrowserStore((s) => s.switchTab)
  const closeTab = useBrowserStore((s) => s.closeTab)
  const createTab = useBrowserStore((s) => s.createTab)
  const htmlDocs = useBrowserStore((s) => s.htmlDocs)
  const activeHtmlDocId = useBrowserStore((s) => s.activeHtmlDocId)
  const createHtmlDoc = useBrowserStore((s) => s.createHtmlDoc)
  const closeHtmlDoc = useBrowserStore((s) => s.closeHtmlDoc)
  const switchHtmlDoc = useBrowserStore((s) => s.switchHtmlDoc)

  const [expanded, setExpanded] = useState(false)
  const expandTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const collapseTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (expandTimer.current) clearTimeout(expandTimer.current)
      if (collapseTimer.current) clearTimeout(collapseTimer.current)
    }
  }, [])

  const clearExpandTimers = () => {
    if (expandTimer.current) {
      clearTimeout(expandTimer.current)
      expandTimer.current = null
    }
    if (collapseTimer.current) {
      clearTimeout(collapseTimer.current)
      collapseTimer.current = null
    }
  }

  const onEnter = () => {
    clearExpandTimers()
    expandTimer.current = setTimeout(() => setExpanded(true), EXPAND_DELAY_MS)
  }

  const onLeave = () => {
    clearExpandTimers()
    collapseTimer.current = setTimeout(() => setExpanded(false), COLLAPSE_DELAY_MS)
  }

  const createLabel =
    sidebarMode === 'pages' ? ts('browser.newTab') : ts('browser.sidebar.newDoc')
  const createAction = sidebarMode === 'pages' ? () => createTab() : () => createHtmlDoc()

  return (
    <div className={railStyles.slot} data-browser-sidebar-slot="">
      <nav
        className={`${railStyles.rail} ${expanded ? railStyles.railExpanded : ''} ${styles.rail}`}
        aria-label={ts('browser.sidebar.title')}
        data-browser-sidebar=""
        data-expanded={expanded ? 'true' : 'false'}
        onPointerEnter={onEnter}
        onPointerLeave={onLeave}
        onFocusCapture={() => {
          clearExpandTimers()
          setExpanded(true)
        }}
        onBlurCapture={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            onLeave()
          }
        }}
      >
        <div className={styles.modeBar} role="tablist" aria-label={ts('browser.sidebar.title')}>
          <button
            type="button"
            role="tab"
            className={`${railStyles.item} ${
              sidebarMode === 'pages' ? railStyles.itemActive : ''
            }`}
            data-browser-mode="pages"
            aria-selected={sidebarMode === 'pages'}
            aria-label={ts('browser.sidebar.pages')}
            title={ts('browser.sidebar.pages')}
            onClick={() => setSidebarMode('pages')}
          >
            <span className={railStyles.icon}>
              <Globe size={20} strokeWidth={1.75} aria-hidden />
            </span>
            <span className={railStyles.label}>
              <span className={railStyles.labelTitle}>{ts('browser.sidebar.pages')}</span>
            </span>
          </button>
          <button
            type="button"
            role="tab"
            className={`${railStyles.item} ${
              sidebarMode === 'docs' ? railStyles.itemActive : ''
            }`}
            data-browser-mode="docs"
            aria-selected={sidebarMode === 'docs'}
            aria-label={ts('browser.sidebar.docs')}
            title={ts('browser.sidebar.docs')}
            onClick={() => setSidebarMode('docs')}
          >
            <span className={railStyles.icon}>
              <FileCode2 size={20} strokeWidth={1.75} aria-hidden />
            </span>
            <span className={railStyles.label}>
              <span className={railStyles.labelTitle}>{ts('browser.sidebar.docs')}</span>
            </span>
          </button>
        </div>

        {sidebarMode === 'pages' ? (
          <div
            className={railStyles.list}
            role="tablist"
            aria-label={ts('browser.sidebar.pagesList')}
          >
            {tabs.map((tab) => {
              const label = isBrowserHomeTab(tab)
                ? ts('browser.homeTab')
                : tab.title || ts('browser.untitledTab')
              const active = tab.id === activeTabId
              return (
                <div key={tab.id} className={railStyles.itemWrap}>
                  <button
                    type="button"
                    role="tab"
                    className={`${railStyles.item} ${active ? railStyles.itemActive : ''}`}
                    data-browser-kind="page"
                    aria-selected={active}
                    aria-current={active ? 'true' : undefined}
                    aria-label={label}
                    title={isBrowserHomeTab(tab) ? ts('browser.homeTab') : tab.url || label}
                    onClick={() => switchTab(tab.id)}
                  >
                    <span className={railStyles.icon}>
                      <Globe size={20} strokeWidth={1.75} aria-hidden />
                    </span>
                    {expanded ? (
                      <span className={railStyles.label}>
                        <span className={railStyles.labelTitle}>{label}</span>
                        {!isBrowserHomeTab(tab) && tab.url ? (
                          <span className={railStyles.labelMeta}>{tab.url}</span>
                        ) : null}
                      </span>
                    ) : null}
                  </button>
                  <button
                    type="button"
                    className={railStyles.deleteButton}
                    aria-label={ts('browser.closeTab')}
                    title={ts('browser.closeTab')}
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={(event) => {
                      event.stopPropagation()
                      closeTab(tab.id)
                    }}
                  >
                    <X size={12} strokeWidth={1.75} aria-hidden />
                  </button>
                </div>
              )
            })}
          </div>
        ) : (
          <div
            className={railStyles.list}
            role="tablist"
            aria-label={ts('browser.sidebar.docsList')}
          >
            {htmlDocs.length === 0 ? (
              expanded ? (
                <div className={styles.empty} role="status">
                  {ts('browser.sidebar.docsEmpty')}
                </div>
              ) : null
            ) : (
              htmlDocs.map((doc) => {
                const active = doc.id === activeHtmlDocId
                return (
                  <div key={doc.id} className={railStyles.itemWrap}>
                    <button
                      type="button"
                      role="tab"
                      className={`${railStyles.item} ${active ? railStyles.itemActive : ''}`}
                      data-browser-kind="doc"
                      aria-selected={active}
                      aria-current={active ? 'true' : undefined}
                      aria-label={doc.title}
                      title={doc.title}
                      onClick={() => switchHtmlDoc(doc.id)}
                    >
                      <span className={railStyles.icon}>
                        <FileCode2 size={20} strokeWidth={1.75} aria-hidden />
                      </span>
                      {expanded ? (
                        <span className={railStyles.label}>
                          <span className={railStyles.labelTitle}>{doc.title}</span>
                        </span>
                      ) : null}
                    </button>
                    <button
                      type="button"
                      className={railStyles.deleteButton}
                      aria-label={ts('browser.sidebar.closeDoc')}
                      title={ts('browser.sidebar.closeDoc')}
                      onPointerDown={(event) => event.stopPropagation()}
                      onClick={(event) => {
                        event.stopPropagation()
                        closeHtmlDoc(doc.id)
                      }}
                    >
                      <X size={12} strokeWidth={1.75} aria-hidden />
                    </button>
                  </div>
                )
              })
            )}
          </div>
        )}

        <div className={railStyles.footer}>
          <button
            type="button"
            className={railStyles.create}
            aria-label={createLabel}
            title={createLabel}
            onClick={createAction}
          >
            <span className={railStyles.createIcon}>
              <Plus size={20} strokeWidth={1.75} aria-hidden />
            </span>
            <span className={railStyles.createLabel}>{createLabel}</span>
          </button>
        </div>
      </nav>
    </div>
  )
}
