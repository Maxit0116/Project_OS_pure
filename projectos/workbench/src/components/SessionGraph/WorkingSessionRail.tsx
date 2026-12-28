import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import type { ChatSessionHead, SessionWorkspace, SessionWorkspaceDoc } from '@contracts/index'
import {
  childWorkspaces,
  pickGraphRepresentative,
  resolveSessionWorkspaceId,
  sessionsInGraph,
} from '@contracts/index'
import {
  Box,
  Bug,
  ChevronRight,
  Folder,
  FolderOpen,
  FolderPlus,
  GitPullRequest,
  Map as MapIcon,
  Plus,
  Search,
  Terminal,
  X,
  PenTool,
} from 'lucide-react'
import { useI18n } from '../../i18n'
import { classifySessionTask } from './sessionTaskKind'
import {
  countFolderItems,
  folderContainsActive,
  graphRailTitle,
  type SessionGraphRailEntry,
  type SessionGraphRailFolderEntry,
  type SessionGraphRailLayout,
} from './sessionGraphRailLayout'
import { previewRailReorder } from './useSessionGraphDrag'
import SessionRailTree from './SessionRailTree'
import { nestedAncestors, type NestedIndex } from './sessionGraphNested'
import {
  buildRailSessionTrees,
  loadRailExpansion,
  matchesRailQuery,
  railFolderKey,
  railFolderPath,
  railGraphKey,
  railSessionKey,
  railTreeRoots,
  railWorkspaceKey,
  searchRailSessions,
} from './sessionRailTreeModel'
import styles from '../GraphOverlay/graphOverlayRail.module.css'

const EXPAND_DELAY_MS = 350
const COLLAPSE_DELAY_MS = 180
const FOLDER_REVEAL_MS = 40
const FOLDER_COLLAPSE_MS = 90

const TASK_ICON = {
  explore: Search,
  plan: MapIcon,
  build: Box,
  fix: Bug,
  design: PenTool,
  git: GitPullRequest,
  setup: Terminal,
} as const

const STATUS_CLASS = {
  idle: '',
  running: styles.statusDotRunning,
  awaiting_review: styles.statusDotReview,
  error: styles.statusDotError,
} as const

interface Props {
  layout: SessionGraphRailLayout
  heads: ChatSessionHead[]
  activeGraphId: string | null
  /**
   * `overlay` — Stage Manager hover rail inside the sessions canvas.
   * `sidebar` — docked LeftPanel replacement (always expanded).
   */
  variant?: 'overlay' | 'sidebar'
  forceExpanded?: boolean
  renamingFolderId?: string | null
  dropHighlight?: 'rail' | 'graph' | 'folder' | null
  dropGraphId?: string | null
  dropFolderId?: string | null
  draggingGraphId?: string | null
  draggingFolderId?: string | null
  railDropIndex?: number | null
  onOpenGraph: (graphId: string) => void
  /** Enables the hierarchical session tree in the docked sidebar. */
  onOpenSession?: (graphId: string, sessionId: string) => void
  activeSessionId?: string | null
  chatSessionId?: string | null
  expansionStorageKey?: string | null
  workspaceDoc?: SessionWorkspaceDoc | null
  workspaceDocsByGraphId?: Record<string, SessionWorkspaceDoc>
  focusWorkspaceId?: string | null
  onOpenWorkspace?: (graphId: string, workspaceId: string | null) => void
  onCreate: () => void
  onCreateFolder: () => void
  onRenameFolder: (folderId: string, title: string) => void
  onCancelRenameFolder: () => void
  onRemoveGraph: (graphId: string) => void
  onRemoveFolder: (folderId: string) => void
  onGraphPointerDown: (
    event: ReactPointerEvent,
    graphId: string,
    title: string,
  ) => void
  onFolderPointerDown: (
    event: ReactPointerEvent,
    folderId: string,
    title: string,
  ) => void
  onPointerMove: (event: ReactPointerEvent) => void
  onPointerUp: (event: ReactPointerEvent) => void
}

