import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from 'react'
import type { AgentRunEvent } from '@contracts/index'
import { createWorkbenchClient } from '../../../data/workbenchClient'
import { useI18n } from '../../../i18n'
import Button from '../../ui/Button'
import AgentPoolDecisionPath from './AgentPoolDecisionPath'
import AgentPoolHistoryStrip from './AgentPoolHistoryStrip'
import AgentPoolJumpMenu from './AgentPoolJumpMenu'
import AgentPoolAgentAvatar from './AgentPoolAgentAvatar'
import AgentPoolRowExpand from './AgentPoolRowExpand'
import {
  projectAgentPoolSpans,
  taskNeedsLiveClock,
  type AgentPoolHistoryEntry,
  type AgentPoolTask,
} from './projectAgentPool'
import {
  aggregateAgentPoolRunKpi,
  type AgentPoolTraceProjection,
} from './projectAgentPoolTrace'
import { formatElapsed, laneElapsedMs } from './poolTiming'
import styles from './AgentPoolRow.module.css'

type HydratedHistory = AgentPoolHistoryEntry & {
  trace: AgentPoolTraceProjection
}

interface Props {
  task: AgentPoolTask
  nowMs: number
  poolOriginMs: number
  expanded: boolean
  onToggleExpand: (taskId: string) => void
  onDone: (task: AgentPoolTask) => void
}

function projectEntryFromEvents(
  entry: AgentPoolHistoryEntry,
  events: AgentRunEvent[],
): HydratedHistory {
  const { spans, originMs, trace, decisions } = projectAgentPoolSpans({
    title: entry.title,
    status: 'complete',
    steps: [],
    actions: [],
    events,
    currentAction: entry.currentAction || entry.title,
    taskId: entry.id,
    agentRunId: entry.runId ?? entry.id,
    originMs: entry.originMs,
  })
  return {
    ...entry,
    spans,
    originMs,
    majorActions: trace.majorActions,
    traceSpans: trace.spans,
    decisions,
    trace,
    flowSteps:
      entry.flowSteps.length > 0
        ? entry.flowSteps
        : trace.majorActions.map((major) => ({
            id: major.actionId,
            label: major.name,
            status: major.status === 'failed' ? 'error' : major.status,
          })),
  }
}

function traceFromHistoryEntry(
  entry: AgentPoolHistoryEntry | HydratedHistory,
): AgentPoolTraceProjection | null {
  if ('trace' in entry && entry.trace) return entry.trace
  if (!entry.majorActions?.length && !entry.traceSpans?.length) return null
  const majorActions = entry.majorActions ?? []
  const spans = entry.traceSpans ?? []
  const relativeNow = Math.max(
    0,
    ...majorActions.map((major) => major.endMs ?? major.startMs),
    ...spans.map((span) => span.endMs ?? span.startMs),
  )
  return {
    majorActions,
    spans,
    compactBars: majorActions.map((major) => ({
      id: major.actionId,
      kind: 'major' as const,
      label: major.name,
      status:
        major.status === 'failed' || major.status === 'cancelled'
          ? ('error' as const)
          : major.status === 'running'
            ? ('running' as const)
            : ('complete' as const),
      startMs: major.startMs,
      endMs: major.endMs,
      timingQuality: major.timingQuality,
      level: 1 as const,
      attempt: major.attempt,
    })),
    kpi: aggregateAgentPoolRunKpi({ majorActions, spans }, relativeNow),
  }
}

