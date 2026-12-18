import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react'
import { NodeToolbar, Position, useReactFlow } from '@xyflow/react'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  CircleDashed,
  Clock,
  Eye,
  FileDiff,
  FilePlus2,
  FlaskConical,
  MessageSquare,
  Pause,
  Pencil,
  Play,
  SendHorizontal,
  ShieldAlert,
  X,
  XCircle,
} from 'lucide-react'
import type { LiveNodeActivityKind, LiveNodeSummary } from '@contracts/index'
import {
  buildNodeHierarchy,
  listChangeEntriesFromActivities,
  listSubtreeActivities,
} from '../../../../services/live-graph/index.js'
import { useI18n } from '../../i18n'
import { useChatSessionStore } from '../../state/chatSessionStore'
import { useWorkbenchStore } from '../../state/workbenchStore'
import Button from '../ui/Button'
import LiveStatusPulse from '../ui/LiveStatusPulse'
import { agentColorVar } from './liveAgentColor'
import { useLiveQuickCardStore } from './liveQuickCardStore'
import { useMergedLiveOverlay } from './useMergedLiveOverlay'
import styles from './LiveNodeQuickCard.module.css'

const CARD_WIDTH_WITH_MARGIN_PX = 288
const MAX_VISIBLE_FILES = 3

interface Props {
  flowNodeId: string
  summary: LiveNodeSummary
}

function fileBaseName(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/')
  const idx = normalized.lastIndexOf('/')
  return idx >= 0 ? normalized.slice(idx + 1) : normalized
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
  if (hasConflict) return <AlertTriangle size={12} strokeWidth={2} aria-hidden />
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
      return <ShieldAlert size={12} strokeWidth={1.9} aria-hidden />
    case 'completed':
      return <Check size={12} strokeWidth={2.2} aria-hidden />
    case 'failed':
      return <XCircle size={12} strokeWidth={1.9} aria-hidden />
    default:
      return null
  }
}

interface QuickFileRow {
  path: string
  status: 'running' | 'complete' | 'error'
  kind: LiveNodeActivityKind
  isEdit: boolean
}

