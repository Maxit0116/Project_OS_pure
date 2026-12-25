import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, FolderInput, Search } from 'lucide-react'
import {
  agentFlowActivityIdsForLive,
  listUnmappedActivities,
} from '../../../../services/live-graph/index.js'
import { useI18n } from '../../i18n'
import { useChatSessionStore } from '../../state/chatSessionStore'
import { useWorkbenchStore } from '../../state/workbenchStore'
import { useMergedLiveOverlay } from './useMergedLiveOverlay'
import styles from './LiveGraphUnmappedRail.module.css'

/** Collapsible bottom-right rail for unmapped agent activity, with searchable assign popover. */
export default function LiveGraphUnmappedRail() {
  const { ts } = useI18n()
  const overlay = useMergedLiveOverlay(true)
  const graph = useWorkbenchStore((s) => s.graph)
  const selectedNodeId = useWorkbenchStore((s) => s.selectedNodeId)
  const navigateToDiffReviewFile = useWorkbenchStore((s) => s.navigateToDiffReviewFile)
  const setSelectedActivityId = useWorkbenchStore((s) => s.setSelectedActivityId)
  const assignLiveGraphFileOwner = useWorkbenchStore((s) => s.assignLiveGraphFileOwner)

  const [collapsed, setCollapsed] = useState(false)
  const [assigningItemId, setAssigningItemId] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const menuRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  const assignableNodes = useMemo(() => {
    const base = (graph?.nodes ?? [])
      .filter((n) => n.elementType !== 'code_element' && n.level !== 'code')
      .sort((a, b) => {
        if (a.id === selectedNodeId) return -1
        if (b.id === selectedNodeId) return 1
        return a.name.localeCompare(b.name)
      })
    const needle = query.trim().toLowerCase()
    if (!needle) return base
    return base.filter(
      (n) =>
        n.name.toLowerCase().includes(needle) ||
        n.id.toLowerCase().includes(needle),
    )
  }, [graph?.nodes, selectedNodeId, query])

  useEffect(() => {
    if (!assigningItemId) return
    searchRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        setAssigningItemId(null)
        setQuery('')
      }
    }
    const onPointerDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setAssigningItemId(null)
        setQuery('')
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('mousedown', onPointerDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('mousedown', onPointerDown)
    }
  }, [assigningItemId])

  const openActivityInAgentFlow = (activityIdCandidates: string[]) => {
    const preferred = activityIdCandidates[0]
    if (!preferred) return
    setSelectedActivityId(preferred)
    useChatSessionStore.getState().presentAgentFlow()
  }

  const items = listUnmappedActivities(overlay)
  if (items.length === 0) return null

  return (
    <aside className={styles.rail} aria-label={ts('map.liveGraph.unmappedTitle')}>
      <header className={styles.header}>
        <button
          type="button"
          className={`${styles.toggle} tech-focus`}
          onClick={() => setCollapsed((c) => !c)}
          aria-expanded={!collapsed}
        >
          {collapsed ? <ChevronUp size={12} aria-hidden /> : <ChevronDown size={12} aria-hidden />}
          <span className={styles.title}>{ts('map.liveGraph.unmappedTitle')}</span>
          <span className={styles.count}>{items.length}</span>
        </button>
      </header>
      {!collapsed ? (
        <ul className={styles.list}>
          {items.map((item) => {
            const isAssigning = assigningItemId === item.id
            return (
              <li key={item.id} className={styles.item} data-live-kind={item.kind}>
                <span className={styles.kind}>{ts(`map.liveGraph.kind.${item.kind}`)}</span>
                {item.path ? (
                  <button
                    type="button"
                    className={`${styles.labelBtn} tech-focus`}
                    title={item.path}
                    onClick={() => void navigateToDiffReviewFile(item.path!)}
                  >
                    {item.label}
                  </button>
                ) : (
                  <span className={styles.label} title={item.label}>
                    {item.label}
                  </span>
                )}
                {item.path && (graph?.nodes?.length ?? 0) > 0 ? (
                  <div className={styles.assignWrap} ref={isAssigning ? menuRef : undefined}>
                    <button
                      type="button"
                      className={`${styles.iconActionBtn} tech-focus`}
                      aria-expanded={isAssigning}
                      aria-haspopup="listbox"
                      aria-label={ts('map.liveGraph.unmappedAssignAria', { file: item.label })}
                      title={ts('map.liveGraph.unmappedAssignAria', { file: item.label })}
                      onClick={() => {
                        setAssigningItemId(isAssigning ? null : item.id)
                        setQuery('')
                      }}
                    >
                      <FolderInput size={11} aria-hidden />
                    </button>
                    {isAssigning ? (
                      <div className={styles.assignMenu} role="dialog">
                        <div className={styles.assignSearch}>
                          <Search size={11} className={styles.searchIcon} aria-hidden />
                          <input
                            ref={searchRef}
                            type="text"
                            className={styles.searchInput}
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            placeholder={ts('map.liveGraph.unmappedSearchPlaceholder')}
                          />
                        </div>
                        <ul className={styles.assignList} role="listbox">
                          {assignableNodes.slice(0, 12).map((node) => (
                            <li key={node.id}>
                              <button
                                type="button"
                                role="option"
                                aria-selected={node.id === selectedNodeId}
                                className={`${styles.assignOption} tech-focus`}
                                onClick={() => {
                                  void assignLiveGraphFileOwner(item.path!, node.id)
                                  setAssigningItemId(null)
                                  setQuery('')
                                }}
                              >
                                <span className={styles.assignOptionName}>{node.name}</span>
                                {node.id === selectedNodeId ? (
                                  <span className={styles.selectedTag}>
                                    {ts('map.liveGraph.unmappedSelectedBadge')}
                                  </span>
                                ) : null}
                              </button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                  </div>
                ) : null}
                <button
                  type="button"
                  className={`${styles.actionBtn} tech-focus`}
                  onClick={() => openActivityInAgentFlow(agentFlowActivityIdsForLive(item))}
                >
                  {ts('map.liveGraph.unmappedOpenFlow')}
                </button>
              </li>
            )
          })}
        </ul>
      ) : null}
    </aside>
  )
}
