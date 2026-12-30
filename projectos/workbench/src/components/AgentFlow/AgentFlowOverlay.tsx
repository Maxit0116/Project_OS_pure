import { useEffect } from 'react'
import { X } from 'lucide-react'
import { sessionGraphShieldCssInsets } from '@contracts/index'
import { useI18n } from '../../i18n'
import { useBottomDockStore } from '../../state/bottomDockStore'
import { useChatSessionStore } from '../../state/chatSessionStore'
import { useWorkbenchStore } from '../../state/workbenchStore'
import { GraphOverlayFrame } from '../GraphOverlay/GraphOverlayFrame'
import { isMainPromptComposerOpen } from '../MainPrompt/mainPromptContext'
import AgentFlowPanel from './AgentFlowPanel'
import GraphOverlayHeaderTitle from '../GraphOverlay/GraphOverlayHeaderTitle'
import headerStyles from '../GraphOverlay/graphOverlayHeader.module.css'
import AgentFlowSampleToolbar from './sample/AgentFlowSampleToolbar'
import { useAgentFlowSampleStore } from './sample/agentFlowSampleStore'
import styles from './AgentFlowOverlay.module.css'

export default function AgentFlowOverlay() {
  const open = useChatSessionStore((s) => s.agentFlowOpen)
  const closeAgentFlow = useChatSessionStore((s) => s.closeAgentFlow)
  const leftPanelOpen = useWorkbenchStore((s) => s.leftPanelOpen)
  const rightPanelOpen = useWorkbenchStore((s) => s.rightPanelOpen)
  const panelResizing = useWorkbenchStore((s) => s.panelResizing)
  const terminalOpen = useBottomDockStore((s) => s.open)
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

  useEffect(() => {
    if (!open) return undefined
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (isMainPromptComposerOpen()) return
        closeAgentFlow()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, closeAgentFlow])

  if (!open) return null

  const shield = sessionGraphShieldCssInsets({
    leftOpen: leftPanelOpen,
    rightOpen: rightPanelOpen,
    terminalOpen,
  })

  return (
    <GraphOverlayFrame
      shield={shield}
      resizing={panelResizing}
      label={ts('agentFlow.title')}
    >
      <div
        className={styles.root}
        data-tour="agent-flow"
        data-prompt-surface="agent-flow"
        data-agent-flow-active-run={panelActiveRunId ?? ''}
        data-agent-flow-sample={sampleEnabled ? 'on' : 'off'}
      >
        <div
          className={`${headerStyles.chrome} ${styles.toolbar}`}
          data-graph-overlay-chrome=""
        >
          <GraphOverlayHeaderTitle label={ts('agentFlow.title')}>
            <span className={styles.toolbarTitle}>{ts('agentFlow.title')}</span>
          </GraphOverlayHeaderTitle>
          <div className={headerStyles.trailing}>
            <AgentFlowSampleToolbar />
            <button
              type="button"
              className={styles.closeButton}
              aria-label={ts('agentFlow.close')}
              title={ts('agentFlow.close')}
              onClick={closeAgentFlow}
            >
              <X size={16} aria-hidden />
            </button>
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
      </div>
    </GraphOverlayFrame>
  )
}
