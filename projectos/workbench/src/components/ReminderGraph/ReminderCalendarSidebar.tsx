import { useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useI18n } from '../../i18n'
import {
  datesWithReminderLoad,
  localDateKey,
  shiftMonth,
  useReminderGraphStore,
} from '../../state/reminderGraphStore'
import styles from './ReminderSidebar.module.css'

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
  const document = useReminderGraphStore((s) => s.document)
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
        <p className={styles.memoHint}>{ts('chat.reminderGraph.memoHint')}</p>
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
              <li
                key={memo.id}
                className={`${styles.memoItem} ${memo.done ? styles.memoItemDone : ''}`}
              >
                <input
                  type="checkbox"
                  className={styles.memoCheck}
                  checked={memo.done}
                  disabled={busy}
                  aria-label={ts('chat.reminderGraph.memoToggleDone')}
                  onChange={() =>
                    void upsertMemo({ id: memo.id, text: memo.text, done: !memo.done })
                  }
                />
                <p className={styles.memoText}>{memo.text}</p>
                <div className={styles.memoActions}>
                  <button
                    type="button"
                    className={styles.memoAction}
                    disabled={busy || memo.done}
                    onClick={() => void promoteMemo(memo.id)}
                  >
                    {ts('chat.reminderGraph.memoPromote')}
                  </button>
                  <button
                    type="button"
                    className={styles.memoAction}
                    disabled={busy}
                    onClick={() => void deleteMemo(memo.id)}
                  >
                    {ts('chat.reminderGraph.memoDelete')}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </aside>
  )
}
