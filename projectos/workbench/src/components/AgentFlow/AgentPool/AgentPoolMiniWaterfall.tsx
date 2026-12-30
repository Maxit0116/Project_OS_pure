import {
  memo,
  useMemo,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import { ChevronDown, ChevronRight, CircleAlert } from 'lucide-react'
import { useI18n } from '../../../i18n'
import type { AgentPoolSpan } from './projectAgentPool'
import {
  axisTickMarks,
  formatElapsed,
  formatTickLabel,
  laneExtentMs,
  niceAxisRangeMs,
  spanDurationLabel,
} from './poolTiming'
import styles from './AgentPoolMiniWaterfall.module.css'

export type SpanAffordance = 'drill' | 'expanded' | 'collapsed'

interface Props {
  spans: AgentPoolSpan[]
  originMs: number
  nowMs: number
  /**
   * Shared axis length (ms). Pool passes one value for every lane so bars are
   * comparable across lanes; when omitted the lane fits itself.
   */
  rangeMs?: number
  /** Open spans grow to `now` only while live; sealed lanes / History never do. */
  live?: boolean
  /** Compact single-track bars for the collapsed life-line. */
  compact?: boolean
  /** Show shared-axis tick labels above expand rows. */
  showAxisTicks?: boolean
  selectedSpanId?: string | null
  onSelectSpan?: (span: AgentPoolSpan | null) => void
  /** Optional per-row chevron: drill into a Major, or collapse/expand a Sub action. */
  rowAffordance?: (span: AgentPoolSpan) => SpanAffordance | undefined
  ariaLabel?: string
}

const COMPACT_KINDS = new Set<AgentPoolSpan['kind']>([
  'major',
  'step',
  'model',
  'tool',
  'action',
  'file',
  'apply',
  'verify',
  'wait',
  'handoff',
])

function AgentPoolMiniWaterfall({
  spans,
  originMs,
  nowMs,
  rangeMs: rangeOverride,
  live = true,
  compact = false,
  showAxisTicks = false,
  selectedSpanId = null,
  onSelectSpan,
  rowAffordance,
  ariaLabel,
}: Props) {
  const { ts } = useI18n()
  const relativeNow = Math.max(0, nowMs - originMs)
  const rangeMs = useMemo(
    () =>
      rangeOverride ??
      niceAxisRangeMs(laneExtentMs({ originMs, nowMs, spans, live })),
    [rangeOverride, originMs, nowMs, spans, live],
  )
  const { marks, stepPct } = useMemo(() => axisTickMarks(rangeMs), [rangeMs])
  const gridStyle = { '--pool-grid-step': `${stepPct}%` } as CSSProperties

  const rows = useMemo(() => {
    if (compact) return spans.filter((span) => COMPACT_KINDS.has(span.kind))
    return spans.filter((span) => span.kind !== 'agent')
  }, [compact, spans])

  const hasGrowing = live && rows.some((span) => span.endMs == null)
  const playheadPct = Math.min(100, (relativeNow / rangeMs) * 100)

  const geometry = (span: AgentPoolSpan) => {
    const end = span.endMs ?? (live ? relativeNow : span.startMs)
    const left = Math.min(100, (span.startMs / rangeMs) * 100)
    const width = Math.max(1.5, ((end - span.startMs) / rangeMs) * 100)
    return { end, left, width }
  }

  if (spans.length === 0) {
    return (
      <div className={styles.empty} role="status">
        {ts('agentFlow.pool.noStepsYet')}
      </div>
    )
  }

  if (compact) {
    return (
      <div
        className={styles.compact}
        role="img"
        aria-label={ariaLabel ?? ts('agentFlow.pool.miniWaterfall')}
      >
        <div className={styles.compactTrack} style={gridStyle}>
          {rows.map((span) => {
            const { left, width, end } = geometry(span)
            return (
              <span
                key={span.id}
                className={styles.compactBar}
                data-kind={span.kind}
                data-status={span.status}
                data-growing={live && span.endMs == null ? 'true' : undefined}
                style={{ left: `${left}%`, width: `${width}%` }}
                title={`${span.label} · ${spanDurationLabel(
                  { startMs: span.startMs, endMs: span.endMs ?? (live ? undefined : end) },
                  relativeNow,
                  ts('agentFlow.pool.spanRunning'),
                )}`}
              />
            )
          })}
          {hasGrowing ? (
            <span
              className={styles.playhead}
              style={{ left: `${playheadPct}%` }}
              aria-hidden
            />
          ) : null}
        </div>
      </div>
    )
  }

  const onListKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End']
    if (!keys.includes(event.key)) return
    const buttons = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-pool-row]'),
    )
    if (buttons.length === 0) return
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
    let next = current
    if (event.key === 'ArrowDown') next = Math.min(buttons.length - 1, current + 1)
    if (event.key === 'ArrowUp') next = Math.max(0, current <= 0 ? 0 : current - 1)
    if (event.key === 'Home') next = 0
    if (event.key === 'End') next = buttons.length - 1
    event.preventDefault()
    buttons[next]?.focus()
  }

  return (
    <div
      className={styles.expand}
      role="list"
      aria-label={ariaLabel ?? ts('agentFlow.pool.miniWaterfall')}
      style={gridStyle}
      onKeyDown={onListKeyDown}
    >
      {showAxisTicks ? (
        <div className={styles.axisTicks} aria-hidden>
          <span className={styles.axisLabelSpacer} />
          <span className={styles.axisTrack}>
            {marks.map((tick) => (
              <span
                key={tick.ms}
                className={styles.axisTick}
                data-edge={
                  tick.pct <= 0.5 ? 'start' : tick.pct >= 94 ? 'end' : undefined
                }
                style={{ left: `${tick.pct}%` }}
              >
                {formatTickLabel(tick.ms)}
              </span>
            ))}
            {hasGrowing ? (
              <span className={styles.axisNow} style={{ left: `${playheadPct}%` }} />
            ) : null}
          </span>
          <span className={styles.axisMetaSpacer} />
        </div>
      ) : null}
      {rows.map((span) => {
        const { left, width, end } = geometry(span)
        const depth = span.level != null ? Math.max(0, span.level - 1) : span.parentId ? 1 : 0
        const selected = selectedSpanId === span.id
        const failed = span.status === 'error'
        const growing = live && span.endMs == null
        const durationText = growing
          ? ts('agentFlow.pool.spanRunning')
          : span.endMs == null
            ? '—'
            : formatElapsed(end - span.startMs)
        const attemptSuffix =
          span.attempt && span.attempt > 1
            ? ` · ${ts('agentFlow.pool.attempt', { n: span.attempt })}`
            : ''
        const fullLabel = `${span.label}${attemptSuffix}`
        const affordance = rowAffordance?.(span)
        return (
          <div key={span.id} role="listitem" className={styles.rowItem}>
            <button
              type="button"
              data-pool-row=""
              className={styles.row}
              data-kind={span.kind}
              data-status={span.status}
              data-selected={selected ? 'true' : undefined}
              data-depth={depth}
              data-timing={span.timingQuality}
              aria-pressed={affordance ? undefined : selected}
              aria-expanded={
                affordance === 'expanded'
                  ? true
                  : affordance === 'collapsed'
                    ? false
                    : undefined
              }
              aria-label={`${fullLabel}, ${durationText}${
                failed ? `, ${ts('agentFlow.pool.spanFailed')}` : ''
              }`}
              title={`${fullLabel} · ${durationText}`}
              onClick={() => onSelectSpan?.(selected ? null : span)}
            >
              <span className={styles.rowLabel}>
                {rowAffordance ? (
                  <span className={styles.rowChevron} aria-hidden>
                    {affordance === 'drill' || affordance === 'collapsed' ? (
                      <ChevronRight size={12} />
                    ) : affordance === 'expanded' ? (
                      <ChevronDown size={12} />
                    ) : null}
                  </span>
                ) : null}
                {failed ? (
                  <CircleAlert size={12} className={styles.rowErrorIcon} aria-hidden />
                ) : null}
                <span className={styles.rowLabelText}>{fullLabel}</span>
              </span>
              <span className={styles.rowTrack} aria-hidden>
                <span
                  className={styles.rowBar}
                  data-kind={span.kind}
                  data-status={span.status}
                  data-growing={growing ? 'true' : undefined}
                  style={{ left: `${left}%`, width: `${width}%` }}
                />
                {growing ? (
                  <span
                    className={styles.rowPlayhead}
                    style={{ left: `${playheadPct}%` }}
                  />
                ) : null}
              </span>
              <span className={styles.rowMeta}>{durationText}</span>
            </button>
          </div>
        )
      })}
    </div>
  )
}

export default memo(AgentPoolMiniWaterfall)
