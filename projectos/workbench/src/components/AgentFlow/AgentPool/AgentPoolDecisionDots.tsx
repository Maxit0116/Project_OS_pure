import { memo, useMemo } from 'react'
import { useI18n } from '../../../i18n'
import { decisionTitle } from './decisionLabels'
import type { AgentDecisionTree, PoolDecision } from './projectAgentPoolDecisions'
import styles from './AgentPoolDecisionDots.module.css'

interface Props {
  tree: AgentDecisionTree
}

const MAX_DOTS = 12

/**
 * Collapsed life-line: one equal-width dot per decision in the order they were made.
 * Width carries no time information on purpose; status and key carry the meaning.
 */
function pickDots(tree: AgentDecisionTree): { dots: PoolDecision[]; hidden: number } {
  const meaningful = tree.decisions.filter(
    (decision) => decision.scale !== 'implementation' && decision.status !== 'superseded',
  )
  const pool =
    meaningful.length >= 2
      ? meaningful
      : tree.decisions.filter((decision) => decision.status !== 'superseded')
  return { dots: pool.slice(0, MAX_DOTS), hidden: Math.max(0, pool.length - MAX_DOTS) }
}

function AgentPoolDecisionDots({ tree }: Props) {
  const { ts } = useI18n()
  const { dots, hidden } = useMemo(() => pickDots(tree), [tree])
  return (
    <div
      className={styles.dots}
      role="img"
      aria-label={ts('agentFlow.pool.decision.dotsAria', {
        count: tree.summary.total,
        key: tree.summary.key,
      })}
    >
      {dots.map((decision) => (
        <span
          key={decision.id}
          className={styles.dot}
          data-status={decision.status}
          data-key={decision.importance.key ? 'true' : undefined}
          data-scale={decision.scale}
          title={decisionTitle(decision, ts)}
        />
      ))}
      {hidden > 0 ? <span className={styles.more}>+{hidden}</span> : null}
    </div>
  )
}

export default memo(AgentPoolDecisionDots)
