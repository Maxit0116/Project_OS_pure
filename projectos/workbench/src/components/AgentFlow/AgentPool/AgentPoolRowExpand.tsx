import {
  useCallback,
  useMemo,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import { ArrowLeft, CircleAlert } from 'lucide-react'
import type { AgentPoolRunKpi } from '@contracts/index'
import { useI18n } from '../../../i18n'
import AgentPoolDecisionTree from './AgentPoolDecisionTree'
import AgentPoolMiniWaterfall, { type SpanAffordance } from './AgentPoolMiniWaterfall'
import AgentPoolSpanInspector from './AgentPoolSpanInspector'
import { barsForMajorAction } from './projectAgentPoolTrace'
import type { AgentPoolFlowStep, AgentPoolSpan, AgentPoolTask } from './projectAgentPool'
import { formatElapsed } from './poolTiming'
import styles from './AgentPoolRow.module.css'

interface Props {
  task: AgentPoolTask
  steps: AgentPoolFlowStep[]
  spans: AgentPoolSpan[]
  originMs: number
  nowMs: number
  currentAction: string
  /** Shared pool axis length; omitted for History runs (they fit themselves). */
  rangeMs?: number
  live?: boolean
}

/** Kinds users can hide from the waterfall (Major rows are structural, never hidden). */
const FILTER_KINDS = [
  'model',
  'tool',
  'file',
  'apply',
  'verify',
  'wait',
  'handoff',
] as const

type FilterKind = (typeof FILTER_KINDS)[number]

function formatKpiTokens(kpi: AgentPoolRunKpi): string | null {
  if (kpi.tokensIn == null && kpi.tokensOut == null) return null
  const inn = kpi.tokensIn ?? 0
  const out = kpi.tokensOut ?? 0
  return `${inn} / ${out}`
}

export default function AgentPoolRowExpand({
  task,
  steps,
  spans,
  originMs,
  nowMs,
  currentAction,
  rangeMs,
  live = true,
}: Props) {
  const { ts } = useI18n()
  const [focusMajorId, setFocusMajorId] = useState<string | null>(null)
  const [showSpans, setShowSpans] = useState(true)
  const [selectedSpanId, setSelectedSpanId] = useState<string | null>(null)
  const [hiddenKinds, setHiddenKinds] = useState<ReadonlySet<FilterKind>>(
    () => new Set(),
  )
  const [collapsedSubIds, setCollapsedSubIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  )
  // Decisions are the default lens; the waterfall stays one click away for timing work.
  const [lens, setLens] = useState<'outcome' | 'time'>('outcome')

  const majors = task.majorActions
  const useTrace = majors.length > 0 || (task.traceSpans?.length ?? 0) > 0
  const kpi = task.runKpi

  // Derived, so switching lane/History never leaves a dangling focus.
  const focusMajor = majors.find((major) => major.actionId === focusMajorId) ?? null

  const baseBars: AgentPoolSpan[] = useMemo(() => {
    if (!task.trace || !focusMajor) {
      return spans.filter((span) => span.kind !== 'agent')
    }
    return barsForMajorAction(task.trace, focusMajor.actionId, showSpans).map((bar) => ({
      id: bar.id,
      parentId: bar.parentId,
      kind: (bar.kind === 'major' ? 'major' : bar.kind) as AgentPoolSpan['kind'],
      label: bar.label,
      status: bar.status,
      startMs: bar.startMs,
      endMs: bar.endMs,
      timingQuality: bar.timingQuality,
      level: bar.level,
      attempt: bar.attempt,
    }))
  }, [task.trace, focusMajor, showSpans, spans])

  const presentKinds = useMemo(() => {
    const present = new Set<string>(baseBars.map((bar) => bar.kind))
    return FILTER_KINDS.filter((kind) => present.has(kind))
  }, [baseBars])

  const parentIdsWithChildren = useMemo(() => {
    const ids = new Set<string>()
    for (const bar of baseBars) if (bar.parentId) ids.add(bar.parentId)
    return ids
  }, [baseBars])

  const visibleBars = useMemo(
    () =>
      baseBars.filter((bar) => {
        if (hiddenKinds.has(bar.kind as FilterKind)) return false
        if (bar.parentId && collapsedSubIds.has(bar.parentId)) return false
        return true
      }),
    [baseBars, hiddenKinds, collapsedSubIds],
  )

  const selectedSpan =
    task.traceSpans.find((span) => span.spanId === selectedSpanId) ?? null

  const goBack = useCallback(() => {
    setFocusMajorId(null)
    setSelectedSpanId(null)
    setCollapsedSubIds(new Set())
  }, [])

  const handleSelect = useCallback(
    (span: AgentPoolSpan | null) => {
      if (!span) {
        setSelectedSpanId(null)
        return
      }
      const isMajor = majors.some((major) => major.actionId === span.id)
      if (isMajor) {
        // Overview: drill into this Major. Drilled: the header row is inert.
        if (!focusMajor) {
          setFocusMajorId(span.id)
          setShowSpans(true)
          setSelectedSpanId(null)
        }
        return
      }
      if (span.level === 2) {
        setCollapsedSubIds((prev) => {
          const next = new Set(prev)
          if (next.has(span.id)) next.delete(span.id)
          else next.add(span.id)
          return next
        })
        return
      }
      setSelectedSpanId(span.id)
    },
    [majors, focusMajor],
  )

  const rowAffordance = useCallback(
    (span: AgentPoolSpan): SpanAffordance | undefined => {
      if (!focusMajor) {
        const major = majors.find((item) => item.actionId === span.id)
        return major && major.subActions.length > 0 ? 'drill' : undefined
      }
      if (span.level === 2 && parentIdsWithChildren.has(span.id)) {
        return collapsedSubIds.has(span.id) ? 'collapsed' : 'expanded'
      }
      return undefined
    },
    [focusMajor, majors, parentIdsWithChildren, collapsedSubIds],
  )

  const toggleKind = (kind: FilterKind) => {
    setHiddenKinds((prev) => {
      const next = new Set(prev)
      if (next.has(kind)) next.delete(kind)
      else next.add(kind)
      return next
    })
  }

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape') return
    // Step back one level before the overlay's global Esc closes the window.
    if (selectedSpanId) {
      event.stopPropagation()
      setSelectedSpanId(null)
    } else if (focusMajor) {
      event.stopPropagation()
      goBack()
    }
  }

  const decisionTree = task.decisions ?? null
  const hasDecisions = Boolean(decisionTree && decisionTree.decisions.length > 0)
  const tokenText = kpi ? formatKpiTokens(kpi) : null

  const lensBar = hasDecisions ? (
    <div className={styles.lensBar} role="group" aria-label={ts('agentFlow.pool.decision.lensAria')}>
      {(['outcome', 'time'] as const).map((value) => (
        <button
          key={value}
          type="button"
          className={styles.lensBtn}
          aria-pressed={lens === value}
          onClick={() => setLens(value)}
        >
          {ts(
            value === 'outcome'
              ? 'agentFlow.pool.decision.lensOutcome'
              : 'agentFlow.pool.decision.lensTime',
          )}
        </button>
      ))}
    </div>
  ) : null

  // Run metrics. Duration is last on purpose: it is a reference, not the headline.
  const kpiStripEl = kpi ? (
    <div className={styles.kpiStrip} role="group" aria-label={ts('agentFlow.pool.kpiAria')}>
      <span className={styles.kpiItem}>
        <span className={styles.kpiLabel}>{ts('agentFlow.pool.kpiModel')}</span>
        <span key={`m-${kpi.modelCallCount}`} className={styles.kpiValue}>
          {kpi.modelCallCount}
        </span>
      </span>
      <span className={styles.kpiItem}>
        <span className={styles.kpiLabel}>{ts('agentFlow.pool.kpiTool')}</span>
        <span key={`t-${kpi.toolCallCount}`} className={styles.kpiValue}>
          {kpi.toolCallCount}
        </span>
      </span>
      <span className={styles.kpiItem} data-warn={kpi.errorCount > 0 ? 'true' : undefined}>
        <span className={styles.kpiLabel}>{ts('agentFlow.pool.kpiErrors')}</span>
        <span key={`e-${kpi.errorCount}`} className={styles.kpiValue}>
          {kpi.errorCount > 0 ? (
            <span className={styles.kpiError}>
              <CircleAlert size={11} aria-hidden />
              {kpi.errorCount}
            </span>
          ) : (
            kpi.errorCount
          )}
        </span>
      </span>
      {tokenText ? (
        <span className={styles.kpiItem}>
          <span className={styles.kpiLabel}>{ts('agentFlow.pool.kpiTokens')}</span>
          <span key={`tok-${tokenText}`} className={styles.kpiValue}>
            {tokenText}
          </span>
        </span>
      ) : null}
      <span className={styles.kpiItem}>
        <span className={styles.kpiLabel}>{ts('agentFlow.pool.kpiDuration')}</span>
        <span key={`d-${kpi.durationMs}`} className={styles.kpiValue}>
          {formatElapsed(kpi.durationMs)}
        </span>
      </span>
    </div>
  ) : null

  if (hasDecisions && decisionTree && lens === 'outcome') {
    const { summary } = decisionTree
    const verifyKey = summary.verification
    return (
      <div className={styles.expand} aria-label={ts('agentFlow.pool.decision.treeAria')}>
        <div
          className={styles.kpiStrip}
          role="group"
          aria-label={ts('agentFlow.pool.decision.summaryAria')}
        >
          <span className={styles.kpiItem}>
            <span className={styles.kpiLabel}>{ts('agentFlow.pool.decision.summaryDecisions')}</span>
            <span className={styles.kpiValue}>{summary.total}</span>
          </span>
          <span className={styles.kpiItem} data-key={summary.key > 0 ? 'true' : undefined}>
            <span className={styles.kpiLabel}>{ts('agentFlow.pool.decision.summaryKey')}</span>
            <span className={styles.kpiValue}>{summary.key}</span>
          </span>
          <span className={styles.kpiItem}>
            <span className={styles.kpiLabel}>{ts('agentFlow.pool.decision.summaryFiles')}</span>
            <span className={styles.kpiValue}>{summary.files}</span>
          </span>
          <span className={styles.kpiItem} data-warn={verifyKey === 'failed' ? 'true' : undefined}>
            <span className={styles.kpiLabel}>{ts('agentFlow.pool.decision.summaryVerify')}</span>
            <span className={styles.kpiValue}>
              {ts(`agentFlow.pool.decision.verify.${verifyKey}`)}
            </span>
          </span>
          <span className={styles.kpiItem} data-warn={summary.retries > 0 ? 'true' : undefined}>
            <span className={styles.kpiLabel}>{ts('agentFlow.pool.decision.summaryRetries')}</span>
            <span className={styles.kpiValue}>{summary.retries}</span>
          </span>
          <span className={styles.lensSlot}>{lensBar}</span>
        </div>

        <AgentPoolDecisionTree tree={decisionTree} />

        {kpiStripEl}
      </div>
    )
  }

  if (!useTrace && steps.length === 0) {
    return (
      <div className={styles.expand} aria-label={ts('agentFlow.pool.miniFlow')}>
        {lensBar}
        <p className={styles.expandEmpty}>
          {currentAction || ts('agentFlow.pool.noStepsYet')}
        </p>
      </div>
    )
  }

  if (!useTrace) {
    return (
      <div className={styles.expand} aria-label={ts('agentFlow.pool.miniFlow')}>
        {lensBar}
        <ol className={styles.miniFlow}>
          {steps.map((step) => (
            <li key={step.id} className={styles.miniStep} data-status={step.status}>
              <span className={styles.miniDot} aria-hidden />
              <span className={styles.miniLabel}>{step.label}</span>
              <span className={styles.miniStatus}>{step.status}</span>
            </li>
          ))}
        </ol>
        <p className={styles.expandCurrent}>
          <span className={styles.expandCurrentLabel}>{ts('agentFlow.pool.currentAction')}</span>
          <span key={currentAction} className={styles.lifeActionInline}>
            {currentAction}
          </span>
        </p>
      </div>
    )
  }

  const emptyByFilter = baseBars.length > 0 && visibleBars.length === 0

  return (
    <div
      className={styles.expand}
      aria-label={ts('agentFlow.pool.miniFlow')}
      onKeyDown={onKeyDown}
    >
      {lensBar}
      {kpiStripEl}

      <div className={styles.waterfallToolbar}>
        <nav className={styles.breadcrumb} aria-label={ts('agentFlow.pool.breadcrumbAria')}>
          {focusMajor ? (
            <>
              <button
                type="button"
                className={styles.crumbBack}
                onClick={goBack}
                title={ts('agentFlow.pool.breadcrumbBack')}
              >
                <ArrowLeft size={12} aria-hidden />
                {ts('agentFlow.pool.breadcrumbAll')}
              </button>
              <span className={styles.crumbSep} aria-hidden>
                ›
              </span>
              <span className={styles.crumbCurrent} title={focusMajor.name} aria-current="page">
                {focusMajor.name}
              </span>
              {focusMajor.attempt && focusMajor.attempt > 1 ? (
                <span className={styles.retryHint}>
                  {ts('agentFlow.pool.attempt', { n: focusMajor.attempt })}
                </span>
              ) : null}
              {focusMajor.status === 'failed' ? (
                <span className={styles.retryHint} data-failed="true">
                  <CircleAlert size={12} aria-hidden />
                  {ts('agentFlow.pool.spanFailed')}
                </span>
              ) : null}
              <button
                type="button"
                className={styles.drillBtn}
                aria-pressed={showSpans}
                onClick={() => setShowSpans((value) => !value)}
              >
                {showSpans
                  ? ts('agentFlow.pool.hideSpans')
                  : ts('agentFlow.pool.showSpans')}
              </button>
            </>
          ) : (
            <span className={styles.crumbCurrent}>{ts('agentFlow.pool.breadcrumbAll')}</span>
          )}
        </nav>

        {presentKinds.length > 0 ? (
          <ul className={styles.kindLegend} aria-label={ts('agentFlow.pool.legendAria')}>
            {presentKinds.map((kind) => {
              const hidden = hiddenKinds.has(kind)
              return (
                <li key={kind}>
                  <button
                    type="button"
                    className={styles.kindChip}
                    aria-pressed={!hidden}
                    onClick={() => toggleKind(kind)}
                  >
                    <span className={styles.kindSwatch} data-kind={kind} aria-hidden />
                    <span>
                      {ts(`agentFlow.pool.kind.${kind}` as 'agentFlow.pool.kind.major')}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        ) : null}
      </div>

      {emptyByFilter ? (
        <p className={styles.expandEmpty}>{ts('agentFlow.pool.noVisibleSpans')}</p>
      ) : (
        <AgentPoolMiniWaterfall
          spans={visibleBars}
          originMs={originMs}
          nowMs={nowMs}
          rangeMs={rangeMs}
          live={live}
          showAxisTicks
          selectedSpanId={selectedSpanId}
          onSelectSpan={handleSelect}
          rowAffordance={rowAffordance}
        />
      )}

      {selectedSpan ? (
        <AgentPoolSpanInspector
          span={selectedSpan}
          majorActionName={focusMajor?.name}
        />
      ) : null}

      {!focusMajor ? (
        <p className={styles.expandCurrent}>
          <span className={styles.expandCurrentLabel}>{ts('agentFlow.pool.currentAction')}</span>
          <span key={currentAction} className={styles.lifeActionInline}>
            {currentAction}
          </span>
        </p>
      ) : null}
    </div>
  )
}
