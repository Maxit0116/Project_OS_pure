import { useCallback, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, MessageSquareText } from 'lucide-react'
import type { ReminderMemo, ReminderMemoStatus } from '@contracts/index'
import { useI18n } from '../../i18n'
import {
  datesWithReminderLoad,
  localDateKey,
  shiftMonth,
  reminderDocumentForDisplay,
  useReminderGraphStore,
} from '../../state/reminderGraphStore'
import { memoHasThread, openMemoInDeepTalk } from '../../state/reminderMemoIdea'
import { useMemoIdeaDragStore } from '../../state/memoIdeaDragStore'
import { useWorkbenchStore } from '../../state/workbenchStore'
import Checkbox from '../ui/Checkbox'
import { useMemoIdeaDrag } from './useMemoIdeaDrag'
import styles from './ReminderSidebar.module.css'

/** Statuses worth a badge — `raw` / absent is the plain, untouched state. */
const STATUS_BADGE: Partial<Record<ReminderMemoStatus, string>> = {
  exploring: styles.memoStatusExploring,
  specced: styles.memoStatusSpecced,
  building: styles.memoStatusBuilding,
  shipped: styles.memoStatusShipped,
}

interface MemoRowProps {
  memo: ReminderMemo
  busy: boolean
  onToggleDone: (done: boolean) => void
  onPromote: () => void
  onDelete: () => void
  onExplore: (memoId: string) => void
}

/** Read live during a drag: DeepTalk handles one turn at a time. */
const isDeepTalkBusy = () => useWorkbenchStore.getState().firstPrinciplesBusy

function MemoRow({ memo, busy, onToggleDone, onPromote, onDelete, onExplore }: MemoRowProps) {
  const { ts } = useI18n()
  const hasThread = memoHasThread(memo)
  // A finished idea can't start a new discussion, but one that has a thread can be revisited.
  const canExplore = !busy && (!memo.done || hasThread)
  const { onPointerDown } = useMemoIdeaDrag({
    memoId: memo.id,
    text: memo.text,
    disabled: !canExplore,
    isBlocked: isDeepTalkBusy,
    onDrop: onExplore,
  })
  const carried = useMemoIdeaDragStore((st) => st.memoId === memo.id)
  const arming = useMemoIdeaDragStore((st) => st.armingMemoId === memo.id)
  const status = memo.status ?? 'raw'
  const badgeClass = STATUS_BADGE[status]

  return (
    <li
      className={`${styles.memoItem} ${memo.done ? styles.memoItemDone : ''} ${
        canExplore ? styles.memoItemDraggable : ''
      } ${arming ? styles.memoItemArming : ''} ${carried ? styles.memoItemCarried : ''}`}
      onPointerDown={onPointerDown}
    >
      <Checkbox
        className={styles.memoCheck}
        checked={memo.done}
        disabled={busy}
        aria-label={ts('chat.reminderGraph.memoToggleDone')}
        onCheckedChange={onToggleDone}
      />
      <div className={styles.memoBody}>
        <p className={styles.memoText}>{memo.text}</p>
        {badgeClass ? (
          <span className={`${styles.memoStatus} ${badgeClass}`}>
            {ts(`chat.reminderGraph.memoIdea.status.${status}`)}
          </span>
        ) : null}
      </div>
      <div className={styles.memoActions}>
        <button
          type="button"
          className={`${styles.memoAction} ${styles.memoActionIdea}`}
          disabled={!canExplore}
          title={ts('chat.reminderGraph.memoIdea.exploreTitle')}
          onClick={() => onExplore(memo.id)}
        >
          <MessageSquareText size={12} aria-hidden />
          {hasThread
            ? ts('chat.reminderGraph.memoIdea.resume')
            : ts('chat.reminderGraph.memoIdea.explore')}
        </button>
        <button
          type="button"
          className={styles.memoAction}
          disabled={busy || memo.done}
          onClick={onPromote}
        >
          {ts('chat.reminderGraph.memoPromote')}
        </button>
        <button type="button" className={styles.memoAction} disabled={busy} onClick={onDelete}>
          {ts('chat.reminderGraph.memoDelete')}
        </button>
      </div>
    </li>
  )
}

const WEEKDAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const

function daysInMonthGrid(monthKey: string): Array<{ dateKey: string; inMonth: boolean }> {
  const [y, m] = monthKey.split('-').map(Number)
  const year = y ?? 1970
  const monthIndex = (m ?? 1) - 1
  const first = new Date(year, monthIndex, 1)
  const startPad = first.getDay()
  const totalDays = new Date(year, monthIndex + 1, 0).getDate()
  const cells: Array<{ dateKey: string; inMonth: boolean }> = []

  for (let i = 0; i < startPad; i += 1) {
    const d = new Date(year, monthIndex, 1 - (startPad - i))
    cells.push({ dateKey: localDateKey(d), inMonth: false })
  }
  for (let day = 1; day <= totalDays; day += 1) {
    cells.push({
      dateKey: localDateKey(new Date(year, monthIndex, day)),
      inMonth: true,
    })
  }
  while (cells.length % 7 !== 0) {
    const last = cells[cells.length - 1]!
    const next = new Date(last.dateKey)
    next.setDate(next.getDate() + 1)
    cells.push({ dateKey: localDateKey(next), inMonth: false })
  }
  return cells
}

