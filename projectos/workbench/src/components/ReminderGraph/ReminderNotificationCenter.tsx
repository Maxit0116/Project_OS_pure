import { useEffect, useMemo, useRef, useState } from 'react'
import {
  openSessionReviewNotification,
  sessionReviewForNotification,
} from '../../notifications/sessionReviewNotification'
import {
  AlertTriangle,
  Archive,
  Bell,
  ChevronDown,
  ChevronRight,
  Clock3,
  FileDiff,
  HelpCircle,
  Inbox,
  MessageSquare,
  Scale,
  SignalHigh,
  SignalLow,
  Star,
  Trash2,
} from 'lucide-react'
import { useI18n } from '../../i18n'
import {
  DEFAULT_MAILBOX_VIEW,
  countMailboxView,
  isTypeMailboxView,
  mailboxViewsBySection,
  selectMailboxView,
  type MailboxViewId,
  type MailboxViewSection,
} from '../../notifications/notificationMailboxViews'
import {
  stackGroupForKind,
  type AppNotification,
} from '../../notifications/notificationCenterTypes'
import {
  buildMailboxStacks,
  listLowValueDumpIds,
  mailboxStackHasHighSignal,
  mailboxStackHasUnread,
  mailboxStackHasUrgent,
} from '../../notifications/notificationMailboxStacks'
import { countChatUnread } from '../../notifications/collaborationDirectory'
import { useNotificationCenterStore } from '../../state/notificationCenterStore'
import { useCollaborationChatStore } from '../../state/collaborationChatStore'
import { useWorkbenchStore } from '../../state/workbenchStore'
import CollaborationChatPanel from './CollaborationChatPanel'
import styles from './ReminderNotificationCenter.module.css'

function formatMailboxTime(at: number): string {
  const date = new Date(at)
  const now = new Date()
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  try {
    if (sameDay) {
      return new Intl.DateTimeFormat(undefined, {
        hour: 'numeric',
        minute: '2-digit',
      }).format(date)
    }
    if (date.getFullYear() === now.getFullYear()) {
      return new Intl.DateTimeFormat(undefined, {
        month: 'short',
        day: 'numeric',
      }).format(date)
    }
    return new Intl.DateTimeFormat(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    }).format(date)
  } catch {
    return ''
  }
}

const VIEW_ICONS: Record<MailboxViewId, typeof Inbox> = {
  needs_action: Inbox,
  time_critical: Clock3,
  high_signal: SignalHigh,
  low_signal: SignalLow,
  starred: Star,
  inbox: Bell,
  ask: HelpCircle,
  diff: FileDiff,
  reminder: Clock3,
  decision: Scale,
  alert: AlertTriangle,
  all: Inbox,
  archived: Archive,
}

function MailRow({
  item,
  selected,
  onSelect,
  onOpen,
  onDelete,
  onToggleStar,
  onDiscuss,
}: {
  item: AppNotification
  selected: boolean
  onSelect: () => void
  onOpen: () => void
  onDelete: () => void
  onToggleStar: () => void
  onDiscuss: () => void
}) {
  const { ts } = useI18n()
  const unread = item.status === 'active'
  const at = item.status === 'active' ? item.createdAt : (item.archivedAt ?? item.createdAt)

  return (
    <div
      className={`${styles.mailRow} ${unread ? styles.mailRowUnread : ''} ${
        selected ? styles.mailRowSelected : ''
      }`}
      role="option"
      aria-selected={selected}
    >
      <button
        type="button"
        className={`${styles.starBtn} ${item.starred ? styles.starBtnOn : ''}`}
        aria-label={
          item.starred
            ? ts('notificationCenter.unstar')
            : ts('notificationCenter.star')
        }
        aria-pressed={Boolean(item.starred)}
        onClick={onToggleStar}
      >
        <Star size={12} strokeWidth={1.75} aria-hidden fill={item.starred ? 'currentColor' : 'none'} />
      </button>
      <button type="button" className={styles.mailMain} onClick={onSelect} onDoubleClick={onOpen}>
        <div className={styles.mailTop}>
          <span className={styles.mailSubject}>{item.title}</span>
          <span className={styles.mailTime}>{formatMailboxTime(at)}</span>
        </div>
        <div className={styles.mailSnippet}>
          <span className={styles.mailSnippetText}>{item.body}</span>
          {item.urgency >= 2 ? (
            <span className={styles.mailTagUrgent}>{ts('notificationCenter.tagUrgent')}</span>
          ) : null}
          {item.valueDensity >= 2 ? (
            <span className={styles.mailTagSignal}>{ts('notificationCenter.tagHighSignal')}</span>
          ) : null}
          {item.deliveredViaSystem ? (
            <span className={styles.mailTag}>{ts('notificationCenter.viaSystem')}</span>
          ) : null}
        </div>
      </button>
      <div className={styles.mailActions}>
        <button
          type="button"
          className={styles.mailActionBtn}
          aria-label={ts('notificationCenter.chat.discuss')}
          onClick={onDiscuss}
        >
          <MessageSquare size={12} strokeWidth={1.75} aria-hidden />
        </button>
        <button
          type="button"
          className={styles.mailActionBtn}
          aria-label={ts('notificationCenter.openAction')}
          onClick={onOpen}
        >
          {ts('notificationCenter.openAction')}
        </button>
        <button
          type="button"
          className={styles.mailActionBtn}
          aria-label={ts('notificationCenter.delete')}
          onClick={onDelete}
        >
          <Trash2 size={12} strokeWidth={1.75} aria-hidden />
        </button>
      </div>
    </div>
  )
}

