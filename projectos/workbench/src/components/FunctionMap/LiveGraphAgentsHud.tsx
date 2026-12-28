import { type CSSProperties, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Pause,
  Play,
  RefreshCw,
  Trash2,
  X,
  LocateFixed,
} from 'lucide-react'
import {
  listActiveRunSummaries,
  type LiveRunSummary,
} from '../../../../services/live-graph/index.js'
import { useI18n } from '../../i18n'
import { useChatSessionStore } from '../../state/chatSessionStore'
import { useWorkbenchStore } from '../../state/workbenchStore'
import LiveStatusPulse from '../ui/LiveStatusPulse'
import { agentColorVar } from './liveAgentColor'
import { useMergedLiveOverlay } from './useMergedLiveOverlay'
import styles from './LiveGraphAgentsHud.module.css'

/** Embedded sidebar section listing all concurrent/recent agents working in this workspace. */
export default function LiveGraphAgentsHud() {
  const { ts } = useI18n()
  const overlay = useMergedLiveOverlay(true)
  const focusRunId = useWorkbenchStore((s) => s.liveGraphFocusRunId)
  const setFocusRun = useWorkbenchStore((s) => s.setLiveGraphFocusRun)
  const setHoverRun = useWorkbenchStore((s) => s.setLiveGraphHoverRun)
  const locateRun = useWorkbenchStore((s) => s.locateLiveGraphRun)
  const pausedRunIds = useWorkbenchStore((s) => s.liveGraphPausedRunIds)
  const pauseAgent = useWorkbenchStore((s) => s.pauseAgentFromGraph)
  const resumeAgent = useWorkbenchStore((s) => s.resumeAgentFromGraph)
  const dismissRun = useWorkbenchStore((s) => s.dismissLiveGraphRun)
  const clearCompleted = useWorkbenchStore((s) => s.clearCompletedLiveGraphRuns)
  const triggerSync = useWorkbenchStore((s) => s.triggerLiveGraphSync)

  const runs = useMemo(() => listActiveRunSummaries(overlay), [overlay])
  const runningCount = runs.filter(
    (r) => r.status === 'running' || r.status === 'needs_approval',
  ).length
  const hasCompleted = runs.some(
    (r) => r.status === 'complete' || r.status === 'error',
  )

  const [collapsed, setCollapsed] = useState(() => runningCount === 0)
  const [spinning, setSpinning] = useState(false)
  const hoverTimerRef = useRef<number | null>(null)
  const prevRunningCountRef = useRef(runningCount)

  useEffect(() => {
    if (prevRunningCountRef.current === 0 && runningCount > 0) {
      setCollapsed(false)
    }
    prevRunningCountRef.current = runningCount
  }, [runningCount])

  useEffect(() => {
    return () => {
      if (hoverTimerRef.current !== null) window.clearTimeout(hoverTimerRef.current)
      setHoverRun(null)
    }
  }, [setHoverRun])

  if (runs.length === 0) return null

  const scheduleHover = (runId: string | null) => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current)
      hoverTimerRef.current = null
    }
    if (runId === null) {
      setHoverRun(null)
      return
    }
    hoverTimerRef.current = window.setTimeout(() => {
      setHoverRun(runId)
      hoverTimerRef.current = null
    }, 140)
  }

  const handleRefresh = () => {
    triggerSync()
    setSpinning(true)
    window.setTimeout(() => setSpinning(false), 520)
  }

  return (
    <section
      className={styles.hud}
      aria-label={ts('map.liveGraph.hudTitle')}
      data-testid="live-graph-agents-hud"
    >
      <header className={styles.header}>
        <button
          type="button"
          className={`${styles.toggle} tech-focus`}
          onClick={() => setCollapsed((c) => !c)}
          aria-expanded={!collapsed}
        >
          {collapsed ? (
            <ChevronRight size={14} strokeWidth={1.75} className={styles.chevron} aria-hidden />
          ) : (
            <ChevronDown size={14} strokeWidth={1.75} className={styles.chevron} aria-hidden />
          )}
          <span className={styles.title}>{ts('map.liveGraph.hudTitle')}</span>
          {runningCount > 0 ? (
            <span
              className={styles.runningBadge}
              title={ts('map.liveGraph.hudRunningCount', { count: runningCount })}
            >
              <LiveStatusPulse active className={styles.headerPulse} />
              <span>{runningCount}</span>
            </span>
          ) : (
            <span className={styles.count} title={ts('map.liveGraph.hudIdle')}>
              {runs.length}
            </span>
          )}
        </button>
        <div className={`${styles.headerActions} ${spinning ? styles.headerActionsVisible : ''}`}>
          <button
            type="button"
            className={`${styles.iconBtn} tech-focus`}
            onClick={handleRefresh}
            aria-label={ts('map.liveGraph.hudRefresh')}
            title={ts('map.liveGraph.hudRefresh')}
          >
            <RefreshCw
              size={12}
              strokeWidth={1.75}
              className={spinning ? styles.spin : undefined}
              aria-hidden
            />
          </button>
          {hasCompleted && !collapsed ? (
            <button
              type="button"
              className={`${styles.iconBtn} tech-focus`}
              onClick={() => clearCompleted()}
              aria-label={ts('map.liveGraph.hudClearCompleted')}
              title={ts('map.liveGraph.hudClearCompleted')}
            >
              <Trash2 size={12} strokeWidth={1.75} aria-hidden />
            </button>
          ) : null}
        </div>
      </header>

      {!collapsed ? (
        <ul className={styles.list}>
          {runs.map((run) => (
            <AgentRunRow
              key={run.runId}
              run={run}
              focused={focusRunId === run.runId}
              paused={Boolean(pausedRunIds[run.runId])}
              onHoverStart={() => scheduleHover(run.runId)}
              onHoverEnd={() => scheduleHover(null)}
              onToggleFocus={() =>
                setFocusRun(focusRunId === run.runId ? null : run.runId)
              }
              onLocate={() => {
                setFocusRun(run.runId)
                locateRun(run.runId)
              }}
              onOpenSession={
                run.sessionId
                  ? () => void useChatSessionStore.getState().switchSession(run.sessionId!)
                  : undefined
              }
              onPause={() => void pauseAgent(run.runId)}
              onResume={() => void resumeAgent(run.runId)}
              onDismiss={() => dismissRun(run.rootRunId)}
              ts={ts}
            />
          ))}
        </ul>
      ) : null}
    </section>
  )
}

