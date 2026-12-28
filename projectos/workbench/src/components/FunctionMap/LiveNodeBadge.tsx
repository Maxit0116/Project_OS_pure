import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  Check,
  CircleDashed,
  Clock,
  Eye,
  FilePlus2,
  FlaskConical,
  Pencil,
  ShieldAlert,
  XCircle,
} from 'lucide-react'
import type { LiveNodeActivityKind, LiveNodeSummary } from '@contracts/index'
import { useI18n } from '../../i18n'
import { agentColorVar } from './liveAgentColor'
import styles from './LiveNodeBadge.module.css'

interface Props {
  summary: LiveNodeSummary
  compact?: boolean
  /** Leave room on the top-right edge for the node's OpenGraphButton. */
  reserveTopRight?: boolean
  /** When set, clicking the badge toggles the adjacent live activity quick card. */
  onToggle?: () => void
  expanded?: boolean
}

const KIND_CLASS: Record<LiveNodeActivityKind, string> = {
  planned: styles.planned,
  reading: styles.reading,
  editing: styles.editing,
  creating: styles.creating,
  running_tests: styles.runningTests,
  waiting: styles.waiting,
  needs_approval: styles.needsApproval,
  completed: styles.completed,
  failed: styles.failed,
}

const HOST_RING_CLASS: Record<LiveNodeActivityKind, string> = {
  planned: styles.hostPlanned,
  reading: styles.hostReading,
  editing: styles.hostEditing,
  creating: styles.hostCreating,
  running_tests: styles.hostRunningTests,
  waiting: styles.hostWaiting,
  needs_approval: styles.hostNeedsApproval,
  completed: styles.hostCompleted,
  failed: styles.hostFailed,
}

function KindIcon({ kind, hasConflict }: { kind: LiveNodeActivityKind; hasConflict?: boolean }) {
  if (hasConflict) return <AlertTriangle size={12} strokeWidth={1.75} aria-hidden />
  switch (kind) {
    case 'planned':
      return <CircleDashed size={12} strokeWidth={1.75} aria-hidden />
    case 'reading':
      return <Eye size={12} strokeWidth={1.75} aria-hidden />
    case 'editing':
      return <Pencil size={12} strokeWidth={1.75} aria-hidden />
    case 'creating':
      return <FilePlus2 size={12} strokeWidth={1.75} aria-hidden />
    case 'running_tests':
      return <FlaskConical size={12} strokeWidth={1.75} aria-hidden />
    case 'waiting':
      return <Clock size={12} strokeWidth={1.75} aria-hidden />
    case 'needs_approval':
      return <ShieldAlert size={12} strokeWidth={1.75} aria-hidden />
    case 'completed':
      return <Check size={12} strokeWidth={1.75} aria-hidden />
    case 'failed':
      return <XCircle size={12} strokeWidth={1.75} aria-hidden />
    default:
      return null
  }
}

/**
 * Straddle-top live status badge + in-progress bottom hairline bar.
 * Uses semantic theme tokens (dual light/dark contrast) and lucide-react icons.
 */