export default function WorkingSessionRail({
  layout,
  heads,
  activeGraphId,
  variant = 'overlay',
  forceExpanded = false,
  renamingFolderId = null,
  dropHighlight = null,
  dropGraphId = null,
  dropFolderId = null,
  draggingGraphId = null,
  draggingFolderId = null,
  railDropIndex = null,
  onOpenGraph,
  onOpenSession,
  activeSessionId = null,
  chatSessionId = null,
  expansionStorageKey = null,
  workspaceDoc = null,
  workspaceDocsByGraphId = {},
  focusWorkspaceId = null,
  onOpenWorkspace,
  onCreate,
  onCreateFolder,
  onRenameFolder,
  onCancelRenameFolder,
  onRemoveGraph,
  onRemoveFolder,
  onGraphPointerDown,
  onFolderPointerDown,
  onPointerMove,
  onPointerUp,
}: Props) {
  const { ts } = useI18n()
  const [expanded, setExpanded] = useState(false)
  const [revealedIds, setRevealedIds] = useState<Record<string, true>>({})
  const expandTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const collapseTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const revealTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())
  const collapseTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())
  const suppressClickRef = useRef(false)

  const docked = variant === 'sidebar'
  const renaming = renamingFolderId != null
  const isExpanded = docked || forceExpanded || expanded || renaming
  const dragging = draggingGraphId != null || draggingFolderId != null
  const entries = layout.entries

  const { display, placeholderIndex } = useMemo(() => {
    if (!draggingGraphId && !draggingFolderId) {
      return { display: entries, placeholderIndex: null as number | null }
    }
    return previewRailReorder(
      entries,
      draggingGraphId,
      railDropIndex,
      draggingFolderId,
    )
  }, [draggingFolderId, draggingGraphId, entries, railDropIndex])

  useEffect(() => {
    return () => {
      if (expandTimer.current) clearTimeout(expandTimer.current)
      if (collapseTimer.current) clearTimeout(collapseTimer.current)
      for (const timer of revealTimers.current.values()) clearTimeout(timer)
      for (const timer of collapseTimers.current.values()) clearTimeout(timer)
    }
  }, [])

  useEffect(() => {
    if (dragging) suppressClickRef.current = true
  }, [dragging])

  useEffect(() => {
    if (!isExpanded && !renaming) setRevealedIds({})
  }, [isExpanded, renaming])

  useEffect(() => {
    if (renamingFolderId) {
      setRevealedIds((prev) => ({ ...prev, [renamingFolderId]: true }))
    }
  }, [renamingFolderId])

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

  const clearFolderTimer = (
    map: Map<string, ReturnType<typeof setTimeout>>,
    folderId: string,
  ) => {
    const timer = map.get(folderId)
    if (timer) {
      clearTimeout(timer)
      map.delete(folderId)
    }
  }

  const onEnter = () => {
    if (docked || forceExpanded || renaming) return
    clearExpandTimers()
    expandTimer.current = setTimeout(() => setExpanded(true), EXPAND_DELAY_MS)
  }

  const onLeave = () => {
    if (docked || forceExpanded || renaming) return
    clearExpandTimers()
    collapseTimer.current = setTimeout(() => {
      setExpanded(false)
      setRevealedIds({})
    }, COLLAPSE_DELAY_MS)
  }

  const scheduleReveal = (folderId: string) => {
    if (!isExpanded) return
    clearFolderTimer(collapseTimers.current, folderId)
    clearFolderTimer(revealTimers.current, folderId)
    if (revealedIds[folderId] || renamingFolderId === folderId) return
    revealTimers.current.set(
      folderId,
      setTimeout(() => {
        revealTimers.current.delete(folderId)
        setRevealedIds((prev) => ({ ...prev, [folderId]: true }))
      }, FOLDER_REVEAL_MS),
    )
  }

  const scheduleRevealCollapse = (folderId: string) => {
    if (renamingFolderId === folderId || dragging) return
    clearFolderTimer(revealTimers.current, folderId)
    clearFolderTimer(collapseTimers.current, folderId)
    collapseTimers.current.set(
      folderId,
      setTimeout(() => {
        collapseTimers.current.delete(folderId)
        setRevealedIds((prev) => {
          if (!prev[folderId]) return prev
          const next = { ...prev }
          delete next[folderId]
          return next
        })
      }, FOLDER_COLLAPSE_MS),
    )
  }

  const treeEnabled = docked && Boolean(onOpenSession)
  const [query, setQuery] = useState('')
  const searching = treeEnabled && query.trim().length > 0
  const navRef = useRef<HTMLElement | null>(null)
  const [expansionState, setExpansionState] = useState(() => ({
    key: expansionStorageKey,
    values: loadRailExpansion(expansionStorageKey),
  }))
  const expansion = useMemo(
    () => expansionState.key === expansionStorageKey
      ? expansionState.values
      : loadRailExpansion(expansionStorageKey),
    [expansionState, expansionStorageKey],
  )

  const updateExpansion = (updates: Record<string, boolean>) => {
    setExpansionState((prev) => {
      const base = prev.key === expansionStorageKey
        ? prev.values
        : loadRailExpansion(expansionStorageKey)
      const changed = Object.entries(updates).some(([key, value]) => base[key] !== value)
      if (!changed && prev.key === expansionStorageKey) return prev
      return { key: expansionStorageKey, values: { ...base, ...updates } }
    })
  }

  useEffect(() => {
    if (!treeEnabled || !expansionState.key) return
    try {
      localStorage.setItem(expansionState.key, JSON.stringify(expansionState.values))
    } catch {
      // Expansion remains available in memory when storage is unavailable.
    }
  }, [expansionState, treeEnabled])

  const trees = useMemo(
    () => treeEnabled ? buildRailSessionTrees(heads) : new Map<string, NestedIndex>(),
    [heads, treeEnabled],
  )

  const getWorkspaceDoc = (graphId: string) =>
    workspaceDocsByGraphId[graphId] ??
    (workspaceDoc && workspaceDoc.graphId === graphId ? workspaceDoc : null)

  const activeTree = activeGraphId ? trees.get(activeGraphId) : undefined
  const activePath = activeTree && activeSessionId
    ? nestedAncestors(activeTree, activeSessionId)
    : []
  const activeFolderPath = activeGraphId ? railFolderPath(entries, activeGraphId) ?? [] : []
  const activeWorkspaceDoc = activeGraphId ? getWorkspaceDoc(activeGraphId) : null
  const activeWorkspaceId = activeWorkspaceDoc && activeSessionId
    ? resolveSessionWorkspaceId(activeWorkspaceDoc, activeSessionId)
    : focusWorkspaceId
  const activeWorkspacePath: string[] = []
  if (activeWorkspaceDoc && activeWorkspaceId) {
    let cursor: string | null = activeWorkspaceId
    while (cursor && !activeWorkspacePath.includes(cursor)) {
      activeWorkspacePath.push(cursor)
      cursor = activeWorkspaceDoc.workspaces.find((w) => w.id === cursor)?.parentWorkspaceId ?? null
    }
  }

  const revealUpdates: Record<string, boolean> = {}
  if (treeEnabled && activeGraphId) {
    for (const folderId of activeFolderPath) revealUpdates[railFolderKey(folderId)] = true
    revealUpdates[railGraphKey(activeGraphId)] = true
    for (const id of activePath) revealUpdates[railSessionKey(activeGraphId, id)] = true
    for (const id of activeWorkspacePath) revealUpdates[railWorkspaceKey(activeGraphId, id)] = true
  }
  const revealSignature = JSON.stringify([expansionStorageKey, activeGraphId, activeSessionId, focusWorkspaceId, Object.keys(revealUpdates)])
  const revealRef = useRef({ revealUpdates, updateExpansion })
  revealRef.current = { revealUpdates, updateExpansion }

  useLayoutEffect(() => {
    if (!treeEnabled) return
    revealRef.current.updateExpansion(revealRef.current.revealUpdates)
    const frame = window.requestAnimationFrame(() => {
      const nav = navRef.current
      const selected = nav?.querySelector<HTMLElement>('[data-rail-nav][aria-current="true"]')
      const list = nav?.querySelector<HTMLElement>('[data-working-session-rail-list]')
      if (!selected || !list) return
      const item = selected.getBoundingClientRect()
      const bounds = list.getBoundingClientRect()
      if (item.top < bounds.top) list.scrollTop -= bounds.top - item.top
      else if (item.bottom > bounds.bottom) list.scrollTop += item.bottom - bounds.bottom
    })
    return () => window.cancelAnimationFrame(frame)
  }, [revealSignature, treeEnabled])

  const isTreeExpanded = (key: string, defaultValue: boolean) =>
    expansion[key] ?? (revealUpdates[key] || defaultValue)
  const toggleTree = (key: string, expanded: boolean) => updateExpansion({ [key]: expanded })

  const searchResults = useMemo(() => {
    const result = new Map<string, Set<string> | null>()
    if (!searching) return result
    for (const [graphId, index] of trees) {
      const matches = searchRailSessions(index, query)
      const doc = workspaceDocsByGraphId[graphId]
      const workspaceMatches = doc?.workspaces.filter((w) => matchesRailQuery(query, w.title)) ?? []
      for (const workspace of workspaceMatches) {
        for (const id of workspace.memberSessionIds) {
          for (const ancestor of nestedAncestors(index, id)) matches.add(ancestor)
        }
      }
      if (matchesRailQuery(query, graphRailTitle(heads, graphId, ts('chat.history.untitled')))) {
        // A matching graph remains visible; keep individual matching sessions when present.
        result.set(graphId, matches.size > 0 ? matches : null)
      } else if (matches.size > 0 || workspaceMatches.length > 0) {
        result.set(graphId, matches)
      }
    }
    return result
  }, [heads, query, searching, trees, ts, workspaceDocsByGraphId])

  const entryMatchesSearch = (entry: SessionGraphRailEntry): boolean => {
    if (!searching) return true
    if (entry.kind === 'graph') return searchResults.has(entry.graphId)
    return matchesRailQuery(query, entry.title || ts('chat.sessionGraph.folderUntitled')) ||
      entry.children.some(entryMatchesSearch)
  }

  const isRevealed = (folderId: string) => {
    if (treeEnabled) {
      return searching || dragging || renamingFolderId === folderId ||
        isTreeExpanded(railFolderKey(folderId), true)
    }
    return docked || Boolean(revealedIds[folderId] || renamingFolderId === folderId)
  }

  const renderToggle = (key: string, title: string, expanded: boolean, available = true) => {
    if (!treeEnabled) return null
    if (!available) return <span className={styles.treeTogglePlaceholder} aria-hidden />
    const label = ts(expanded ? 'chat.sessionGraph.railTree.collapse' : 'chat.sessionGraph.railTree.expand', { title })
    return (
      <button
        type="button"
        className={styles.treeToggle}
        data-session-drag-ignore=""
        data-rail-toggle=""
        aria-expanded={expanded}
        aria-label={label}
        title={label}
        disabled={searching}
        onClick={(event) => {
          event.stopPropagation()
          toggleTree(key, !expanded)
        }}
      >
        <ChevronRight
          size={14}
          aria-hidden
          className={`${styles.treeChevron} ${expanded ? styles.treeChevronOpen : ''}`}
        />
      </button>
    )
  }

  const renderGraph = (
    graphId: string,
    options: { index?: number; nested?: boolean; showAll?: boolean } = {},
  ) => {
    const title = graphRailTitle(heads, graphId, ts('chat.history.untitled'))
    const rep = pickGraphRepresentative(heads, graphId)
    const members = sessionsInGraph(heads, graphId)
    const tree = trees.get(graphId)
    const doc = getWorkspaceDoc(graphId)
    const hasWorkspaces = Boolean(doc && doc.workspaces.length > 0)
    const singleSession = treeEnabled && members.length === 1 && !hasWorkspaces
    const canExpand = treeEnabled && (members.length > 1 || hasWorkspaces)
    const graphKey = railGraphKey(graphId)
    const graphExpanded = canExpand && (searching || isTreeExpanded(graphKey, graphId === activeGraphId))
    const graphActive = graphId === activeGraphId
    const selectedSession = graphActive ? activeSessionId : null
    const visibleSessions = searching && !options.showAll ? searchResults.get(graphId) ?? null : null
    const graphSelected = treeEnabled
      ? graphActive && !focusWorkspaceId && (!selectedSession || singleSession)
      : graphActive && !focusWorkspaceId
    const status = members.some((m) => m.status === 'error')
      ? 'error'
      : members.some((m) => m.status === 'running')
        ? 'running'
        : members.some((m) => m.status === 'awaiting_review')
          ? 'awaiting_review'
          : 'idle'
    const renderSessions = (allowed?: ReadonlySet<string>) => {
      if (!treeEnabled || !tree || !onOpenSession) return null
      return (
        <SessionRailTree
          graphId={graphId}
          index={tree}
          roots={railTreeRoots(tree, allowed)}
          allowed={allowed}
          visible={visibleSessions}
          selectedId={selectedSession}
          chatSessionId={graphActive ? chatSessionId : null}
          searching={searching}
          isExpanded={isTreeExpanded}
          onToggle={toggleTree}
          onOpen={(id, sessionId) => {
            updateExpansion({
              [railGraphKey(id)]: true,
              [railSessionKey(id, sessionId)]: true,
            })
            onOpenSession(id, sessionId)
          }}
        />
      )
    }

    return (
      <div key={graphId} className={styles.workspaceTree}>
      <GraphRailItem
        treeEnabled={treeEnabled}
        toggle={renderToggle(graphKey, title, graphExpanded, canExpand)}
        containsActive={treeEnabled && graphActive && !graphSelected}
        graphId={graphId}
        index={options.index}
        nested={options.nested}
        title={title}
        responsibility={rep?.responsibility}
        status={status}
        expanded={isExpanded}
        active={graphSelected}
        dropActive={dropHighlight === 'graph' && dropGraphId === graphId}
        lifted={draggingGraphId === graphId}
        memberCount={members.length}
        onOpen={() => {
          if (suppressClickRef.current) {
            suppressClickRef.current = false
            return
          }
          if (treeEnabled) updateExpansion({ [graphKey]: true })
          if (singleSession && rep && onOpenSession) onOpenSession(graphId, rep.id)
          else onOpenGraph(graphId)
        }}
        onRemove={() => onRemoveGraph(graphId)}
        onPointerDown={(event) => onGraphPointerDown(event, graphId, title)}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
      />
      {treeEnabled ? (
        graphExpanded && tree ? (
          <div
            className={styles.treeGraphChildren}
            data-session-graph-drop="graph"
            data-graph-id={graphId}
          >
            {hasWorkspaces && doc ? (
              <>
                {renderWorkspaceTree(graphId, null, 1, doc, renderSessions)}
                {renderSessions(new Set(
                  [...tree.byId.keys()].filter((id) => !resolveSessionWorkspaceId(doc, id)),
                ))}
              </>
            ) : renderSessions()}
          </div>
        ) : null
      ) : doc && doc.workspaces.length > 0 ? renderWorkspaceTree(graphId, null, 1, doc) : null}
      </div>
    )
  }

  const renderWorkspaceTree = (
    graphId: string,
    parentWorkspaceId: string | null,
    depth: number,
    doc: SessionWorkspaceDoc,
    renderSessions?: (allowed?: ReadonlySet<string>) => ReactNode,
  ): ReactNode => {
    return childWorkspaces(doc, parentWorkspaceId).map((workspace) => {
      const children = renderWorkspaceTree(graphId, workspace.id, depth + 1, doc, renderSessions)
      if (treeEnabled && renderSessions) {
        const tree = trees.get(graphId)
        const members = new Set(workspace.memberSessionIds.filter((id) => tree?.byId.has(id)))
        const visible = searching ? searchResults.get(graphId) : null
        const hasChildren = childWorkspaces(doc, workspace.id).length > 0 || members.size > 0
        const key = railWorkspaceKey(graphId, workspace.id)
        const open = searching || isTreeExpanded(key, true)
        const active = graphId === activeGraphId && workspace.id === focusWorkspaceId && !activeSessionId

        if (searching && visible) {
          const subtree = new Set<string>([workspace.id])
          let changed = true
          while (changed) {
            changed = false
            for (const w of doc.workspaces) {
              if (w.parentWorkspaceId && subtree.has(w.parentWorkspaceId) && !subtree.has(w.id)) {
                subtree.add(w.id)
                changed = true
              }
            }
          }
          const matches = doc.workspaces.some((w) =>
            subtree.has(w.id) &&
            (matchesRailQuery(query, w.title) || w.memberSessionIds.some((id) => visible.has(id))),
          )
          if (!matches) return null
        }

        return (
          <div key={workspace.id} className={styles.workspaceBranch}>
            <div className={`${styles.treeWorkspaceRow} ${active ? styles.treeWorkspaceActive : ''}`}>
              {renderToggle(key, workspace.title, open, hasChildren)}
              <button
                type="button"
                className={`${styles.item} ${styles.folderChild} ${styles.treeWorkspaceButton}`}
                data-rail-nav=""
                aria-current={active ? 'true' : undefined}
                aria-label={workspace.title}
                title={workspace.title}
                onClick={() => {
                  updateExpansion({ [key]: true })
                  onOpenWorkspace?.(graphId, workspace.id)
                }}
              >
                <span className={styles.icon}><Box size={14} strokeWidth={1.75} aria-hidden /></span>
                <span className={styles.label}>
                  <span className={styles.labelTitle}>{workspace.title}</span>
                </span>
                <span className={styles.treeCount}>{workspace.memberSessionIds.length}</span>
              </button>
            </div>
            {open && hasChildren ? (
              <div className={styles.treeWorkspaceChildren}>
                {children}
                {renderSessions(members)}
              </div>
            ) : null}
          </div>
        )
      }
      return (
        <WorkspaceRailItem
          key={workspace.id}
          workspace={workspace}
          depth={depth}
          expanded={isExpanded}
          active={workspace.id === focusWorkspaceId}
          onOpen={() => onOpenWorkspace?.(graphId, workspace.id)}
          children={children}
        />
      )
    })
  }

  const renderFolder = (
    entry: SessionGraphRailFolderEntry,
    options: { index?: number; nested?: boolean; showAll?: boolean } = {},
  ) => {
    const folderOpen = isRevealed(entry.id)
    const folderMatches = searching && matchesRailQuery(
      query,
      entry.title || ts('chat.sessionGraph.folderUntitled'),
    )
    const showAll = Boolean(options.showAll || folderMatches)
    return (
    <FolderRailItem
      treeEnabled={treeEnabled}
      toggle={renderToggle(
        railFolderKey(entry.id),
        entry.title.trim() || ts('chat.sessionGraph.folderUntitled'),
        folderOpen,
      )}
      onToggle={treeEnabled ? () => {
        if (suppressClickRef.current) {
          suppressClickRef.current = false
          return
        }
        if (renamingFolderId === entry.id || searching) return
        toggleTree(railFolderKey(entry.id), !folderOpen)
      } : undefined}
      key={entry.id}
      entry={entry}
      index={options.index}
      nested={options.nested}
      expanded={isExpanded}
      revealed={isRevealed(entry.id)}
      renaming={renamingFolderId === entry.id}
      activeGraphId={activeGraphId}
      dropActive={dropHighlight === 'folder' && dropFolderId === entry.id}
      lifted={draggingFolderId === entry.id}
      onRevealEnter={() => scheduleReveal(entry.id)}
      onRevealLeave={() => scheduleRevealCollapse(entry.id)}
      onCommitRename={(title) => onRenameFolder(entry.id, title)}
      onCancelRename={onCancelRenameFolder}
      onRemoveFolder={() => onRemoveFolder(entry.id)}
      onFolderPointerDown={onFolderPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      renderChild={(child) => {
        if (!showAll && !entryMatchesSearch(child)) return null
        return child.kind === 'graph'
          ? renderGraph(child.graphId, { nested: true, showAll })
          : renderFolder(child, { nested: true, showAll })
      }}
    />
    )
  }

  const renderEntry = (entry: SessionGraphRailEntry, index: number) => {
    if (!entryMatchesSearch(entry)) return null
    if (entry.kind === 'folder') return renderFolder(entry, { index })
    return renderGraph(entry.graphId, { index })
  }

  const onTreeKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (!treeEnabled) return
    const target = event.target as HTMLElement
    if (!target.matches('[data-rail-nav]')) return
    const items = Array.from(
      navRef.current?.querySelectorAll<HTMLElement>('[data-rail-nav]') ?? [],
    ).filter((item) => item.getClientRects().length > 0 && getComputedStyle(item).visibility !== 'hidden')
    const current = items.indexOf(target)
    const toggle = target.closest(`.${styles.itemWrap}, [data-rail-session-row], .${styles.treeWorkspaceRow}`)
      ?.querySelector<HTMLButtonElement>('[data-rail-toggle]')
    let next: HTMLElement | undefined
    if (event.key === 'ArrowDown') next = items[current + 1]
    else if (event.key === 'ArrowUp') next = items[current - 1]
    else if (event.key === 'Home') next = items[0]
    else if (event.key === 'End') next = items[items.length - 1]
    else if (event.key === 'ArrowRight') {
      if (toggle && !toggle.disabled && toggle.getAttribute('aria-expanded') === 'false') toggle.click()
      else if (toggle?.getAttribute('aria-expanded') === 'true') next = items[current + 1]
    } else if (event.key === 'ArrowLeft') {
      if (toggle && !toggle.disabled && toggle.getAttribute('aria-expanded') === 'true') toggle.click()
    } else return
    event.preventDefault()
    event.stopPropagation()
    next?.focus()
  }

  const rows: ReactNode[] = []
  for (let i = 0; i < display.length; i += 1) {
    if (placeholderIndex === i) {
      rows.push(
        <div
          key="rail-drop-gap"
          className={styles.dropGap}
          data-rail-drop-gap=""
          data-rail-entry-index={i}
          aria-hidden
        />,
      )
    }
    rows.push(renderEntry(display[i] as SessionGraphRailEntry, i))
  }
  if (placeholderIndex != null && placeholderIndex >= display.length) {
    rows.push(
      <div
        key="rail-drop-gap-end"
        className={styles.dropGap}
        data-rail-drop-gap=""
        data-rail-entry-index={display.length}
        aria-hidden
      />,
    )
  }

  return (
    <div
      className={`${styles.slot} ${docked ? styles.slotSidebar : ''}`}
      data-working-session-rail-slot=""
      data-rail-variant={variant}
    >
      <nav
        ref={navRef}
        onKeyDown={onTreeKeyDown}
        onPointerDownCapture={treeEnabled ? () => {
          if (!dragging) suppressClickRef.current = false
        } : undefined}
        className={`${styles.rail} ${isExpanded ? styles.railExpanded : ''} ${
          docked ? styles.railSidebar : ''
        } ${treeEnabled ? styles.railTree : ''} ${
          dropHighlight === 'rail' || railDropIndex != null ? styles.railDropTarget : ''
        }`}
        aria-label={ts('chat.sessionGraph.workingRail')}
        data-working-session-rail=""
        data-expanded={isExpanded ? 'true' : 'false'}
        data-session-graph-drop="rail"
        onPointerEnter={docked ? undefined : onEnter}
        onPointerLeave={docked ? undefined : onLeave}
        onFocusCapture={
          docked
            ? undefined
            : () => {
                clearExpandTimers()
                setExpanded(true)
              }
        }
        onBlurCapture={
          docked
            ? undefined
            : (event) => {
                if (renaming) return
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                  onLeave()
                }
              }
        }
      >
        {treeEnabled && (heads.some((head) => !head.isArchived) && trees.size > 0 || query) ? (
          <div className={styles.treeSearch} data-session-drag-ignore="">
            <Search size={14} aria-hidden />
            <input
              type="search"
              value={query}
              placeholder={ts('chat.sessionGraph.railTree.search')}
              aria-label={ts('chat.sessionGraph.railTree.search')}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && query) {
                  event.preventDefault()
                  event.stopPropagation()
                  setQuery('')
                } else if (event.key === 'ArrowDown') {
                  event.preventDefault()
                  navRef.current?.querySelector<HTMLElement>('[data-rail-nav]')?.focus()
                }
              }}
            />
            {query ? (
              <button
                type="button"
                aria-label={ts('chat.sessionGraph.railTree.clearSearch')}
                title={ts('chat.sessionGraph.railTree.clearSearch')}
                onClick={() => setQuery('')}
              >
                <X size={12} aria-hidden />
              </button>
            ) : null}
          </div>
        ) : null}
        <div className={styles.list} data-working-session-rail-list="">
          {rows}
          {searching && !entries.some(entryMatchesSearch) ? (
            <div className={styles.treeEmpty} role="status">
              {ts('chat.sessionGraph.nested.noResults')}
            </div>
          ) : null}
        </div>
        <div className={styles.footer}>
          <button
            type="button"
            className={styles.create}
            aria-label={ts('chat.sessionGraph.createFolder')}
            title={ts('chat.sessionGraph.createFolder')}
            onClick={onCreateFolder}
          >
            <span className={styles.createIcon}>
              <FolderPlus size={20} strokeWidth={1.75} aria-hidden />
            </span>
            <span className={styles.createLabel}>{ts('chat.sessionGraph.createFolder')}</span>
          </button>
          <button
            type="button"
            className={styles.create}
            aria-label={ts('chat.history.newChat')}
            title={ts('chat.history.newChat')}
            onClick={onCreate}
          >
            <span className={styles.createIcon}>
              <Plus size={20} strokeWidth={1.75} aria-hidden />
            </span>
            <span className={styles.createLabel}>{ts('chat.history.newChat')}</span>
          </button>
        </div>
      </nav>
    </div>
  )
}

