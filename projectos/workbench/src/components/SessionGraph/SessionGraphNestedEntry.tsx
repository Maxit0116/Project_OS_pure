import type { MouseEvent, PointerEvent } from 'react'
import { ArrowUpRight, Check, ChevronRight, CircleAlert, CircleHelp, MessagesSquare } from 'lucide-react'
import type { SessionGraphNode } from '@contracts/index'
import { useI18n } from '../../i18n'
import type { NestedAggregate, NestedNode } from './sessionGraphNested'
import type { NestedCardLayout } from './sessionGraphNestedLayout'
import styles from './SessionGraphNested.module.css'

interface Props {
  node: NestedNode
  session: SessionGraphNode
  card: NestedCardLayout
  aggregate: NestedAggregate
  dimmed: boolean
  highlighted: boolean
  moreCount?: number
  onEnter: () => void
  onPointerDown: (event: PointerEvent<HTMLElement>) => void
  onContextMenu?: (event: MouseEvent<HTMLElement>) => void
}

export default function SessionGraphNestedEntry({
  node,
  session,
  card,
  aggregate,
  dimmed,
  highlighted,
  moreCount = 0,
  onEnter,
  onPointerDown,
  onContextMenu,
}: Props) {
  const { ts } = useI18n()
  const title = session.title || ts('chat.history.untitled')
  const summaryTitle = session.responsibility?.trim() || title
  const status = aggregate.status
  const statusLabel = ts(`chat.sessionGraph.status.${status}`)
  const details = [
    ts('chat.sessionGraph.nested.summaryCount', { count: aggregate.count }),
    ...(aggregate.pending ? [ts('chat.sessionGraph.nested.statusCount', {
      status: ts('chat.sessionGraph.status.awaiting_review'), count: aggregate.pending,
    })] : []),
    ...(aggregate.errors ? [ts('chat.sessionGraph.nested.statusCount', {
      status: ts('chat.sessionGraph.status.error'), count: aggregate.errors,
    })] : []),
    ...(aggregate.running ? [ts('chat.sessionGraph.nested.statusCount', {
      status: ts('chat.sessionGraph.status.running'), count: aggregate.running,
    })] : []),
  ].join(' · ')

  const common = {
    type: 'button' as const,
    'data-session-node': node.id,
    'data-nested-kind': node.kind,
    onPointerDown,
    onContextMenu,
    onClick: onEnter,
  }

  if (node.kind === 'root') {
    return (
      <button
        {...common}
        className={`${styles.root} ${dimmed ? styles.dimmed : ''} ${highlighted ? styles.highlighted : ''}`}
        style={{ left: card.x, top: card.y, width: card.width, height: card.height }}
        aria-label={ts('chat.sessionGraph.nested.enter', { title })}
        title={ts('chat.sessionGraph.nested.rootHint')}
      >
        <span className={styles.rootHead}>
          <span className={styles.rootTitle}>{title}</span>
          <ArrowUpRight size={14} aria-hidden />
        </span>
        <span className={styles.rootBody}>
          {card.rows.length > 0 ? card.rows.map(({ row, height }) => {
            const item = row.item!
            const Icon = item.kind === 'decision'
              ? Check
              : item.kind === 'question'
                ? CircleHelp
                : MessagesSquare
            return (
              <span className={styles.rootRecord} key={row.id} style={{ height }}>
                <Icon size={12} aria-hidden className={styles.recordIcon} />
                <span className={styles.recordText} title={item.title}>
                  <span className={styles.srOnly}>
                    {ts(`chat.sessionGraph.stripKind.${item.kind}`)}:{' '}
                  </span>
                  {item.title}
                </span>
              </span>
            )
          }) : (
            <span className={styles.rootRecord}>{ts('chat.sessionGraph.stripEmpty')}</span>
          )}
        </span>
        <span className={styles.rootFoot}>
          <span>{ts('chat.sessionGraph.nested.summaryCount', { count: aggregate.count })}</span>
          {status !== 'idle' ? (
            <span className={styles.status} data-status={status} title={details}>
              {status === 'error' ? <CircleAlert size={12} aria-hidden /> : <span className={styles.dot} />}
              {details.split(' · ').slice(1).join(' · ')}
            </span>
          ) : null}
        </span>
      </button>
    )
  }

  const isMore = node.kind === 'more'
  return (
    <button
      {...common}
      className={`${styles.summary} ${isMore ? styles.more : ''} ${dimmed ? styles.dimmed : ''} ${highlighted ? styles.highlighted : ''}`}
      style={{ left: card.x, top: card.y, width: card.width, height: card.height }}
      aria-label={isMore
        ? ts(node.direction === 'below' ? 'chat.sessionGraph.nested.moreCore' : 'chat.sessionGraph.nested.moreRefine', { count: moreCount })
        : ts('chat.sessionGraph.nested.enter', { title: summaryTitle })}
      title={isMore
        ? ts('chat.sessionGraph.nested.moreTitle', { title })
        : `${summaryTitle}\n${details}\n${ts('chat.sessionGraph.nested.summaryHint')}`}
    >
      {!isMore && status !== 'idle' ? (
        <span className={styles.summaryStatus} data-status={status} aria-label={statusLabel}>
          {status === 'error' ? <CircleAlert size={12} aria-hidden /> : <span className={styles.dot} />}
        </span>
      ) : null}
      <span className={styles.summaryTitle}>
        {isMore ? ts(node.direction === 'below' ? 'chat.sessionGraph.nested.moreCore' : 'chat.sessionGraph.nested.moreRefine', { count: moreCount }) : summaryTitle}
      </span>
      <ChevronRight size={14} aria-hidden className={styles.chevron} />
    </button>
  )
}