export default function LiveNodeBadge({
  summary,
  compact = false,
  reserveTopRight = false,
  onToggle,
  expanded = false,
}: Props) {
  const { ts } = useI18n()
  const prevStatusRef = useRef(summary.primaryStatus)
  const [justCompleted, setJustCompleted] = useState(false)

  useEffect(() => {
    const prev = prevStatusRef.current
    prevStatusRef.current = summary.primaryStatus
    if (prev === 'running' && summary.primaryStatus === 'complete') {
      setJustCompleted(true)
      const timer = window.setTimeout(() => setJustCompleted(false), 680)
      return () => window.clearTimeout(timer)
    }
    return undefined
  }, [summary.primaryStatus])

  const isSettledEdit =
    (summary.primaryKind === 'editing' || summary.primaryKind === 'creating') &&
    summary.primaryStatus === 'complete'
  const isSettledRead =
    summary.primaryKind === 'reading' && summary.primaryStatus === 'complete'

  const effectiveKind: LiveNodeActivityKind = isSettledEdit
    ? 'completed'
    : summary.primaryKind

  const kindLabel = ts(`map.liveGraph.kind.${effectiveKind}`)
  const statusHint =
    summary.primaryKind === 'waiting'
      ? ts('map.liveGraph.status.waiting')
      : summary.primaryStatus === 'running'
        ? ts('map.liveGraph.status.running')
        : summary.primaryStatus === 'error'
          ? ts('map.liveGraph.status.error')
          : ts('map.liveGraph.status.complete')

  const progress =
    summary.totalEditCount && summary.totalEditCount > 0
      ? `${summary.completedEditCount ?? 0}/${summary.totalEditCount}`
      : summary.isRolledUp && summary.rolledUpFileCount && summary.rolledUpFileCount > 0
        ? `${summary.rolledUpFileCount}f`
        : summary.activeCount > 1
          ? String(summary.activeCount)
          : summary.totalCount > 1 && summary.activeCount === 0
            ? String(summary.totalCount)
            : null

  const agentLabels = summary.agentLabels ?? []
  const agentsAttr = agentLabels.length > 0 ? agentLabels.join('·') : undefined

  const verifyHint =
    summary.verificationStatus === 'passed'
      ? ts('map.liveGraph.verifiedPassed')
      : summary.verificationStatus === 'failed'
        ? ts('map.liveGraph.verifiedFailed')
        : null

  const conflictHint = summary.hasConflict
    ? ts('map.liveGraph.conflictBanner', {
        agents: agentLabels.join(', '),
        kind:
          summary.conflictKind === 'read_write'
            ? ts('map.liveGraph.conflictReadWrite')
            : ts('map.liveGraph.conflictWriteWrite'),
      })
    : null

  const tooltip = [
    kindLabel,
    statusHint,
    progress,
    verifyHint,
    agentsAttr,
    conflictHint,
    summary.label,
  ]
    .filter(Boolean)
    .join(' · ')

  // Show bottom hairline progress bar only while work is actively in progress.
  const totalScope = (summary.totalEditCount ?? 0) + (summary.plannedCount ?? 0)
  const doneScope = summary.completedEditCount ?? 0
  const activeScope = Math.max(0, (summary.totalEditCount ?? 0) - doneScope)
  const donePct = totalScope > 0 ? Math.round((doneScope / totalScope) * 100) : 0
  const activePct = totalScope > 0 ? Math.round((activeScope / totalScope) * 100) : 0
  const isSettledComplete = effectiveKind === 'completed' && !summary.hasConflict
  const showProgressBar =
    totalScope > 0 && !isSettledComplete && (summary.primaryStatus === 'running' || doneScope < totalScope)

  const badgeClassName = [
    styles.badge,
    KIND_CLASS[effectiveKind],
    compact ? styles.compact : '',
    reserveTopRight ? styles.reserveTopRight : '',
    isSettledRead ? styles.settled : '',
    isSettledComplete ? styles.settledComplete : '',
    summary.hasConflict ? styles.conflict : '',
    justCompleted ? styles.justCompleted : '',
    onToggle ? `${styles.interactive} tech-focus nodrag nopan` : '',
    expanded ? styles.expanded : '',
  ]
    .filter(Boolean)
    .join(' ')

  const badgeContent = (
    <>
      <span
        className={[
          styles.icon,
          summary.primaryStatus === 'running' ? styles.iconRunning : '',
        ]
          .filter(Boolean)
          .join(' ')}
      >
        <KindIcon kind={effectiveKind} hasConflict={summary.hasConflict} />
      </span>
      <span className={styles.text}>
        {kindLabel}
        {progress ? ` · ${progress}` : ''}
      </span>
      {agentLabels.length > 0 ? (
        <span className={styles.agentDots} aria-hidden>
          {agentLabels.slice(0, 3).map((label) => (
            <span
              key={label}
              className={styles.agentDot}
              style={{ backgroundColor: agentColorVar(label) }}
              title={label}
            />
          ))}
          {agentLabels.length === 1 ? (
            <span className={styles.agentName}>{agentLabels[0]}</span>
          ) : (
            <span className={styles.agentName}>{agentLabels.length}</span>
          )}
        </span>
      ) : null}
    </>
  )

  return (
    <>
      {onToggle ? (
        <button
          type="button"
          className={badgeClassName}
          data-live-badge=""
          data-live-kind={summary.primaryKind}
          data-live-status={summary.primaryStatus}
          data-live-agents={agentsAttr}
          data-live-conflict={summary.hasConflict ? 'true' : undefined}
          aria-expanded={expanded}
          title={tooltip}
          aria-label={tooltip}
          onClick={(event) => {
            event.stopPropagation()
            onToggle()
          }}
        >
          {badgeContent}
        </button>
      ) : (
        <div
          className={badgeClassName}
          data-live-kind={summary.primaryKind}
          data-live-status={summary.primaryStatus}
          data-live-agents={agentsAttr}
          data-live-conflict={summary.hasConflict ? 'true' : undefined}
          title={tooltip}
          aria-label={tooltip}
        >
          {badgeContent}
        </div>
      )}

      {showProgressBar ? (
        <div
          className={styles.progressTrack}
          aria-hidden
          data-live-progress={`${doneScope}/${totalScope}`}
        >
          {donePct > 0 ? (
            <span className={styles.progressDone} style={{ width: `${donePct}%` }} />
          ) : null}
          {activePct > 0 ? (
            <span
              className={styles.progressActive}
              style={{ left: `${donePct}%`, width: `${activePct}%` }}
            />
          ) : null}
        </div>
      ) : null}
    </>
  )
}

export function liveRingClass(summary: LiveNodeSummary | null | undefined): string {
  if (!summary) return ''
  if (summary.hasConflict) {
    return `${styles.hostConflict} ${styles.hostActive} ${styles.hostBreathing}`
  }
  if (
    (summary.primaryKind === 'editing' || summary.primaryKind === 'creating') &&
    summary.primaryStatus === 'complete'
  ) {
    return styles.hostCompleted
  }
  if (summary.primaryKind === 'reading' && summary.primaryStatus === 'complete') {
    return styles.hostReadingSettled
  }
  if (
    summary.primaryStatus === 'running' &&
    (summary.primaryKind === 'editing' ||
      summary.primaryKind === 'creating' ||
      summary.primaryKind === 'running_tests')
  ) {
    return `${HOST_RING_CLASS[summary.primaryKind]} ${styles.hostActive} ${styles.hostBreathing}`
  }
  if (summary.primaryKind === 'reading') {
    return `${styles.hostReading} ${styles.hostActive}`
  }
  if (summary.primaryKind === 'needs_approval' || summary.primaryKind === 'failed') {
    return `${HOST_RING_CLASS[summary.primaryKind]} ${styles.hostActive} ${styles.hostBreathing}`
  }
  return HOST_RING_CLASS[summary.primaryKind] ?? ''
}
