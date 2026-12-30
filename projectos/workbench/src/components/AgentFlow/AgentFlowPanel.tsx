import { AgentFlowIcon } from '../ui/customIcons'
import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import type {
  AgentActionEvent,
  AgentDelegationEvent,
  AgentFlowStep,
  AgentRunRole,
  AgentRunScope,
  AgentRunEvent,
  AgentTransientTrace,
  ApplyResult,
  DelegateLiveWaitSnapshot,
  VerificationRunResult,
} from '@contracts/index'
import { formatElapsed } from './AgentPool/poolTiming'
import { useBottomDockStore } from '../../state/bottomDockStore'
import { useActivityStore } from '../../state/activityStore'
import { useWorkbenchStore } from '../../state/workbenchStore'
import { useI18n } from '../../i18n'
import AgentFlowStepRow from './AgentFlowStepRow'
import AgentFlowCorrectionRow from './AgentFlowCorrectionRow'
import AgentFlowInspector from './AgentFlowInspector'
import AgentActionRow from './AgentActionRow'
import AskTraceView from './AskTraceView'
import PlanTraceView from './PlanTraceView'
import AgentActivityDetails from './AgentActivityDetails'
import { AgentPoolPanel } from './AgentPool'
import { buildActivityLabels, projectAgentActivities } from './projectAgentActivities'
import RestrictedMarkdown from '../ChatPanel/RestrictedMarkdown'
import TabBar from '../ui/TabBar'
import Button from '../ui/Button'
import EmptyState from '../ui/EmptyState'
import AgentActivityIndicator from '../ui/AgentActivityIndicator'
import { useAgentFlowSampleStore } from './sample/agentFlowSampleStore'
import styles from './AgentFlowPanel.module.css'

interface Props {
  steps: AgentFlowStep[]
  status: string
  diffReady: boolean
  onReviewDiff: () => void
}

/**
 * What the flow says before any run exists. When the request failed before a run could start (the usual
 * reason for an empty flow after a person sent one), it says so and why, not just how the flow begins.
 */
export function emptyFlowCopy(
  startError: string | null,
  ts: (path: string) => string,
): { title: string; description: string } {
  return startError
    ? { title: ts('agentFlow.errorTitle'), description: startError }
    : { title: ts('agentFlow.emptyTitle'), description: ts('agentFlow.emptyDesc') }
}