function accentClassFor(summary: LiveNodeSummary): string {
  if (summary.hasConflict || summary.primaryKind === 'failed') return styles.accentError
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
  const sendInstruction = useWorkbenchStore((s) => s.sendGraphInstructionFromNode)

  const [instructOpen, setInstructOpen] = useState(false)
  const [instruction, setInstruction] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (instructOpen) {
      inputRef.current?.focus()
    }
  }, [instructOpen])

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

  const { fileRows, totalFileCount, primaryRunId, sessionId } = useMemo(() => {
    const changes = listChangeEntriesFromActivities(activities)
    const rows: QuickFileRow[] = changes.map((entry) => ({
      path: entry.path,
      status: entry.status,
      kind: entry.kind,
      isEdit: true,
    }))

    if (rows.length === 0) {
      const seen = new Set<string>()
      const ordered = [...activities].sort((a, b) =>
        (b.completedAt ?? b.startedAt).localeCompare(a.completedAt ?? a.startedAt),
      )
      for (const act of ordered) {
        if (!act.path || seen.has(act.path)) continue
        seen.add(act.path)
        rows.push({
          path: act.path,
          status: act.status,
          kind: act.kind,
          isEdit: false,
        })
      }
    }

    const sortedActs = [...activities].sort((a, b) => {
      const aRunning = a.status === 'running' ? 1 : 0
      const bRunning = b.status === 'running' ? 1 : 0
      if (aRunning !== bRunning) return bRunning - aRunning
      return (b.completedAt ?? b.startedAt).localeCompare(a.completedAt ?? a.startedAt)
    })
    const runId = sortedActs[0]?.runId ?? overlay?.runId
    let resolvedSessionId: string | undefined
    if (runId && overlay?.agentMetaByRunId) {
      let cursor: string | undefined = runId
      const visited = new Set<string>()
      while (cursor && !visited.has(cursor)) {
        visited.add(cursor)
        const meta = overlay.agentMetaByRunId[cursor]
        if (meta?.sessionId) {
          resolvedSessionId = meta.sessionId
          break
        }
        cursor = overlay.childRunParentById[cursor]
      }
    }

    return {
      fileRows: rows.slice(0, MAX_VISIBLE_FILES),
      totalFileCount: Math.max(rows.length, summary.rolledUpFileCount ?? 0),
      primaryRunId: runId,
      sessionId: resolvedSessionId,
    }
  }, [activities, overlay, summary.rolledUpFileCount])

  const isSettledEdit =
    (summary.primaryKind === 'editing' || summary.primaryKind === 'creating') &&
    summary.primaryStatus === 'complete'
  const effectiveKind: LiveNodeActivityKind = isSettledEdit ? 'completed' : summary.primaryKind
  const isRunning = summary.primaryStatus === 'running'
  const isNeedsApproval = summary.primaryKind === 'needs_approval'
  const isPaused = Boolean(primaryRunId && pausedRunIds[primaryRunId])
  const kindLabel = ts(`map.liveGraph.kind.${effectiveKind}`)
  const progress =
    summary.totalEditCount && summary.totalEditCount > 0
      ? `${summary.completedEditCount ?? 0}/${summary.totalEditCount}`
      : null
  const firstEditPath = fileRows.find((r) => r.isEdit)?.path
  const hasEdits = Boolean(firstEditPath) || (summary.totalEditCount ?? 0) > 0
  const agentLabels = summary.agentLabels ?? []
  const hiddenFileCount = Math.max(0, totalFileCount - fileRows.length)
  const slideClass = placement === Position.Left ? styles.enterLeft : styles.enterRight

  const handleSubmitInstruction = (event?: FormEvent) => {
    event?.preventDefault()
    const trimmed = instruction.trim()
    if (!trimmed) return
    sendInstruction(summary.nodeId, trimmed)
    setInstruction('')
    setInstructOpen(false)
  }

  const handleInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      setInstructOpen(false)
    }
  }

  return (
    <div
      className={`${styles.card} ${accentClassFor(summary)} ${slideClass} nodrag nopan`}
      role="dialog"
      aria-label={`${kindLabel}${progress ? ` · ${progress}` : ''}`}
      data-live-quick-card={flowNodeId}
    >
      <div className={styles.header}>
        <div className={styles.headerStatus}>
          <span className={styles.statusIcon}>
            <StatusGlyph
              kind={effectiveKind}
              hasConflict={summary.hasConflict}
              isRunning={isRunning}
            />
          </span>
          <span className={styles.statusText}>
            {kindLabel}
            {progress ? <span className={styles.progress}> · {progress}</span> : null}
          </span>
        </div>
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

      {agentLabels.length > 0 ? (
        <div className={styles.agents}>
          {agentLabels.slice(0, 4).map((label) => (
            <span key={label} className={styles.agentPill}>
              <span
                className={styles.agentDot}
                style={{ backgroundColor: agentColorVar(label) }}
                aria-hidden
              />
              <span>{label}</span>
            </span>
          ))}
          {agentLabels.length > 4 ? (
            <span className={styles.agentMore}>+{agentLabels.length - 4}</span>
          ) : null}
        </div>
      ) : null}

      {summary.label ? (
        <p className={styles.summary} title={summary.label}>
          {summary.label}
        </p>
      ) : null}

      {summary.hasConflict ? (
        <div className={`${styles.notice} ${styles.noticeError}`}>
          <AlertTriangle size={12} strokeWidth={1.75} aria-hidden />
          <span>
            {summary.conflictKind === 'read_write'
              ? ts('map.liveGraph.conflictReadWrite')
              : ts('map.liveGraph.conflictWriteWrite')}
          </span>
        </div>
      ) : isNeedsApproval ? (
        <div className={`${styles.notice} ${styles.noticeApproval}`}>
          <ShieldAlert size={12} strokeWidth={1.75} aria-hidden />
          <span>{ts('map.liveGraph.quickCardNeedsApprovalHint')}</span>
        </div>
      ) : summary.verificationStatus === 'passed' ? (
        <div className={`${styles.notice} ${styles.noticeSuccess}`}>
          <CheckCircle2 size={12} strokeWidth={1.75} aria-hidden />
          <span>{ts('map.liveGraph.verifiedPassed')}</span>
        </div>
      ) : summary.verificationStatus === 'failed' ? (
        <div className={`${styles.notice} ${styles.noticeError}`}>
          <XCircle size={12} strokeWidth={1.75} aria-hidden />
          <span>{ts('map.liveGraph.verifiedFailed')}</span>
        </div>
      ) : null}

      {fileRows.length > 0 ? (
        <ul className={styles.files}>
          {fileRows.map((row) => (
            <li key={row.path}>
              <button
                type="button"
                className={`${styles.fileBtn} tech-focus`}
                title={row.path}
                onClick={() => void navigateToDiffReviewFile(row.path)}
              >
                <span
                  className={`${styles.fileMarker} ${styles[`file_${row.status}`] ?? ''}`}
                  aria-hidden
                >
                  {row.status === 'error'
                    ? '!'
                    : !row.isEdit
                      ? '·'
                      : row.kind === 'creating'
                        ? '+'
                        : row.status === 'complete'
                          ? '✓'
                          : '~'}
                </span>
                <span className={styles.fileName}>{fileBaseName(row.path)}</span>
              </button>
            </li>
          ))}
          {hiddenFileCount > 0 ? (
            <li className={styles.moreFiles}>
              {ts('map.liveGraph.quickCardMoreFiles', { count: hiddenFileCount })}
            </li>
          ) : null}
        </ul>
      ) : null}

      {instructOpen ? (
        <form className={styles.instructForm} onSubmit={handleSubmitInstruction}>
          <input
            ref={inputRef}
            type="text"
            className={`${styles.instructInput} tech-focus`}
            value={instruction}
            onChange={(event) => setInstruction(event.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder={ts('map.liveGraph.instructionPlaceholder')}
            aria-label={ts('map.liveGraph.controlsInstruction')}
          />
          <button
            type="submit"
            className={`${styles.sendBtn} tech-focus`}
            disabled={!instruction.trim()}
            aria-label={ts('map.liveGraph.sendInstruction')}
            title={ts('map.liveGraph.sendInstruction')}
          >
            <SendHorizontal size={12} strokeWidth={1.75} aria-hidden />
          </button>
        </form>
      ) : null}

      <div className={styles.footer}>
        {isNeedsApproval && sessionId ? (
          <Button
            size="sm"
            variant="primary"
            onClick={() => {
              void useChatSessionStore.getState().switchSession(sessionId)
              onClose()
            }}
          >
            <MessageSquare size={12} strokeWidth={1.75} aria-hidden />
            {ts('map.liveGraph.quickCardReviewInChat')}
          </Button>
        ) : null}
        {isRunning && !isNeedsApproval ? (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void pauseAgent(primaryRunId)}
          >
            <Pause size={12} strokeWidth={1.75} aria-hidden />
            {ts('map.liveGraph.quickCardPause')}
          </Button>
        ) : isPaused ? (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void resumeAgent(primaryRunId)}
          >
            <Play size={12} strokeWidth={1.75} aria-hidden />
            {ts('map.liveGraph.quickCardResume')}
          </Button>
        ) : null}
        {hasEdits ? (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void navigateToDiffReviewFile(firstEditPath)}
          >
            <FileDiff size={12} strokeWidth={1.75} aria-hidden />
            {isRunning
              ? ts('map.liveGraph.quickCardDiff')
              : ts('map.liveGraph.quickCardViewDiff')}
          </Button>
        ) : null}
        {sessionId && !isNeedsApproval ? (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              void useChatSessionStore.getState().switchSession(sessionId)
              onClose()
            }}
          >
            <MessageSquare size={12} strokeWidth={1.75} aria-hidden />
            {ts('map.liveGraph.quickCardChat')}
          </Button>
        ) : null}
        <Button
          size="sm"
          variant={instructOpen ? 'secondary' : 'ghost'}
          className={styles.instructToggle}
          onClick={() => setInstructOpen((open) => !open)}
          aria-expanded={instructOpen}
          title={ts('map.liveGraph.controlsInstruction')}
        >
          <SendHorizontal size={12} strokeWidth={1.75} aria-hidden />
        </Button>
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
