/**
 * DEV-ONLY sample chrome for Agent Flow.
 * Delete with `sample/` before shipping.
 */
import { FlaskConical } from 'lucide-react'
import { useI18n } from '../../../i18n'
import TabBar from '../../ui/TabBar'
import { useAgentFlowSampleStore } from './agentFlowSampleStore'
import type { AgentFlowSampleSubject } from './agentFlowSampleData'
import { AGENT_FLOW_SAMPLE_MARK } from './agentFlowSampleData'
import styles from './AgentFlowSampleToolbar.module.css'

const SUBJECTS: AgentFlowSampleSubject[] = ['agent', 'ask', 'debug']

export default function AgentFlowSampleToolbar() {
  const { ts } = useI18n()
  const enabled = useAgentFlowSampleStore((s) => s.enabled)
  const subject = useAgentFlowSampleStore((s) => s.subject)
  const enable = useAgentFlowSampleStore((s) => s.enable)
  const disable = useAgentFlowSampleStore((s) => s.disable)
  const setSubject = useAgentFlowSampleStore((s) => s.setSubject)

  return (
    <div className={styles.root} data-agent-flow-sample={AGENT_FLOW_SAMPLE_MARK}>
      <button
        type="button"
        className={`${styles.toggle} ${enabled ? styles.toggleOn : ''}`}
        aria-pressed={enabled}
        title={ts('agentFlow.sample.toggleTitle')}
        onClick={() => {
          if (enabled) disable()
          else enable(subject)
        }}
      >
        <FlaskConical size={14} aria-hidden />
        <span>{ts('agentFlow.sample.toggle')}</span>
      </button>

      {enabled ? (
        <>
          <span className={styles.badge}>{ts('agentFlow.sample.badge')}</span>
          <div className={styles.subjects}>
            <TabBar
              size="sm"
              chrome="nested"
              tabs={SUBJECTS.map((id) => ({
                id,
                label: ts(`agentFlow.sample.subject.${id}` as 'agentFlow.sample.subject.agent'),
              }))}
              activeId={subject}
              onChange={(id) => setSubject(id as AgentFlowSampleSubject)}
            />
          </div>
        </>
      ) : (
        <span className={styles.hint}>{ts('agentFlow.sample.hint')}</span>
      )}
    </div>
  )
}