function DetailPane({
  item,
  onOpen,
  onDelete,
  onClose,
  onToggleStar,
  onDiscuss,
}: {
  item: AppNotification
  onOpen: () => void
  onDelete: () => void
  onClose: () => void
  onToggleStar: () => void
  onDiscuss: () => void
}) {
  const { ts } = useI18n()
  const at = item.status === 'active' ? item.createdAt : (item.archivedAt ?? item.createdAt)

  return (
    <aside className={styles.detail} aria-label={ts('notificationCenter.detailLabel')}>
      <header className={styles.detailHeader}>
        <h3 className={styles.detailTitle}>{item.title}</h3>
        <button type="button" className={styles.detailClose} onClick={onClose}>
          {ts('notificationCenter.detailClose')}
        </button>
      </header>
      <p className={styles.detailMeta}>
        {ts(`notificationCenter.group.${stackGroupForKind(item.kind)}`)}
        {' · '}
        {formatMailboxTime(at)}
      </p>
      <p className={styles.detailBody}>{item.body}</p>
      <div className={styles.detailFlags}>
        {item.actionRequired ? (
          <span className={styles.flag}>{ts('notificationCenter.flagActionRequired')}</span>
        ) : null}
        {item.urgency >= 2 ? (
          <span className={styles.flag}>{ts('notificationCenter.tagUrgent')}</span>
        ) : null}
        {item.valueDensity >= 2 ? (
          <span className={styles.flag}>{ts('notificationCenter.tagHighSignal')}</span>
        ) : null}
        {item.blocking ? (
          <span className={styles.flag}>{ts('notificationCenter.flagBlocking')}</span>
        ) : null}
      </div>
      <div className={styles.detailActions}>
        {item.destination !== 'none' || sessionReviewForNotification(item) ? (
          <button type="button" className={styles.detailPrimary} onClick={onOpen}>
            {sessionReviewForNotification(item) === 'tidy'
              ? ts('notificationCenter.openTidyReview')
              : sessionReviewForNotification(item) === 'sweep'
                ? ts('notificationCenter.openSweepReview')
                : ts('notificationCenter.openAction')}
          </button>
        ) : null}
        <button type="button" className={styles.detailPrimary} onClick={onDiscuss}>
          {ts('notificationCenter.chat.discuss')}
        </button>
        <button type="button" className={styles.detailSecondary} onClick={onToggleStar}>
          {item.starred ? ts('notificationCenter.unstar') : ts('notificationCenter.star')}
        </button>
        <button type="button" className={styles.detailSecondary} onClick={onDelete}>
          {ts('notificationCenter.delete')}
        </button>
      </div>
    </aside>
  )
}

