import { useEffect, useMemo, useState } from 'react'
import { NodeToolbar, Position, useReactFlow } from '@xyflow/react'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronRight,
  CircleDashed,
  Clock,
  Eye,
  FileDiff,
  FilePlus2,
  FlaskConical,
  MessageSquare,
  PanelLeftOpen,
  Pause,
  Pencil,
  Play,
  ShieldAlert,
  X,
  XCircle,
} from 'lucide-react'
import type { LiveNodeActivityKind, LiveNodeSummary } from '@contracts/index'
import {
  buildNodeHierarchy,
  listSubtreeActivities,
} from '../../../../services/live-graph/index.js'
import { useI18n } from '../../i18n'
import { useChatSessionStore } from '../../state/chatSessionStore'
import { useWorkbenchStore } from '../../state/workbenchStore'
import Button from '../ui/Button'
import LiveStatusPulse from '../ui/LiveStatusPulse'
import { agentColorVar } from './liveAgentColor'
import {
  MAX_VISIBLE_AGENTS,
  buildAgentEntries,
  buildBlockerDetail,
  fileBaseName,
  formatQuickCardTime,
  partitionQuickFiles,
  resolveCardTimestamp,
  selectFocusIntent,
  type QuickCardTimeToken,
} from './liveQuickCardModel'
import { useLiveQuickCardStore } from './liveQuickCardStore'
import { useMergedLiveOverlay } from './useMergedLiveOverlay'
import styles from './LiveNodeQuickCard.module.css'

const CARD_WIDTH_WITH_MARGIN_PX = 296

interface Props {
  flowNodeId: string
  summary: LiveNodeSummary
}

