import { SpatialCaptureIcon } from '../ui/customIcons'
import {
  useEffect,
  useMemo,
  useState,
  type MouseEvent as ReactMouseEvent,
} from 'react'
import {
  ArrowLeft,
  Camera,
  Check,
  ChevronDown,
  Folder,
  FolderInput,
  FolderOutput,
  FolderPlus,
  Inbox,
  MoreHorizontal,
  Plus,
  Trash2,
  X,
} from 'lucide-react'
import type { SpatialPinMode } from '@contracts/spatial-pin'
import type {
  SpatialCaptureFolder,
  SpatialCaptureSessionHead,
} from '@contracts/spatial-capture-session'
import { partitionSpatialCaptures } from '@contracts/spatial-capture-session'
import { useI18n } from '../../i18n'
import { useChatSessionStore } from '../../state/chatSessionStore'
import { useSpatialCaptureStore } from '../../state/spatialCaptureStore'
import { useWorkbenchStore } from '../../state/workbenchStore'
import EmptyState from '../ui/EmptyState'
import CaptureCardContextMenu, {
  type CaptureCardContextMenuState,
} from './CaptureCardContextMenu'
import CaptureFolderStack, { MAX_INLINE_STACK_MEMBERS } from './CaptureFolderStack'
import {
  loadCaptureActivities,
  type CapturePresence,
  type CaptureSessionLink,
} from './captureSessionActivity'
import { useCaptureFolderDnD } from './CaptureFolderDnDContext'
import dndStyles from './CaptureFolderDnD.module.css'
import styles from './SpatialCapturesPanel.module.css'

const ACTIVITY_POLL_MS = 4000
const DRAWER_MS = 180

function SessionGroup({
  label,
  links,
  activeChatId,
  untitled,
  modeLabel,
  presenceLabel,
  locale,
  onOpen,
}: {
  label: string
  links: CaptureSessionLink[]
  activeChatId: string | null
  untitled: string
  modeLabel: (mode: SpatialPinMode) => string
  presenceLabel: (presence: CapturePresence) => string
  locale: string
  onOpen: (sessionId: string) => void
}) {
  return (
    <div className={styles.sessionGroup}>
      <div className={styles.sessionGroupLabel}>{label}</div>
      {links.map((link) => (
        <SessionRow
          key={link.key}
          link={link}
          active={link.chatSessionId === activeChatId}
          title={link.title.trim() || untitled}
          mode={modeLabel(link.mode)}
          when={formatWhen(link.updatedAt, locale)}
          state={presenceLabel(link.presence)}
          onOpen={() => {
            if (link.chatSessionId) onOpen(link.chatSessionId)
          }}
        />
      ))}
    </div>
  )
}

function SessionRow({
  link,
  active,
  title,
  mode,
  when,
  state,
  onOpen,
}: {
  link: CaptureSessionLink
  active: boolean
  title: string
  mode: string
  when: string
  state: string
  onOpen: () => void
}) {
  const stateClass =
    link.presence === 'working'
      ? styles.sessionStateWorking
      : link.presence === 'needs_you'
        ? styles.sessionStateNeeds
        : ''
  return (
    <button
      type="button"
      className={`${styles.sessionBtn} ${active ? styles.sessionBtnActive : ''}`}
      disabled={!link.chatSessionId}
      aria-current={active ? 'true' : undefined}
      onClick={onOpen}
    >
      <span className={styles.sessionTitle}>{title}</span>
      <span className={styles.sessionMeta}>
        <span>{mode}</span>
        <span>{when}</span>
      </span>
      <span className={`${styles.sessionState} ${stateClass}`}>{state}</span>
    </button>
  )
}

function formatWhen(iso: string, locale: string): string {
  try {
    return new Intl.DateTimeFormat(locale === 'zh' ? 'zh-CN' : 'en', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(iso))
  } catch {
    return iso
  }
}