function MailStack({
  items,
  expanded,
  selectedId,
  onToggle,
  onSelect,
  onOpen,
  onDelete,
  onToggleStar,
  onDiscuss,
}: {
  items: AppNotification[]
  expanded: boolean
  selectedId: string | null
  onToggle: () => void
  onSelect: (id: string) => void
  onOpen: (id: string) => void
  onDelete: (id: string) => void
  onToggleStar: (id: string) => void
  onDiscuss: (item: AppNotification) => void
}) {
  const { ts } = useI18n()
  const cover = items[0]!
  const unread = mailboxStackHasUnread(items)
  const at = cover.status === 'active' ? cover.createdAt : (cover.archivedAt ?? cover.createdAt)
  const peek = Math.min(items.length - 1, 2)

  return (
    <div
      className={`${styles.mailStack} ${expanded ? styles.mailStackExpanded : ''}`}
      data-peek={expanded ? undefined : peek}
    >
      <button
        type="button"
        className={`${styles.mailStackCover} ${unread ? styles.mailRowUnread : ''}`}
        aria-expanded={expanded}
        aria-label={
          expanded
            ? ts('notificationCenter.stackCollapse')
            : ts('notificationCenter.stackExpand', { count: items.length })
        }
        onClick={onToggle}
      >
        <span className={styles.mailStackChevron} aria-hidden>
          {expanded ? (
            <ChevronDown size={12} strokeWidth={1.75} />
          ) : (
            <ChevronRight size={12} strokeWidth={1.75} />
          )}
        </span>
        <span className={styles.mailStackBody}>
          <span className={styles.mailTop}>
            <span className={styles.mailSubject}>{cover.title}</span>
            <span className={styles.mailTime}>{formatMailboxTime(at)}</span>
          </span>
          <span className={styles.mailSnippet}>
            <span className={styles.mailSnippetText}>{cover.body}</span>
            {mailboxStackHasUrgent(items) ? (
              <span className={styles.mailTagUrgent}>{ts('notificationCenter.tagUrgent')}</span>
            ) : null}
            {mailboxStackHasHighSignal(items) ? (
              <span className={styles.mailTagSignal}>{ts('notificationCenter.tagHighSignal')}</span>
            ) : null}
            <span className={styles.mailStackCount}>
              {ts('notificationCenter.stackCount', { count: items.length })}
            </span>
          </span>
        </span>
      </button>
      {expanded ? null : (
        <div className={styles.mailStackPeek} aria-hidden>
          {Array.from({ length: peek }, (_, index) => (
            <span key={index} className={styles.mailStackPeekCard} />
          ))}
        </div>
      )}
      {expanded ? (
        <div className={styles.mailStackList}>
          {items.map((item) => (
            <MailRow
              key={item.id}
              item={item}
              selected={selectedId === item.id}
              onSelect={() => onSelect(item.id)}
              onOpen={() => onOpen(item.id)}
              onDelete={() => onDelete(item.id)}
              onToggleStar={() => onToggleStar(item.id)}
              onDiscuss={() => onDiscuss(item)}
            />
          ))}
        </div>
      ) : null}
    </div>
  )
}