function WorkspaceRailItem({
  workspace,
  depth,
  expanded,
  active,
  onOpen,
  children,
}: {
  workspace: SessionWorkspace
  depth: number
  expanded: boolean
  active: boolean
  onOpen: () => void
  children: ReactNode
}) {
  return (
    <div className={styles.workspaceBranch} style={{ paddingLeft: expanded ? depth * 10 : 0 }}>
      <button
        type="button"
        className={`${styles.item} ${styles.folderChild} ${active ? styles.itemActive : ''}`}
        aria-current={active ? 'true' : undefined}
        aria-label={workspace.title}
        title={workspace.title}
        onClick={onOpen}
      >
        <span className={styles.icon}>
          <Box size={14} strokeWidth={1.75} aria-hidden />
        </span>
        {expanded ? (
          <span className={styles.label}>
            <span className={styles.labelTitle}>{workspace.title}</span>
            <span className={styles.labelMeta}>{workspace.memberSessionIds.length}</span>
          </span>
        ) : null}
      </button>
      {expanded ? children : null}
    </div>
  )
}

function GraphRailItem({
  treeEnabled = false,
  toggle,
  containsActive = false,
  graphId,
  index,
  nested = false,
  title,
  responsibility,
  status,
  expanded,
  active,
  dropActive,
  lifted,
  memberCount,
  onOpen,
  onRemove,
  onPointerDown,
  onPointerMove,
  onPointerUp,
}: {
  treeEnabled?: boolean
  toggle?: ReactNode
  containsActive?: boolean
  graphId: string
  index?: number
  nested?: boolean
  title: string
  responsibility?: string
  status: ChatSessionHead['status']
  expanded: boolean
  active: boolean
  dropActive: boolean
  lifted: boolean
  memberCount: number
  onOpen: () => void
  onRemove: () => void
  onPointerDown: (event: ReactPointerEvent) => void
  onPointerMove: (event: ReactPointerEvent) => void
  onPointerUp: (event: ReactPointerEvent) => void
}) {
  const { ts } = useI18n()
  const task = classifySessionTask(title, responsibility)
  const TaskIcon = TASK_ICON[task]
  return (
    <div
      className={`${styles.itemWrap} ${lifted ? styles.itemLifted : ''} ${
        dropActive ? styles.itemDropTarget : ''
      }`}
      data-rail-entry-index={index}
      data-rail-nested={nested ? 'true' : undefined}
      data-session-graph-drop="graph"
      data-graph-id={graphId}
    >
      {toggle}
      <button
        type="button"
        className={`${styles.item} ${nested ? styles.folderChild : ''} ${
          active ? styles.itemActive : ''
        } ${containsActive ? styles.treeContainsActive : ''}`}
        data-task={task}
        data-rail-nav={treeEnabled ? '' : undefined}
        aria-current={active ? 'true' : undefined}
        aria-label={title}
        title={treeEnabled
          ? `${title}\n${ts(memberCount === 1 ? 'chat.sessionGraph.railTree.openSession' : 'chat.sessionGraph.railTree.openOverview')}`
          : title}
        onClick={onOpen}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <span className={styles.icon}>
          <TaskIcon size={nested ? 16 : 20} strokeWidth={1.75} aria-hidden />
        </span>
        {expanded && treeEnabled ? (
          <>
            <span className={styles.label}>
              <span className={styles.labelTitle}>{title}</span>
            </span>
            <span className={styles.treeMeta}>
              {status !== 'idle' ? (
                <span
                  className={`${styles.statusDot} ${STATUS_CLASS[status]}`}
                  role="img"
                  aria-label={ts(`chat.sessionGraph.status.${status}`)}
                  title={ts(`chat.sessionGraph.status.${status}`)}
                />
              ) : null}
              {memberCount > 1 ? (
                <span
                  className={styles.treeCount}
                  title={ts('chat.sessionGraph.graphCount', { count: memberCount })}
                >
                  {memberCount}
                </span>
              ) : null}
            </span>
          </>
        ) : expanded ? (
          <span className={styles.label}>
            <span className={styles.labelTitle}>{title}</span>
            {!nested ? (
              <span className={styles.labelMeta}>
                <span className={`${styles.statusDot} ${STATUS_CLASS[status]}`} aria-hidden />
                {ts('chat.sessionGraph.graphCount', { count: memberCount })}
              </span>
            ) : null}
          </span>
        ) : null}
      </button>
      <button
        type="button"
        className={styles.deleteButton}
        data-session-drag-ignore=""
        aria-label={ts('chat.sessionGraph.removeGraph')}
        title={ts('chat.sessionGraph.removeGraph')}
        onClick={(event) => {
          event.stopPropagation()
          onRemove()
        }}
      >
        <X size={12} strokeWidth={1.75} aria-hidden />
      </button>
    </div>
  )
}

