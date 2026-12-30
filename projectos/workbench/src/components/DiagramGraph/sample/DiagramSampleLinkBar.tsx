/**
 * DEV-ONLY: switch between the sample chat sessions linked to the sample diagrams.
 * Delete with `sample/` before shipping.
 */
import { AgentFlowIcon } from '../../ui/customIcons'
import { useI18n } from '../../../i18n'
import { useChatSessionStore } from '../../../state/chatSessionStore'
import Button from '../../ui/Button'
import TabBar from '../../ui/TabBar'
import {
  DIAGRAM_SAMPLE_SESSION_KINDS,
  diagramSampleSessionId,
  type DiagramSampleSessionKind,
} from './diagramSampleLinks'
import { useDiagramGraphSampleStore } from './diagramGraphSampleStore'
import styles from './DiagramSampleLinkBar.module.css'

export default function DiagramSampleLinkBar() {
  const { ts } = useI18n()
  const linked = useDiagramGraphSampleStore((s) => s.enabled && s.sessionsLinked)
  const activateSession = useDiagramGraphSampleStore((s) => s.activateSession)
  const openAgentFlow = useDiagramGraphSampleStore((s) => s.openAgentFlow)
  const activeSessionId = useChatSessionStore((s) => s.activeSessionId)

  if (!linked) return null
  const activeKind =
    DIAGRAM_SAMPLE_SESSION_KINDS.find((kind) => diagramSampleSessionId(kind) === activeSessionId) ??
    null

  return (
    <div className={styles.bar} data-diagram-sample-links="">
      <span className={styles.label}>{ts('chat.diagramGraph.sample.links.label')}</span>
      <div role="group" aria-label={ts('chat.diagramGraph.sample.links.groupLabel')}>
        <TabBar
          size="sm"
          chrome="nested"
          tabs={DIAGRAM_SAMPLE_SESSION_KINDS.map((kind) => ({
            id: kind,
            label: ts(`chat.diagramGraph.sample.links.${kind}` as 'chat.diagramGraph.sample.links.ask'),
          }))}
          activeId={activeKind ?? ''}
          onChange={(id) => void activateSession(id as DiagramSampleSessionKind)}
        />
      </div>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        title={ts('chat.diagramGraph.sample.links.agentFlowTitle')}
        onClick={() => void openAgentFlow()}
      >
        <AgentFlowIcon size={14} aria-hidden />
        {ts('chat.diagramGraph.sample.links.agentFlow')}
      </Button>
      <span className={styles.hint}>{ts('chat.diagramGraph.sample.links.hint')}</span>
    </div>
  )
}