export default function AgentFlowPanel({ steps, status, diffReady, onReviewDiff }: Props) {
  const agentFlowViewMode = useWorkbenchStore((s) => s.agentFlowViewMode)
  const setAgentFlowViewMode = useWorkbenchStore((s) => s.setAgentFlowViewMode)
  const selectedFlowStepId = useWorkbenchStore((s) => s.selectedFlowStepId)
  const setSelectedFlowStepId = useWorkbenchStore((s) => s.setSelectedFlowStepId)
  const flowInspectorFollowLive = useWorkbenchStore((s) => s.flowInspectorFollowLive)
  const setFlowInspectorFollowLive = useWorkbenchStore((s) => s.setFlowInspectorFollowLive)
  const liveFlowCorrections = useWorkbenchStore((s) => s.flowCorrections)
  const liveFlowActions = useWorkbenchStore((s) => s.flowActions)
  const liveFlowTransientTraces = useWorkbenchStore((s) => s.flowTransientTraces)
  const liveFlowDelegationEvents = useWorkbenchStore((s) => s.flowDelegationEvents)
  const liveDelegatedRunTraces = useWorkbenchStore((s) => s.delegatedRunTraces)
  const applyResult = useWorkbenchStore((s) => s.applyResult)
  const verificationResult = useWorkbenchStore((s) => s.verificationResult)
  const undoLoading = useWorkbenchStore((s) => s.undoLoading)
  const undoCurrentApply = useWorkbenchStore((s) => s.undoCurrentApply)
  const applyCurrentDiff = useWorkbenchStore((s) => s.applyCurrentDiff)
  const liveAgentFlowSubject = useWorkbenchStore((s) => s.agentFlowSubject)
  const startError = useWorkbenchStore((s) => s.error)
  const liveLatestAskTrace = useWorkbenchStore((s) => s.latestAskTrace)
  const latestPlanTrace = useWorkbenchStore((s) => s.latestPlanTrace)
  const messages = useWorkbenchStore((s) => s.messages)
  const liveChatMode = useWorkbenchStore((s) => s.chatMode)
  const liveActiveRunId = useWorkbenchStore((s) => s.activeRunId)
  const selectedActivityId = useWorkbenchStore((s) => s.selectedActivityId)
  const liveDebugSession = useWorkbenchStore((s) => s.debugSession)
  const livePendingPlan = useWorkbenchStore((s) => s.pendingPlan)
  const stopAgentRun = useWorkbenchStore((s) => s.stopAgentRun)
  const refineLoading = useWorkbenchStore((s) => s.refineLoading)
  const pushToast = useWorkbenchStore((s) => s.pushToast)
  const sampleEnabled = useAgentFlowSampleStore((s) => s.enabled)
  const sampleSnapshot = useAgentFlowSampleStore((s) => s.snapshot)
  const sampleCorrections = useAgentFlowSampleStore((s) => s.localCorrections)
  const { ts } = useI18n()

  const flowCorrections = sampleEnabled ? sampleCorrections : liveFlowCorrections
  const flowActions = sampleEnabled ? sampleSnapshot.flowActions : liveFlowActions
  const flowTransientTraces = sampleEnabled
    ? sampleSnapshot.flowTransientTraces
    : liveFlowTransientTraces
  const flowDelegationEvents = sampleEnabled
    ? sampleSnapshot.flowDelegationEvents
    : liveFlowDelegationEvents
  const delegatedRunTraces = sampleEnabled
    ? sampleSnapshot.delegatedRunTraces
    : liveDelegatedRunTraces
  const agentFlowSubject = sampleEnabled
    ? sampleSnapshot.agentFlowSubject
    : liveAgentFlowSubject
  const latestAskTrace = sampleEnabled ? sampleSnapshot.latestAskTrace : liveLatestAskTrace
  const chatMode = sampleEnabled ? sampleSnapshot.chatMode : liveChatMode
  const activeRunId = sampleEnabled ? sampleSnapshot.activeRunId : liveActiveRunId
  const debugSession = sampleEnabled ? sampleSnapshot.debugSession : liveDebugSession
  const effectiveRefineLoading = sampleEnabled ? false : refineLoading
  const effectiveApplyResult = sampleEnabled ? null : applyResult
  const effectiveVerificationResult = sampleEnabled ? null : verificationResult

  const activities = useMemo(() => projectAgentActivities({
    messages: sampleEnabled ? sampleSnapshot.messages : messages,
    latestAskTrace,
    latestPlanTrace: sampleEnabled ? null : latestPlanTrace,
    activeRunId,
    flowActions,
      flowTransientTraces,
      chatMode,
      flowSubject: agentFlowSubject,
      debugExploration: debugSession?.explorationTrace ?? null,
      ...(!sampleEnabled && livePendingPlan?.diagramRefs
        ? { planDiagramRefs: livePendingPlan.diagramRefs }
        : {}),
      ...(debugSession?.diagramRefs ? { debugDiagramRefs: debugSession.diagramRefs } : {}),
    }, buildActivityLabels(ts)), [
    sampleEnabled,
    sampleSnapshot,
    messages,
    latestAskTrace,
    latestPlanTrace,
    agentFlowSubject,
    activeRunId,
    flowActions,
    flowTransientTraces,
    chatMode,
    debugSession,
    livePendingPlan,
    ts,
  ])
  const activityDetails = (
    <AgentActivityDetails
      activities={activities.filter((activity) => !activity.phaseId)}
      selectedId={selectedActivityId}
    />
  )
  const timelineRef = useRef<HTMLDivElement>(null)
  const prevStepCount = useRef(steps.length)

  useEffect(() => {
    if (steps.length > prevStepCount.current && timelineRef.current) {
      const last = timelineRef.current.querySelector('[data-step]:last-child')
      last?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    }
    prevStepCount.current = steps.length
  }, [steps.length])

  const viewTabs = [
    { id: 'timeline', label: ts('agentFlow.timeline') },
    { id: 'pool', label: ts('agentFlow.pool.tab') },
  ]

  const renderShell = (statusLabel: ReactNode, body: ReactNode, footer?: ReactNode) => (
    <div className={styles.panel}>
      <div className={styles.header}>
        <h2>{ts('agentFlow.title')}</h2>
        <div className={styles.headerActions}>
          {typeof statusLabel === 'string' || typeof statusLabel === 'number' ? (
            <span className={styles.status}>{statusLabel}</span>
          ) : (
            statusLabel
          )}
        </div>
      </div>
      <TabBar
        tabs={viewTabs}
        activeId={agentFlowViewMode}
        onChange={(id) => setAgentFlowViewMode(id as 'timeline' | 'pool')}
        size="sm"
      />
      <div className={styles.panelBody}>{body}</div>
      {footer}
    </div>
  )

  // Pool is always reachable — even on empty / ask / plan / debug subjects.
  if (agentFlowViewMode === 'pool') {
    const poolStatus =
      agentFlowSubject === 'ask' && latestAskTrace
        ? ts(`agentFlow.status.${latestAskTrace.status}` as 'agentFlow.status.running')
        : agentFlowSubject === 'plan' && latestPlanTrace
          ? ts('plan.title')
          : agentFlowSubject === 'debug' && debugSession
            ? ts(`debug.phase.${debugSession.phase}` as 'debug.phase.align')
            : ts(`agentFlow.status.${status}` as 'agentFlow.status.running')
    return renderShell(poolStatus, <AgentPoolPanel />)
  }

  if (agentFlowSubject === 'ask' && latestAskTrace) {
    return renderShell(
      ts(`agentFlow.status.${latestAskTrace.status}` as 'agentFlow.status.running'),
      <>
        <AskTraceView trace={latestAskTrace} />
        {activityDetails}
      </>,
    )
  }

  if (agentFlowSubject === 'plan' && latestPlanTrace) {
    return renderShell(
      ts('plan.title'),
      <>
        <PlanTraceView trace={latestPlanTrace} />
        {activityDetails}
      </>,
    )
  }

  if (agentFlowSubject === 'debug' && debugSession) {
    return renderShell(
      ts(`debug.phase.${debugSession.phase}` as 'debug.phase.align'),
      <>
        <section className={styles.card}>
          <h3>{ts('debug.title')}</h3>
          <p>{debugSession.bugDescription}</p>
          <p>{ts('debug.hypotheses')}: {debugSession.hypotheses.length}</p>
          <p>{ts('debug.reproSteps')}: {debugSession.reproSteps.length}</p>
        </section>
        {activityDetails}
      </>,
    )
  }

  if (steps.length === 0 && status === 'error' && activities.length === 0) {
    return renderShell(
      ts('agentFlow.status.error'),
      <div data-agent-flow-run-missing={activeRunId ?? ''}>
        <EmptyState
          icon={<AgentFlowIcon size={16} />}
          title={ts('agentFlow.runMissingTitle')}
          description={ts('agentFlow.runMissingDesc')}
        />
      </div>,
    )
  }

  if (steps.length === 0 && status === 'idle' && activities.length === 0) {
    const empty = emptyFlowCopy(startError, ts)
    return renderShell(
      ts('agentFlow.status.idle'),
      <EmptyState
        icon={<AgentFlowIcon size={16} />}
        title={empty.title}
        description={empty.description}
      />,
    )
  }

  const selectedActivity = activities.find((activity) => activity.id === selectedActivityId)
  const inspectedStepId = resolveInspectedFlowStepId({
    steps,
    followLive: flowInspectorFollowLive,
    selectedFlowStepId,
    activityPhaseId: selectedActivity?.phaseId ?? null,
  })
  const inspectedStep = steps.find((step) => step.id === inspectedStepId) ?? null
  const stepCorrections = inspectedStep
    ? flowCorrections.filter((c) => c.stepId === inspectedStep.id)
    : []
  const inspectedActions = inspectedStep
    ? flowActions.filter((event) => event.phaseId === inspectedStep.id)
    : []
  const inspectedTraces = inspectedStep
    ? flowTransientTraces.filter((trace) => trace.phaseId === inspectedStep.id)
    : []
  const inspectedActivities = inspectedStep
    ? activities.filter((activity) => activity.phaseId === inspectedStep.id)
    : []
  const hasDelegationPlan = flowDelegationEvents.some((event) => event.type === 'plan_created')
  const delegatedTaskCount = flowDelegationEvents.filter(
    (event) => event.type === 'task_delegated',
  ).length

  const phaseTimeline = groupAgentFlowPhaseTrace(steps, flowActions, flowTransientTraces)
  const timelineItems = phaseTimeline.flatMap(({ step, actions: phaseActions, traces: phaseTraces }, i) => {
    const items: ReactNode[] = [
      <AgentFlowStepRow
        key={step.id}
        step={step}
        isLast={i === steps.length - 1 && !flowCorrections.some((c) => c.stepId === step.id)}
        index={i}
        onSelect={() => setSelectedFlowStepId(step.id)}
        selected={inspectedStepId === step.id}
        hasCorrection={flowCorrections.some((c) => c.stepId === step.id)}
      />,
    ]
    const phaseActivities = activities.filter((activity) => activity.phaseId === step.id)
    if (phaseActions.length > 0 || phaseTraces.length > 0 || phaseActivities.length > 0) {
      items.push(
        <button
          key={`${step.id}_marker`}
          type="button"
          className={styles.phaseMarker}
          onClick={() => setSelectedFlowStepId(step.id)}
          aria-label={`${step.label} · ${ts('agentFlow.inspector.openInspector')}`}
          data-phase-marker={step.id}
        >
          <span>
            {phaseActions.length > 0
              ? ts('agentFlow.inspector.phaseMarkerActions', { count: phaseActions.length })
              : null}
            {phaseActions.length > 0 && phaseTraces.length > 0 ? ' · ' : null}
            {phaseTraces.length > 0 ? ts('agentFlow.inspector.phaseMarkerReasoning') : null}
            {(phaseActions.length > 0 || phaseTraces.length > 0) && phaseActivities.length > 0
              ? ' · '
              : null}
            {phaseActivities.length > 0
              ? ts('agentFlow.inspector.openInspector')
              : null}
          </span>
        </button>,
      )
    }
    const corrections = flowCorrections.filter((c) => c.stepId === step.id)
    corrections.forEach((correction, ci) => {
      items.push(
        <AgentFlowCorrectionRow key={correction.id} correction={correction} index={i + ci + 1} />,
      )
    })
    return items
  })
  const unphasedActions = flowActions.filter((event) => !event.phaseId)
  const delegatedBatchAwaitingApply = status === 'awaiting_review' &&
    flowDelegationEvents.some((event) => event.type === 'task_delegated') &&
    flowActions.some((event) =>
      event.type === 'batch_validation_result' && event.payload.verdict === 'valid')

  const runStatus = (
    <>
      <span className={styles.status}>
        {ts(`agentFlow.status.${status}` as 'agentFlow.status.running')}
      </span>
      {status === 'running' || effectiveRefineLoading ? (
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={() => {
            if (sampleEnabled) {
              pushToast({ type: 'info', message: ts('agentFlow.sample.noBackend') })
              return
            }
            void stopAgentRun()
          }}
        >
          {ts('chat.stop')}
        </Button>
      ) : null}
    </>
  )

  const delegationTree = hasDelegationPlan ? (
    <DelegatedRunTree
      events={flowDelegationEvents}
      tracesByRun={delegatedRunTraces}
      live={status === 'running'}
      interrupted={status === 'interrupted'}
    />
  ) : null

  const primaryColumn = (
    <div className={styles.timeline} ref={timelineRef}>
      {activityDetails}
      {timelineItems}
      {hasDelegationPlan && (
        <button
          type="button"
          className={styles.delegationSummary}
          onClick={() => {
            const target = steps.find((step) => step.status === 'running') ?? steps[steps.length - 1]
            if (target) setSelectedFlowStepId(target.id)
          }}
          data-delegation-summary
        >
          {ts('agentFlow.inspector.delegationSummary', { count: delegatedTaskCount })}
          <span>{ts('agentFlow.inspector.openInspector')}</span>
        </button>
      )}
      {unphasedActions.length > 0 && (
        <section className={styles.actionTrace} aria-label={ts('agentFlow.actionTrace')}>
          <h3>{ts('agentFlow.actionTrace')}</h3>
          {unphasedActions.map((event) => (
            <AgentActionRow key={event.eventId} event={event} />
          ))}
        </section>
      )}
      {status === 'running' && steps.length === 0 && (
        <AgentActivityIndicator
          className={styles.runningHint}
          state="composing"
          label={ts('agentFlow.waitingFirstStep')}
        />
      )}
      {status === 'running' && steps.length > 0 && (
        <AgentActivityIndicator
          className={styles.runningHint}
          state="working"
          label={ts('agentFlow.streaming')}
        />
      )}
    </div>
  )

  const inspector = (
    <AgentFlowInspector
      step={inspectedStep}
      followLive={flowInspectorFollowLive}
      corrections={stepCorrections}
      actions={inspectedActions}
      traces={inspectedTraces}
      activities={inspectedActivities}
      selectedActivityId={selectedActivityId}
      delegationContent={delegationTree}
      onFollowLive={() => setFlowInspectorFollowLive(true)}
      onClearSelection={() => setSelectedFlowStepId(null)}
    />
  )

  const runBody = (
    <div className={styles.runBody}>
      {effectiveApplyResult?.applied && effectiveVerificationResult && (
        <AutomaticApplySummary
          applyResult={effectiveApplyResult}
          verificationResult={effectiveVerificationResult}
          onReviewDiff={onReviewDiff}
        />
      )}
      <div className={styles.split} data-agent-flow-split>
        <div className={styles.primary}>{primaryColumn}</div>
        <div className={styles.inspectorPane}>{inspector}</div>
      </div>
    </div>
  )

  const runFooter = (
    <>
      {diffReady && !effectiveApplyResult?.applied && (
        <div className={styles.footer}>
          <Button className={styles.reviewBtnPulse} onClick={onReviewDiff}>
            {ts('agentFlow.reviewDiff')}
          </Button>
        </div>
      )}
      {delegatedBatchAwaitingApply && !effectiveApplyResult && (
        <div className={styles.footer}>
          <Button
            onClick={() => {
              if (sampleEnabled) {
                pushToast({ type: 'info', message: ts('agentFlow.sample.noBackend') })
                return
              }
              void applyCurrentDiff()
            }}
          >
            {ts('agentFlow.applyTransactionGroup')}
          </Button>
        </div>
      )}
      {effectiveApplyResult?.backupId && effectiveApplyResult.outcome === 'applied' && (
        <div className={styles.footer}>
          <Button
            onClick={() => {
              if (sampleEnabled) {
                pushToast({ type: 'info', message: ts('agentFlow.sample.noBackend') })
                return
              }
              void undoCurrentApply()
            }}
            disabled={undoLoading}
          >
            {undoLoading ? ts('diff.undoing') : ts('agentFlow.undoTransactionGroup')}
          </Button>
        </div>
      )}
    </>
  )

  return renderShell(runStatus, runBody, runFooter)
}

