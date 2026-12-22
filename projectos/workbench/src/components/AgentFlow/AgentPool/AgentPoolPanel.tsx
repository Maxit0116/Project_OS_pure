import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { modelProfileLabel, type AgentDefinition, type ChatMessage } from '@contracts/index'
import { Layers, Pause, Play } from 'lucide-react'
import { useI18n } from '../../../i18n'
import { useChatSessionStore } from '../../../state/chatSessionStore'
import { useWorkbenchStore } from '../../../state/workbenchStore'
import EmptyState from '../../ui/EmptyState'
import {
  agentPoolOverlayFromStore,
  useAgentPoolStore,
} from './agentPoolStore'
import AgentPoolRow from './AgentPoolRow'
import {
  projectAgentPool,
  taskNeedsLiveClock,
  type AgentPoolTask,
} from './projectAgentPool'
import { useAgentPoolNow } from './useAgentPoolNow'
import { useAgentFlowSampleStore } from '../sample/agentFlowSampleStore'
import styles from './AgentPoolPanel.module.css'

/** Lanes that need no live clock get a constant so memoized rows skip re-rendering. */
const IDLE_NOW_MS = 0

interface SessionLaneContext {
  userPrompts: string[]
  agentDefinitionId: string | null
  agentDisplayName: string | null
  agentRoleLabel: string | null
}

function userPromptsFromMessages(messages: readonly ChatMessage[]): string[] {
  return messages
    .filter((message) => message.role === 'user')
    .map((message) => message.content.trim())
    .filter(Boolean)
}

