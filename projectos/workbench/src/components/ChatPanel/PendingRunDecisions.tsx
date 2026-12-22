import { useEffect, useRef, useState } from 'react'
import type { RunDecision } from '@contracts/index'
import { useI18n } from '../../i18n'
import TextInput from '../ui/TextInput'
import styles from './PendingRunDecisions.module.css'

interface Props {
  decisions: RunDecision[]
  resolvingIds: string[]
  focusedDecisionId?: string | null
  /** Restored pending decision ids from restart recovery; drives the banner. */
  restoredPendingDecisionIds?: string[]
  onFocusRestored?: () => void
  onResolve: (
    decision: RunDecision,
    optionId: string,
    text?: string,
    status?: 'resolved' | 'declined',
  ) => void
}

function isOpenStatus(status: RunDecision['status']): boolean {
  return status === 'pending' || status === 'submitting'
}

function isAnsweredStatus(status: RunDecision['status']): boolean {
  return status === 'resolved' || status === 'declined'
}

function isExpiredStatus(status: RunDecision['status']): boolean {
  return status === 'expired' || status === 'superseded'
}

export default function PendingRunDecisions({
  decisions,
  resolvingIds,
  focusedDecisionId,
  restoredPendingDecisionIds = [],
  onFocusRestored,
  onResolve,
}: Props) {
  const { ts } = useI18n()
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [historyOpen, setHistoryOpen] = useState(false)
  const [expiredOpen, setExpiredOpen] = useState(false)
  const cardRef = useRef<HTMLElement>(null)
  const focusedAnswer = decisions.some((decision) =>
    decision.id === focusedDecisionId && !isOpenStatus(decision.status))
  const focusedExpired = decisions.some((decision) =>
    decision.id === focusedDecisionId && isExpiredStatus(decision.status))

  useEffect(() => {
    if (!focusedDecisionId) return
    const focusedItem = Array.from(cardRef.current?.querySelectorAll<HTMLElement>('[data-decision-id]') ?? [])
      .find((item) => item.dataset.decisionId === focusedDecisionId)
    focusedItem?.scrollIntoView?.({ block: 'center' })
  }, [focusedDecisionId, decisions])

  useEffect(() => {
    if (focusedAnswer) setHistoryOpen(true)
  }, [focusedAnswer])

  useEffect(() => {
    if (focusedExpired) setExpiredOpen(true)
  }, [focusedExpired])

  if (decisions.length === 0) return null

  const pending = decisions.filter((decision) => decision.status === 'pending')
  const submitting = decisions.filter((decision) =>
    !isAnsweredStatus(decision.status) &&
    !isExpiredStatus(decision.status) &&
    (decision.status === 'submitting' || resolvingIds.includes(decision.id)))
  // Avoid double-listing: a pending card currently resolving is shown under submitting.
  const pendingVisible = pending.filter((decision) => !resolvingIds.includes(decision.id))
  const answered = decisions.filter((decision) => isAnsweredStatus(decision.status))
  const expired = decisions.filter((decision) => isExpiredStatus(decision.status))
  const restoredOpenCount = restoredPendingDecisionIds.filter((id) => {
    const match = decisions.find((item) => item.id === id)
    return match ? isOpenStatus(match.status) : false
  }).length
  const openCount = pendingVisible.length + submitting.length

  return (
    <section
      ref={cardRef}
      className={styles.card}
      aria-label={`${ts('decisions.title')} ${decisions[0]?.rootRunId ?? ''}`.trim()}
    >
      {restoredOpenCount > 0 ? (
        <button
          type="button"
          className={styles.restoredBanner}
          data-restored-pending-banner=""
          onClick={() => onFocusRestored?.()}
        >
          {ts('decisions.restoredBanner', { count: restoredOpenCount })}
        </button>
      ) : null}
      <header className={styles.header}>
        <span>{ts('decisions.title')}</span>
        <span className={styles.rootRun}>{ts('decisions.forRun', { id: decisions[0]?.rootRunId ?? '' })}</span>
        <span className={styles.count}>{openCount}</span>
      </header>
      {pendingVisible.map((decision) => (
        <DecisionCard
          key={decision.id}
          decision={decision}
          lifecycle="pending"
          note={notes[decision.id] ?? ''}
          focused={focusedDecisionId === decision.id}
          onNoteChange={(value) => setNotes((current) => ({
            ...current,
            [decision.id]: value,
          }))}
          onResolve={onResolve}
          ts={ts}
        />
      ))}
      {submitting.map((decision) => (
        <DecisionCard
          key={`submitting:${decision.id}`}
          decision={decision}
          lifecycle="submitting"
          note={notes[decision.id] ?? ''}
          focused={focusedDecisionId === decision.id}
          onNoteChange={(value) => setNotes((current) => ({
            ...current,
            [decision.id]: value,
          }))}
          onResolve={onResolve}
          ts={ts}
        />
      ))}
      {answered.length > 0 ? (
        <details
          className={styles.history}
          open={historyOpen}
          onToggle={(event) => setHistoryOpen(event.currentTarget.open)}
        >
          <summary>{ts('decisions.history', { count: answered.length })}</summary>
          {answered.map((decision) => (
            <div
              key={decision.id}
              className={styles.historyItem}
              data-decision-id={decision.id}
              data-decision-status={decision.status}
              data-focused={focusedDecisionId === decision.id}
            >
              <span>{decision.question}</span>
              <strong>{decision.answer?.text || decision.answer?.optionId || decision.status}</strong>
            </div>
          ))}
        </details>
      ) : null}
      {expired.length > 0 ? (
        <details
          className={styles.expired}
          open={expiredOpen}
          onToggle={(event) => setExpiredOpen(event.currentTarget.open)}
        >
          <summary>{ts('decisions.expiredHistory', { count: expired.length })}</summary>
          {expired.map((decision) => (
            <DecisionCard
              key={decision.id}
              decision={decision}
              lifecycle="expired"
              note={notes[decision.id] ?? ''}
              focused={focusedDecisionId === decision.id}
              onNoteChange={() => undefined}
              onResolve={onResolve}
              ts={ts}
            />
          ))}
        </details>
      ) : null}
    </section>
  )
}

