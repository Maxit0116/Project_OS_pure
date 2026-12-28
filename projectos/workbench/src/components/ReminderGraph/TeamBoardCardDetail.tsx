import { useEffect, useMemo, useState } from 'react'
import {
  Archive,
  CalendarPlus,
  MessageSquare,
  Pin,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import {
  BOARD_CARD_STATUSES,
  BOARD_INSIGHT_CATEGORIES,
  type BoardCardPriority,
  type BoardCardStatus,
  type BoardInsightCategory,
} from '@contracts/index'
import { useI18n } from '../../i18n'
import { SELF_PERSON_ID } from '../../notifications/collaborationDirectory'
import { BOARD_PRIORITIES, useTeamBoardStore } from '../../state/teamBoardStore'
import Button from '../ui/Button'
import styles from './TeamBoardCardDetail.module.css'

function formatDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso))
  } catch {
    return iso.slice(0, 10)
  }
}

const AI_QUICK_PROMPTS = ['explain', 'impact', 'blockers', 'firstStep'] as const

export default function TeamBoardCardDetail() {
  const { ts } = useI18n()
  const selectedCardId = useTeamBoardStore((s) => s.selectedCardId)
  const card = useTeamBoardStore((s) =>
    s.document.cards.find((item) => item.id === s.selectedCardId && !item.archived),
  )
  const setSelectedCardId = useTeamBoardStore((s) => s.setSelectedCardId)
  const updateCard = useTeamBoardStore((s) => s.updateCard)
  const archiveCard = useTeamBoardStore((s) => s.archiveCard)
  const promoteCardToTimeline = useTeamBoardStore((s) => s.promoteCardToTimeline)
  const discussCard = useTeamBoardStore((s) => s.discussCard)
  const addComment = useTeamBoardStore((s) => s.addComment)
  const togglePinComment = useTeamBoardStore((s) => s.togglePinComment)
  const deleteComment = useTeamBoardStore((s) => s.deleteComment)
  const askAiAboutCard = useTeamBoardStore((s) => s.askAiAboutCard)

  const [title, setTitle] = useState('')
  const [summary, setSummary] = useState('')
  const [why, setWhy] = useState('')
  const [impact, setImpact] = useState('')
  const [nextStep, setNextStep] = useState('')
  const [commentDraft, setCommentDraft] = useState('')
  const [pendingMentions, setPendingMentions] = useState<string[]>([])

  useEffect(() => {
    setTitle(card?.title ?? '')
    setSummary(card?.summary ?? '')
    setWhy(card?.why ?? '')
    setImpact(card?.impact ?? '')
    setNextStep(card?.nextStep ?? '')
    setCommentDraft('')
    setPendingMentions([])
  }, [card?.id, card?.title, card?.summary, card?.why, card?.impact, card?.nextStep])

  const mentionableParticipants = useMemo(() => {
    if (!card) return []
    const byId = new Map<string, string>()
    for (const sig of card.signals) {
      if (sig.anonymous) continue
      sig.participantIds.forEach((id, idx) => {
        if (id === SELF_PERSON_ID) return
        const name = sig.participantNames[idx] ?? id
        if (!byId.has(id)) byId.set(id, name)
      })
    }
    return Array.from(byId.entries()).map(([id, name]) => ({ id, name }))
  }, [card])

  const hasAnonymousOnly = useMemo(() => {
    if (!card || card.signals.length === 0) return false
    return card.signals.every((sig) => sig.anonymous)
  }, [card])

  const sortedComments = useMemo(() => {
    if (!card?.comments) return []
    return card.comments
      .slice()
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.createdAt.localeCompare(b.createdAt))
  }, [card?.comments])

  if (!selectedCardId || !card) return null

  const commitText = () => {
    const trimmedTitle = title.trim() || card.title
    const trimmedSummary = summary.trim()
    const trimmedWhy = why.trim() || undefined
    const trimmedImpact = impact.trim() || undefined
    const trimmedNext = nextStep.trim() || undefined
    if (
      trimmedTitle !== card.title ||
      trimmedSummary !== card.summary ||
      trimmedWhy !== card.why ||
      trimmedImpact !== card.impact ||
      trimmedNext !== card.nextStep
    ) {
      void updateCard(card.id, {
        title: trimmedTitle,
        summary: trimmedSummary,
        why: trimmedWhy,
        impact: trimmedImpact,
        nextStep: trimmedNext,
      })
    }
  }

  const insertMention = (id: string, name: string) => {
    setCommentDraft((prev) => `${prev}${prev && !prev.endsWith(' ') ? ' ' : ''}@${name} `)
    setPendingMentions((prev) => (prev.includes(id) ? prev : [...prev, id]))
  }

  const submitComment = async () => {
    if (!commentDraft.trim()) return
    await addComment(card.id, commentDraft, pendingMentions)
    setCommentDraft('')
    setPendingMentions([])
  }

  return (
    <aside className={styles.drawer} aria-label={ts('teamBoard.detail.label')}>
      <header className={styles.header}>
        <span className={styles.headerLabel}>{ts('teamBoard.detail.label')}</span>
        <button
          type="button"
          className={styles.closeBtn}
          aria-label={ts('teamBoard.action.close')}
          onClick={() => setSelectedCardId(null)}
        >
          <X size={14} aria-hidden />
        </button>
      </header>

      <div className={styles.body}>
        <label className={styles.field}>
          <span>{ts('teamBoard.field.title')}</span>
          <input
            className={styles.input}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={commitText}
          />
        </label>

        <div className={styles.grid}>
          <label className={styles.field}>
            <span>{ts('teamBoard.field.category')}</span>
            <select
              className={styles.select}
              value={card.category}
              onChange={(e) =>
                void updateCard(card.id, { category: e.target.value as BoardInsightCategory })
              }
            >
              {BOARD_INSIGHT_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {ts(`teamBoard.category.${cat}`)}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.field}>
            <span>{ts('teamBoard.field.priority')}</span>
            <select
              className={styles.select}
              value={card.priority}
              onChange={(e) =>
                void updateCard(card.id, { priority: e.target.value as BoardCardPriority })
              }
            >
              {BOARD_PRIORITIES.map((priority) => (
                <option key={priority} value={priority}>
                  {ts(`teamBoard.priority.${priority}`)}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.field}>
            <span>{ts('teamBoard.field.status')}</span>
            <select
              className={styles.select}
              value={card.status}
              onChange={(e) =>
                void updateCard(card.id, { status: e.target.value as BoardCardStatus })
              }
            >
              {BOARD_CARD_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {ts(`teamBoard.column.${status}`)}
                </option>
              ))}
            </select>
          </label>
        </div>

        <label className={styles.field}>
          <span>{ts('teamBoard.field.what')}</span>
          <textarea data-textarea-edge-resize=""
            className={styles.textarea}
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            onBlur={commitText}
          />
        </label>

        <label className={styles.field}>
          <span>{ts('teamBoard.field.why')}</span>
          <textarea data-textarea-edge-resize=""
            className={`${styles.textarea} ${styles.textareaCompact}`}
            value={why}
            placeholder={ts('teamBoard.field.whyPlaceholder')}
            onChange={(e) => setWhy(e.target.value)}
            onBlur={commitText}
          />
        </label>

        <label className={styles.field}>
          <span>{ts('teamBoard.field.impact')}</span>
          <textarea data-textarea-edge-resize=""
            className={`${styles.textarea} ${styles.textareaCompact}`}
            value={impact}
            placeholder={ts('teamBoard.field.impactPlaceholder')}
            onChange={(e) => setImpact(e.target.value)}
            onBlur={commitText}
          />
        </label>

        <label className={styles.field}>
          <span>{ts('teamBoard.field.nextStep')}</span>
          <textarea data-textarea-edge-resize=""
            className={`${styles.textarea} ${styles.textareaCompact}`}
            value={nextStep}
            placeholder={ts('teamBoard.field.nextStepPlaceholder')}
            onChange={(e) => setNextStep(e.target.value)}
            onBlur={commitText}
          />
        </label>

        {card.relatedRefs && card.relatedRefs.length > 0 ? (
          <div>
            <h4 className={styles.sectionTitle}>{ts('teamBoard.detail.relatedRefs')}</h4>
            <div className={styles.refs}>
              {card.relatedRefs.map((ref) => (
                <span key={ref} className={styles.refPill} title={ref}>
                  {ref}
                </span>
              ))}
            </div>
          </div>
        ) : null}

        <div className={styles.aiBox}>
          <div className={styles.aiHeader}>
            <span className={styles.aiTitle}>
              <Sparkles size={12} aria-hidden />
              {ts('teamBoard.ai.title')}
            </span>
            <Button
              type="button"
              size="sm"
              variant="primary"
              title={ts('teamBoard.ai.hint')}
              onClick={() => void askAiAboutCard(card.id)}
            >
              {ts('teamBoard.ai.openButton')}
            </Button>
          </div>
          <div className={styles.aiChips}>
            {AI_QUICK_PROMPTS.map((key) => (
              <button
                key={key}
                type="button"
                className={styles.aiChip}
                onClick={() => void askAiAboutCard(card.id, ts(`teamBoard.ai.prompt.${key}`))}
              >
                {ts(`teamBoard.ai.chip.${key}`)}
              </button>
            ))}
          </div>
        </div>

        <div className={styles.actions}>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => void promoteCardToTimeline(card.id)}
          >
            <CalendarPlus size={12} aria-hidden />
            {ts('teamBoard.action.promoteTimeline')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => discussCard(card.id)}
          >
            <MessageSquare size={12} aria-hidden />
            {ts('teamBoard.action.discuss')}
          </Button>
        </div>

        <h4 className={styles.sectionTitle}>
          {ts('teamBoard.comments.title', { count: String(sortedComments.length) })}
        </h4>
        <div className={styles.comments}>
          {sortedComments.map((cmt) => (
            <div
              key={cmt.id}
              className={`${styles.comment} ${cmt.pinned ? styles.commentPinned : ''}`}
            >
              <div className={styles.commentMeta}>
                <span className={styles.commentAuthor}>
                  {cmt.pinned ? <Pin size={10} aria-hidden /> : null}
                  {cmt.authorName}
                  {cmt.pinned ? ` · ${ts('teamBoard.comments.pinned')}` : ''}
                </span>
                <span className={styles.commentActions}>
                  <button
                    type="button"
                    className={styles.commentBtn}
                    title={
                      cmt.pinned ? ts('teamBoard.comments.unpin') : ts('teamBoard.comments.pin')
                    }
                    onClick={() => void togglePinComment(card.id, cmt.id)}
                  >
                    <Pin size={10} aria-hidden />
                  </button>
                  {cmt.authorId === SELF_PERSON_ID ? (
                    <button
                      type="button"
                      className={styles.commentBtn}
                      title={ts('teamBoard.comments.delete')}
                      onClick={() => void deleteComment(card.id, cmt.id)}
                    >
                      <Trash2 size={10} aria-hidden />
                    </button>
                  ) : null}
                </span>
              </div>
              <p className={styles.commentBody}>{cmt.body}</p>
            </div>
          ))}

          <div className={styles.commentForm}>
            <textarea data-textarea-edge-resize=""
              className={`${styles.textarea} ${styles.textareaCompact}`}
              value={commentDraft}
              placeholder={ts('teamBoard.comments.placeholder')}
              onChange={(e) => setCommentDraft(e.target.value)}
            />
            {mentionableParticipants.length > 0 ? (
              <div className={styles.mentionRow}>
                <span>{ts('teamBoard.comments.askParticipants')}</span>
                {mentionableParticipants.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={styles.mentionChip}
                    onClick={() => insertMention(p.id, p.name)}
                  >
                    @{p.name}
                  </button>
                ))}
              </div>
            ) : hasAnonymousOnly ? (
              <p className={styles.aiHint}>{ts('teamBoard.comments.anonymousHint')}</p>
            ) : null}
            <div className={styles.commentSubmitRow}>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={!commentDraft.trim()}
                onClick={() => void submitComment()}
              >
                {ts('teamBoard.comments.submit')}
              </Button>
            </div>
          </div>
        </div>

        <h4 className={styles.sectionTitle}>
          {ts('teamBoard.detail.signals', { count: String(card.signals.length) })}
        </h4>
        <div className={styles.signals}>
          {card.signals.map((sig) => (
            <div key={sig.id} className={styles.signal}>
              <div className={styles.signalMeta}>
                <span className={styles.signalSource}>
                  {sig.anonymous ? ts('teamBoard.privacy.anonymousLabel') : sig.threadTitle}
                </span>
                <span>{formatDate(sig.createdAt)}</span>
              </div>
              {sig.summary ? <p className={styles.signalSummary}>{sig.summary}</p> : null}
              {!sig.hideExcerpt && sig.excerpt ? (
                <p className={styles.signalExcerpt}>{sig.excerpt}</p>
              ) : null}
            </div>
          ))}
        </div>
      </div>

      <footer className={styles.footer}>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => void archiveCard(card.id)}
        >
          <Archive size={12} aria-hidden />
          {ts('teamBoard.action.archive')}
        </Button>
      </footer>
    </aside>
  )
}
