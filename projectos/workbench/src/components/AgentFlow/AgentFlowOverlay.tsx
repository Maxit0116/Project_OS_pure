import { useI18n } from '../../i18n'
import { useWorkbenchStore } from '../../state/workbenchStore'
import AgentFlowPanel from './AgentFlowPanel'
import GraphOverlayHeaderTitle from '../GraphOverlay/GraphOverlayHeaderTitle'
import headerStyles from '../GraphOverlay/graphOverlayHeader.module.css'
import AgentFlowSampleToolbar from './sample/AgentFlowSampleToolbar'
import { useAgentFlowSampleStore } from './sample/agentFlowSampleStore'
import styles from './AgentFlowOverlay.module.css'

/**
 * Agent Flow workspace — mounted as a persistent closable CenterPanel tab.
 * Close lives on the tab strip; ESC must not dismiss this surface.
 */
export default function AgentFlowOverlay() {
  const flowSteps = useWorkbenchStore((s) => s.flowSteps)
  const flowStatus = useWorkbenchStore((s) => s.flowStatus)
  const activeRunId = useWorkbenchStore((s) => s.activeRunId)
  const diffReady = useWorkbenchStore((s) => s.diffReady)
  const navigateToDiffReview = useWorkbenchStore((s) => s.navigateToDiffReview)
  const pushToast = useWorkbenchStore((s) => s.pushToast)
  const sampleEnabled = useAgentFlowSampleStore((s) => s.enabled)
  const sampleSnapshot = useAgentFlowSampleStore((s) => s.snapshot)
  const { ts } = useI18n()

  const panelSteps = sampleEnabled ? sampleSnapshot.steps : flowSteps
  const panelStatus = sampleEnabled ? sampleSnapshot.status : flowStatus
  const panelDiffReady = sampleEnabled ? sampleSnapshot.diffReady : diffReady
  const panelActiveRunId = sampleEnabled ? sampleSnapshot.activeRunId : activeRunId

  return (
    <section
      className={styles.embeddedSurface}
      role="region"
      aria-label={ts('agentFlow.title')}
      data-view="agent-flow"
      data-prompt-surface="agent-flow"
      data-agent-flow-active-run={panelActiveRunId ?? ''}
      data-agent-flow-sample={sampleEnabled ? 'on' : 'off'}
    >
      <div className={`${headerStyles.chrome} ${styles.toolbar}`} data-graph-overlay-chrome="">
        <GraphOverlayHeaderTitle label={ts('agentFlow.title')}>
          <span className={styles.toolbarTitle}>{ts('agentFlow.title')}</span>
        </GraphOverlayHeaderTitle>
        <div className={headerStyles.trailing}>
          <AgentFlowSampleToolbar />
        </div>
      </div>
      <div className={styles.body}>
        <AgentFlowPanel
          steps={panelSteps}
          status={panelStatus}
          diffReady={panelDiffReady}
          onReviewDiff={() => {
            if (sampleEnabled) {
              pushToast({
                type: 'info',
                message: ts('agentFlow.sample.noBackend'),
              })
              return
            }
            void navigateToDiffReview()
          }}
        />
      </div>
    </section>
  )
}
