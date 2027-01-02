import { FileDiff } from 'lucide-react'
import { useI18n } from '../../i18n'
import Button from '../ui/Button'
import styles from './AgentEditSummaryBar.module.css'

interface Props {
  fileCount: number
  added: number
  removed: number
  onReview: () => void
}

/** Compact post-edit action bar for Agent turns that produced a reviewable Diff. */
export default function AgentEditSummaryBar({ fileCount, added, removed, onReview }: Props) {
  const { ts } = useI18n()

  return (
    <div
      className={styles.bar}
      role="status"
      aria-label={ts('pendingChanges.editSummaryLabel')}
      data-agent-edit-summary=""
    >
      <FileDiff className={styles.icon} size={14} strokeWidth={1.75} aria-hidden />
      <span className={styles.summary}>
        {ts('pendingChanges.editSummaryFiles', { count: fileCount })}
        {added > 0 || removed > 0 ? (
          <span className={styles.stats}>
            {added > 0 ? <span className={styles.added}>+{added}</span> : null}
            {added > 0 && removed > 0 ? ' ' : null}
            {removed > 0 ? <span className={styles.removed}>-{removed}</span> : null}
          </span>
        ) : null}
      </span>
      <Button size="sm" className={styles.review} onClick={onReview}>
        {ts('pendingChanges.editSummaryReview')}
      </Button>
    </div>
  )
}
