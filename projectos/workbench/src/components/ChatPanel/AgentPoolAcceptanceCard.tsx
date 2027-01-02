import { useState } from 'react'
import { useI18n } from '../../i18n'
import Button from '../ui/Button'
import TextArea from '../ui/TextArea'
import Checkbox from '../ui/Checkbox'
import { useAgentPoolStore } from '../AgentFlow/AgentPool/agentPoolStore'
import { useProductLabStore } from '../../state/productLabStore'
import { useWorkbenchStore } from '../../state/workbenchStore'
import toneStyles from './composer/chatModeTone.module.css'
import type { AgentPoolTask } from '../AgentFlow/AgentPool/projectAgentPool'
import styles from './AgentPoolAcceptanceCard.module.css'

interface Props {
  task: AgentPoolTask
}

/**
 * Thin shell over the Debug System (Lab checklist). Accept / continue still
 * drive the pool; opening Debug seeds the same acceptance UX.
 */
export default function AgentPoolAcceptanceCard({ task }: Props) {
  const { ts } = useI18n()
  const [checked, setChecked] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(task.acceptanceCriteria.map((_, index) => [`${index}`, false])),
  )
  const [feedback, setFeedback] = useState('')
  const [openingDebug, setOpeningDebug] = useState(false)

  const allChecked =
    task.acceptanceCriteria.length === 0 ||
    task.acceptanceCriteria.every((_, index) => checked[`${index}`])

  const openInDebugSystem = async () => {
    setOpeningDebug(true)
    try {
      await useWorkbenchStore.getState().setChatMode('debug', { isolate: false })
      const lab = useProductLabStore.getState()
      const result = await lab.startLabFromLoop({
        loopId: `pool:${task.taskId}`,
        instanceId: task.taskId,
        nodeId: task.taskId,
        acceptance: task.acceptanceCriteria.map((text, index) => ({
          id: `pool_${task.taskId}_${index}`,
          text,
          required: true,
        })),
      })
      if (!result.ok) {
        useWorkbenchStore.getState().pushToast({
          type: 'warning',
          message: result.message ?? 'Debug start failed',
          autoDismiss: 4000,
        })
      }
    } finally {
      setOpeningDebug(false)
    }
  }

  return (
    <section
      className={`${styles.card} ${toneStyles.modeDebug}`}
      data-agent-pool-acceptance={task.taskId}
      data-mode-tone="debug"
      aria-label={ts('agentFlow.pool.acceptanceTitle')}
    >
      <header className={styles.header}>
        <h3 className={styles.title}>{ts('agentFlow.pool.acceptanceTitle')}</h3>
        <span className={styles.badge}>{task.missionBrief || task.title}</span>
      </header>

      <div className={styles.section}>
        <h4 className={styles.sectionTitle}>{ts('agentFlow.pool.requirement')}</h4>
        <p className={styles.body}>{task.requirementSummary}</p>
      </div>

      <div className={styles.section}>
        <h4 className={styles.sectionTitle}>{ts('agentFlow.pool.criteria')}</h4>
        <ul className={styles.criteria}>
          {task.acceptanceCriteria.map((criterion, index) => (
            <li key={`${criterion}-${index}`}>
              <Checkbox
                className={styles.criterion}
                checked={Boolean(checked[`${index}`])}
                onCheckedChange={(next) => {
                  setChecked((prev) => ({
                    ...prev,
                    [`${index}`]: next,
                  }))
                }}
                label={criterion}
              />
            </li>
          ))}
        </ul>
      </div>

      <TextArea
        fieldClassName={styles.feedbackLabel}
        label={ts('agentFlow.pool.continueFeedback')}
        className={styles.feedback}
        resize="vertical"
        value={feedback}
        rows={3}
        placeholder={ts('agentFlow.pool.continueFeedbackPlaceholder')}
        onChange={(event) => setFeedback(event.target.value)}
      />

      <div className={styles.actions}>
        <Button
          variant="mode"
          disabled={!allChecked}
          onClick={() => useAgentPoolStore.getState().acceptTask(task.taskId)}
        >
          {ts('agentFlow.pool.accept')}
        </Button>
        <Button
          variant="secondary"
          onClick={() =>
            useAgentPoolStore.getState().continueTask(task.taskId, feedback)
          }
        >
          {ts('agentFlow.pool.continueOptimize')}
        </Button>
        <Button
          variant="secondary"
          disabled={openingDebug}
          onClick={() => void openInDebugSystem()}
        >
          {ts('chat.debugMode')}
        </Button>
      </div>
    </section>
  )
}