export function AutomaticApplySummary({
  applyResult,
  verificationResult,
  onReviewDiff,
}: {
  applyResult: ApplyResult
  verificationResult: VerificationRunResult
  onReviewDiff: () => void
}) {
  const { ts } = useI18n()
  const openActivity = () => {
    useActivityStore.getState().setActiveChannel('verification')
    useBottomDockStore.getState().setActiveView('activity')
  }
  return (
    <section className={styles.automaticSummary} data-agent-flow="automatic-apply-summary">
      <strong>
        {ts('agentFlow.automaticApplySummary', {
          count: applyResult.filesChanged.length,
          status: ts(`diff.verification_${verificationResult.status}` as 'diff.verification_passed'),
        })}
      </strong>
      <div className={styles.automaticSummaryActions}>
        <Button onClick={onReviewDiff}>{ts('agentFlow.reviewAppliedDiff')}</Button>
        <Button variant="secondary" onClick={openActivity}>
          {ts('activity.viewFullLog')}
        </Button>
      </div>
    </section>
  )
}

interface DelegatedTraceView {
  taskId: string
  filePath: string
  nodeId?: string
  parentRunId?: string
  rootRunId?: string
  targetKind?: 'planner' | 'leaf-file'
  scopeKind?: AgentRunScope['kind']
  role?: AgentRunRole
  events: AgentRunEvent[]
  transientTraces: AgentTransientTrace[]
}