function AgentRunRow({
  run,
  focused,
  paused,
  onHoverStart,
  onHoverEnd,
  onToggleFocus,
  onLocate,
  onOpenSession,
  onPause,
  onResume,
  onDismiss,
  ts,
}: {
  run: LiveRunSummary
  focused: boolean
  paused: boolean
  onHoverStart: () => void
  onHoverEnd: () => void
  onToggleFocus: () => void
  onLocate: () => void
  onOpenSession?: () => void
  onPause: () => void
  onResume: () => void
  onDismiss: () => void
  ts: (key: string, params?: Record<string, string | number>) => string
}) {
  const phaseLabel = ts(`map.liveGraph.phase.${run.phase}`)
  const progressText =
    run.editedCount > 0
      ? ts('map.liveGraph.hudFilesProgress', {
          done: run.completedEditCount,
          total: run.editedCount,
        })
      : run.plannedCount > 0
        ? ts('map.liveGraph.hudPlannedCount', { count: run.plannedCount })
        : run.nodeIds.length === 1
          ? ts('map.liveGraph.hudNodesCountOne')
          : ts('map.liveGraph.hudNodesCount', { count: run.nodeIds.length })

  const isRunning = run.status === 'running' || run.status === 'needs_approval'
  const isComplete = run.status === 'complete'
  const isError = run.status === 'error'
  const isChild = Boolean(run.parentRunId)
  const identityColor = agentColorVar(run.label)
  const hasActions =
    run.nodeIds.length > 0 || Boolean(onOpenSession) || isRunning || paused || !isChild

  return (
    <li
      className={[
        styles.row,
        focused ? styles.rowFocused : '',
        isChild ? styles.rowChild : '',
        isComplete ? styles.rowComplete : '',
        hasActions ? styles.rowHasActions : '',
      ]
        .filter(Boolean)
        .join(' ')}
      style={{ '--agent-accent': identityColor } as CSSProperties}
      data-run-status={run.status}
      onMouseEnter={onHoverStart}
      onMouseLeave={onHoverEnd}
    >
      <button
        type="button"
        className={`${styles.rowMain} tech-focus`}
        onClick={onToggleFocus}
        onDoubleClick={onLocate}
        aria-pressed={focused}
        title={[run.label, run.role, run.title, phaseLabel, progressText]
          .filter(Boolean)
          .join(' · ')}
      >
        <span className={styles.statusSlot} aria-hidden>
          {isComplete ? (
            <Check size={12} strokeWidth={1.75} className={styles.completeIcon} />
          ) : isError ? (
            <AlertTriangle size={12} strokeWidth={1.75} className={styles.errorIcon} />
          ) : (
            <LiveStatusPulse
              active={isRunning}
              className={`${styles.dot} ${styles[`dot_${run.status}`] ?? ''}`}
            />
          )}
        </span>
        <span className={styles.rowText}>
          <span className={styles.rowTop}>
            <span className={styles.label}>{run.label}</span>
            {run.hasConflict ? (
              <AlertTriangle
                size={12}
                strokeWidth={1.75}
                className={styles.conflictIcon}
                aria-hidden
              />
            ) : null}
            <span
              className={`${styles.phase} ${styles[`phase_${run.status}`] ?? ''}`}
            >
              {phaseLabel}
            </span>
          </span>
          <span className={styles.meta}>
            {run.title ? `${run.title} · ` : ''}
            {progressText}
          </span>
        </span>
      </button>

      {hasActions ? (
        <div className={styles.actions}>
          {run.nodeIds.length > 0 ? (
            <button
              type="button"
              className={`${styles.iconBtn} tech-focus`}
              onClick={onLocate}
              aria-label={ts('map.liveGraph.hudLocateRun', { agent: run.label })}
              title={ts('map.liveGraph.hudLocateRun', { agent: run.label })}
            >
              <LocateFixed size={12} strokeWidth={1.75} aria-hidden />
            </button>
          ) : null}
          {onOpenSession ? (
            <button
              type="button"
              className={`${styles.iconBtn} tech-focus`}
              onClick={onOpenSession}
              aria-label={ts('map.liveGraph.hudOpenSession', { agent: run.label })}
              title={ts('map.liveGraph.hudOpenSession', { agent: run.label })}
            >
              <ExternalLink size={12} strokeWidth={1.75} aria-hidden />
            </button>
          ) : null}
          {isRunning ? (
            <button
              type="button"
              className={`${styles.iconBtn} tech-focus`}
              onClick={onPause}
              aria-label={ts('map.liveGraph.hudPauseRun', { agent: run.label })}
              title={ts('map.liveGraph.hudPauseRun', { agent: run.label })}
            >
              <Pause size={12} strokeWidth={1.75} aria-hidden />
            </button>
          ) : paused ? (
            <button
              type="button"
              className={`${styles.iconBtn} tech-focus`}
              onClick={onResume}
              aria-label={ts('map.liveGraph.hudResumeRun', { agent: run.label })}
              title={ts('map.liveGraph.hudResumeRun', { agent: run.label })}
            >
              <Play size={12} strokeWidth={1.75} aria-hidden />
            </button>
          ) : !isChild ? (
            <button
              type="button"
              className={`${styles.iconBtn} tech-focus`}
              onClick={onDismiss}
              aria-label={ts('map.liveGraph.hudDismissRun', { agent: run.label })}
              title={ts('map.liveGraph.hudDismissRun', { agent: run.label })}
            >
              <X size={12} strokeWidth={1.75} aria-hidden />
            </button>
          ) : null}
        </div>
      ) : null}
    </li>
  )
}