function StatusGlyph({
  kind,
  hasConflict,
  isRunning,
}: {
  kind: LiveNodeActivityKind
  hasConflict?: boolean
  isRunning: boolean
}) {
  if (hasConflict) return <AlertTriangle size={12} strokeWidth={1.75} aria-hidden />
  if (isRunning && (kind === 'editing' || kind === 'creating' || kind === 'running_tests')) {
    return <LiveStatusPulse active className={styles[`pulse_${kind}`] ?? ''} />
  }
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

function accentClassFor(summary: LiveNodeSummary): string {
  if (summary.hasConflict || summary.primaryKind === 'failed' || summary.verificationStatus === 'failed') {
    return styles.accentError
  }
  if (summary.primaryKind === 'needs_approval') return styles.accentApproval
  if (
    (summary.primaryKind === 'editing' || summary.primaryKind === 'creating') &&
    summary.primaryStatus === 'complete'
  ) {
    return styles.accentSuccess
  }
  switch (summary.primaryKind) {
    case 'editing':
      return styles.accentWarning
    case 'creating':
      return styles.accentCreating
    case 'running_tests':
    case 'completed':
      return styles.accentSuccess
    case 'reading':
      return styles.accentAccent
    default:
      return styles.accentMuted
  }
}

function effectiveKindFor(kind: LiveNodeActivityKind, status: string): LiveNodeActivityKind {
  if ((kind === 'editing' || kind === 'creating') && status === 'complete') {
    return 'completed'
  }
  return kind
}

function renderTimeToken(
  token: QuickCardTimeToken | null,
  ts: (key: string, params?: Record<string, string | number>) => string,
): string | null {
  if (!token) return null
  if (token.kind === 'duration') return token.text
  switch (token.key) {
    case 'justNow':
      return ts('map.liveGraph.quickCardJustNow')
    case 'secondsAgo':
      return ts('map.liveGraph.quickCardSecondsAgo', { count: token.count ?? 0 })
    case 'minutesAgo':
      return ts('map.liveGraph.quickCardMinutesAgo', { count: token.count ?? 0 })
    case 'hoursAgo':
      return ts('map.liveGraph.quickCardHoursAgo', { count: token.count ?? 0 })
  }
}

function LiveNodeQuickCardBody({
  flowNodeId,
  summary,
  placement,
  onClose,
}: Props & { placement: Position; onClose: () => void }) {
  const { ts } = useI18n()
  const overlay = useMergedLiveOverlay(false)
  const durableGraph = useWorkbenchStore((s) => s.graph)
  const pausedRunIds = useWorkbenchStore((s) => s.liveGraphPausedRunIds)
  const pauseAgent = useWorkbenchStore((s) => s.pauseAgentFromGraph)
  const resumeAgent = useWorkbenchStore((s) => s.resumeAgentFromGraph)
  const navigateToDiffReviewFile = useWorkbenchStore((s) => s.navigateToDiffReviewFile)
  const selectNode = useWorkbenchStore((s) => s.selectNode)
  const setLeftPanelOpen = useWorkbenchStore((s) => s.setLeftPanelOpen)

  const isRunning = summary.primaryStatus === 'running'
  const [nowMs, setNowMs] = useState(() => Date.now())

  useEffect(() => {
    setNowMs(Date.now())
    const intervalMs = isRunning ? 1000 : 30_000
    const timer = window.setInterval(() => setNowMs(Date.now()), intervalMs)
    return () => window.clearInterval(timer)
  }, [isRunning])

  useEffect(() => {
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onClose()
      }
    }
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null
      if (!target) return
      if (target.closest('[data-live-quick-card]') || target.closest('[data-live-badge]')) {
        return
      }
      onClose()
    }
    window.addEventListener('keydown', handleKeyDown, true)
    window.addEventListener('pointerdown', handlePointerDown, true)
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true)
      window.removeEventListener('pointerdown', handlePointerDown, true)
    }
  }, [onClose])

  const { activities } = useMemo(() => {
    const hierarchy = buildNodeHierarchy(durableGraph?.nodes ?? [])
    return listSubtreeActivities(overlay, summary.nodeId, hierarchy)
  }, [overlay, summary.nodeId, durableGraph?.nodes])

  const effectiveKind = effectiveKindFor(summary.primaryKind, summary.primaryStatus)
  const kindLabel = ts(`map.liveGraph.kind.${effectiveKind}`)

  const agents = useMemo(
    () => buildAgentEntries(activities, overlay, summary),
    [activities, overlay, summary],
  )
  const { editRows, totalEditCount, hiddenEditCount, readOnlyCount } = useMemo(
    () => partitionQuickFiles(activities, summary),
    [activities, summary],
  )

  const primaryAgent = agents[0]
  const isMultiAgent = agents.length > 1
  const singleAgent = agents.length === 1 ? agents[0] : undefined
  const sessionId = agents.find((a) => a.sessionId)?.sessionId

  const intent = useMemo(
    () =>
      selectFocusIntent({
        summary,
        primaryAgent,
        editRows,
        activities,
        kindLabel,
      }),
    [summary, primaryAgent, editRows, activities, kindLabel],
  )

  const verificationReasonText = overlay?.verificationNarrative?.reason
    ? ts('map.liveGraph.verificationReason', { reason: overlay.verificationNarrative.reason })
    : undefined

  const blocker = useMemo(
    () =>
      buildBlockerDetail({
        summary,
        activities,
        overlay,
        verificationReasonText,
      }),
    [summary, activities, overlay, verificationReasonText],
  )

  const timestampIso = useMemo(
    () => resolveCardTimestamp(activities, isRunning),
    [activities, isRunning],
  )
  const timeText = renderTimeToken(formatQuickCardTime(timestampIso, nowMs, isRunning), ts)

  const isNeedsApproval = summary.primaryKind === 'needs_approval'
  const isBlocked = Boolean(
    summary.hasConflict ||
      isNeedsApproval ||
      effectiveKind === 'failed' ||
      summary.verificationStatus === 'failed',
  )
  const isSinglePaused = Boolean(singleAgent?.runId && pausedRunIds[singleAgent.runId])
  const progress =
    totalEditCount > 0 ? `${summary.completedEditCount ?? 0}/${totalEditCount}` : null
  const isVerifiedPassed = summary.verificationStatus === 'passed' && !isBlocked
  const firstEditPath = editRows[0]?.path
  const hasEdits = Boolean(firstEditPath) || totalEditCount > 0
  const visibleAgents = agents.slice(0, MAX_VISIBLE_AGENTS)
  const hiddenAgentCount = Math.max(0, agents.length - visibleAgents.length)
  const slideClass = placement === Position.Left ? styles.enterLeft : styles.enterRight

  const handleOpenDetails = () => {
    setLeftPanelOpen(true)
    void selectNode(summary.nodeId)
    onClose()
  }

  const handleOpenChat = () => {
    if (!sessionId) return
    void useChatSessionStore.getState().switchSession(sessionId)
    onClose()
  }

  const handleOpenDiff = (path?: string) => {
    void navigateToDiffReviewFile(path)
    onClose()
  }

  const blockerText = (() => {
    if (!blocker) return null
    if (blocker.kind === 'conflict') {
      const agentsStr = blocker.agents.join(', ')
      if (blocker.file) {
        return blocker.conflictKind === 'read_write'
          ? ts('map.liveGraph.quickCardConflictReadFile', {
              agents: agentsStr,
              file: blocker.file,
            })
          : ts('map.liveGraph.quickCardConflictWriteFile', {
              agents: agentsStr,
              file: blocker.file,
            })
      }
      if (agentsStr) {
        return blocker.conflictKind === 'read_write'
          ? ts('map.liveGraph.quickCardConflictRead', { agents: agentsStr })
          : ts('map.liveGraph.quickCardConflictWrite', { agents: agentsStr })
      }
      return blocker.conflictKind === 'read_write'
        ? ts('map.liveGraph.conflictReadWrite')
        : ts('map.liveGraph.conflictWriteWrite')
    }
    if (blocker.kind === 'approval') {
      return blocker.detail ?? ts('map.liveGraph.quickCardNeedsApprovalHint')
    }
    return blocker.detail ?? ts('map.liveGraph.verifiedFailed')
  })()

  const readOnlySummaryText =
    readOnlyCount > 0
      ? isRunning
        ? readOnlyCount === 1
          ? ts('map.liveGraph.quickCardReadingFileOne')
          : ts('map.liveGraph.quickCardReadingFiles', { count: readOnlyCount })
        : readOnlyCount === 1
          ? ts('map.liveGraph.quickCardReadFileOne')
          : ts('map.liveGraph.quickCardReadFiles', { count: readOnlyCount })
      : null

  const headerAriaLabel = [
    singleAgent?.label,
    isMultiAgent ? ts('map.liveGraph.quickCardAgentsCount', { count: agents.length }) : kindLabel,
    timeText,
    progress,
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <div
      className={`${styles.card} ${accentClassFor(summary)} ${slideClass} nodrag nopan`}
      role="dialog"
      aria-label={headerAriaLabel}
      data-live-quick-card={flowNodeId}
    >
      <div className={styles.header}>
        <div className={styles.headerMain}>
          {singleAgent ? (
            <>
              <span
                className={styles.agentDot}
                style={{ backgroundColor: agentColorVar(singleAgent.label) }}
                aria-hidden
              />
              <span className={styles.agentPrimaryLabel}>{singleAgent.label}</span>
              <span className={styles.sep} aria-hidden>
                ·
              </span>
              <span className={styles.headerKind}>{kindLabel}</span>
            </>
          ) : isMultiAgent ? (
            <>
              <span className={styles.statusIcon}>
                <StatusGlyph
                  kind={effectiveKind}
                  hasConflict={summary.hasConflict}
                  isRunning={isRunning}
                />
              </span>
              <span className={styles.agentPrimaryLabel}>
                {ts('map.liveGraph.quickCardAgentsCount', { count: agents.length })}
              </span>
            </>
          ) : (
            <>
              <span className={styles.statusIcon}>
                <StatusGlyph
                  kind={effectiveKind}
                  hasConflict={summary.hasConflict}
                  isRunning={isRunning}
                />
              </span>
              <span className={styles.agentPrimaryLabel}>{kindLabel}</span>
            </>
          )}
          {timeText ? (
            <>
              <span className={styles.sep} aria-hidden>
                ·
              </span>
              <span className={styles.time}>{timeText}</span>
            </>
          ) : null}
        </div>
        <div className={styles.headerMeta}>
          {progress ? <span className={styles.progress}>{progress}</span> : null}
          {isVerifiedPassed ? (
            <span
              className={styles.verifiedIcon}
              title={ts('map.liveGraph.verifiedPassed')}
              aria-label={ts('map.liveGraph.verifiedPassed')}
            >
              <CheckCircle2 size={12} strokeWidth={1.75} aria-hidden />
            </span>
          ) : null}
          <button
            type="button"
            className={`${styles.closeBtn} tech-focus`}
            onClick={onClose}
            aria-label={ts('map.liveGraph.quickCardClose')}
            title={ts('map.liveGraph.quickCardClose')}
          >
            <X size={12} strokeWidth={1.75} aria-hidden />
          </button>
        </div>
      </div>

      {isMultiAgent ? (
        <ul className={styles.agentList}>
          {visibleAgents.map((agent) => {
            const rowKind = effectiveKindFor(agent.kind, agent.status)
            const rowKindLabel = ts(`map.liveGraph.kind.${rowKind}`)
            const rowHint = agent.path ? fileBaseName(agent.path) : rowKindLabel
            const rowPaused = Boolean(agent.runId && pausedRunIds[agent.runId])
            return (
              <li key={agent.runId || agent.label} className={styles.agentRow}>
                <span
                  className={styles.agentDot}
                  style={{ backgroundColor: agentColorVar(agent.label) }}
                  aria-hidden
                />
                <span className={styles.agentRowName}>{agent.label}</span>
                <span className={styles.agentRowStatus} title={`${rowKindLabel}${agent.path ? ` · ${agent.path}` : ''}`}>
                  {agent.path ? `${rowKindLabel} · ${rowHint}` : rowKindLabel}
                </span>
                {agent.runId && agent.isRunning ? (
                  <button
                    type="button"
                    className={`${styles.rowActionBtn} tech-focus`}
                    onClick={() => void pauseAgent(agent.runId)}
                    aria-label={ts('map.liveGraph.hudPauseRun', { agent: agent.label })}
                    title={ts('map.liveGraph.hudPauseRun', { agent: agent.label })}
                  >
                    <Pause size={12} strokeWidth={1.75} aria-hidden />
                  </button>
                ) : agent.runId && rowPaused ? (
                  <button
                    type="button"
                    className={`${styles.rowActionBtn} tech-focus`}
                    onClick={() => void resumeAgent(agent.runId)}
                    aria-label={ts('map.liveGraph.hudResumeRun', { agent: agent.label })}
                    title={ts('map.liveGraph.hudResumeRun', { agent: agent.label })}
                  >
                    <Play size={12} strokeWidth={1.75} aria-hidden />
                  </button>
                ) : null}
              </li>
            )
          })}
          {hiddenAgentCount > 0 ? (
            <li>
              <button
                type="button"
                className={`${styles.moreLink} tech-focus`}
                onClick={handleOpenDetails}
              >
                <span>{ts('map.liveGraph.quickCardMoreAgents', { count: hiddenAgentCount })}</span>
                <ChevronRight size={12} strokeWidth={1.75} aria-hidden />
              </button>
            </li>
          ) : null}
        </ul>
      ) : null}

      {intent ? (
        <p
          className={`${styles.intent} ${intent.isCode ? styles.intentCode : ''}`}
          title={intent.role ? `${intent.role} · ${intent.text}` : intent.text}
        >
          {intent.role ? <span className={styles.intentRole}>{intent.role}</span> : null}
          {intent.text}
        </p>
      ) : null}

      {blocker && blockerText ? (
        <div
          className={`${styles.notice} ${
            blocker.tone === 'approval' ? styles.noticeApproval : styles.noticeError
          }`}
          role={blocker.tone === 'error' ? 'alert' : 'status'}
        >
          {blocker.kind === 'conflict' ? (
            <AlertTriangle size={12} strokeWidth={1.75} className={styles.noticeIcon} aria-hidden />
          ) : blocker.kind === 'approval' ? (
            <ShieldAlert size={12} strokeWidth={1.75} className={styles.noticeIcon} aria-hidden />
          ) : (
            <XCircle size={12} strokeWidth={1.75} className={styles.noticeIcon} aria-hidden />
          )}
          <span className={styles.noticeText} title={blockerText}>
            {blockerText}
          </span>
        </div>
      ) : null}

      {editRows.length > 0 ? (
        <ul className={styles.files}>
          {editRows.map((row) => (
            <li key={row.path}>
              <button
                type="button"
                className={`${styles.fileBtn} tech-focus`}
                title={row.path}
                onClick={() => handleOpenDiff(row.path)}
              >
                <span
                  className={`${styles.fileMarker} ${styles[`file_${row.status}`] ?? ''}`}
                  aria-hidden
                >
                  {row.status === 'error'
                    ? '!'
                    : row.kind === 'creating'
                      ? '+'
                      : row.status === 'complete'
                        ? '✓'
                        : '~'}
                </span>
                <span className={styles.fileName}>{row.displayPath}</span>
              </button>
            </li>
          ))}
          {hiddenEditCount > 0 ? (
            <li>
              <button
                type="button"
                className={`${styles.moreLink} ${styles.moreFilesLink} tech-focus`}
                onClick={handleOpenDetails}
                aria-label={ts('map.liveGraph.quickCardOpenDetailsAria')}
              >
                <span>{ts('map.liveGraph.quickCardMoreFiles', { count: hiddenEditCount })}</span>
                <ChevronRight size={12} strokeWidth={1.75} aria-hidden />
              </button>
            </li>
          ) : null}
        </ul>
      ) : readOnlySummaryText ? (
        <div className={styles.readOnlyRow}>
          <Eye size={12} strokeWidth={1.75} aria-hidden />
          <span>{readOnlySummaryText}</span>
        </div>
      ) : null}

      <div className={styles.footer}>
        {isBlocked ? (
          sessionId ? (
            <>
              <Button size="sm" variant="primary" onClick={handleOpenChat}>
                <MessageSquare size={12} strokeWidth={1.75} aria-hidden />
                {isNeedsApproval
                  ? ts('map.liveGraph.quickCardReviewInChat')
                  : ts('map.liveGraph.quickCardHandleInChat')}
              </Button>
              <Button size="sm" variant="ghost" onClick={handleOpenDetails}>
                <PanelLeftOpen size={12} strokeWidth={1.75} aria-hidden />
                {ts('map.liveGraph.quickCardDetails')}
              </Button>
            </>
          ) : (
            <Button size="sm" variant="primary" onClick={handleOpenDetails}>
              <PanelLeftOpen size={12} strokeWidth={1.75} aria-hidden />
              {ts('map.liveGraph.quickCardDetails')}
            </Button>
          )
        ) : isSinglePaused && singleAgent?.runId ? (
          <>
            <Button
              size="sm"
              variant="primary"
              onClick={() => void resumeAgent(singleAgent.runId)}
            >
              <Play size={12} strokeWidth={1.75} aria-hidden />
              {ts('map.liveGraph.quickCardResume')}
            </Button>
            {sessionId ? (
              <Button size="sm" variant="ghost" onClick={handleOpenChat}>
                <MessageSquare size={12} strokeWidth={1.75} aria-hidden />
                {ts('map.liveGraph.quickCardOpenChat')}
              </Button>
            ) : (
              <Button size="sm" variant="ghost" onClick={handleOpenDetails}>
                <PanelLeftOpen size={12} strokeWidth={1.75} aria-hidden />
                {ts('map.liveGraph.quickCardDetails')}
              </Button>
            )}
          </>
        ) : isRunning ? (
          <>
            {sessionId ? (
              <Button size="sm" variant="primary" onClick={handleOpenChat}>
                <MessageSquare size={12} strokeWidth={1.75} aria-hidden />
                {ts('map.liveGraph.quickCardOpenChat')}
              </Button>
            ) : (
              <Button size="sm" variant="primary" onClick={handleOpenDetails}>
                <PanelLeftOpen size={12} strokeWidth={1.75} aria-hidden />
                {ts('map.liveGraph.quickCardDetails')}
              </Button>
            )}
            {singleAgent?.runId && singleAgent.isRunning ? (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => void pauseAgent(singleAgent.runId)}
              >
                <Pause size={12} strokeWidth={1.75} aria-hidden />
                {ts('map.liveGraph.quickCardPause')}
              </Button>
            ) : sessionId ? (
              <Button size="sm" variant="ghost" onClick={handleOpenDetails}>
                <PanelLeftOpen size={12} strokeWidth={1.75} aria-hidden />
                {ts('map.liveGraph.quickCardDetails')}
              </Button>
            ) : null}
          </>
        ) : hasEdits ? (
          <>
            <Button size="sm" variant="primary" onClick={() => handleOpenDiff(firstEditPath)}>
              <FileDiff size={12} strokeWidth={1.75} aria-hidden />
              {ts('map.liveGraph.quickCardViewDiff')}
            </Button>
            <Button size="sm" variant="ghost" onClick={handleOpenDetails}>
              <PanelLeftOpen size={12} strokeWidth={1.75} aria-hidden />
              {ts('map.liveGraph.quickCardDetails')}
            </Button>
          </>
        ) : (
          <>
            <Button size="sm" variant="primary" onClick={handleOpenDetails}>
              <PanelLeftOpen size={12} strokeWidth={1.75} aria-hidden />
              {ts('map.liveGraph.quickCardDetails')}
            </Button>
            {sessionId ? (
              <Button size="sm" variant="ghost" onClick={handleOpenChat}>
                <MessageSquare size={12} strokeWidth={1.75} aria-hidden />
                {ts('map.liveGraph.quickCardChat')}
              </Button>
            ) : null}
          </>
        )}
      </div>
    </div>
  )
}

