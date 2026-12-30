import type { AgentPoolSpan } from './projectAgentPool'

/** Format a duration for Pool elapsed / span meta (tabular-nums friendly). */
export function formatElapsed(ms: number): string {
  const safe = Math.max(0, ms)
  if (safe < 1000) return `${Math.round(safe)}ms`
  const seconds = safe / 1000
  if (seconds < 60) return `${seconds.toFixed(seconds < 10 ? 1 : 0)}s`
  const minutes = Math.floor(seconds / 60)
  const rem = Math.round(seconds % 60)
  return `${minutes}m ${rem}s`
}

/** Duration label for a span relative to shared pool clock. */
export function spanDurationLabel(
  span: Pick<AgentPoolSpan, 'startMs' | 'endMs'>,
  _relativeNowMs: number,
  runningLabel = 'live',
): string {
  if (span.endMs == null) return runningLabel
  return formatElapsed(span.endMs - span.startMs)
}

/**
 * Lane elapsed: prefer the open (growing) span; else wall time since origin
 * for live statuses; else sealed axis end.
 */
export function laneElapsedMs(input: {
  originMs: number
  nowMs: number
  spans: ReadonlyArray<Pick<AgentPoolSpan, 'startMs' | 'endMs'>>
  live: boolean
}): number {
  const relativeNow = Math.max(0, input.nowMs - input.originMs)
  const growing = input.spans.find((span) => span.endMs == null)
  if (growing) return Math.max(0, relativeNow - growing.startMs)
  if (input.live) return relativeNow
  let maxEnd = 0
  for (const span of input.spans) {
    const end = span.endMs ?? span.startMs
    if (end > maxEnd) maxEnd = end
  }
  return maxEnd
}

/** Smallest axis the pool ever draws, so a brand-new run still has a readable track. */
export const POOL_AXIS_MIN_MS = 2_000
/** Headroom kept to the right of the furthest tip so the playhead has room to travel. */
export const POOL_AXIS_HEADROOM = 1.15

const NICE_RANGE_SECONDS = [
  2, 5, 10, 15, 30, 45, 60, 90, 120, 180, 300, 600, 900, 1200, 1800, 3600, 7200,
] as const

const TICK_STEPS_MS = [
  250, 500, 1_000, 2_000, 5_000, 10_000, 15_000, 30_000, 60_000, 120_000, 300_000,
  600_000, 900_000, 1_800_000, 3_600_000,
] as const

/**
 * Snap the needed axis length to a "nice" tier with headroom. The axis only
 * rescales when the run crosses a tier, so bars do not creep every frame and the
 * playhead really travels across the track.
 */
export function niceAxisRangeMs(neededMs: number, minMs = POOL_AXIS_MIN_MS): number {
  const target = Math.max(minMs, Math.max(0, neededMs) * POOL_AXIS_HEADROOM)
  for (const seconds of NICE_RANGE_SECONDS) {
    if (seconds * 1000 >= target) return seconds * 1000
  }
  const hour = 3_600_000
  return Math.ceil(target / hour) * hour
}

/**
 * Furthest point a lane needs on the axis. Only live lanes extend to "now";
 * sealed lanes (and History runs) are bounded by their own evidence so an old
 * run is never squashed by wall-clock time that has passed since.
 */
export function laneExtentMs(input: {
  originMs: number
  nowMs: number
  spans: ReadonlyArray<Pick<AgentPoolSpan, 'startMs' | 'endMs'>>
  live: boolean
}): number {
  const relativeNow = Math.max(0, input.nowMs - input.originMs)
  let max = input.live ? relativeNow : 0
  for (const span of input.spans) {
    const end = span.endMs ?? (input.live ? relativeNow : span.startMs)
    max = Math.max(max, span.startMs, end)
  }
  return max
}

export interface AxisTickMark {
  ms: number
  pct: number
}

/** Evenly spaced, human-friendly ticks (0, 5s, 10s…) plus the grid step in %. */
export function axisTickMarks(rangeMs: number): {
  marks: AxisTickMark[]
  stepPct: number
} {
  if (rangeMs <= 0) return { marks: [{ ms: 0, pct: 0 }], stepPct: 25 }
  const step =
    TICK_STEPS_MS.find((candidate) => rangeMs / candidate <= 6) ??
    TICK_STEPS_MS[TICK_STEPS_MS.length - 1]!
  const marks: AxisTickMark[] = []
  for (let ms = 0; ms <= rangeMs + 1; ms += step) {
    marks.push({ ms, pct: Math.min(100, (ms / rangeMs) * 100) })
  }
  return { marks, stepPct: (step / rangeMs) * 100 }
}

/** Compact axis label: 0s · 500ms · 1.5s · 30s · 2m · 1m 30s. */
export function formatTickLabel(ms: number): string {
  if (ms <= 0) return '0s'
  if (ms < 1000) return `${Math.round(ms)}ms`
  if (ms < 60_000) return `${Number((ms / 1000).toFixed(1))}s`
  const minutes = Math.floor(ms / 60_000)
  const seconds = Math.round((ms % 60_000) / 1000)
  return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`
}

export function historyRunStatus(entry: {
  acceptance?: 'accepted' | 'rejected' | 'pending' | 'none'
  spans?: ReadonlyArray<Pick<AgentPoolSpan, 'status' | 'endMs'>>
}): 'completed' | 'failed' | 'running' | 'pending' {
  if (entry.acceptance === 'accepted') return 'completed'
  if (entry.acceptance === 'rejected') return 'pending'
  const spans = entry.spans ?? []
  if (spans.some((span) => span.status === 'error')) return 'failed'
  if (spans.some((span) => span.endMs == null || span.status === 'running')) {
    return 'running'
  }
  if (spans.length > 0) return 'completed'
  return 'pending'
}
