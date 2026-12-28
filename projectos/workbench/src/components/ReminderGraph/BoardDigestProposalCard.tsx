import { useState } from 'react'
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  GitMerge,
  Pencil,
  Sparkles,
  XCircle,
} from 'lucide-react'
import {
  BOARD_INSIGHT_CATEGORIES,
  type BoardDigestCandidate,
  type BoardInsightCategory,
} from '@contracts/index'
import { useI18n } from '../../i18n'
import { SELF_PERSON_ID } from '../../notifications/collaborationDirectory'
import { useReminderGraphStore } from '../../state/reminderGraphStore'
import { useTeamBoardStore } from '../../state/teamBoardStore'
import Button from '../ui/Button'
import Checkbox from '../ui/Checkbox'
import styles from './BoardDigestProposalCard.module.css'

interface Props {
  proposalId: string
}

export default function BoardDigestProposalCard({ proposalId }: Props) {
  const { ts } = useI18n()
  const proposal = useTeamBoardStore((s) =>
    s.document.proposals.find((item) => item.id === proposalId),
  )
  const toggleCandidate = useTeamBoardStore((s) => s.toggleCandidate)
  const updateCandidate = useTeamBoardStore((s) => s.updateCandidate)
  const setProposalPrivacy = useTeamBoardStore((s) => s.setProposalPrivacy)
  const approveProposal = useTeamBoardStore((s) => s.approveProposal)
  const dismissProposal = useTeamBoardStore((s) => s.dismissProposal)
  const setPage = useReminderGraphStore((s) => s.setPage)
  const setSelectedCardId = useTeamBoardStore((s) => s.setSelectedCardId)

  const [editingId, setEditingId] = useState<string | null>(null)
  const [editTitle, setEditTitle] = useState('')
  const [editSummary, setEditSummary] = useState('')
  const [editCategory, setEditCategory] = useState<BoardInsightCategory>('feature')
  const [expandedExcerpts, setExpandedExcerpts] = useState<Record<string, boolean>>({})

  if (!proposal) return null

  const openBoard = () => {
    const firstCard = proposal.publishedCardIds[0]
    if (firstCard) setSelectedCardId(firstCard)
    setPage('board')
  }

  if (proposal.status !== 'pending') {
    const icon =
      proposal.status === 'published' ? (
        <CheckCircle2 size={14} strokeWidth={1.75} aria-hidden />
      ) : (
        <XCircle size={14} strokeWidth={1.75} aria-hidden />
      )
    const label =
      proposal.status === 'published'
        ? ts('teamBoard.proposal.publishedReceipt', {
            count: String(proposal.publishedCount ?? proposal.publishedCardIds.length),
          })
        : proposal.status === 'expired'
          ? ts('teamBoard.proposal.expiredReceipt')
          : ts('teamBoard.proposal.dismissedReceipt')

    return (
      <div className={styles.cardCompact} data-board-proposal-status={proposal.status}>
        <span className={styles.compactLeft}>
          {icon}
          <span>{label}</span>
        </span>
        {proposal.status === 'published' ? (
          <button type="button" className={styles.compactLink} onClick={openBoard}>
            {ts('teamBoard.proposal.viewBoard')}
          </button>
        ) : null}
      </div>
    )
  }

  const selectedCount = proposal.candidates.filter((c) => c.selected).length
  const selfApproved = proposal.approvedByIds.includes(SELF_PERSON_ID)
  const requiresAll =
    proposal.approvalPolicy === 'all' && proposal.requiredApproverIds.length > 1
  const approvedCount = proposal.requiredApproverIds.filter((id) =>
    proposal.approvedByIds.includes(id),
  ).length

  const startEdit = (cand: BoardDigestCandidate) => {
    setEditingId(cand.id)
    setEditTitle(cand.title)
    setEditSummary(cand.summary)
    setEditCategory(cand.category)
  }

  const saveEdit = async () => {
    if (!editingId) return
    await updateCandidate(proposal.id, editingId, {
      title: editTitle.trim() || 'Untitled insight',
      summary: editSummary.trim(),
      category: editCategory,
    })
    setEditingId(null)
  }

  const toggleExcerpt = (id: string) => {
    setExpandedExcerpts((prev) => ({ ...prev, [id]: !prev[id] }))
  }

  const statusText = requiresAll
    ? ts('teamBoard.proposal.waitingApprovals', {
        approved: String(approvedCount),
        total: String(proposal.requiredApproverIds.length),
      })
    : ts('teamBoard.proposal.pending')

  return (
    <div className={styles.card} data-board-proposal-status="pending">
      <div className={styles.header}>
        <span className={styles.headerTitle}>
          <Sparkles size={14} strokeWidth={1.75} aria-hidden />
          {ts('teamBoard.proposal.title', { count: String(proposal.candidates.length) })}
        </span>
        <span className={styles.headerMeta}>
          <span className={styles.statusBadge}>{statusText}</span>
        </span>
      </div>

      <div className={styles.list}>
        {proposal.candidates.map((cand) => {
          const isEditing = editingId === cand.id
          const excerptOpen = Boolean(expandedExcerpts[cand.id])
          return (
            <div
              key={cand.id}
              className={`${styles.row} ${!cand.selected ? styles.rowUnselected : ''}`}
            >
              <Checkbox
                checked={cand.selected}
                aria-label={cand.title}
                onCheckedChange={() => void toggleCandidate(proposal.id, cand.id)}
              />
              <div className={styles.rowBody}>
                {isEditing ? (
                  <div className={styles.editForm}>
                    <div className={styles.editRow}>
                      <select
                        className={styles.editSelect}
                        value={editCategory}
                        onChange={(e) => setEditCategory(e.target.value as BoardInsightCategory)}
                        aria-label={ts('teamBoard.field.category')}
                      >
                        {BOARD_INSIGHT_CATEGORIES.map((cat) => (
                          <option key={cat} value={cat}>
                            {ts(`teamBoard.category.${cat}`)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <input
                      className={styles.editInput}
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      aria-label={ts('teamBoard.field.title')}
                    />
                    <textarea
                      data-textarea-edge-resize=""
                      className={styles.editTextarea}
                      value={editSummary}
                      onChange={(e) => setEditSummary(e.target.value)}
                      aria-label={ts('teamBoard.field.summary')}
                    />
                    <div className={styles.editRow}>
                      <Button type="button" size="sm" variant="primary" onClick={() => void saveEdit()}>
                        {ts('teamBoard.action.save')}
                      </Button>
                      <Button type="button" size="sm" variant="ghost" onClick={() => setEditingId(null)}>
                        {ts('teamBoard.action.cancel')}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className={styles.rowTop}>
                      <span className={styles.categoryPill}>
                        {ts(`teamBoard.category.${cand.category}`)}
                      </span>
                      <p className={styles.rowTitle}>{cand.title}</p>
                      <button
                        type="button"
                        className={styles.iconBtn}
                        aria-label={ts('teamBoard.action.edit')}
                        onClick={() => startEdit(cand)}
                      >
                        <Pencil size={12} strokeWidth={1.75} aria-hidden />
                      </button>
                    </div>
                    {cand.summary ? <p className={styles.rowSummary}>{cand.summary}</p> : null}
                    {cand.mergeTargetCardId ? (
                      <div className={styles.mergeHint}>
                        <GitMerge size={12} strokeWidth={1.75} aria-hidden />
                        <span>
                          {ts('teamBoard.proposal.mergeInto', {
                            title: cand.mergeTargetTitle ?? cand.mergeTargetCardId,
                          })}
                        </span>
                        <button
                          type="button"
                          className={styles.mergeClearBtn}
                          onClick={() =>
                            void updateCandidate(proposal.id, cand.id, {
                              mergeTargetCardId: null,
                              mergeTargetTitle: null,
                            })
                          }
                        >
                          {ts('teamBoard.proposal.createSeparate')}
                        </button>
                      </div>
                    ) : null}
                    {cand.excerpt ? (
                      <div>
                        <button
                          type="button"
                          className={styles.iconBtn}
                          onClick={() => toggleExcerpt(cand.id)}
                        >
                          {excerptOpen ? (
                            <ChevronDown size={12} aria-hidden />
                          ) : (
                            <ChevronRight size={12} aria-hidden />
                          )}
                          {ts('teamBoard.proposal.toggleExcerpt')}
                        </button>
                        {excerptOpen ? <p className={styles.excerpt}>{cand.excerpt}</p> : null}
                      </div>
                    ) : null}
                  </>
                )}
              </div>
            </div>
          )
        })}
      </div>

      {requiresAll && selfApproved ? (
        <div className={styles.waitingNote}>
          {ts('teamBoard.proposal.waitingOtherParticipant')}
        </div>
      ) : null}

      <div className={styles.footer}>
        <div className={styles.privacyGroup}>
          <label className={styles.privacyLabel}>
            <Checkbox
              checked={proposal.hideExcerpts}
              aria-label={ts('teamBoard.privacy.hideExcerpts')}
              onCheckedChange={(checked) =>
                void setProposalPrivacy(proposal.id, { hideExcerpts: Boolean(checked) })
              }
            />
            <span>{ts('teamBoard.privacy.hideExcerpts')}</span>
          </label>
          <label className={styles.privacyLabel}>
            <Checkbox
              checked={proposal.anonymousSource}
              aria-label={ts('teamBoard.privacy.anonymousSource')}
              onCheckedChange={(checked) =>
                void setProposalPrivacy(proposal.id, { anonymousSource: Boolean(checked) })
              }
            />
            <span>{ts('teamBoard.privacy.anonymousSource')}</span>
          </label>
        </div>

        <div className={styles.actions}>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => void dismissProposal(proposal.id)}
          >
            {ts('teamBoard.proposal.dismiss')}
          </Button>
          {requiresAll && selfApproved ? (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={selectedCount === 0}
              onClick={() => void approveProposal(proposal.id, { forcePublish: true })}
            >
              {ts('teamBoard.proposal.publishNow')}
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="primary"
              disabled={selectedCount === 0}
              onClick={() => void approveProposal(proposal.id)}
            >
              {requiresAll
                ? ts('teamBoard.proposal.approveMine', { count: String(selectedCount) })
                : ts('teamBoard.proposal.publishSelected', { count: String(selectedCount) })}
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}