export default function LiveNodeQuickCard({ flowNodeId, summary }: Props) {
  const isOpen = useLiveQuickCardStore((s) => s.openNodeId === flowNodeId)
  const close = useLiveQuickCardStore((s) => s.close)
  const reactFlow = useReactFlow()
  const [placement, setPlacement] = useState<Position>(Position.Right)

  useEffect(() => {
    if (!isOpen) return
    const internal = reactFlow.getInternalNode(flowNodeId)
    const viewport = reactFlow.getViewport()
    const flowRect = document.querySelector('.react-flow')?.getBoundingClientRect()
    if (internal && flowRect) {
      const nodeWidth = internal.measured?.width ?? internal.width ?? 220
      const rightEdgePx =
        (internal.internals.positionAbsolute.x + nodeWidth) * viewport.zoom + viewport.x
      const remainingRight = flowRect.width - rightEdgePx
      setPlacement(remainingRight < CARD_WIDTH_WITH_MARGIN_PX ? Position.Left : Position.Right)
    } else {
      setPlacement(Position.Right)
    }
  }, [isOpen, flowNodeId, reactFlow])

  return (
    <NodeToolbar
      nodeId={flowNodeId}
      isVisible={isOpen}
      position={placement}
      align="start"
      offset={10}
      className={styles.toolbar}
    >
      {isOpen ? (
        <LiveNodeQuickCardBody
          flowNodeId={flowNodeId}
          summary={summary}
          placement={placement}
          onClose={close}
        />
      ) : null}
    </NodeToolbar>
  )
}
