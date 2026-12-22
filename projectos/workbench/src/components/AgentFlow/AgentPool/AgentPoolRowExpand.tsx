import type { ReactNode } from 'react'
import { CircleAlert } from 'lucide-react'
import type { AgentPoolRunKpi } from '@contracts/index'
import { useI18n } from '../../../i18n'
import AgentPoolDecisionTree from './AgentPoolDecisionTree'
import type { AgentPoolTask } from './projectAgentPool'
import { formatElapsed } from './poolTiming'
import styles from './AgentPoolRow.module.css'

interface Props {
  task: AgentPoolTask
  currentAction: string
  historySlot?: ReactNode
}

function formatKpiTokens(kpi: AgentPoolRunKpi): string | null {
  if (kpi.tokensIn == null && kpi.tokensOut == null) return null
  const inn = kpi.tokensIn ?? 0
  const out = kpi.tokensOut ?? 0
  return `${inn} / ${out}`
}

export default function AgentPoolRowExpand({ task, currentAction, historySlot }: Props) {
  const { ts } = useI18n()
  const kpi = task.runKpi
  const decisionTree = task.decisions ?? null
  const hasDecisions = Boolean(decisionTree && decisionTree.decisions.length > 0)
  const tokenText = kpi ? formatKpiTokens(kpi) : null

  const kpiStripEl = kpi ? (
    <div className={styles.kpiStrip} role="group" aria-label={ts('agentFlow.pool.kpiAria')}>
      <span className={styles.kpiItem}>
        <span className={styles.kpiLabel}>{ts('agentFlow.pool.kpiModel')}</span>
        <span key={`m-${kpi.modelCallCount}`} className={styles.kpiValue}>
          {kpi.modelCallCount}
        </span>
      </span>
      <span className={styles.kpiItem}>
        <span className={styles.kpiLabel}>{ts('agentFlow.pool.kpiTool')}</span>
        <span key={`t-${kpi.toolCallCount}`} className={styles.kpiValue}>
          {kpi.toolCallCount}
        </span>
      </span>
      <span className={styles.kpiItem} data-warn={kpi.errorCount > 0 ? 'true' : undefined}>
        <span className={styles.kpiLabel}>{ts('agentFlow.pool.kpiErrors')}</span>
        <span key={`e-${kpi.errorCount}`} className={styles.kpiValue}>
          {kpi.errorCount > 0 ? (
            <span className={styles.kpiError}>
              <CircleAlert size={11} aria-hidden />
              {kpi.errorCount}
            </span>
          ) : (
            kpi.errorCount
          )}
        </span>
      </span>
      {tokenText ? (
        <span className={styles.kpiItem}>
          <span className={styles.kpiLabel}>{ts('agentFlow.pool.kpiTokens')}</span>
          <span key={`tok-${tokenText}`} className={styles.kpiValue}>
            {tokenText}
          </span>
        </span>
      ) : null}
      <span className={styles.kpiItem}>
        <span className={styles.kpiLabel}>{ts('agentFlow.pool.kpiDuration')}</span>
        <span key={`d-${kpi.durationMs}`} className={styles.kpiValue}>
          {formatElapsed(kpi.durationMs)}
        </span>
      </span>
    </div>
  ) : null

  const decisionSummaryEl =
    hasDecisions && decisionTree ? (
      <div
        className={styles.kpiStrip}
        role="group"
        aria-label={ts('agentFlow.pool.decision.summaryAria')}
      >
        <span className={styles.kpiItem}>
          <span className={styles.kpiLabel}>{ts('agentFlow.pool.decision.summaryDecisions')}</span>
          <span className={styles.kpiValue}>{decisionTree.summary.total}</span>
        </span>
        <span className={styles.kpiItem} data-key={decisionTree.summary.key > 0 ? 'true' : undefined}>
          <span className={styles.kpiLabel}>{ts('agentFlow.pool.decision.summaryKey')}</span>
          <span className={styles.kpiValue}>{decisionTree.summary.key}</span>
        </span>
        <span className={styles.kpiItem}>
          <span className={styles.kpiLabel}>{ts('agentFlow.pool.decision.summaryFiles')}</span>
          <span className={styles.kpiValue}>{decisionTree.summary.files}</span>
        </span>
        <span
          className={styles.kpiItem}
          data-warn={decisionTree.summary.verification === 'failed' ? 'true' : undefined}
        >
          <span className={styles.kpiLabel}>{ts('agentFlow.pool.decision.summaryVerify')}</span>
          <span className={styles.kpiValue}>
            {ts(`agentFlow.pool.decision.verify.${decisionTree.summary.verification}`)}
          </span>
        </span>
        <span
          className={styles.kpiItem}
          data-warn={decisionTree.summary.retries > 0 ? 'true' : undefined}
        >
          <span className={styles.kpiLabel}>{ts('agentFlow.pool.decision.summaryRetries')}</span>
          <span className={styles.kpiValue}>{decisionTree.summary.retries}</span>
        </span>
      </div>
    ) : null

  const toolbarLead = decisionSummaryEl ?? kpiStripEl
  const toolbar =
    toolbarLead || historySlot ? (
      <div className={styles.expandToolbar}>
        {toolbarLead}
        {historySlot ? <div className={styles.expandHistory}>{historySlot}</div> : null}
      </div>
    ) : null

  if (hasDecisions && decisionTree) {
    return (
      <div className={styles.expand} aria-label={ts('agentFlow.pool.decision.treeAria')}>
        {toolbar}
        <AgentPoolDecisionTree tree={decisionTree} />
        {kpiStripEl}
      </div>
    )
  }

  return (
    <div className={styles.expand} aria-label={ts('agentFlow.pool.decision.treeAria')}>
      {toolbar}
      <p className={styles.expandEmpty}>
        {ts('agentFlow.pool.decision.pathEmpty')}
        {currentAction ? ` · ${currentAction}` : ''}
      </p>
    </div>
  )
}