function SidebarSection({
  section,
  selectedView,
  items,
  onSelect,
}: {
  section: MailboxViewSection
  selectedView: MailboxViewId
  items: AppNotification[]
  onSelect: (view: MailboxViewId) => void
}) {
  const { ts } = useI18n()
  const views = mailboxViewsBySection()[section]

  return (
    <div className={styles.sidebarSection}>
      <p className={styles.sidebarSectionLabel}>{ts(`notificationCenter.section.${section}`)}</p>
      <ul className={styles.sidebarList} role="list">
        {views.map((view) => {
          const Icon = VIEW_ICONS[view.id]
          const count = countMailboxView(items, view.id, Boolean(view.badgeActiveOnly))
          const selected = selectedView === view.id
          return (
            <li key={view.id}>
              <button
                type="button"
                className={`${styles.sidebarItem} ${selected ? styles.sidebarItemSelected : ''}`}
                aria-current={selected ? 'page' : undefined}
                onClick={() => onSelect(view.id)}
              >
                <Icon size={13} strokeWidth={1.75} aria-hidden className={styles.sidebarIcon} />
                <span className={styles.sidebarLabel}>
                  {ts(`notificationCenter.view.${view.id}`)}
                </span>
                {count > 0 ? (
                  <span
                    className={`${styles.sidebarBadge} ${
                      view.emphasizeBadge ? styles.sidebarBadgeStrong : ''
                    }`}
                  >
                    {count}
                  </span>
                ) : null}
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

export default function ReminderNotificationCenter() {
  const { ts } = useI18n()
  const items = useNotificationCenterStore((s) => s.items)
  const removeNotification = useNotificationCenterStore((s) => s.removeNotification)
  const removeNotifications = useNotificationCenterStore((s) => s.removeNotifications)
  const restoreNotifications = useNotificationCenterStore((s) => s.restoreNotifications)
  const removeGroup = useNotificationCenterStore((s) => s.removeGroup)
  const clearArchived = useNotificationCenterStore((s) => s.clearArchived)
  const activateNotification = useNotificationCenterStore((s) => s.activateNotification)
  const toggleStarred = useNotificationCenterStore((s) => s.toggleStarred)
  const mode = useCollaborationChatStore((s) => s.mode)
  const setMode = useCollaborationChatStore((s) => s.setMode)
  const chatThreads = useCollaborationChatStore((s) => s.threads)
  const openWorkThread = useCollaborationChatStore((s) => s.openWorkThread)
  const navigateFromAgentNotification = useWorkbenchStore((s) => s.navigateFromAgentNotification)
  const pushToast = useWorkbenchStore((s) => s.pushToast)
  const archiveNotification = useNotificationCenterStore((s) => s.archiveNotification)
  const markAllRead = useNotificationCenterStore((s) => s.markAllRead)
  const [selectedView, setSelectedView] = useState<MailboxViewId>(() =>
    useNotificationCenterStore
      .getState()
      .items.some((item) => item.silent && item.status === 'active')
      ? 'inbox'
      : DEFAULT_MAILBOX_VIEW,
  )
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [expandedFamily, setExpandedFamily] = useState<string | null>(null)
  const userSelectedView = useRef(false)
  const latestSilentUnreadId = items.find(
    (item) => item.silent && item.status === 'active',
  )?.id
  const previousSilentUnreadId = useRef(latestSilentUnreadId)

  useEffect(() => {
    if (latestSilentUnreadId && latestSilentUnreadId !== previousSilentUnreadId.current) {
      if (!userSelectedView.current) setSelectedView('inbox')
    }
    previousSilentUnreadId.current = latestSilentUnreadId
  }, [latestSilentUnreadId])

  const selectView = (view: MailboxViewId) => {
    userSelectedView.current = true
    setSelectedView(view)
    setSelectedId(null)
  }

  const selectItem = (id: string) => {
    setSelectedId(id)
    const item = useNotificationCenterStore.getState().items.find((entry) => entry.id === id)
    if (item?.silent && item.status === 'active') archiveNotification(id)
  }

  const listItems = useMemo(() => selectMailboxView(items, selectedView), [items, selectedView])
  const listEntries = useMemo(
    () => buildMailboxStacks(listItems, selectedView),
    [listItems, selectedView],
  )
  const dumpIds = useMemo(
    () => listLowValueDumpIds(items, selectedView),
    [items, selectedView],
  )

  const selectedItem = useMemo(() => {
    const visible = listItems.find((item) => item.id === selectedId)
    if (visible) return visible
    // Keep a silently delivered message open after selecting it marks it as read.
    return items.find((item) => item.id === selectedId && item.silent) ?? null
  }, [items, listItems, selectedId])

  useEffect(() => {
    setExpandedFamily(null)
  }, [selectedView, mode])

  useEffect(() => {
    if (!expandedFamily) return undefined
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (selectedId) {
        setSelectedId(null)
        return
      }
      setExpandedFamily(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [expandedFamily, selectedId])

  const unreadCount = listItems.filter((item) => item.status === 'active').length
  const chatUnread = countChatUnread(chatThreads)

  const onDiscuss = (item: AppNotification) => {
    openWorkThread({
      notificationId: item.id,
      title: item.title,
      body: item.body,
    })
  }

  const onOpen = (id: string) => {
    const item = activateNotification(id)
    if (!item) return
    const review = sessionReviewForNotification(item)
    if (review) {
      void openSessionReviewNotification(review)
      return
    }
    if (item.destination === 'none') return
    void navigateFromAgentNotification(item.destination, item.runIds[0], item.decisionId)
  }

  const onClearView = () => {
    if (selectedView === 'archived' || selectedView === 'all') {
      clearArchived()
      return
    }
    if (isTypeMailboxView(selectedView)) {
      removeGroup(selectedView, 'active')
      return
    }
    for (const item of listItems) {
      if (item.status === 'active') removeNotification(item.id)
    }
  }

  const onDumpLowValue = () => {
    if (dumpIds.length === 0) return
    const confirmed = window.confirm(
      ts('notificationCenter.dumpLowValueConfirm', { count: dumpIds.length }),
    )
    if (!confirmed) return
    const removed = removeNotifications(dumpIds)
    if (selectedId && dumpIds.includes(selectedId)) setSelectedId(null)
    setExpandedFamily(null)
    pushToast({
      type: 'success',
      message: ts('notificationCenter.dumpLowValueDone', { count: removed.length }),
      autoDismiss: 6000,
      skipNotificationCenter: true,
      action: {
        label: ts('notificationCenter.dumpLowValueUndo'),
        onClick: () => restoreNotifications(removed),
      },
    })
  }

  return (
    <div className={styles.page} aria-label={ts('notificationCenter.title')}>
      <div className={styles.pageToolbar}>
        <div className={styles.pageTitleBlock}>
          <h2 className={styles.pageTitle}>{ts('notificationCenter.title')}</h2>
        </div>
        <div className={styles.modeSwitch} role="tablist" aria-label={ts('notificationCenter.modeLabel')}>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'mailbox'}
            className={`${styles.modeBtn} ${mode === 'mailbox' ? styles.modeBtnOn : ''}`}
            onClick={() => setMode('mailbox')}
          >
            {ts('notificationCenter.mode.mailbox')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'chat'}
            className={`${styles.modeBtn} ${mode === 'chat' ? styles.modeBtnOn : ''}`}
            onClick={() => setMode('chat')}
          >
            {ts('notificationCenter.mode.chat')}
            {chatUnread > 0 ? <span className={styles.modeBadge}>{chatUnread}</span> : null}
          </button>
        </div>
        <div className={styles.pageToolbarSpacer} />
        {mode === 'chat' ? null : (
          <>
            <span className={styles.pageMeta}>
              {unreadCount > 0
                ? ts('notificationCenter.columnUnread', { count: unreadCount })
                : ts('notificationCenter.columnTotal', { count: listItems.length })}
            </span>
            {items.some((item) => item.status === 'active' && !item.ephemeral) ? (
              <button type="button" className={styles.pageClear} onClick={markAllRead}>
                {ts('notificationCenter.markAllRead')}
              </button>
            ) : null}
            <button
              type="button"
              className={styles.pageClear}
              onClick={onDumpLowValue}
              disabled={dumpIds.length === 0}
              title={ts('notificationCenter.dumpLowValueTitle')}
            >
              <Trash2 size={12} strokeWidth={1.75} aria-hidden />
              {ts('notificationCenter.dumpLowValue')}
            </button>
            {listItems.length > 0 ? (
              <button type="button" className={styles.pageClear} onClick={onClearView}>
                {selectedView === 'archived' || selectedView === 'all'
                  ? ts('notificationCenter.clearShelved')
                  : ts('notificationCenter.clearView')}
              </button>
            ) : null}
          </>
        )}
      </div>

      {mode === 'chat' ? (
        <CollaborationChatPanel />
      ) : (
      <div className={styles.mailbox}>
        <nav className={styles.sidebar} aria-label={ts('notificationCenter.sidebarLabel')}>
          <SidebarSection
            section="attention"
            selectedView={selectedView}
            items={items}
            onSelect={selectView}
          />
          <SidebarSection
            section="type"
            selectedView={selectedView}
            items={items}
            onSelect={selectView}
          />
          <SidebarSection
            section="lifecycle"
            selectedView={selectedView}
            items={items}
            onSelect={selectView}
          />
        </nav>

        <div className={styles.listPane}>
          <header className={styles.listHeader}>
            <h3 className={styles.listTitle}>{ts(`notificationCenter.view.${selectedView}`)}</h3>
            <span className={styles.listCount}>
              {ts('notificationCenter.viewCount', { count: listItems.length })}
            </span>
          </header>

          {listItems.length === 0 ? (
            <p className={styles.columnEmpty}>{ts('notificationCenter.columnEmpty')}</p>
          ) : (
            <div className={styles.mailList} role="listbox">
              {listEntries.map((entry) =>
                entry.type === 'stack' ? (
                  <MailStack
                    key={entry.family}
                    items={entry.items}
                    expanded={expandedFamily === entry.family}
                    selectedId={selectedId}
                    onToggle={() =>
                      setExpandedFamily((current) =>
                        current === entry.family ? null : entry.family,
                      )
                    }
                    onSelect={selectItem}
                    onOpen={onOpen}
                    onDelete={(id) => {
                      removeNotification(id)
                      if (selectedId === id) setSelectedId(null)
                    }}
                    onToggleStar={toggleStarred}
                    onDiscuss={onDiscuss}
                  />
                ) : (
                  <MailRow
                    key={entry.item.id}
                    item={entry.item}
                    selected={selectedId === entry.item.id}
                    onSelect={() => selectItem(entry.item.id)}
                    onOpen={() => onOpen(entry.item.id)}
                    onDelete={() => {
                      removeNotification(entry.item.id)
                      if (selectedId === entry.item.id) setSelectedId(null)
                    }}
                    onToggleStar={() => toggleStarred(entry.item.id)}
                    onDiscuss={() => onDiscuss(entry.item)}
                  />
                ),
              )}
            </div>
          )}
        </div>

        {selectedItem ? (
          <DetailPane
            item={selectedItem}
            onOpen={() => onOpen(selectedItem.id)}
            onDelete={() => {
              removeNotification(selectedItem.id)
              setSelectedId(null)
            }}
            onClose={() => setSelectedId(null)}
            onToggleStar={() => toggleStarred(selectedItem.id)}
            onDiscuss={() => onDiscuss(selectedItem)}
          />
        ) : null}
      </div>
      )}
    </div>
  )
}
