import { MessageSquare } from 'lucide-react'
import type { ChatSessionHead, DiagramArtifactMeta } from '@contracts/index'
import { useI18n } from '../../i18n'
import { useChatSessionStore } from '../../state/chatSessionStore'
import { useDiagramGraphStore } from '../../state/diagramGraphStore'
import Button from '../ui/Button'
import styles from './DiagramSourceBar.module.css'

interface ViewProps {
  meta: DiagramArtifactMeta | null
  /** Head of `meta.sourceSessionId`, when that conversation still exists. */
  head: ChatSessionHead | null
  sampleMode: boolean
  onLocate: (sessionId: string, messageId: string | null) => void
}

/** Presentational: the source strip for one diagram. Hidden for diagrams with no recorded source. */
export function DiagramSourceView({ meta, head, sampleMode, onLocate }: ViewProps) {
  const { ts } = useI18n()
  if (!meta) return null
  const origin = meta.origin
  const sessionId = meta.sourceSessionId ?? null

  // A hand-drawn diagram has no source worth announcing — except in the sample, where the
  // contrast with agent-drawn ones is the point.
  if (!sessionId && origin?.trigger !== 'agent') {
    if (!sampleMode || !origin) return null
    return (
      <div className={styles.bar} data-diagram-source="manual">
        <span className={styles.label}>{ts('chat.diagramGraph.source.label')}</span>
        <span className={styles.text}>{ts('chat.diagramGraph.source.manual')}</span>
      </div>
    )
  }

  const sessionGone = Boolean(sessionId) && !head
  const text = head
    ? ts('chat.diagramGraph.source.agent', { session: head.title.trim() || sessionId! })
    : sessionGone
      ? ts('chat.diagramGraph.source.sessionGone')
      : ts('chat.diagramGraph.source.agentNoSession')

  return (
    <div className={styles.bar} data-diagram-source="agent" data-diagram-source-session={sessionId ?? undefined}>
      <MessageSquare size={14} className={styles.icon} aria-hidden />
      <span className={styles.label}>{ts('chat.diagramGraph.source.label')}</span>
      <span className={styles.text} title={text}>
        {text}
      </span>
      {origin?.reason ? (
        <span className={styles.reason} title={origin.reason}>
          {ts('chat.diagramGraph.source.why', { reason: origin.reason })}
        </span>
      ) : null}
      {head && sessionId ? (
        <Button
          type="button"
          size="sm"
          variant="secondary"
          className={styles.locate}
          title={ts('chat.diagramGraph.source.locateTitle')}
          onClick={() => onLocate(sessionId, origin?.messageId ?? null)}
        >
          {ts('chat.diagramGraph.source.locate')}
        </Button>
      ) : null}
    </div>
  )
}

/**
 * The way back from a diagram to the conversation that produced it: which session, which reply,
 * and why the agent drew it.
 */
export default function DiagramSourceBar() {
  const meta = useDiagramGraphStore((s) =>
    s.artifacts.find((item) => item.id === s.currentArtifactId) ?? null,
  )
  const sampleMode = useDiagramGraphStore((s) => s.sampleMode)
  const head = useChatSessionStore((s) =>
    meta?.sourceSessionId ? s.heads.find((item) => item.id === meta.sourceSessionId) ?? null : null,
  )
  const openSessionAtMessage = useChatSessionStore((s) => s.openSessionAtMessage)
  return (
    <DiagramSourceView
      meta={meta}
      head={head}
      sampleMode={sampleMode}
      onLocate={(sessionId, messageId) => void openSessionAtMessage(sessionId, messageId)}
    />
  )
}
