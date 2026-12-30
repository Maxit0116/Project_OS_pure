import { useMemo, useState } from 'react'
import Button from '../ui/Button'
import {
  itemsForSession,
  sessionsForDate,
  undatedBacklogItems,
  unscheduledForDate,
  reminderDocumentForDisplay,
  reminderOfferPreview,
  useReminderGraphStore,
} from '../../state/reminderGraphStore'
import ReminderTaskCard from './ReminderTaskCard'
import styles from './ReminderDayView.module.css'

interface Props {
  ts: (key: string, vars?: Record<string, string>) => string
}

export default function ReminderDayView({ ts }: Props) {
  const storedDocument = useReminderGraphStore((s) => s.document)
  const document = reminderDocumentForDisplay(storedDocument)
  const preview = reminderOfferPreview(storedDocument)
  const selectedDate = useReminderGraphStore((s) => s.selectedDate)
  const filter = useReminderGraphStore((s) => s.filter)
  const busy = useReminderGraphStore((s) => s.busy)
  const sessionDraftOpen = useReminderGraphStore((s) => s.sessionDraftOpen)
  const setSessionDraftOpen = useReminderGraphStore((s) => s.setSessionDraftOpen)
  const upsertSession = useReminderGraphStore((s) => s.upsertSession)
  const deleteSession = useReminderGraphStore((s) => s.deleteSession)
  const assignItemToSession = useReminderGraphStore((s) => s.assignItemToSession)

  const [title, setTitle] = useState('')
  const [startTime, setStartTime] = useState('09:00')
  const [endTime, setEndTime] = useState('12:00')

  const sessions = useMemo(
    () => sessionsForDate(document, selectedDate),
    [document, selectedDate],
  )
  const unscheduled = useMemo(
    () => unscheduledForDate(document, selectedDate, filter),
    [document, selectedDate, filter],
  )
  const backlog = useMemo(
    () => undatedBacklogItems(document, filter),
    [document, filter],
  )
  const assignable = useMemo(
    () => [...unscheduled, ...backlog],
    [unscheduled, backlog],
  )

  const dayLabel = useMemo(() => {
    const [y, m, d] = selectedDate.split('-').map(Number)
    const date = new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1)
    return date.toLocaleDateString(undefined, {
      weekday: 'short',
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    })
  }, [selectedDate])

  const onCreateSession = () => {
    void upsertSession({
      date: selectedDate,
      startTime,
      endTime,
      title: title.trim() || undefined,
    }).then(() => {
      setTitle('')
      setStartTime('09:00')
      setEndTime('12:00')
    })
  }

  const isEmpty = sessions.length === 0 && unscheduled.length === 0 && backlog.length === 0

  return (
    <div className={styles.dayView}>
      <div className={styles.dayHeader}>
        <div>
          <h3 className={styles.dayTitle}>{dayLabel}</h3>
        </div>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={() => setSessionDraftOpen(!sessionDraftOpen)}
        >
          {sessionDraftOpen
            ? ts('chat.reminderGraph.cancelSession')
            : ts('chat.reminderGraph.addSession')}
        </Button>
      </div>

      {sessionDraftOpen ? (
        <div className={styles.sessionForm}>
          <label className={`${styles.fieldLabel} ${styles.sessionFormFull}`}>
            {ts('chat.reminderGraph.sessionTitle')}
            <input
              className={styles.fieldInput}
              value={title}
              placeholder={ts('chat.reminderGraph.sessionTitlePlaceholder')}
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>
          <label className={styles.fieldLabel}>
            {ts('chat.reminderGraph.sessionStart')}
            <input
              className={styles.fieldInput}
              type="time"
              value={startTime}
              onChange={(event) => setStartTime(event.target.value)}
            />
          </label>
          <label className={styles.fieldLabel}>
            {ts('chat.reminderGraph.sessionEnd')}
            <input
              className={styles.fieldInput}
              type="time"
              value={endTime}
              onChange={(event) => setEndTime(event.target.value)}
            />
          </label>
          <div className={styles.formActions}>
            <Button
              type="button"
              size="sm"
              variant="primary"
              disabled={busy || startTime >= endTime}
              onClick={onCreateSession}
            >
              {ts('chat.reminderGraph.saveSession')}
            </Button>
          </div>
        </div>
      ) : null}

      {isEmpty ? (
        <div className={styles.emptyDay}>{ts('chat.reminderGraph.emptyDay')}</div>
      ) : null}

      {sessions.map((session) => {
        const items = itemsForSession(document, session.id, filter)
        return (
          <section
            key={session.id}
            className={`${styles.session} ${
              preview.addedSessionIds.has(session.id) ? styles.sessionPreviewAdded : ''
            } ${preview.changedSessionIds.has(session.id) ? styles.sessionPreviewChanged : ''}`}
          >
            <div className={styles.sessionHeader}>
              <div className={styles.sessionTitleBlock}>
                <h4 className={styles.sessionTitle}>
                  {session.title?.trim() || ts('chat.reminderGraph.sessionUntitled')}
                </h4>
                <p className={styles.sessionTime}>
                  {session.startTime} – {session.endTime}
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => void deleteSession(session.id)}
              >
                {ts('chat.reminderGraph.deleteSession')}
              </Button>
            </div>
            <div className={styles.sessionBody}>
              {items.length === 0 ? (
                <p className={styles.sessionEmpty}>{ts('chat.reminderGraph.sessionEmpty')}</p>
              ) : (
                items.map((item) => (
                  <ReminderTaskCard
                    key={item.id}
                    item={item}
                    ts={ts}
                    preview={
                      preview.addedItemIds.has(item.id)
                        ? 'added'
                        : preview.changedItemIds.has(item.id)
                          ? 'changed'
                          : undefined
                    }
                    onAssignAway={() =>
                      void assignItemToSession(item.id, null, selectedDate)
                    }
                  />
                ))
              )}
              {assignable.length > 0 ? (
                <label className={styles.fieldLabel}>
                  {ts('chat.reminderGraph.assignToSession')}
                  <select
                    className={styles.fieldInput}
                    defaultValue=""
                    disabled={busy}
                    onChange={(event) => {
                      const itemId = event.target.value
                      if (!itemId) return
                      void assignItemToSession(itemId, session.id)
                      event.target.value = ''
                    }}
                  >
                    <option value="">{ts('chat.reminderGraph.assignPick')}</option>
                    {assignable.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.title}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
            </div>
          </section>
        )
      })}

      {unscheduled.length > 0 ? (
        <section>
          <p className={styles.sectionLabel}>{ts('chat.reminderGraph.unscheduled')}</p>
          <div className={styles.sessionBody}>
            {unscheduled.map((item) => (
              <ReminderTaskCard
                key={item.id}
                item={item}
                ts={ts}
                preview={
                  preview.addedItemIds.has(item.id)
                    ? 'added'
                    : preview.changedItemIds.has(item.id)
                      ? 'changed'
                      : undefined
                }
              />
            ))}
          </div>
        </section>
      ) : null}

      {backlog.length > 0 ? (
        <section>
          <p className={styles.sectionLabel}>{ts('chat.reminderGraph.backlog')}</p>
          <div className={styles.sessionBody}>
            {backlog.map((item) => (
              <ReminderTaskCard
                key={item.id}
                item={item}
                ts={ts}
                preview={
                  preview.addedItemIds.has(item.id)
                    ? 'added'
                    : preview.changedItemIds.has(item.id)
                      ? 'changed'
                      : undefined
                }
              />
            ))}
          </div>
        </section>
      ) : null}
    </div>
  )
}