export default function ReminderCalendarSidebar() {
  const { ts } = useI18n()
  const storedDocument = useReminderGraphStore((s) => s.document)
  const document = reminderDocumentForDisplay(storedDocument)
  const selectedDate = useReminderGraphStore((s) => s.selectedDate)
  const calendarMonth = useReminderGraphStore((s) => s.calendarMonth)
  const busy = useReminderGraphStore((s) => s.busy)
  const setSelectedDate = useReminderGraphStore((s) => s.setSelectedDate)
  const setCalendarMonth = useReminderGraphStore((s) => s.setCalendarMonth)
  const upsertMemo = useReminderGraphStore((s) => s.upsertMemo)
  const deleteMemo = useReminderGraphStore((s) => s.deleteMemo)
  const promoteMemo = useReminderGraphStore((s) => s.promoteMemo)

  const [draft, setDraft] = useState('')
  const today = localDateKey()
  const loadDates = useMemo(() => datesWithReminderLoad(document), [document])
  const cells = useMemo(() => daysInMonthGrid(calendarMonth), [calendarMonth])
  const memos = document?.memos ?? []

  const monthLabel = useMemo(() => {
    const [y, m] = calendarMonth.split('-').map(Number)
    const date = new Date(y ?? 1970, (m ?? 1) - 1, 1)
    return date.toLocaleDateString(undefined, { year: 'numeric', month: 'long' })
  }, [calendarMonth])

  const onAddMemo = () => {
    const text = draft.trim()
    if (!text || busy) return
    void upsertMemo({ text }).then(() => setDraft(''))
  }

  const handleExplore = useCallback((memoId: string) => {
    void openMemoInDeepTalk(memoId)
  }, [])

  return (
    <aside className={styles.sidebar} aria-label={ts('chat.reminderGraph.sidebar')}>
      <div className={styles.calendar}>
        <div className={styles.calendarHeader}>
          <button
            type="button"
            className={styles.navButton}
            aria-label={ts('chat.reminderGraph.calendarPrev')}
            onClick={() => setCalendarMonth(shiftMonth(calendarMonth, -1))}
          >
            <ChevronLeft size={14} aria-hidden />
          </button>
          <p className={styles.monthLabel}>{monthLabel}</p>
          <button
            type="button"
            className={styles.navButton}
            aria-label={ts('chat.reminderGraph.calendarNext')}
            onClick={() => setCalendarMonth(shiftMonth(calendarMonth, 1))}
          >
            <ChevronRight size={14} aria-hidden />
          </button>
        </div>
        <div className={styles.weekdays} aria-hidden>
          {WEEKDAY_KEYS.map((key) => (
            <span key={key} className={styles.weekday}>
              {ts(`chat.reminderGraph.weekday.${key}`)}
            </span>
          ))}
        </div>
        <div className={styles.days} role="grid" aria-label={ts('chat.reminderGraph.calendar')}>
          {cells.map((cell) => {
            const selected = cell.dateKey === selectedDate
            const isToday = cell.dateKey === today
            const hasLoad = loadDates.has(cell.dateKey)
            return (
              <button
                key={cell.dateKey}
                type="button"
                role="gridcell"
                aria-selected={selected}
                className={`${styles.day} ${cell.inMonth ? '' : styles.dayOutside} ${
                  isToday ? styles.dayToday : ''
                } ${selected ? styles.daySelected : ''}`}
                onClick={() => setSelectedDate(cell.dateKey)}
              >
                {Number(cell.dateKey.slice(-2))}
                {hasLoad ? <span className={styles.dayDot} /> : null}
              </button>
            )
          })}
        </div>
      </div>

      <div className={styles.memo}>
        <div className={styles.memoHeader}>
          <h3 className={styles.memoTitle}>{ts('chat.reminderGraph.memoTitle')}</h3>
        </div>
        {memos.length > 0 ? (
          <p className={styles.memoHint}>{ts('chat.reminderGraph.memoIdea.dragHint')}</p>
        ) : null}
        <div className={styles.memoForm}>
          <input
            className={styles.memoInput}
            value={draft}
            placeholder={ts('chat.reminderGraph.memoPlaceholder')}
            aria-label={ts('chat.reminderGraph.memoPlaceholder')}
            disabled={busy}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                onAddMemo()
              }
            }}
          />
          <button
            type="button"
            className={styles.memoAdd}
            disabled={busy || !draft.trim()}
            onClick={onAddMemo}
          >
            {ts('chat.reminderGraph.memoAdd')}
          </button>
        </div>
        {memos.length === 0 ? (
          <p className={styles.memoEmpty}>{ts('chat.reminderGraph.memoEmpty')}</p>
        ) : (
          <ul className={styles.memoList}>
            {memos.map((memo) => (
              <MemoRow
                key={memo.id}
                memo={memo}
                busy={busy}
                onToggleDone={(done) =>
                  void upsertMemo({ id: memo.id, text: memo.text, done })
                }
                onPromote={() => void promoteMemo(memo.id)}
                onDelete={() => void deleteMemo(memo.id)}
                onExplore={handleExplore}
              />
            ))}
          </ul>
        )}
      </div>
    </aside>
  )
}
