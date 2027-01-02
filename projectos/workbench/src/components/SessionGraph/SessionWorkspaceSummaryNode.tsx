import type { SessionWorkspaceCanvasWorkspaceNode } from '@contracts/index'
import { FolderKanban } from 'lucide-react'
import { useI18n } from '../../i18n'
import styles from './SessionWorkspaceSummaryNode.module.css'

interface Props {
  node: SessionWorkspaceCanvasWorkspaceNode
  x: number
  y: number
  width: number
  height: number
  selected: boolean
  dimmed: boolean
  onOpen: () => void
  onLinkStart?: () => void
}

const STATUS_CLASS = {
  idle: '',
  running: styles.statusRunning,
  awaiting_review: styles.statusReview,
  error: styles.statusError,
} as const

export default function SessionWorkspaceSummaryNode({
  node,
  x,
  y,
  width,
  height,
  selected,
  dimmed,
  onOpen,
  onLinkStart,
}: Props) {
  const { ts } = useI18n()
  const summary = node.summary
  return (
    <button
      type="button"
      className={`${styles.node} ${styles[`color_${node.colorKey}`]} ${
        selected ? styles.selected : ''
      } ${dimmed ? styles.dimmed : ''}`}
      style={{ left: x, top: y, width, height }}
      data-session-workspace={node.id}
      aria-label={ts('chat.sessionGraph.workspace.open', { title: node.title })}
      onClick={(event) => {
        event.stopPropagation()
        onOpen()
      }}
    >
      <div className={styles.head}>
        <FolderKanban size={14} strokeWidth={1.75} aria-hidden />
        <span className={styles.title}>{node.title}</span>
        <span className={`${styles.status} ${STATUS_CLASS[summary.status]}`} aria-hidden />
      </div>
      <p className={styles.responsibility}>{summary.responsibility}</p>
      <ul className={styles.highlights}>
        {summary.highlights.slice(0, 3).map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
      <div className={styles.meta}>
        <span>{ts('chat.sessionGraph.workspace.sessionCount', { count: summary.sessionCount })}</span>
        {summary.childWorkspaceCount > 0 ? (
          <span>
            {ts('chat.sessionGraph.workspace.childCount', {
              count: summary.childWorkspaceCount,
            })}
          </span>
        ) : null}
        {summary.pendingCount > 0 ? (
          <span>{ts('chat.sessionGraph.workspace.pendingCount', { count: summary.pendingCount })}</span>
        ) : null}
      </div>
      {onLinkStart ? (
        <span
          className={styles.linkHandle}
          role="button"
          tabIndex={0}
          aria-label={ts('chat.sessionGraph.workspace.link')}
          onClick={(event) => {
            event.stopPropagation()
            onLinkStart()
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              event.stopPropagation()
              onLinkStart()
            }
          }}
        />
      ) : null}
    </button>
  )
}
