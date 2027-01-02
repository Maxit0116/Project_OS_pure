import { DiagramGraphIcon } from '../ui/customIcons'
import { AlertCircle } from 'lucide-react'
import type { DiagramRef } from '@contracts/index'
import { diagramRefIsOpenable } from '@contracts/index'
import { useI18n } from '../../i18n'
import { useChatSessionStore } from '../../state/chatSessionStore'
import { useDiagramGraphStore } from '../../state/diagramGraphStore'
import { generateDiagramForRef } from '../../state/agentDiagramRunner'
import { openDiagramFromRef, type DiagramOpenSource } from '../../state/diagramNavigation'
import Button from '../ui/Button'
import LiveStatusPulse from '../ui/LiveStatusPulse'
import styles from './DiagramRefCard.module.css'

interface Props {
  diagramRef: DiagramRef
  /** Which surface the jump starts from; Agent Flow gets a "back" breadcrumb in Diagram Graph. */
  from: DiagramOpenSource
  /** `card` sits under a chat reply; `inline` lives inside an Agent Flow activity row. */
  variant?: 'card' | 'inline'
}

const KIND_KEY = {
  plan: 'chat.diagramRef.kindPlan',
  'as-built': 'chat.diagramRef.kindAsBuilt',
  explain: 'chat.diagramRef.kindExplain',
} as const

const STATUS_KEY = {
  suggested: 'chat.diagramRef.statusSuggested',
  generating: 'chat.diagramRef.statusGenerating',
  ready: 'chat.diagramRef.statusReady',
  failed: 'chat.diagramRef.statusFailed',
} as const

/** The card's diagram is the one on Diagram Graph's stage, and Diagram Graph is showing. */
export function diagramRefIsViewing(
  ref: Pick<DiagramRef, 'status' | 'diagramId'>,
  currentArtifactId: string | null,
  graphOpen: boolean,
): boolean {
  return graphOpen && diagramRefIsOpenable(ref) && currentArtifactId === ref.diagramId
}

export function diagramRefErrorText(
  ref: Pick<DiagramRef, 'error'>,
  ts: (path: string) => string,
): string {
  if (ref.error === 'interrupted') return ts('chat.diagramRef.errorInterrupted')
  if (ref.error === 'removed') return ts('chat.diagramRef.errorRemoved')
  return ref.error?.trim() || ts('chat.diagramRef.errorGeneric')
}

export default function DiagramRefCard({ diagramRef: ref, from, variant = 'card' }: Props) {
  const { ts } = useI18n()
  const openable = diagramRefIsOpenable(ref)
  const generating = ref.status === 'generating'
  const currentArtifactId = useDiagramGraphStore((s) => s.currentArtifactId)
  const graphOpen = useChatSessionStore((s) => s.diagramGraphOpen)
  const isViewing = diagramRefIsViewing(ref, currentArtifactId, graphOpen)

  return (
    <div
      className={`${styles.root} ${variant === 'inline' ? styles.inline : styles.card}`}
      data-diagram-ref={ref.refId}
      data-diagram-ref-status={ref.status}
      data-diagram-ref-viewing={isViewing ? 'true' : undefined}
      aria-label={ts('chat.diagramRef.cardLabel', { title: ref.title })}
    >
      <div className={styles.head}>
        {ref.status === 'failed' ? (
          <AlertCircle size={16} className={styles.iconError} aria-hidden />
        ) : (
          <DiagramGraphIcon size={16} className={styles.icon} aria-hidden />
        )}
        <div className={styles.copy}>
          <strong className={styles.title}>{ref.title}</strong>
          <span className={styles.meta}>
            <span className={styles.chip}>{ts(KIND_KEY[ref.kind])}</span>
            <span className={styles.chip}>{ref.visualType}</span>
            {isViewing ? (
              <span className={`${styles.chip} ${styles.chipViewing}`}>
                {ts('chat.diagramRef.viewing')}
              </span>
            ) : null}
            <span className={`${styles.chip} ${styles[`status_${ref.status}`]}`}>
              {generating ? (
                <LiveStatusPulse active variant="label">
                  {ts(STATUS_KEY[ref.status])}
                </LiveStatusPulse>
              ) : (
                ts(STATUS_KEY[ref.status])
              )}
            </span>
          </span>
        </div>
      </div>
      {ref.reason ? <p className={styles.reason}>{ref.reason}</p> : null}
      {ref.status === 'suggested' ? (
        <p className={styles.hint}>{ts('chat.diagramRef.suggestedHint')}</p>
      ) : null}
      {ref.status === 'failed' ? (
        <p className={styles.error}>{diagramRefErrorText(ref, ts)}</p>
      ) : null}
      <div className={styles.actions}>
        {openable ? (
          <Button
            type="button"
            variant={isViewing ? 'secondary' : 'primary'}
            size="sm"
            onClick={() => void openDiagramFromRef(ref, { from })}
          >
            {isViewing ? ts('chat.diagramRef.viewingAction') : ts('chat.diagramRef.open')}
          </Button>
        ) : null}
        {ref.status === 'suggested' ? (
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={() => void generateDiagramForRef(ref.refId)}
          >
            {ts('chat.diagramRef.generate')}
          </Button>
        ) : null}
        {ref.status === 'failed' ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void generateDiagramForRef(ref.refId)}
          >
            {ref.error === 'removed'
              ? ts('chat.diagramRef.regenerate')
              : ts('chat.diagramRef.retry')}
          </Button>
        ) : null}
      </div>
    </div>
  )
}
