import { ReminderGraphIcon } from '../ui/customIcons'
import { useEffect } from 'react'
import { Bell, KanbanSquare, RefreshCw, X } from 'lucide-react'
import { sessionGraphShieldCssInsets } from '@contracts/index'
import { useI18n } from '../../i18n'
import { useBottomDockStore } from '../../state/bottomDockStore'
import { useChatSessionStore } from '../../state/chatSessionStore'
import {
  selectActiveNotifications,
  useNotificationCenterStore,
} from '../../state/notificationCenterStore'
import {
  localDateKey,
  useReminderGraphStore,
  type ReminderFilter,
} from '../../state/reminderGraphStore'
import {
  selectPendingProposals,
  useTeamBoardStore,
} from '../../state/teamBoardStore'
import { useWorkbenchStore } from '../../state/workbenchStore'
import { isMainPromptComposerOpen } from '../MainPrompt/mainPromptContext'
import { GraphOverlayFrame } from '../GraphOverlay/GraphOverlayFrame'
import GraphOverlayHeaderTitle from '../GraphOverlay/GraphOverlayHeaderTitle'
import headerStyles from '../GraphOverlay/graphOverlayHeader.module.css'
import Button from '../ui/Button'
import MemoIdeaDragLayer from './MemoIdeaDragLayer'
import ReminderCalendarSidebar from './ReminderCalendarSidebar'
import ReminderDayView from './ReminderDayView'
import ReminderGoalComposer from './ReminderGoalComposer'
import ReminderItemDetail from './ReminderItemDetail'
import ReminderNotificationCenter from './ReminderNotificationCenter'
import ReminderTeamBoard from './ReminderTeamBoard'
import ReminderGraphSampleToolbar from './sample/ReminderGraphSampleToolbar'
import { useReminderGraphSampleStore } from './sample/reminderGraphSampleStore'
import {
  applyReminderGraphSampleSession,
  restoreReminderGraphSampleSession,
} from './sample/reminderGraphSampleSession'
import styles from './ReminderGraphOverlay.module.css'

const FILTERS: ReminderFilter[] = [
  'all',
  'milestones',
  'reminders',
  'overdue',
  'conflicts',
  'inbox',
]