export default function AgentPoolPanel() {
  const { ts } = useI18n()
  const sampleEnabled = useAgentFlowSampleStore((s) => s.enabled)
  const sampleSnapshot = useAgentFlowSampleStore((s) => s.snapshot)
  const sampleOverlay = useAgentFlowSampleStore((s) => s.poolOverlay)
  const sampleExpandedTaskIds = useAgentFlowSampleStore((s) => s.expandedTaskIds)
  const toggleSampleExpanded = useAgentFlowSampleStore((s) => s.toggleExpandedTaskId)
  const startSampleReview = useAgentFlowSampleStore((s) => s.startSampleReview)
  const pushToast = useWorkbenchStore((s) => s.pushToast)

  const activeRunId = useWorkbenchStore((s) => s.activeRunId)
  const flowStatus = useWorkbenchStore((s) => s.flowStatus)
  const steps = useWorkbenchStore((s) => s.flowSteps)
  const flowActions = useWorkbenchStore((s) => s.flowActions)
  const flowDelegationEvents = useWorkbenchStore((s) => s.flowDelegationEvents)
  const delegatedRunTraces = useWorkbenchStore((s) => s.delegatedRunTraces)
  const settings = useWorkbenchStore((s) => s.settings)
  const selectedModelProfileId = useWorkbenchStore((s) => s.selectedModelProfileId)
  const messages = useWorkbenchStore((s) => s.messages)
  const client = useWorkbenchStore((s) => s.client)
  const project = useWorkbenchStore((s) => s.project)
  const activeAgentDefinitionId = useWorkbenchStore((s) => s.activeAgentDefinitionId)
  const activeAgentDisplayName = useWorkbenchStore((s) => s.activeAgentDisplayName)
  const chatSessionId = useChatSessionStore((s) => s.activeSessionId)
  const heads = useChatSessionStore((s) => s.heads)
  const [workforceAgents, setWorkforceAgents] = useState<AgentDefinition[]>([])
  const [sessionLaneContext, setSessionLaneContext] = useState<
    Record<string, SessionLaneContext>
  >({})

  const removedTaskIds = useAgentPoolStore((s) => s.removedTaskIds)
  const reviewingTaskId = useAgentPoolStore((s) => s.reviewingTaskId)
  const continuingTaskIds = useAgentPoolStore((s) => s.continuingTaskIds)
  const historyByTaskId = useAgentPoolStore((s) => s.historyByTaskId)
  const acceptanceByTaskId = useAgentPoolStore((s) => s.acceptanceByTaskId)
  const expandedTaskIds = useAgentPoolStore((s) => s.expandedTaskIds)
  const composeSubagents = useAgentPoolStore((s) => s.composeSubagents)
  const activePoolRunId = useAgentPoolStore((s) => s.activePoolRunId)
  const ensureDiskPoolRun = useAgentPoolStore((s) => s.ensureDiskPoolRun)
  const hydrateTaskHistoryFromDisk = useAgentPoolStore(
    (s) => s.hydrateTaskHistoryFromDisk,
  )

  useEffect(() => {
    if (sampleEnabled) return
    void ensureDiskPoolRun({
      rootRunId: activeRunId,
      sessionId: chatSessionId,
      definitionId: chatSessionId
        ? `def_root_${chatSessionId}`
        : 'def_root_workspace',
      title: 'Agent run',
    })
  }, [sampleEnabled, activeRunId, chatSessionId, ensureDiskPoolRun])

  const selectedModel = settings?.modelProfiles.find(
    (profile) => profile.id === selectedModelProfileId,
  )
  const modelLabel = selectedModel
    ? modelProfileLabel(selectedModel)
    : ts('chat.executionModel')
  const generalAgentName = ts('agentFlow.pool.generalAgent')
  const followUpLabel = ts('agentFlow.pool.missionFollowUp')
  const missionEmptyLabel = ts('agentFlow.pool.missionEmpty')
  const activeUserPrompts = useMemo(() => userPromptsFromMessages(messages), [messages])
  const workforceById = useMemo(() => {
    const map = new Map<string, AgentDefinition>()
    for (const agent of workforceAgents) map.set(agent.definitionId, agent)
    return map
  }, [workforceAgents])
  const activeAgent = useMemo(() => {
    if (!activeAgentDefinitionId) return null
    const listed = workforceById.get(activeAgentDefinitionId)
    return {
      definitionId: activeAgentDefinitionId,
      displayName: listed?.config.displayName ?? activeAgentDisplayName,
      roleLabel: listed?.config.roleLabel ?? listed?.config.role ?? null,
    }
  }, [activeAgentDefinitionId, activeAgentDisplayName, workforceById])

  useEffect(() => {
    if (sampleEnabled || !project || !client.listWorkforceAgents) return
    let cancelled = false
    void client
      .listWorkforceAgents({ projectId: project.projectId })
      .then((result) => {
        if (!cancelled) setWorkforceAgents(result.agents)
      })
      .catch(() => {
        if (!cancelled) setWorkforceAgents([])
      })
    return () => {
      cancelled = true
    }
  }, [client, project, sampleEnabled])

  const otherSessionKey = useMemo(
    () =>
      heads
        .filter(
          (head) =>
            head.id !== chatSessionId &&
            (head.status === 'running' || head.status === 'awaiting_review'),
        )
        .map((head) => `${encodeURIComponent(head.id)}|${head.lastUpdatedAt}`)
        .sort()
        .join(';'),
    [heads, chatSessionId],
  )

  useEffect(() => {
    if (sampleEnabled || !project || !otherSessionKey) {
      if (!otherSessionKey) setSessionLaneContext({})
      return
    }
    let cancelled = false
    const ids = otherSessionKey
      .split(';')
      .map((item) => decodeURIComponent(item.split('|')[0] ?? ''))
      .filter(Boolean)
    void Promise.all(
      ids.map(async (sessionId) => {
        const record = await client.getChatSession(project.projectId, sessionId)
        if (!record) return [sessionId, null] as const
        const definitionId = record.snapshot?.activeAgentDefinitionId ?? null
        const listed = definitionId ? workforceById.get(definitionId) : undefined
        return [
          sessionId,
          {
            userPrompts: userPromptsFromMessages(record.messages),
            agentDefinitionId: definitionId,
            agentDisplayName: listed?.config.displayName ?? null,
            agentRoleLabel: listed?.config.roleLabel ?? listed?.config.role ?? null,
          } satisfies SessionLaneContext,
        ] as const
      }),
    )
      .then((entries) => {
        if (cancelled) return
        const next: Record<string, SessionLaneContext> = {}
        for (const [sessionId, context] of entries) {
          if (context) next[sessionId] = context
        }
        setSessionLaneContext(next)
      })
      .catch(() => {
        if (!cancelled) setSessionLaneContext({})
      })
    return () => {
      cancelled = true
    }
  }, [client, project, sampleEnabled, otherSessionKey, workforceById])

  const liveTasks = useMemo(
    () =>
      sampleEnabled
        ? []
        : projectAgentPool({
            activeRunId,
            flowStatus,
            steps,
            flowActions,
            flowDelegationEvents,
            delegatedRunTraces,
            modelLabel,
            modelId: selectedModelProfileId,
            chatSessionId,
            poolRunId: activePoolRunId,
            overlay: agentPoolOverlayFromStore({
              removedTaskIds,
              reviewingTaskId,
              continuingTaskIds,
              historyByTaskId,
              acceptanceByTaskId,
            }),
            workingSessions: heads.map((head) => {
              const context = sessionLaneContext[head.id]
              return {
                id: head.id,
                title: head.title,
                status: head.status,
                responsibility: head.responsibility,
                userPrompts: context?.userPrompts,
                agentDefinitionId: context?.agentDefinitionId,
                agentDisplayName: context?.agentDisplayName,
                agentRoleLabel: context?.agentRoleLabel,
              }
            }),
            composeSubagents,
            generalAgentName,
            activeAgent,
            userPrompts: activeUserPrompts,
            followUpLabel,
            missionEmptyLabel,
          }),
    [
      sampleEnabled,
      activeRunId,
      flowStatus,
      steps,
      flowActions,
      flowDelegationEvents,
      delegatedRunTraces,
      modelLabel,
      selectedModelProfileId,
      chatSessionId,
      activePoolRunId,
      removedTaskIds,
      reviewingTaskId,
      continuingTaskIds,
      historyByTaskId,
      acceptanceByTaskId,
      heads,
      composeSubagents,
      generalAgentName,
      activeAgent,
      activeUserPrompts,
      followUpLabel,
      missionEmptyLabel,
      sessionLaneContext,
    ],
  )

  const sampleTasks = useMemo(
    () =>
      sampleEnabled
        ? projectAgentPool({
            ...sampleSnapshot.poolInput,
            overlay: sampleOverlay,
            generalAgentName,
            followUpLabel,
            missionEmptyLabel,
          })
        : [],
    [sampleEnabled, sampleSnapshot, sampleOverlay, generalAgentName, followUpLabel, missionEmptyLabel],
  )

  const tasks = sampleEnabled ? sampleTasks : liveTasks
  const rowExpandedIds = sampleEnabled ? sampleExpandedTaskIds : expandedTaskIds

  const [clockPaused, setClockPaused] = useState(false)
  const nowMs = useAgentPoolNow(tasks, clockPaused)
  const poolOriginMs = useMemo(() => {
    if (sampleEnabled && sampleSnapshot.poolInput.poolOriginMs != null) {
      return sampleSnapshot.poolInput.poolOriginMs
    }
    const origins = tasks
      .map((task) => task.originMs)
      .filter((value): value is number => Number.isFinite(value))
    return origins.length > 0 ? Math.min(...origins) : Date.now()
  }, [sampleEnabled, sampleSnapshot, tasks])

  const historyHydrationKey = useMemo(
    () =>
      sampleEnabled
        ? ''
        : tasks
            .map((task) => `${task.taskId}|${task.definitionId}|${task.runId ?? ''}`)
            .sort()
            .join(';'),
    [sampleEnabled, tasks],
  )

  useEffect(() => {
    if (sampleEnabled || !historyHydrationKey) return
    for (const task of tasks) {
      if (!task.definitionId) continue
      void hydrateTaskHistoryFromDisk({
        taskId: task.taskId,
        definitionId: task.definitionId,
        activeRunId: task.runId,
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by historyHydrationKey
  }, [historyHydrationKey, hydrateTaskHistoryFromDisk, sampleEnabled])

  const summary = useMemo(() => {
    let running = 0
    let awaiting = 0
    let errors = 0
    for (const task of tasks) {
      if (task.status === 'running' || task.status === 'continuing') running += 1
      if (task.status === 'awaiting_user_done') awaiting += 1
      if (task.status === 'error') errors += 1
    }
    return { total: tasks.length, running, awaiting, errors }
  }, [tasks])

  // A pause only makes sense while something is live; never carry it into the next run.
  useEffect(() => {
    if (summary.running === 0) setClockPaused(false)
  }, [summary.running])

  const handleDone = (task: AgentPoolTask) => {
    if (sampleEnabled) {
      startSampleReview(task)
      pushToast({ type: 'info', message: ts('agentFlow.sample.noBackend') })
      return
    }
    useAgentPoolStore.getState().startReview(task)
    useWorkbenchStore.setState({ rightPanelTab: 'chat', rightPanelOpen: true })
    if (task.chatSessionId) {
      const sessions = useChatSessionStore.getState()
      if (sessions.activeSessionId !== task.chatSessionId) {
        void sessions.switchSession(task.chatSessionId)
      }
    }
  }
  // Stable callbacks keep memoized rows from re-rendering on every clock tick.
  const handleDoneRef = useRef(handleDone)
  handleDoneRef.current = handleDone
  const onDone = useCallback((task: AgentPoolTask) => handleDoneRef.current(task), [])
  const onToggleExpand = useCallback(
    (taskId: string) => {
      if (sampleEnabled) toggleSampleExpanded(taskId)
      else useAgentPoolStore.getState().toggleExpandedTaskId(taskId)
    },
    [sampleEnabled, toggleSampleExpanded],
  )
  if (tasks.length === 0) {
    return (
      <EmptyState
        icon={<Layers size={16} />}
        title={ts('agentFlow.pool.emptyTitle')}
        description={ts('agentFlow.pool.emptyDesc')}
      />
    )
  }

  const isLive = summary.running > 0
  const poolRunTitle = sampleEnabled
    ? sampleSnapshot.poolInput.poolRunId ?? undefined
    : activePoolRunId ?? undefined

  return (
    <div
      className={styles.panel}
      aria-label={ts('agentFlow.pool.title')}
      data-agent-flow-sample-pool={sampleEnabled ? 'on' : 'off'}
    >
      <div className={styles.header}>
        <div className={styles.titleBlock}>
          <h2 className={styles.title}>{ts('agentFlow.pool.title')}</h2>
          {isLive ? (
            <span className={styles.liveBadge} title={ts('agentFlow.pool.liveExecution')}>
              <span className={styles.liveDot} aria-hidden />
              {ts('agentFlow.pool.live')}
            </span>
          ) : null}
        </div>
        {isLive ? (
          <button
            type="button"
            className={styles.clockBtn}
            aria-pressed={clockPaused}
            title={
              clockPaused
                ? ts('agentFlow.pool.clockResume')
                : ts('agentFlow.pool.clockPause')
            }
            onClick={() => setClockPaused((value) => !value)}
          >
            {clockPaused ? <Play size={12} aria-hidden /> : <Pause size={12} aria-hidden />}
            {clockPaused
              ? ts('agentFlow.pool.clockPaused')
              : ts('agentFlow.pool.clockPause')}
          </button>
        ) : null}
      </div>
      <div
        className={styles.summary}
        aria-label={ts('agentFlow.pool.summaryAria')}
        title={poolRunTitle}
      >
        <span className={styles.summaryChip}>
          <span className={styles.summaryValue}>{summary.total}</span>
          {ts('agentFlow.pool.summaryTotalLabel')}
        </span>
        <span className={styles.summaryChip} data-tone={isLive ? 'live' : undefined}>
          <span className={styles.summaryValue}>{summary.running}</span>
          {ts('agentFlow.pool.summaryRunningLabel')}
        </span>
        <span className={styles.summaryChip}>
          <span className={styles.summaryValue}>{summary.awaiting}</span>
          {ts('agentFlow.pool.summaryAwaitingLabel')}
        </span>
        {summary.errors > 0 ? (
          <span className={styles.summaryChip} data-tone="error">
            <span className={styles.summaryValue}>{summary.errors}</span>
            {ts('agentFlow.pool.summaryErrorsLabel')}
          </span>
        ) : null}
      </div>
      <div className={styles.list}>
        {tasks.map((task, index) => (
          <div
            key={task.taskId}
            className={styles.laneEnter}
            style={{
              animationDelay: `${Math.min(index, 7) * 30}ms`,
            }}
          >
            <AgentPoolRow
              task={task}
              nowMs={taskNeedsLiveClock(task) ? nowMs : IDLE_NOW_MS}
              poolOriginMs={poolOriginMs}
              expanded={rowExpandedIds.includes(task.taskId)}
              onToggleExpand={onToggleExpand}
              onDone={onDone}
            />
          </div>
        ))}
      </div>
    </div>
  )
}