function AgentPoolRow({
  task,
  nowMs,
  poolOriginMs,
  expanded,
  onToggleExpand,
  onDone,
}: Props) {
  const { ts } = useI18n()
  const [menuOpen, setMenuOpen] = useState(false)
  const skipToggleRef = useRef(false)
  const [selectedHistoryId, setSelectedHistoryId] = useState<string | null>(null)
  const [hydratedById, setHydratedById] = useState<Record<string, HydratedHistory>>({})
  const [loadingHistoryId, setLoadingHistoryId] = useState<string | null>(null)

  const history = useMemo(
    () =>
      task.history.map((entry) => hydratedById[entry.id] ?? entry),
    [task.history, hydratedById],
  )
  const selectedHistory =
    history.find((entry) => entry.id === selectedHistoryId) ?? null

  const stackCount = history.length
  const showDone = task.status !== 'reviewing'
  const expandLabel = expanded
    ? ts('agentFlow.pool.collapseFlow')
    : stackCount > 0
      ? ts('agentFlow.pool.expandFlowWithHistory', { count: stackCount })
      : ts('agentFlow.pool.expandFlow')

  const toggleExpand = () => onToggleExpand(task.taskId)

  const onHeaderMouseDown = () => {
    if (menuOpen) skipToggleRef.current = true
  }

  const onHeaderClick = () => {
    if (skipToggleRef.current) {
      skipToggleRef.current = false
      setMenuOpen(false)
      return
    }
    toggleExpand()
  }

  const onHeaderKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      toggleExpand()
    }
  }

  const onHeaderContextMenu = (event: MouseEvent<HTMLDivElement>) => {
    event.preventDefault()
    setMenuOpen(true)
  }

  const onDoneClick = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    onDone(task)
  }
  const missionText = task.missionBrief || task.title
  const contextLabel =
    task.source !== 'root' &&
    task.title &&
    task.title !== missionText &&
    task.title !== task.agent.displayName
      ? task.title
      : null
  const missionTurns = (task.missionDetail || missionText)
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  const missionHover = [
    task.agent.displayName,
    task.agent.roleLabel,
    missionTurns.length > 1
      ? ts('agentFlow.pool.missionHoverPrior', { text: missionTurns[0]! })
      : null,
    missionTurns.length > 1
      ? ts('agentFlow.pool.missionHoverCurrent', {
          text: missionTurns[missionTurns.length - 1]!,
        })
      : missionTurns[0] || missionText,
    contextLabel,
    task.modelLabel,
  ]
    .filter(Boolean)
    .join('\n')
  const displaySpans =
    selectedHistory && selectedHistory.spans.length > 0
      ? selectedHistory.spans
      : task.spans
  const displayOriginMs = selectedHistory?.originMs ?? poolOriginMs
  const displaySteps = selectedHistory?.flowSteps ?? task.flowSteps
  const displayDecisions = selectedHistory ? selectedHistory.decisions : task.decisions
  const displayAction = selectedHistory?.currentAction ?? task.currentAction
  const historyTrace = selectedHistory
    ? traceFromHistoryEntry(selectedHistory)
    : null
  const displayTask: AgentPoolTask = selectedHistory
    ? {
        ...task,
        majorActions: selectedHistory.majorActions ?? [],
        traceSpans: selectedHistory.traceSpans ?? [],
        decisions: selectedHistory.decisions ?? null,
        spans: displaySpans,
        originMs: displayOriginMs,
        currentAction: displayAction,
        flowSteps: displaySteps,
        trace: historyTrace,
        runKpi: historyTrace?.kpi ?? task.runKpi,
      }
    : { ...task, originMs: displayOriginMs }

  // Only lanes with a running status or an open span follow the live clock.
  const laneLive = !selectedHistory && taskNeedsLiveClock(task)

  const elapsedMs = laneElapsedMs({
    originMs: displayOriginMs,
    nowMs,
    spans: displaySpans,
    live: laneLive,
  })

  useEffect(() => {
    if (!selectedHistoryId) return
    const entry = history.find((item) => item.id === selectedHistoryId)
    if (!entry?.runId || entry.spans.length > 0) return
    if (hydratedById[entry.id]?.spans.length) return

    let cancelled = false
    const showLoading = window.setTimeout(() => {
      if (!cancelled) setLoadingHistoryId(entry.id)
    }, 300)

    void (async () => {
      try {
        const client = createWorkbenchClient()
        if (!client.getAgentRunEventSnapshot) return
        const snapshot = await client.getAgentRunEventSnapshot(entry.runId!)
        if (cancelled || snapshot.events.length === 0) return
        const rich = projectEntryFromEvents(entry, snapshot.events as AgentRunEvent[])
        setHydratedById((prev) => ({ ...prev, [entry.id]: rich }))
      } catch {
        // Keep thin index card — snapshot may be unavailable offline.
      } finally {
        window.clearTimeout(showLoading)
        if (!cancelled) setLoadingHistoryId(null)
      }
    })()

    return () => {
      cancelled = true
      window.clearTimeout(showLoading)
    }
  }, [selectedHistoryId, history, hydratedById])

  return (
    <article
      className={styles.row}
      data-task-id={task.taskId}
      data-definition-id={task.definitionId}
      data-status={task.status}
      data-source={task.source}
      data-mode={selectedHistory ? 'history' : 'live'}
    >
      <div
        className={styles.main}
        role="button"
        tabIndex={0}
        aria-expanded={expanded}
        aria-label={`${expandLabel} · ${ts('agentFlow.pool.missionAria', {
          agent: task.agent.displayName,
          mission: missionText,
        })}`}
        onMouseDown={onHeaderMouseDown}
        onClick={onHeaderClick}
        onKeyDown={onHeaderKeyDown}
        onContextMenu={onHeaderContextMenu}
      >
        <AgentPoolAgentAvatar agent={task.agent} modelLabel={task.modelLabel} />

        <div className={styles.agentBtnWrap}>
          <div className={styles.agentIdentity} title={missionHover}>
            <span className={styles.agentTitle}>{missionText}</span>
            <span className={styles.agentMetaRow}>
              <span className={styles.agentName}>{task.agent.displayName}</span>
              {contextLabel ? (
                <span className={styles.agentContext} title={contextLabel}>
                  {contextLabel}
                </span>
              ) : null}
              <span
                className={styles.statusBadge}
                data-status={task.status}
                data-pulse={
                  task.status === 'running' || task.status === 'continuing'
                    ? 'true'
                    : undefined
                }
              >
                {ts(`agentFlow.pool.status.${task.status}` as 'agentFlow.pool.status.running')}
              </span>
              {task.acceptance === 'accepted' ? (
                <span className={styles.acceptanceTag}>
                  {ts('agentFlow.pool.acceptanceAccepted')}
                </span>
              ) : null}
              {task.acceptance === 'rejected' ? (
                <span className={styles.acceptanceTag}>
                  {ts('agentFlow.pool.acceptanceRejected')}
                </span>
              ) : null}
            </span>
          </div>
          <AgentPoolJumpMenu
            task={task}
            open={menuOpen}
            onClose={() => setMenuOpen(false)}
          />
        </div>

        <div className={styles.lifeLine}>
          <div className={styles.lifeTop}>
            <AgentPoolDecisionPath
              tree={displayDecisions}
              currentAction={displayAction}
              live={laneLive}
            />
            <span className={styles.elapsed} title={ts('agentFlow.pool.elapsedLabel')}>
              {ts('agentFlow.pool.elapsed', { time: formatElapsed(elapsedMs) })}
            </span>
          </div>
        </div>

        {showDone ? (
          <Button
            size="sm"
            variant={
              task.status === 'awaiting_user_done' || task.status === 'complete'
                ? 'primary'
                : 'secondary'
            }
            onClick={onDoneClick}
            onKeyDown={(event) => event.stopPropagation()}
          >
            {ts('agentFlow.pool.done')}
          </Button>
        ) : (
          <span className={styles.reviewingBadge}>{ts('agentFlow.pool.reviewing')}</span>
        )}
      </div>

      <div className={styles.expandShell} data-open={expanded ? 'true' : undefined}>
        <div className={styles.expandInner}>
          {expanded ? (
            <div className={styles.expandBody}>
              <AgentPoolRowExpand
                task={displayTask}
                currentAction={displayAction}
                historySlot={
                  stackCount > 0 ? (
                    <AgentPoolHistoryStrip
                      task={{ ...task, history }}
                      selectedHistoryId={selectedHistoryId}
                      loadingHistoryId={loadingHistoryId}
                      onSelectHistory={(entry: AgentPoolHistoryEntry) => {
                        setSelectedHistoryId(entry.id)
                      }}
                      onSelectCurrent={() => setSelectedHistoryId(null)}
                    />
                  ) : null
                }
              />
            </div>
          ) : null}
        </div>
      </div>
    </article>
  )
}

export default memo(AgentPoolRow)
