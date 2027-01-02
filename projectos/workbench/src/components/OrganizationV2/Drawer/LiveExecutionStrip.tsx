import { useI18n } from '../../../i18n'
import type { OrgClone } from '../state/types'
import styles from './FocusDrawer.module.css'

interface Props {
  clone: OrgClone
  expanded: boolean
  onToggle: () => void
}

export default function LiveExecutionStrip({ clone, expanded, onToggle }: Props) {
  const { ts } = useI18n()
  const latest = clone.toolLog[clone.toolLog.length - 1]
  const budgetPct = Math.min(
    100,
    Math.round((clone.budget.usedTokens / Math.max(1, clone.budget.hardTokenLimit)) * 100),
  )

  return (
    <section
      className={styles.executionStrip}
      data-live-execution-strip=""
      data-expanded={expanded ? 'true' : 'false'}
    >
      <button
        type="button"
        className={styles.executionToggle}
        aria-expanded={expanded}
        onClick={onToggle}
        data-execution-strip-toggle=""
      >
        <span className={styles.executionPrimary}>
          <span className={styles.executionStatus} data-status={clone.status}>
            {ts(`organizationV2.cloneStatus.${clone.status}`)}
          </span>
          <span className={styles.executionStep}>{clone.workerStep}</span>
        </span>
        <span className={styles.executionMeta}>
          <span>{clone.elapsedLabel}</span>
          <span>
            {ts('organizationV2.budgetUsed', { pct: budgetPct })}
            {clone.deadlineLabel ? ` · ${clone.deadlineLabel}` : ''}
          </span>
          <span className={styles.executionLatest}>
            {latest
              ? ts('organizationV2.execution.latestTool', {
                  tool: latest.tool,
                  summary: latest.summary,
                })
              : ts('organizationV2.execution.noTools')}
          </span>
        </span>
      </button>
      {expanded ? (
        <ul className={styles.toolLog} data-tool-log="">
          {clone.toolLog.map((entry) => (
            <li key={entry.id} className={styles.toolLogItem} data-tool-log-entry={entry.id}>
              <span className={styles.toolLogTs}>{entry.tsLabel}</span>
              <span className={styles.toolLogTool}>{entry.tool}</span>
              <span className={styles.toolLogSummary}>{entry.summary}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}
