import { useEffect, useRef } from 'react'
import { ArrowRight, X } from 'lucide-react'
import type { ExecutionOverlay, LiveExecutionEdge } from '@contracts/index'
import { agentFlowActivityIdsForLive } from '../../../../services/live-graph/index.js'
import { useI18n } from '../../i18n'
import { useChatSessionStore } from '../../state/chatSessionStore'
import { useWorkbenchStore } from '../../state/workbenchStore'
import styles from './LiveExecutionEdgePopover.module.css'

interface Props {
  edge: LiveExecutionEdge
  x: number
  y: number
  overlay: ExecutionOverlay | null
  nodeNames: ReadonlyMap<string, string>
  onClose: () => void
}

/** Evidence popover shown when the user clicks a live execution edge on Function Map. */
export default function LiveExecutionEdgePopover({
  edge,
  x,
  y,
  overlay,
  nodeNames,
  onClose,
}: Props) {
  const { ts } = useI18n()
  const navigateToDiffReviewFile = useWorkbenchStore((s) => s.navigateToDiffReviewFile)
  const setSelectedActivityId = useWorkbenchStore((s) => s.setSelectedActivityId)
  const setLiveGraphFocusRun = useWorkbenchStore((s) => s.setLiveGraphFocusRun)
  const popoverRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }
    }
    const onPointerDown = (event: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(event.target as Node)) {
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('mousedown', onPointerDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('mousedown', onPointerDown)
    }
  }, [onClose])

  const sourceName = nodeNames.get(edge.sourceNodeId) ?? edge.sourceNodeId
  const targetName = nodeNames.get(edge.targetNodeId) ?? edge.targetNodeId
  const agentLabel =
    overlay?.agentMetaByRunId?.[edge.runId]?.label ??
    overlay?.agentLabelByRunId[edge.runId] ??
    edge.runId.slice(0, 8)

  const evidence = edge.sourceActivityIds
    .map((id) => overlay?.activitiesById[id])
    .filter((item): item is NonNullable<typeof item> => Boolean(item))

  const left = Math.max(12, Math.min(x + 8, window.innerWidth - 312))
  const top = Math.max(12, Math.min(y + 8, window.innerHeight - 240))

  return (
    <div
      ref={popoverRef}
      className={styles.popover}
      style={{ left, top }}
      role="dialog"
      aria-label={ts('map.liveGraph.edgePopoverTitle')}
      data-testid="live-execution-edge-popover"
    >
      <header className={styles.header}>
        <span className={styles.kind} data-inferred={edge.inferred ? 'true' : undefined}>
          {edge.label}
        </span>
        <button
          type="button"
          className={`${styles.close} tech-focus`}
          onClick={onClose}
          aria-label={ts('map.c4Detail.close')}
        >
          <X size={13} aria-hidden />
        </button>
      </header>

      <div className={styles.route}>
        <span className={styles.nodeName} title={sourceName}>
          {sourceName}
        </span>
        <ArrowRight size={12} className={styles.arrow} aria-hidden />
        <span className={styles.nodeName} title={targetName}>
          {targetName}
        </span>
      </div>

      <div className={styles.meta}>
        <button
          type="button"
          className={`${styles.linkBtn} tech-focus`}
          onClick={() => {
            setLiveGraphFocusRun(edge.runId)
            onClose()
          }}
        >
          {ts('map.liveGraph.agentLabel', { agent: agentLabel })}
        </button>
        {edge.taskId ? <span className={styles.task}>{edge.taskId}</span> : null}
      </div>

      {evidence.length > 0 ? (
        <ul className={styles.list}>
          {evidence.slice(0, 6).map((item) => (
            <li key={item.id} className={styles.item}>
              <span className={styles.itemKind}>
                {ts(`map.liveGraph.kind.${item.kind}`)}
              </span>
              {item.path ? (
                <button
                  type="button"
                  className={`${styles.pathBtn} tech-focus`}
                  title={item.path}
                  onClick={() => {
                    void navigateToDiffReviewFile(item.path!)
                    onClose()
                  }}
                >
                  {item.label}
                </button>
              ) : (
                <span className={styles.itemLabel} title={item.label}>
                  {item.label}
                </span>
              )}
              <button
                type="button"
                className={`${styles.flowBtn} tech-focus`}
                onClick={() => {
                  const preferred = agentFlowActivityIdsForLive(item)[0]
                  if (preferred) {
                    setSelectedActivityId(preferred)
                    useChatSessionStore.getState().presentAgentFlow()
                  }
                  onClose()
                }}
              >
                {ts('map.liveGraph.unmappedOpenFlow')}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className={styles.empty}>
          {edge.inferred
            ? ts('map.liveGraph.edgeInferredHint')
            : ts('map.liveGraph.edgeNoEvidence')}
        </p>
      )}
    </div>
  )
}