function DecisionCard({
  decision,
  lifecycle,
  note,
  focused,
  onNoteChange,
  onResolve,
  ts,
}: {
  decision: RunDecision
  lifecycle: 'pending' | 'submitting' | 'expired'
  note: string
  focused: boolean
  onNoteChange: (value: string) => void
  onResolve: Props['onResolve']
  ts: (path: string, vars?: Record<string, string | number>) => string
}) {
  const disabled = lifecycle !== 'pending'
  const submitting = lifecycle === 'submitting'
  const expired = lifecycle === 'expired'

  return (
    <article
      className={`${styles.decision} ${expired ? styles.decisionExpired : ''}`.trim()}
      data-decision-id={decision.id}
      data-decision-status={expired ? decision.status : lifecycle}
      data-pending-confirm={lifecycle === 'pending' ? `decision:${decision.id}` : undefined}
      data-focused={focused}
      aria-busy={submitting || undefined}
    >
      <div className={styles.decisionMeta}>
        <span className={styles.kind}>{ts(`decisions.kind.${decision.kind}`)}</span>
        {submitting ? (
          <span className={styles.submittingBadge} data-submitting-badge="">
            {ts('decisions.submitting')}
          </span>
        ) : null}
        {expired ? (
          <span className={styles.expiredBadge} data-expired-badge="">
            {ts('decisions.expired')}
          </span>
        ) : null}
      </div>
      <p>{decision.question}</p>
      {decision.recommendation ? (
        <p className={styles.recommendation}>
          {ts('decisions.recommendation', { value: decision.recommendation })}
        </p>
      ) : null}
      {!expired ? (
        <TextInput
          fieldClassName={styles.noteLabel}
          label={ts('decisions.note')}
          value={note}
          disabled={disabled}
          onChange={(event) => onNoteChange(event.target.value)}
        />
      ) : null}
      <div className={styles.options}>
        {decision.options.map((option) => (
          <button
            key={option.id}
            type="button"
            disabled={disabled}
            onClick={() => onResolve(
              decision,
              option.id,
              note.trim() || undefined,
              /^(decline|stop|cancel)$/iu.test(option.id) ? 'declined' : 'resolved',
            )}
          >
            {option.label}
          </button>
        ))}
      </div>
    </article>
  )
}