export default function ReminderGraphOverlay() {
  const open = useChatSessionStore((s) => s.reminderGraphOpen)
  const setReminderGraphOpen = useChatSessionStore((s) => s.setReminderGraphOpen)
  const leftPanelOpen = useWorkbenchStore((s) => s.leftPanelOpen)
  const rightPanelOpen = useWorkbenchStore((s) => s.rightPanelOpen)
  const panelResizing = useWorkbenchStore((s) => s.panelResizing)
  const project = useWorkbenchStore((s) => s.project)
  const terminalOpen = useBottomDockStore((s) => s.open)
  const { ts } = useI18n()

  const document = useReminderGraphStore((s) => s.document)
  const filter = useReminderGraphStore((s) => s.filter)
  const page = useReminderGraphStore((s) => s.page)
  const detailItemId = useReminderGraphStore((s) => s.detailItemId)
  const busy = useReminderGraphStore((s) => s.busy)
  const syncing = useReminderGraphStore((s) => s.syncing)
  const error = useReminderGraphStore((s) => s.error)
  const confirmOpen = useReminderGraphStore((s) => s.confirmOpen)
  const dragPreview = useReminderGraphStore((s) => s.dragPreview)
  const loadForWorkspace = useReminderGraphStore((s) => s.loadForWorkspace)
  const scanDueReminders = useReminderGraphStore((s) => s.scanDueReminders)
  const syncNow = useReminderGraphStore((s) => s.syncNow)
  const clear = useReminderGraphStore((s) => s.clear)
  const setFilter = useReminderGraphStore((s) => s.setFilter)
  const setPage = useReminderGraphStore((s) => s.setPage)
  const cancelReorderConfirm = useReminderGraphStore((s) => s.cancelReorderConfirm)
  const confirmReorder = useReminderGraphStore((s) => s.confirmReorder)
  const notificationItems = useNotificationCenterStore((s) => s.items)
  const unreadNotifications = selectActiveNotifications(notificationItems).length
  const teamBoardDoc = useTeamBoardStore((s) => s.document)
  const loadTeamBoard = useTeamBoardStore((s) => s.loadForWorkspace)
  const clearTeamBoard = useTeamBoardStore((s) => s.clear)
  const pendingBoardCount = selectPendingProposals(teamBoardDoc).length
  const sampleEnabled = useReminderGraphSampleStore((s) => s.enabled)
  const sampleSeedEpoch = useReminderGraphSampleStore((s) => s.seedEpoch)

  useEffect(() => {
    if (!open) {
      restoreReminderGraphSampleSession()
      return
    }
    if (sampleEnabled) {
      const snapshot = useReminderGraphSampleStore.getState().snapshot
      const focusDate =
        snapshot.document.sessions?.[0]?.date ??
        snapshot.document.items.find((item) => item.scheduledDate)?.scheduledDate?.slice(0, 10) ??
        localDateKey()
      useReminderGraphStore.setState({
        document: snapshot.document,
        selectedDate: focusDate,
        calendarMonth: focusDate.slice(0, 7),
        busy: false,
        syncing: false,
        error: null,
        detailItemId: null,
        detailExcerpt: null,
        page: snapshot.focusPage,
      })
      useTeamBoardStore.setState({
        document: snapshot.board,
        busy: false,
        error: null,
      })
      applyReminderGraphSampleSession(snapshot)
      void scanDueReminders()
      return
    }
    restoreReminderGraphSampleSession()
    if (!project) return
    void loadForWorkspace().then(() => {
      void scanDueReminders()
    })
    void loadTeamBoard()
  }, [open, project, loadForWorkspace, loadTeamBoard, scanDueReminders, sampleEnabled, sampleSeedEpoch])

  useEffect(() => {
    if (sampleEnabled) return
    clear()
    clearTeamBoard()
  }, [project?.projectId, clear, clearTeamBoard, sampleEnabled])

  useEffect(() => {
    if (!open) return undefined
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (isMainPromptComposerOpen()) return
        if (useReminderGraphStore.getState().detailItemId) {
          useReminderGraphStore.getState().closeDetail()
          return
        }
        setReminderGraphOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, setReminderGraphOpen])

  if (!open) return null

  const shield = sessionGraphShieldCssInsets({
    leftOpen: leftPanelOpen,
    rightOpen: rightPanelOpen,
    terminalOpen,
  })

  const statusLabelText = syncing
    ? ts('chat.reminderGraph.statusSyncing')
    : busy
      ? ts('chat.reminderGraph.statusBusy')
      : document?.lastSyncedAt
        ? ts('chat.reminderGraph.statusReady')
        : ts('chat.reminderGraph.statusIdle')

  const filterToneClass = (entry: ReminderFilter): string => {
    if (entry === 'overdue') return styles.filterChipOverdue
    if (entry === 'conflicts') return styles.filterChipConflicts
    if (entry === 'inbox') return styles.filterChipInbox
    return ''
  }

  return (
    <GraphOverlayFrame
      shield={shield}
      resizing={panelResizing}
      label={ts('chat.reminderGraph.title')}
    >
      <div className={styles.root} data-reminder-graph-overlay="" data-prompt-surface="reminder">
        <div className={headerStyles.chrome} data-graph-overlay-chrome="">
          <div className={headerStyles.leading}>
            <div className={styles.pageTabs} role="tablist" aria-label={ts('chat.reminderGraph.pages')}>
              <button
                type="button"
                role="tab"
                aria-selected={page === 'timeline'}
                className={`${styles.pageTab} ${page === 'timeline' ? styles.pageTabActive : ''}`}
                onClick={() => setPage('timeline')}
              >
                {ts('chat.reminderGraph.page.timeline')}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={page === 'notifications'}
                className={`${styles.pageTab} ${page === 'notifications' ? styles.pageTabActive : ''}`}
                onClick={() => setPage('notifications')}
              >
                <Bell size={12} strokeWidth={1.75} aria-hidden />
                {ts('chat.reminderGraph.page.notifications')}
                {unreadNotifications > 0 ? (
                  <span className={styles.pageTabBadge}>{unreadNotifications}</span>
                ) : null}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={page === 'board'}
                className={`${styles.pageTab} ${page === 'board' ? styles.pageTabActive : ''}`}
                onClick={() => setPage('board')}
              >
                <KanbanSquare size={12} strokeWidth={1.75} aria-hidden />
                {ts('chat.reminderGraph.page.board')}
                {pendingBoardCount > 0 ? (
                  <span className={styles.pageTabBadge}>{pendingBoardCount}</span>
                ) : null}
              </button>
            </div>
          </div>
          <GraphOverlayHeaderTitle label={ts('chat.reminderGraph.title')}>
            <ReminderGraphIcon size={16} aria-hidden />
            <h2 className={styles.title}>{ts('chat.reminderGraph.title')}</h2>
            {page === 'timeline' ? (
              <span className={styles.statusChip}>{statusLabelText}</span>
            ) : null}
          </GraphOverlayHeaderTitle>
          <div className={headerStyles.trailing}>
            {import.meta.env.DEV ? <ReminderGraphSampleToolbar /> : null}
            {page === 'timeline' ? (
              <button
                type="button"
                className={styles.syncButton}
                aria-label={ts('chat.reminderGraph.sync')}
                title={ts('chat.reminderGraph.sync')}
                disabled={syncing || busy}
                onClick={() => void syncNow()}
              >
                <RefreshCw size={16} aria-hidden />
              </button>
            ) : null}
            <button
              type="button"
              className={styles.closeButton}
              aria-label={ts('chat.reminderGraph.close')}
              title={ts('chat.reminderGraph.close')}
              onClick={() => setReminderGraphOpen(false)}
            >
              <X size={16} aria-hidden />
            </button>
          </div>
        </div>

        {page === 'timeline' ? (
          <>
            <div className={styles.filters} role="group" aria-label={ts('chat.reminderGraph.filters')}>
              {FILTERS.map((entry) => (
                <button
                  key={entry}
                  type="button"
                  className={`${styles.filterChip} ${filterToneClass(entry)} ${
                    filter === entry ? styles.filterChipActive : ''
                  }`}
                  aria-pressed={filter === entry}
                  onClick={() => setFilter(entry)}
                >
                  {ts(`chat.reminderGraph.filter.${entry}`)}
                </button>
              ))}
            </div>

            <div className={styles.body}>
              <ReminderCalendarSidebar />
              <div className={styles.main}>
                <div className={styles.timeline}>
                  {error ? <div className={styles.error}>{error}</div> : null}
                  {!document && busy ? (
                    <div className={styles.loading}>{ts('chat.reminderGraph.loading')}</div>
                  ) : detailItemId ? (
                    <ReminderItemDetail ts={ts} />
                  ) : (
                    <ReminderDayView ts={ts} />
                  )}
                </div>
                {!detailItemId ? <ReminderGoalComposer /> : null}
              </div>
            </div>
          </>
        ) : page === 'board' ? (
          <div className={styles.body}>
            <ReminderTeamBoard />
          </div>
        ) : (
          <div className={styles.body}>
            <ReminderNotificationCenter />
          </div>
        )}

        {confirmOpen && dragPreview ? (
          <div className={styles.modalShield} role="presentation">
            <div
              className={styles.modal}
              role="dialog"
              aria-modal="true"
              aria-labelledby="reminder-reorder-title"
            >
              <h3 id="reminder-reorder-title" className={styles.modalTitle}>
                {ts('chat.reminderGraph.confirmTitle')}
              </h3>
              <p className={styles.modalBody}>
                {ts('chat.reminderGraph.confirmBody', {
                  phase: String(dragPreview.phaseIndex),
                  order: String(dragPreview.manualOrder),
                })}
              </p>
              <div className={styles.modalActions}>
                <Button type="button" size="sm" variant="secondary" onClick={cancelReorderConfirm}>
                  {ts('chat.reminderGraph.confirmCancel')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="primary"
                  disabled={busy}
                  onClick={() => void confirmReorder()}
                >
                  {ts('chat.reminderGraph.confirmApply')}
                </Button>
              </div>
            </div>
          </div>
        ) : null}
        <MemoIdeaDragLayer />
      </div>
    </GraphOverlayFrame>
  )
}