export function DelegatedRunTree({
  events,
  tracesByRun,
  live = true,
  interrupted = false,
  liveWaitSnapshot = null,
}: {
  events: AgentDelegationEvent[]
  tracesByRun: Record<string, DelegatedTraceView>
  /** False once the run has ended or was stopped: a task with no outcome is then stopped, not running. */
  live?: boolean
  /** The app was closed or killed mid-run: such a task was interrupted, and one never reached did not start. */
  interrupted?: boolean
  /** Optional override for tests; otherwise read from the workbench store. */
  liveWaitSnapshot?: DelegateLiveWaitSnapshot | null
}) {
  const { ts } = useI18n()
  const plan = events.find((event) => event.type === 'plan_created')?.payload.plan
  const parentRunId = plan && 'parentRunId' in plan ? plan.parentRunId : undefined
  const storeSnapshot = useWorkbenchStore((s) => s.delegateLiveWaitSnapshot)
  const refreshDelegateLiveWaitSnapshot = useWorkbenchStore((s) => s.refreshDelegateLiveWaitSnapshot)
  const clearDelegateLiveWaitSnapshot = useWorkbenchStore((s) => s.clearDelegateLiveWaitSnapshot)
  const snapshot = liveWaitSnapshot ?? (
    parentRunId && storeSnapshot?.parentRunId === parentRunId ? storeSnapshot : null
  )

  useEffect(() => {
    if (!live || !parentRunId) {
      clearDelegateLiveWaitSnapshot()
      return
    }
    let cancelled = false
    const poll = () => {
      if (cancelled) return
      void refreshDelegateLiveWaitSnapshot(parentRunId)
    }
    poll()
    const timer = window.setInterval(poll, 1_000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [live, parentRunId, refreshDelegateLiveWaitSnapshot, clearDelegateLiveWaitSnapshot])

  const delegated = events.filter(
    (event): event is Extract<AgentDelegationEvent, { type: 'task_delegated' }> =>
      event.type === 'task_delegated',
  )
  if (!plan) return null

  const rootRole = 'parentScope' in plan
    ? plannerRoleForScope(plan.parentScope.kind)
    : 'node_planner'
  const showLiveWait = live && snapshot && snapshot.children.length > 0

  return (
    <section
      className={styles.delegationTree}
      aria-label={ts('agentFlow.delegationTree')}
      role="tree"
      data-run-role={rootRole}
    >
      <header>
        <div className={styles.delegationPlanHeading}>
          <strong>{ts('agentFlow.delegationPlan')}</strong>
          <span className={styles.runRole}>{agentRoleLabel(ts, rootRole)}</span>
        </div>
        <span>{plan.objective}</span>
      </header>
      {showLiveWait ? (
        <DelegateLiveWaitView snapshot={snapshot} />
      ) : null}
      {delegated.length === 0 && (
        <p className={styles.emptyDelegation}>{ts('agentFlow.delegationEmpty')}</p>
      )}
      <div role="group" className={styles.delegatedChildren}>
        {delegated.map((event) => (
          <DelegatedRunNode
            key={event.payload.childRunId}
            event={event}
            parentEvents={events}
            tracesByRun={tracesByRun}
            depth={1}
            ancestorRunIds={new Set<string>()}
            live={live}
            interrupted={interrupted}
          />
        ))}
      </div>
    </section>
  )
}

export function DelegateLiveWaitView({
  snapshot,
}: {
  snapshot: DelegateLiveWaitSnapshot
}) {
  const { ts } = useI18n()
  return (
    <section
      className={styles.liveWait}
      aria-label={ts('agentFlow.liveWait.title')}
      data-delegate-live-wait=""
      data-waiting-count={snapshot.waitingCount}
    >
      <div className={styles.liveWaitHeader}>
        <span>{ts('agentFlow.liveWait.title')}</span>
        <span className={styles.liveWaitCount}>{snapshot.waitingCount}</span>
      </div>
      {snapshot.children.length === 0 ? (
        <p className={styles.emptyDelegation}>{ts('agentFlow.liveWait.empty')}</p>
      ) : (
        <ul className={styles.liveWaitList}>
          {snapshot.children.map((child) => (
            <li
              key={child.taskId}
              className={styles.liveWaitItem}
              data-live-wait-child={child.runId}
              data-live-wait-status={child.status}
            >
              <span className={styles.liveWaitName} title={child.name}>{child.name}</span>
              <span className={styles.liveWaitStatus} data-status={child.status}>
                {ts(`agentFlow.liveWait.status.${child.status}`)}
              </span>
              <span
                className={styles.liveWaitElapsed}
                title={ts('agentFlow.liveWait.elapsed', { time: formatElapsed(child.elapsedMs) })}
              >
                {formatElapsed(child.elapsedMs)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function DelegatedRunNode({
  event,
  parentEvents,
  tracesByRun,
  depth,
  ancestorRunIds,
  live,
  interrupted,
}: {
  event: Extract<AgentDelegationEvent, { type: 'task_delegated' }>
  parentEvents: AgentDelegationEvent[]
  tracesByRun: Record<string, DelegatedTraceView>
  depth: number
  ancestorRunIds: Set<string>
  live: boolean
  interrupted: boolean
}) {
  const { ts } = useI18n()
  const runId = event.payload.childRunId
  const trace = tracesByRun[runId]
  const childEvents = trace?.events ?? []
  const childDelegationEvents = childEvents.filter(
    (candidate): candidate is AgentDelegationEvent => isDelegationEvent(candidate),
  )
  const delegated = childDelegationEvents.filter(
    (candidate): candidate is Extract<AgentDelegationEvent, { type: 'task_delegated' }> =>
      candidate.type === 'task_delegated',
  )
  const childSteps = collectRunSteps(childEvents)
  const childActions = childEvents.filter(isActionEvent)
  const unphasedChildActions = childActions.filter((action) => !action.phaseId)
  const childTraces = trace?.transientTraces ?? []
  const plan = childDelegationEvents.find(
    (candidate): candidate is Extract<AgentDelegationEvent, { type: 'plan_created' }> =>
      candidate.type === 'plan_created',
  )?.payload.plan
  const role = trace?.role ?? inferDelegatedRole(event)
  const scopeKind = trace?.scopeKind ?? inferDelegatedScope(event)
  const status = resolveDelegatedRunStatus(parentEvents, runId, live, interrupted)
  const nextAncestors = new Set(ancestorRunIds)
  const hasCycle = nextAncestors.has(runId)
  nextAncestors.add(runId)

  return (
    <article
      className={styles.delegatedChild}
      key={runId}
      role="treeitem"
      aria-level={depth}
      data-tree-depth={depth}
      data-child-run={runId}
      data-child-outcome={status}
      data-run-role={role}
      data-scope-kind={scopeKind}
    >
      <div className={styles.delegatedChildHeader}>
        <div>
          <strong>{'filePath' in event.payload
            ? event.payload.filePath
            : event.payload.nodeId}</strong>
          <small>{event.payload.taskId}</small>
          <span className={styles.runMetadata}>
            <span className={styles.runRole}>{agentRoleLabel(ts, role)}</span>
            <span>{scopeLabel(ts, scopeKind)}</span>
          </span>
        </div>
        <span className={styles.statusBadge} data-run-status={status}>
          {runStatusLabel(ts, status)}
        </span>
      </div>

      {plan && (
        <div className={styles.childPlan} data-delegation-plan={plan.planId}>
          <strong>{ts('agentFlow.delegationPlan')}</strong>
          <span>{plan.objective}</span>
        </div>
      )}

      {groupAgentFlowPhaseTrace(childSteps, childActions, childTraces).map(
        ({ step, actions, traces }) => (
          <div className={styles.childPhase} key={step.id}>
            <AgentFlowStepRow
              step={step}
              isLast={false}
              index={0}
              onSelect={() => undefined}
              selected={false}
              hasCorrection={false}
            />
            {(actions.length > 0 || traces.length > 0) && (
              <section className={styles.phaseTrace}>
                {actions.map((action) => (
                  <AgentActionRow key={action.eventId} event={action} />
                ))}
                {traces.map((reasoning) => (
                  <TransientReasoningTrace key={reasoning.traceId} trace={reasoning} />
                ))}
              </section>
            )}
          </div>
        ),
      )}
      {unphasedChildActions.map((action) => (
        <AgentActionRow key={action.eventId} event={action} />
      ))}

      {hasCycle && (
        <p className={styles.emptyDelegation}>{ts('agentFlow.delegationCycle')}</p>
      )}
      {!hasCycle && delegated.length > 0 && (
        <div role="group" className={styles.delegatedChildren}>
          {delegated.map((childEvent) => (
            <DelegatedRunNode
              key={childEvent.payload.childRunId}
              event={childEvent}
              parentEvents={childDelegationEvents}
              tracesByRun={tracesByRun}
              depth={depth + 1}
              ancestorRunIds={nextAncestors}
              live={live}
              interrupted={interrupted}
            />
          ))}
        </div>
      )}
    </article>
  )
}

type DelegatedRunStatus =
  | 'pending'
  | 'running'
  | 'stopped'
  | 'interrupted'
  | 'not_started'
  | 'awaiting_review'
  | 'complete'
  | 'blocked'
  | 'error'
  | 'applied'
  | 'not_applied'
  | 'recovery_required'

function resolveDelegatedRunStatus(
  parentEvents: AgentDelegationEvent[],
  childRunId: string,
  live: boolean,
  interrupted = false,
): DelegatedRunStatus {
  const outcome = parentEvents.find(
    (candidate) => candidate.type === 'child_run_outcome' &&
      candidate.payload.childRunId === childRunId,
  )
  if (outcome?.type === 'child_run_outcome') return outcome.payload.status
  const completed = parentEvents.find(
    (candidate) => candidate.type === 'child_run_completed' &&
      candidate.payload.childRunId === childRunId,
  )
  if (completed?.type === 'child_run_completed') {
    const category = completed.payload.failureCategory
    // Stop/decline skip reports status "error" + failureCategory cancelled — show stopped, not error.
    if (category === 'cancelled' || category === 'operation_cancelled') return 'stopped'
    return completed.payload.status
  }
  const started = parentEvents.some(
    (candidate) => candidate.type === 'child_run_started' &&
      candidate.payload.childRunId === childRunId,
  )
  // A task that started but never reported an outcome cannot still be running once the run is not
  // live: it was stopped. The stream is closed on Stop, so no event will ever say so.
  if (started) return live ? 'running' : interrupted ? 'interrupted' : 'stopped'
  // A task that was never reached cannot still be waiting once nothing is running.
  return live ? 'pending' : 'not_started'
}

function isDelegationEvent(event: AgentRunEvent): event is AgentDelegationEvent {
  return event.type === 'plan_created' ||
    event.type === 'task_delegated' ||
    event.type === 'child_run_started' ||
    event.type === 'child_run_completed' ||
    event.type === 'plan_completed' ||
    event.type === 'plan_partially_completed' ||
    event.type === 'child_run_outcome'
}

function inferDelegatedRole(
  event: Extract<AgentDelegationEvent, { type: 'task_delegated' }>,
): AgentRunRole {
  if (!('targetKind' in event.payload) || event.payload.targetKind === 'leaf-file') {
    if ('operation' in event.payload && event.payload.operation === 'create') {
      return 'leaf_file_creator'
    }
    if ('operation' in event.payload && event.payload.operation === 'delete') {
      return 'leaf_file_deleter'
    }
    return 'leaf_file_editor'
  }
  return plannerRoleForScope(event.payload.level)
}

function inferDelegatedScope(
  event: Extract<AgentDelegationEvent, { type: 'task_delegated' }>,
): AgentRunScope['kind'] {
  if (!('targetKind' in event.payload) || event.payload.targetKind === 'leaf-file') {
    if ('operation' in event.payload && event.payload.operation === 'create') return 'leaf-create'
    if ('operation' in event.payload && event.payload.operation === 'delete') return 'leaf-delete'
    return 'leaf-file'
  }
  return event.payload.level
}

function plannerRoleForScope(
  scope: 'global' | 'context' | 'container' | 'component',
): Extract<AgentRunRole, 'global' | 'context_planner' | 'container_planner' | 'node_planner'> {
  if (scope === 'global') return 'global'
  if (scope === 'context') return 'context_planner'
  if (scope === 'container') return 'container_planner'
  return 'node_planner'
}

function agentRoleLabel(
  ts: ReturnType<typeof useI18n>['ts'],
  role: AgentRunRole,
) {
  return ts(`agentFlow.roles.${role}` as 'agentFlow.roles.global')
}

function scopeLabel(
  ts: ReturnType<typeof useI18n>['ts'],
  scope: AgentRunScope['kind'],
) {
  return ts(`agentFlow.scopes.${scope}` as 'agentFlow.scopes.global')
}

function runStatusLabel(
  ts: ReturnType<typeof useI18n>['ts'],
  status: DelegatedRunStatus,
) {
  return ts(`agentFlow.runOutcome.${status}` as 'agentFlow.runOutcome.pending')
}

function collectRunSteps(events: AgentRunEvent[]): AgentFlowStep[] {
  const steps: AgentFlowStep[] = []
  for (const event of events) {
    if (
      (event.type === 'step_started' ||
        event.type === 'step_completed' ||
        event.type === 'step_failed') &&
      event.step
    ) {
      const status = event.type === 'step_failed'
        ? 'error'
        : event.type === 'step_completed'
          ? 'complete'
          : 'running'
      const next = { ...event.step, status } as AgentFlowStep
      const index = steps.findIndex((step) => step.id === next.id)
      if (index >= 0) steps[index] = next
      else steps.push(next)
    }
  }
  return steps
}

function isActionEvent(event: AgentRunEvent): event is AgentActionEvent {
  return event.type === 'context_assembled' ||
    event.type === 'context_attached' ||
    event.type === 'file_read' ||
    event.type === 'model_request' ||
    event.type === 'mcp_tool_call' ||
    event.type === 'tool_policy_decision' ||
    event.type === 'edit_plan_created' ||
    event.type === 'proposal_validation_result' ||
    event.type === 'batch_validation_result' ||
    event.type === 'decision_summary' ||
    event.type === 'diff_proposed' ||
    event.type === 'apply_result' ||
    event.type === 'verification_result' ||
    event.type === 'initialization_tranche_progress' ||
    event.type === 'memory_index_bound'
}

export function groupAgentFlowPhaseTrace(
  steps: AgentFlowStep[],
  actions: AgentActionEvent[],
  traces: AgentTransientTrace[],
) {
  return steps.map((step) => ({
    step,
    actions: actions.filter((event) => event.phaseId === step.id),
    traces: traces.filter((trace) => trace.phaseId === step.id),
  }))
}

/** Pure selection rules for the Agent Flow inspector (follow-live vs pinned). */
export function resolveInspectedFlowStepId(input: {
  steps: Array<Pick<AgentFlowStep, 'id' | 'status'>>
  followLive: boolean
  selectedFlowStepId: string | null
  activityPhaseId: string | null
}): string | null {
  const runningStepId = input.steps.find((step) => step.status === 'running')?.id ?? null
  if (input.followLive) {
    return runningStepId ?? input.activityPhaseId ?? null
  }
  return input.selectedFlowStepId ?? input.activityPhaseId ?? runningStepId ?? null
}

function TransientReasoningTrace({ trace }: { trace: AgentTransientTrace }) {
  const { ts } = useI18n()
  return (
    <details className={styles.reasoningTrace} data-transient-trace="provider_reasoning">
      <summary>{ts('agentFlow.askReasoningTitle')}</summary>
      {trace.truncated && (
        <p className={styles.reasoningNotice}>{ts('agentFlow.askReasoningTruncated')}</p>
      )}
      <RestrictedMarkdown>{trace.content}</RestrictedMarkdown>
    </details>
  )
}