export default function SpatialCapturesPanel() {
  const { ts, locale } = useI18n()
  const projectId = useWorkbenchStore((s) => s.project?.projectId)
  const client = useWorkbenchStore((s) => s.client)
  const pushToast = useWorkbenchStore((s) => s.pushToast)
  const heads = useSpatialCaptureStore((s) => s.heads)
  const folders = useSpatialCaptureStore((s) => s.folders)
  const activities = useSpatialCaptureStore((s) => s.activities)
  const activeView = useSpatialCaptureStore((s) => s.activeView)
  const selectedSessionIds = useSpatialCaptureStore((s) => s.selectedSessionIds)
  const expandedFolderIds = useSpatialCaptureStore((s) => s.expandedFolderIds)
  const loading = useSpatialCaptureStore((s) => s.loading)
  const error = useSpatialCaptureStore((s) => s.error)
  const loadHeads = useSpatialCaptureStore((s) => s.loadHeads)
  const openSession = useSpatialCaptureStore((s) => s.openSession)
  const moveSessionsToFolder = useSpatialCaptureStore((s) => s.moveSessionsToFolder)
  const moveSessionsToUngrouped = useSpatialCaptureStore(
    (s) => s.moveSessionsToUngrouped,
  )
  const setActiveView = useSpatialCaptureStore((s) => s.setActiveView)
  const toggleSelectSession = useSpatialCaptureStore((s) => s.toggleSelectSession)
  const selectSessionRange = useSpatialCaptureStore((s) => s.selectSessionRange)
  const clearSelection = useSpatialCaptureStore((s) => s.clearSelection)
  const toggleFolderExpanded = useSpatialCaptureStore((s) => s.toggleFolderExpanded)
  const setActivities = useSpatialCaptureStore((s) => s.setActivities)

  const {
    drag,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    consumeClickSuppression,
    isDropActive,
    openNewFolderDialog,
    openRenameFolderDialog,
    openMergeFoldersDialog,
    dissolveFolder,
    confirmDeleteFolder,
    confirmDeleteSessions,
  } = useCaptureFolderDnD()

  const [thumbs, setThumbs] = useState<Record<string, string>>({})
  const [cardMenu, setCardMenu] = useState<CaptureCardContextMenuState | null>(null)
  const [openCaptureId, setOpenCaptureId] = useState<string | null>(null)
  const [drawerCaptureId, setDrawerCaptureId] = useState<string | null>(null)
  const [drawerExpanded, setDrawerExpanded] = useState(false)
  const [moveMenuOpen, setMoveMenuOpen] = useState(false)

  const activeChatId = useChatSessionStore((s) => s.activeSessionId)
  const switchSession = useChatSessionStore((s) => s.switchSession)
  const setRightPanelOpen = useWorkbenchStore((s) => s.setRightPanelOpen)
  const setRightPanelTab = useWorkbenchStore((s) => s.setRightPanelTab)
  const centerTab = useWorkbenchStore((s) => s.centerTab)

  const partitioned = useMemo(
    () => partitionSpatialCaptures(heads, folders),
    [heads, folders],
  )

  const headsById = useMemo(
    () => new Map(heads.map((head) => [head.id, head])),
    [heads],
  )

  const selectedSet = useMemo(
    () => new Set(selectedSessionIds),
    [selectedSessionIds],
  )

  const activeFolder =
    activeView.kind === 'folder'
      ? (folders.find((f) => f.id === activeView.folderId) ?? null)
      : null

  const activeFolderMembers = useMemo(() => {
    if (!activeFolder) return [] as SpatialCaptureSessionHead[]
    return activeFolder.memberSessionIds
      .map((id) => headsById.get(id))
      .filter((head): head is SpatialCaptureSessionHead => Boolean(head))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }, [activeFolder, headsById])

  const workingHeads = useMemo(
    () => heads.filter((head) => (activities[head.id]?.workingCount ?? 0) > 0),
    [activities, heads],
  )

  const visibleSessionIds = useMemo(() => {
    if (activeView.kind === 'folder') return activeFolderMembers.map((h) => h.id)
    if (activeView.kind === 'ungrouped') return partitioned.misc.map((h) => h.id)
    if (activeView.kind === 'working') return workingHeads.map((h) => h.id)
    const ids: string[] = []
    for (const folder of partitioned.folders) {
      if (!expandedFolderIds[folder.id]) continue
      const members = folder.memberSessionIds
        .map((id) => headsById.get(id))
        .filter((head): head is SpatialCaptureSessionHead => Boolean(head))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, MAX_INLINE_STACK_MEMBERS)
      for (const member of members) ids.push(member.id)
    }
    for (const head of partitioned.misc) ids.push(head.id)
    return ids
  }, [
    activeFolderMembers,
    activeView.kind,
    expandedFolderIds,
    headsById,
    partitioned.folders,
    partitioned.misc,
    workingHeads,
  ])

  const anySelectedGrouped = useMemo(
    () => selectedSessionIds.some((id) => Boolean(headsById.get(id)?.folderId)),
    [headsById, selectedSessionIds],
  )

  useEffect(() => {
    if (selectedSessionIds.length === 0) setMoveMenuOpen(false)
  }, [selectedSessionIds.length])

  useEffect(() => {
    void loadHeads()
  }, [loadHeads, projectId])

  useEffect(() => {
    if (centerTab === 'spatial-captures') {
      void loadHeads()
    }
  }, [centerTab, loadHeads])

  useEffect(() => {
    const bridge = window.projectOS?.spatialPin
    if (!bridge?.onSessionSolidified) return
    const disposable = bridge.onSessionSolidified(() => {
      void loadHeads()
    })
    return () => disposable.dispose()
  }, [loadHeads])

  useEffect(() => {
    if (centerTab !== 'spatial-captures' || !client || !projectId) return
    let cancelled = false
    const pull = () => {
      const ids = useSpatialCaptureStore.getState().heads.map((head) => head.id)
      void loadCaptureActivities(client, projectId, ids).then((next) => {
        if (cancelled) return
        setActivities(next)
        setOpenCaptureId((current) =>
          current && (next[current]?.sessions.length ?? 0) === 0 ? null : current,
        )
      })
    }
    pull()
    const timer = window.setInterval(pull, ACTIVITY_POLL_MS)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [centerTab, client, projectId, heads, setActivities])

  useEffect(() => {
    if (openCaptureId) {
      setDrawerCaptureId(openCaptureId)
      let inner = 0
      const outer = window.requestAnimationFrame(() => {
        inner = window.requestAnimationFrame(() => setDrawerExpanded(true))
      })
      return () => {
        window.cancelAnimationFrame(outer)
        window.cancelAnimationFrame(inner)
      }
    }
    setDrawerExpanded(false)
    const timer = window.setTimeout(() => setDrawerCaptureId(null), DRAWER_MS)
    return () => window.clearTimeout(timer)
  }, [openCaptureId])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (openCaptureId) {
        setOpenCaptureId(null)
        return
      }
      if (moveMenuOpen) {
        setMoveMenuOpen(false)
        return
      }
      if (selectedSessionIds.length > 0) {
        clearSelection()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [clearSelection, moveMenuOpen, openCaptureId, selectedSessionIds.length])

  useEffect(() => {
    if (!client || !projectId) return
    let cancelled = false
    void (async () => {
      const next: Record<string, string> = {}
      for (const head of heads) {
        if (!head.thumbnailAssetPath) continue
        try {
          const asset = await client.readProjectAssetBase64(
            projectId,
            head.thumbnailAssetPath,
          )
          if (asset && !cancelled) {
            next[head.id] = `data:${asset.mimeType};base64,${asset.base64}`
          }
        } catch {
          /* skip broken thumbs */
        }
      }
      if (!cancelled) setThumbs(next)
    })()
    return () => {
      cancelled = true
    }
  }, [client, projectId, heads])

  function presenceLabel(presence: CapturePresence): string {
    if (presence === 'working') return ts('spatialCaptures.sessionWorking')
    if (presence === 'needs_you') return ts('spatialCaptures.sessionNeedsYou')
    return ts('spatialCaptures.sessionIdle')
  }

  function modeLabel(mode: SpatialPinMode): string {
    return ts(`chat.${mode}Mode`)
  }

  async function openChatSession(sessionId: string) {
    setRightPanelTab('chat')
    setRightPanelOpen(true)
    await switchSession(sessionId)
  }

  function reportIfError(result: { ok: boolean; error?: string }) {
    if (!result.ok) {
      pushToast({
        type: 'error',
        message: result.error ?? ts('spatialCaptures.loadError'),
      })
    }
  }

  function openFolderCardMenu(event: ReactMouseEvent, folderId: string) {
    event.preventDefault()
    event.stopPropagation()
    setCardMenu({
      kind: 'folder',
      folderId,
      x: event.clientX,
      y: event.clientY,
    })
  }

  function openWorkspaceCardMenu(
    event: ReactMouseEvent,
    head: SpatialCaptureSessionHead,
  ) {
    event.preventDefault()
    event.stopPropagation()
    setCardMenu({
      kind: 'workspace',
      sessionId: head.id,
      folderId: head.folderId,
      x: event.clientX,
      y: event.clientY,
    })
  }

  function renderWorkspaceCard(head: SpatialCaptureSessionHead) {
    const activity = activities[head.id]
    const hasSessions = (activity?.sessions.length ?? 0) > 0
    const drawerOpen = openCaptureId === head.id && hasSessions
    const drawerMounted = drawerCaptureId === head.id && hasSessions
    const running =
      activity?.sessions.filter((link) => link.presence === 'working') ?? []
    const resting =
      activity?.sessions.filter((link) => link.presence !== 'working') ?? []
    const selected = selectedSet.has(head.id)
    const selectionMode = selectedSessionIds.length > 0
    const dragIds =
      selected && selectedSessionIds.length > 1 ? selectedSessionIds : [head.id]
    const lifting =
      drag?.source === 'session' && drag.sessionIds.includes(head.id)
    const sessionDropActive = isDropActive('session', head.id)
    const displayTitle = head.title?.trim() || ts('spatialCaptures.sessionUntitled')

    return (
      <div
        key={head.id}
        className={`${styles.cardSlot} ${drawerMounted ? styles.cardSlotOpen : ''} ${lifting ? styles.lifting : ''} ${sessionDropActive ? dndStyles.dropActiveStrong : ''}`}
        data-capture-drop={head.folderId ? undefined : 'session'}
        data-session-id={head.folderId ? undefined : head.id}
        onPointerDown={(event) =>
          onPointerDown(event, {
            sessionId: head.id,
            sessionIds: dragIds,
            folderId: head.folderId ?? null,
            title:
              dragIds.length > 1
                ? ts('spatialCaptures.itemsCount').replace(
                    '{count}',
                    String(dragIds.length),
                  )
                : displayTitle,
            source: 'session',
          })
        }
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onContextMenu={(event) => openWorkspaceCardMenu(event, head)}
      >
        <div
          className={`${styles.card} ${selected ? styles.cardSelected : ''}`}
        >
          <div className={styles.thumbWrap}>
            <button
              type="button"
              className={styles.thumb}
              style={
                thumbs[head.id]
                  ? { backgroundImage: `url(${thumbs[head.id]})` }
                  : undefined
              }
              aria-label={displayTitle}
              onClick={(event) => {
                if (consumeClickSuppression()) return
                if (event.shiftKey) {
                  event.preventDefault()
                  selectSessionRange(visibleSessionIds, head.id)
                  return
                }
                if (event.metaKey || event.ctrlKey || selectionMode) {
                  event.preventDefault()
                  toggleSelectSession(head.id)
                  return
                }
                void openSession(head.id)
              }}
            />

            <button
              type="button"
              role="checkbox"
              aria-checked={selected}
              aria-label={ts('spatialCaptures.selectCapture').replace(
                '{title}',
                displayTitle,
              )}
              data-capture-drag-ignore=""
              className={`${styles.selectBtn} ${selected ? styles.selectBtnChecked : ''} ${selectionMode ? styles.selectBtnVisible : ''}`}
              onClick={(event) => {
                event.stopPropagation()
                if (event.shiftKey) {
                  selectSessionRange(visibleSessionIds, head.id)
                } else {
                  toggleSelectSession(head.id)
                }
              }}
            >
              {selected ? <Check size={12} strokeWidth={1.75} aria-hidden /> : null}
            </button>

            <button
              type="button"
              className={styles.cardMoreBtn}
              data-capture-drag-ignore=""
              aria-label={ts('spatialCaptures.moreActions')}
              onClick={(event) => openWorkspaceCardMenu(event, head)}
            >
              <MoreHorizontal size={14} aria-hidden />
            </button>

            {activity && activity.workingCount > 0 ? (
              <span
                className={styles.workingBadge}
                aria-label={ts('spatialCaptures.activityWorkingAgents', {
                  count: activity.workingCount,
                })}
              >
                <span className={styles.statusDot} aria-hidden />
                <span>{ts('spatialCaptures.activityWorking')}</span>
                <span className={styles.workingCount}>{activity.workingCount}</span>
              </span>
            ) : null}
          </div>
          <div className={styles.meta}>
            <div className={styles.cardTitle}>{displayTitle}</div>
            <div className={styles.cardSub}>
              <span>{formatWhen(head.updatedAt, locale)}</span>
              <span>
                {ts('spatialCaptures.regions').replace(
                  '{count}',
                  String(head.regionCount),
                )}
              </span>
            </div>
          </div>
        </div>
        {hasSessions ? (
          <button
            type="button"
            className={`${styles.pullTab} ${drawerOpen ? styles.pullTabOpen : ''}`}
            data-capture-drag-ignore=""
            aria-expanded={drawerOpen}
            aria-controls={drawerOpen ? `capture-sessions-${head.id}` : undefined}
            aria-label={ts('spatialCaptures.activityToggle', {
              title: displayTitle,
            })}
            onClick={() =>
              setOpenCaptureId((current) => (current === head.id ? null : head.id))
            }
          >
            <ChevronDown size={14} aria-hidden />
          </button>
        ) : null}
        {drawerMounted && activity ? (
          <div
            id={`capture-sessions-${head.id}`}
            className={`${styles.drawer} ${drawerOpen && drawerExpanded ? styles.drawerOpen : ''}`}
            role="region"
            aria-label={ts('spatialCaptures.activityToggle', {
              title: displayTitle,
            })}
          >
            <div className={styles.drawerInner}>
              {running.length > 0 ? (
                <SessionGroup
                  label={ts('spatialCaptures.drawerRunning')}
                  links={running}
                  activeChatId={activeChatId}
                  untitled={ts('spatialCaptures.sessionUntitled')}
                  modeLabel={modeLabel}
                  presenceLabel={presenceLabel}
                  locale={locale}
                  onOpen={(sessionId) => void openChatSession(sessionId)}
                />
              ) : null}
              {resting.length > 0 ? (
                <SessionGroup
                  label={ts('spatialCaptures.drawerIdle')}
                  links={resting}
                  activeChatId={activeChatId}
                  untitled={ts('spatialCaptures.sessionUntitled')}
                  modeLabel={modeLabel}
                  presenceLabel={presenceLabel}
                  locale={locale}
                  onOpen={(sessionId) => void openChatSession(sessionId)}
                />
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    )
  }

  function renderFolderCard(folder: SpatialCaptureFolder) {
    const members = folder.memberSessionIds
      .map((id) => headsById.get(id))
      .filter((head): head is SpatialCaptureSessionHead => Boolean(head))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    const workingCount = members.reduce(
      (sum, member) => sum + (activities[member.id]?.workingCount ?? 0),
      0,
    )
    const hasOpenDrawer = Boolean(
      openCaptureId && members.some((member) => member.id === openCaptureId),
    )
    return (
      <CaptureFolderStack
        key={folder.id}
        folder={folder}
        members={members}
        thumbs={thumbs}
        workingCount={workingCount}
        updatedLabel={formatWhen(folder.updatedAt, locale)}
        expanded={Boolean(expandedFolderIds[folder.id])}
        hasOpenDrawer={hasOpenDrawer}
        dropActive={isDropActive('folder', folder.id)}
        lifting={drag?.source === 'folder' && drag.folderId === folder.id}
        onToggleExpand={() => toggleFolderExpanded(folder.id)}
        onOpenFolder={() => setActiveView({ kind: 'folder', folderId: folder.id })}
        onRenameFolder={() => openRenameFolderDialog(folder.id)}
        onContextMenu={(event) => openFolderCardMenu(event, folder.id)}
        onPointerDown={(event) =>
          onPointerDown(event, {
            folderId: folder.id,
            title: folder.name,
            source: 'folder',
          })
        }
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        consumeClickSuppression={consumeClickSuppression}
        renderMember={renderWorkspaceCard}
      />
    )
  }

  const headerTitle = activeFolder
    ? activeFolder.name
    : activeView.kind === 'ungrouped'
      ? ts('spatialCaptures.navUngrouped')
      : activeView.kind === 'working'
        ? ts('spatialCaptures.navWorking')
        : ts('spatialCaptures.navAll')

  const isCompletelyEmpty = !loading && heads.length === 0 && folders.length === 0
  const backDropActive = Boolean(activeFolder && isDropActive('ungrouped'))
  const ungroupedSectionDropActive = Boolean(
    activeView.kind === 'all' && isDropActive('ungrouped'),
  )

  return (
    <div className={styles.panel} data-tour="spatial-captures">
      <div className={styles.header}>
        <div className={styles.headerLeft}>
          {activeFolder ? (
            <button
              type="button"
              className={`${styles.backBtn} ${backDropActive ? dndStyles.dropActiveStrong : ''}`}
              data-capture-drag-ignore=""
              data-capture-drop="ungrouped"
              onClick={() => setActiveView({ kind: 'all' })}
            >
              <ArrowLeft size={14} aria-hidden />
              <span>{ts('spatialCaptures.backToFolders')}</span>
            </button>
          ) : null}
          <h2
            className={styles.title}
            onDoubleClick={() => {
              if (activeFolder) openRenameFolderDialog(activeFolder.id)
            }}
          >
            {headerTitle}
          </h2>
          {activeFolder ? (
            <span className={styles.headerCount}>
              {ts('spatialCaptures.versions').replace(
                '{count}',
                String(activeFolderMembers.length),
              )}
            </span>
          ) : null}
        </div>

        <div className={styles.headerRight}>
          {activeFolder ? (
            <button
              type="button"
              className={styles.headerBtn}
              aria-label={ts('spatialCaptures.moreActions')}
              onClick={(event) => openFolderCardMenu(event, activeFolder.id)}
            >
              <MoreHorizontal size={16} aria-hidden />
            </button>
          ) : (
            <button
              type="button"
              className={styles.headerBtn}
              onClick={() => openNewFolderDialog()}
            >
              <Plus size={14} aria-hidden />
              <span>{ts('spatialCaptures.newFolder')}</span>
            </button>
          )}
        </div>
      </div>

      {error ? <p className={styles.error}>{error}</p> : null}

      <div className={styles.content}>
        {activeFolder ? (
          activeFolderMembers.length === 0 ? (
            <div className={styles.emptyWrap}>
              <EmptyState
                icon={<Folder size={16} />}
                title={ts('spatialCaptures.emptyFolderTitle')}
                description={ts('spatialCaptures.emptyFolderDesc')}
              />
            </div>
          ) : (
            <div
              className={`${styles.grid} ${openCaptureId ? styles.gridOpen : ''}`}
            >
              {activeFolderMembers.map((head) => renderWorkspaceCard(head))}
            </div>
          )
        ) : activeView.kind === 'ungrouped' ? (
          partitioned.misc.length === 0 ? (
            <div className={styles.emptyWrap}>
              <EmptyState
                icon={<Inbox size={16} />}
                title={ts('spatialCaptures.emptyUngroupedTitle')}
                description={ts('spatialCaptures.emptyUngroupedDesc')}
              />
            </div>
          ) : (
            <div
              className={`${styles.grid} ${openCaptureId ? styles.gridOpen : ''}`}
            >
              {partitioned.misc.map((head) => renderWorkspaceCard(head))}
            </div>
          )
        ) : activeView.kind === 'working' ? (
          workingHeads.length === 0 ? (
            <div className={styles.emptyWrap}>
              <EmptyState
                icon={<Camera size={16} />}
                title={ts('spatialCaptures.emptyWorkingTitle')}
                description={ts('spatialCaptures.emptyWorkingDesc')}
              />
            </div>
          ) : (
            <div
              className={`${styles.grid} ${openCaptureId ? styles.gridOpen : ''}`}
            >
              {workingHeads.map((head) => renderWorkspaceCard(head))}
            </div>
          )
        ) : isCompletelyEmpty ? (
          <div className={styles.emptyWrap}>
            <EmptyState
              icon={<SpatialCaptureIcon size={16} />}
              title={ts('spatialCaptures.emptyTitle')}
              description={ts('spatialCaptures.emptyDesc')}
            />
          </div>
        ) : (
          <div className={styles.sections}>
            {partitioned.folders.length > 0 ? (
              <section className={styles.section}>
                <div className={styles.sectionHeader}>
                  <span className={styles.sectionTitle}>
                    {ts('spatialCaptures.sectionFolders')}
                  </span>
                  <span className={styles.sectionCount}>
                    {partitioned.folders.length}
                  </span>
                </div>
                <div className={styles.grid}>
                  {partitioned.folders.map((folder) => renderFolderCard(folder))}
                </div>
              </section>
            ) : null}

            {partitioned.misc.length > 0 ? (
              <section
                className={`${styles.section} ${styles.sectionDrop} ${ungroupedSectionDropActive ? dndStyles.dropActiveStrong : ''}`}
                data-capture-drop="ungrouped"
              >
                <div className={styles.sectionHeader}>
                  <span className={styles.sectionTitle}>
                    {ts('spatialCaptures.sectionUngrouped')}
                  </span>
                  <span className={styles.sectionCount}>
                    {partitioned.misc.length}
                  </span>
                </div>
                <div
                  className={`${styles.grid} ${openCaptureId && partitioned.misc.some((h) => h.id === openCaptureId) ? styles.gridOpen : ''}`}
                >
                  {partitioned.misc.map((head) => renderWorkspaceCard(head))}
                </div>
              </section>
            ) : null}
          </div>
        )}
      </div>

      {selectedSessionIds.length > 0 ? (
        <div
          className={styles.selectionBar}
          role="toolbar"
          aria-label={ts('spatialCaptures.selectedCount').replace(
            '{count}',
            String(selectedSessionIds.length),
          )}
        >
          <span className={styles.selectionCount}>
            {ts('spatialCaptures.selectedCount').replace(
              '{count}',
              String(selectedSessionIds.length),
            )}
          </span>
          <div className={styles.selectionSep} aria-hidden />

          <button
            type="button"
            className={styles.selectionBtn}
            onClick={() => openNewFolderDialog(selectedSessionIds)}
          >
            <FolderPlus size={14} aria-hidden />
            <span>{ts('spatialCaptures.selectionNewFolder')}</span>
          </button>

          {folders.length > 0 ? (
            <div className={styles.movePopoverWrap}>
              <button
                type="button"
                className={styles.selectionBtn}
                aria-expanded={moveMenuOpen}
                onClick={() => setMoveMenuOpen((open) => !open)}
              >
                <FolderInput size={14} aria-hidden />
                <span>{ts('spatialCaptures.selectionMoveTo')}</span>
                <ChevronDown size={12} aria-hidden />
              </button>
              {moveMenuOpen ? (
                <div className={styles.movePopover} role="menu">
                  {folders.map((folder) => (
                    <button
                      key={folder.id}
                      type="button"
                      role="menuitem"
                      className={styles.movePopoverItem}
                      onClick={() => {
                        setMoveMenuOpen(false)
                        void moveSessionsToFolder(
                          selectedSessionIds,
                          folder.id,
                        ).then(reportIfError)
                      }}
                    >
                      <Folder size={14} aria-hidden />
                      <span className={styles.movePopoverLabel}>
                        {folder.name}
                      </span>
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          {anySelectedGrouped ? (
            <button
              type="button"
              className={styles.selectionBtn}
              onClick={() => {
                void moveSessionsToUngrouped(selectedSessionIds).then(
                  reportIfError,
                )
              }}
            >
              <FolderOutput size={14} aria-hidden />
              <span>{ts('spatialCaptures.selectionMoveOut')}</span>
            </button>
          ) : null}

          <button
            type="button"
            className={`${styles.selectionBtn} ${styles.selectionBtnDanger}`}
            onClick={() => confirmDeleteSessions(selectedSessionIds)}
          >
            <Trash2 size={14} aria-hidden />
            <span>{ts('spatialCaptures.delete')}</span>
          </button>

          <button
            type="button"
            className={styles.selectionClose}
            aria-label={ts('spatialCaptures.selectionClear')}
            title={ts('spatialCaptures.selectionClear')}
            onClick={clearSelection}
          >
            <X size={14} aria-hidden />
          </button>
        </div>
      ) : null}

      <CaptureCardContextMenu
        menu={cardMenu}
        folders={folders}
        onClose={() => setCardMenu(null)}
        onOpen={() => {
          if (!cardMenu) return
          if (cardMenu.kind === 'folder') {
            setActiveView({ kind: 'folder', folderId: cardMenu.folderId })
            return
          }
          void openSession(cardMenu.sessionId)
        }}
        onRenameFolder={openRenameFolderDialog}
        onMergeFolderInto={openMergeFoldersDialog}
        onDissolve={dissolveFolder}
        onMoveToFolder={(sessionId, folderId) => {
          void moveSessionsToFolder([sessionId], folderId).then(reportIfError)
        }}
        onMoveToUngrouped={(sessionId) => {
          void moveSessionsToUngrouped([sessionId]).then(reportIfError)
        }}
        onDelete={() => {
          if (!cardMenu) return
          if (cardMenu.kind === 'folder') {
            confirmDeleteFolder(cardMenu.folderId)
            return
          }
          confirmDeleteSessions([cardMenu.sessionId])
        }}
      />
    </div>
  )
}