function FolderRailItem({
  treeEnabled = false,
  toggle,
  onToggle,
  entry,
  index,
  nested = false,
  expanded,
  revealed,
  renaming,
  activeGraphId,
  dropActive,
  lifted,
  onRevealEnter,
  onRevealLeave,
  onCommitRename,
  onCancelRename,
  onRemoveFolder,
  onFolderPointerDown,
  onPointerMove,
  onPointerUp,
  renderChild,
}: {
  treeEnabled?: boolean
  toggle?: ReactNode
  onToggle?: () => void
  entry: SessionGraphRailFolderEntry
  index?: number
  nested?: boolean
  expanded: boolean
  revealed: boolean
  renaming: boolean
  activeGraphId: string | null
  dropActive: boolean
  lifted: boolean
  onRevealEnter: () => void
  onRevealLeave: () => void
  onCommitRename: (title: string) => void
  onCancelRename: () => void
  onRemoveFolder: () => void
  onFolderPointerDown: Props['onFolderPointerDown']
  onPointerMove: Props['onPointerMove']
  onPointerUp: Props['onPointerUp']
  renderChild: (child: SessionGraphRailEntry) => ReactNode
}) {
  const { ts } = useI18n()
  const title = entry.title.trim() || ts('chat.sessionGraph.folderUntitled')
  const containsActive = folderContainsActive(entry, activeGraphId)
  const itemCount = countFolderItems(entry)
  const showOpen = expanded && (revealed || renaming)

  return (
    <div
      className={`${styles.folderBlock} ${dropActive ? styles.itemDropTarget : ''} ${
        showOpen ? styles.folderBlockRevealed : ''
      } ${lifted ? styles.itemLifted : ''}`}
      data-rail-entry-index={index}
      data-rail-nested={nested ? 'true' : undefined}
      data-session-graph-drop="folder"
      data-folder-id={entry.id}
      data-folder-revealed={showOpen ? 'true' : 'false'}
      onPointerEnter={onRevealEnter}
      onPointerLeave={onRevealLeave}
    >
      <div className={styles.itemWrap}>
        {toggle}
        <button
          type="button"
          className={`${styles.item} ${styles.folderHeader} ${
            nested ? styles.folderChild : ''
          } ${containsActive ? (treeEnabled ? styles.treeContainsActive : styles.itemActive) : ''}`}
          aria-label={title}
          title={title}
          aria-expanded={showOpen}
          data-rail-nav={treeEnabled ? '' : undefined}
          onClick={onToggle}
          onPointerDown={(event) => onFolderPointerDown(event, entry.id, title)}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          <span className={styles.icon}>
            <span className={`${styles.folderIcon} ${showOpen ? styles.folderIconHidden : ''}`}>
              <Folder size={nested ? 16 : 20} strokeWidth={1.75} aria-hidden />
            </span>
            <span
              className={`${styles.folderIcon} ${styles.folderIconOpen} ${
                showOpen ? '' : styles.folderIconHidden
              }`}
            >
              <FolderOpen size={nested ? 16 : 20} strokeWidth={1.75} aria-hidden />
            </span>
          </span>
          {expanded ? (
            renaming ? (
              <FolderRenameField
                initialValue={entry.title}
                ariaLabel={ts('chat.sessionGraph.renameFolder')}
                onCommit={onCommitRename}
                onCancel={onCancelRename}
              />
            ) : (
              <span className={styles.label}>
                <span className={styles.labelTitle}>{title}</span>
                {!treeEnabled ? (
                  <span className={styles.labelMeta}>
                    {ts('chat.sessionGraph.folderCount', { count: itemCount })}
                  </span>
                ) : null}
              </span>
            )
          ) : itemCount > 0 ? (
            <span className={styles.folderBadge} aria-hidden>
              {itemCount}
            </span>
          ) : null}
          {treeEnabled && !renaming ? (
            <span className={styles.treeMeta}>
              <span className={styles.treeCount} title={ts('chat.sessionGraph.folderCount', { count: itemCount })}>
                {itemCount}
              </span>
            </span>
          ) : null}
        </button>
        <button
          type="button"
          className={styles.deleteButton}
          data-session-drag-ignore=""
          aria-label={ts('chat.sessionGraph.removeFolder')}
          title={ts('chat.sessionGraph.removeFolder')}
          onClick={onRemoveFolder}
        >
          <X size={12} strokeWidth={1.75} aria-hidden />
        </button>
      </div>
      {expanded ? (
        <div
          className={`${styles.folderChildren} ${showOpen ? styles.folderChildrenOpen : ''}`}
          data-folder-children=""
          aria-hidden={treeEnabled && !showOpen ? true : undefined}
        >
          <div className={styles.folderChildrenInner}>
            {entry.children.length === 0 ? (
              <div className={styles.folderEmpty}>{ts('chat.sessionGraph.folderEmpty')}</div>
            ) : (
              entry.children.map((child) => renderChild(child))
            )}
          </div>
        </div>
      ) : null}
    </div>
  )
}

function FolderRenameField({
  initialValue,
  ariaLabel,
  onCommit,
  onCancel,
}: {
  initialValue: string
  ariaLabel: string
  onCommit: (title: string) => void
  onCancel: () => void
}) {
  const inputRef = useRef<HTMLInputElement | null>(null)
  const [value, setValue] = useState(initialValue)
  const committedRef = useRef(false)

  useEffect(() => {
    const input = inputRef.current
    if (!input) return
    input.focus()
    input.select()
  }, [])

  const commit = () => {
    if (committedRef.current) return
    committedRef.current = true
    onCommit(value)
  }

  const cancel = () => {
    if (committedRef.current) return
    committedRef.current = true
    onCancel()
  }

  return (
    <form
      className={styles.renameForm}
      data-session-drag-ignore=""
      onSubmit={(event: FormEvent) => {
        event.preventDefault()
        commit()
      }}
    >
      <input
        ref={inputRef}
        className={styles.renameInput}
        value={value}
        aria-label={ariaLabel}
        onChange={(event) => setValue(event.target.value)}
        onBlur={commit}
        onKeyDown={(event: ReactKeyboardEvent<HTMLInputElement>) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            cancel()
          }
        }}
      />
    </form>
  )
}
