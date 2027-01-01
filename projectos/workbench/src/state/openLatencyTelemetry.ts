/**
 * Structured open-latency timings for diagnostics / tests.
 * Prefer performance.mark/measure over console logging.
 */

export interface OpenLatencyTelemetry {
  workspacePath: string
  cacheHit: boolean
  openWorkspaceMs: number | null
  snapshotMs: number | null
  firstPaintReadyMs: number | null
  elkLayoutMs: number | null
  totalInteractiveMs: number | null
}

export const OPEN_LATENCY_MARK_START = 'projectos-open:start'
export const OPEN_LATENCY_MARK_WORKSPACE = 'projectos-open:workspace'
export const OPEN_LATENCY_MARK_SNAPSHOT_START = 'projectos-open:snapshot-start'
export const OPEN_LATENCY_MARK_SNAPSHOT_END = 'projectos-open:snapshot-end'
export const OPEN_LATENCY_MARK_FIRST_PAINT = 'projectos-open:first-paint-ready'
export const OPEN_LATENCY_MARK_ELK = 'projectos-open:elk-layout'
export const OPEN_LATENCY_MARK_INTERACTIVE = 'projectos-open:interactive'

export const OPEN_LATENCY_MEASURE_WORKSPACE = 'projectos-open:open-workspace'
export const OPEN_LATENCY_MEASURE_SNAPSHOT = 'projectos-open:snapshot'
export const OPEN_LATENCY_MEASURE_FIRST_PAINT = 'projectos-open:first-paint'
export const OPEN_LATENCY_MEASURE_ELK = 'projectos-open:elk-layout'
export const OPEN_LATENCY_MEASURE_INTERACTIVE = 'projectos-open:interactive'

function canUsePerformance(): boolean {
  return typeof performance !== 'undefined' && typeof performance.mark === 'function'
}

export function safePerformanceNow(): number {
  return canUsePerformance() ? performance.now() : Date.now()
}

export function markOpenLatency(name: string): void {
  if (!canUsePerformance()) return
  try {
    performance.mark(name)
  } catch {
    /* ignore */
  }
}

export function measureOpenLatency(
  name: string,
  startMark: string,
  endMark: string,
): number | null {
  if (!canUsePerformance() || typeof performance.measure !== 'function') return null
  try {
    // Clear prior measure with the same name so repeated opens stay readable.
    performance.clearMeasures?.(name)
    performance.measure(name, startMark, endMark)
    const entries = performance.getEntriesByName(name, 'measure')
    const last = entries[entries.length - 1]
    return last ? Math.round(last.duration * 100) / 100 : null
  } catch {
    return null
  }
}

export function emptyOpenLatencyTelemetry(
  workspacePath: string,
  cacheHit = false,
): OpenLatencyTelemetry {
  return {
    workspacePath,
    cacheHit,
    openWorkspaceMs: null,
    snapshotMs: null,
    firstPaintReadyMs: null,
    elkLayoutMs: null,
    totalInteractiveMs: null,
  }
}

/** Module-scoped generation so stale async opens cannot clobber newer telemetry. */
let openLatencyGeneration = 0
let pendingElkGeneration: number | null = null
let openStartedAt: number | null = null

export type OpenLatencyTelemetryWriter = (
  patch: Partial<OpenLatencyTelemetry> & { workspacePath?: string },
  generation: number,
) => void

let writer: OpenLatencyTelemetryWriter | null = null

export function registerOpenLatencyTelemetryWriter(next: OpenLatencyTelemetryWriter): void {
  writer = next
}

export function beginOpenLatencySession(workspacePath: string, cacheHit: boolean): number {
  const generation = ++openLatencyGeneration
  pendingElkGeneration = generation
  openStartedAt = safePerformanceNow()
  markOpenLatency(OPEN_LATENCY_MARK_START)
  // Seed identity fields only — timing fields are filled by note* helpers.
  writer?.({ workspacePath, cacheHit }, generation)
  return generation
}

export function currentOpenLatencyGeneration(): number {
  return openLatencyGeneration
}

export function isCurrentOpenLatencyGeneration(generation: number): boolean {
  return generation === openLatencyGeneration
}

export function noteOpenLatencyWorkspaceReady(
  generation: number,
  openWorkspaceMs: number | null,
): void {
  if (!isCurrentOpenLatencyGeneration(generation)) return
  markOpenLatency(OPEN_LATENCY_MARK_WORKSPACE)
  const measured =
    openWorkspaceMs ??
    measureOpenLatency(
      OPEN_LATENCY_MEASURE_WORKSPACE,
      OPEN_LATENCY_MARK_START,
      OPEN_LATENCY_MARK_WORKSPACE,
    )
  writer?.({ openWorkspaceMs: measured }, generation)
}

export function noteOpenLatencySnapshot(
  generation: number,
  snapshotMs: number | null,
): void {
  if (!isCurrentOpenLatencyGeneration(generation)) return
  markOpenLatency(OPEN_LATENCY_MARK_SNAPSHOT_END)
  const measured =
    snapshotMs ??
    measureOpenLatency(
      OPEN_LATENCY_MEASURE_SNAPSHOT,
      OPEN_LATENCY_MARK_SNAPSHOT_START,
      OPEN_LATENCY_MARK_SNAPSHOT_END,
    )
  writer?.({ snapshotMs: measured }, generation)
}

export function noteOpenLatencyFirstPaint(generation: number, cacheHit: boolean): void {
  if (!isCurrentOpenLatencyGeneration(generation)) return
  markOpenLatency(OPEN_LATENCY_MARK_FIRST_PAINT)
  const measured = measureOpenLatency(
    OPEN_LATENCY_MEASURE_FIRST_PAINT,
    OPEN_LATENCY_MARK_START,
    OPEN_LATENCY_MARK_FIRST_PAINT,
  )
  writer?.({ cacheHit, firstPaintReadyMs: measured }, generation)
}

export function noteOpenLatencyInteractive(generation: number): void {
  if (!isCurrentOpenLatencyGeneration(generation)) return
  markOpenLatency(OPEN_LATENCY_MARK_INTERACTIVE)
  const measured = measureOpenLatency(
    OPEN_LATENCY_MEASURE_INTERACTIVE,
    OPEN_LATENCY_MARK_START,
    OPEN_LATENCY_MARK_INTERACTIVE,
  )
  writer?.({ totalInteractiveMs: measured }, generation)
}

/**
 * Record the first ELK layout duration after an open. Subsequent layouts for the
 * same open generation are ignored so re-layouts do not inflate the open metric.
 */
export function noteOpenLatencyElkLayout(durationMs: number): void {
  const generation = pendingElkGeneration
  if (generation == null || !isCurrentOpenLatencyGeneration(generation)) return
  pendingElkGeneration = null
  markOpenLatency(OPEN_LATENCY_MARK_ELK)
  const rounded = Math.round(durationMs * 100) / 100
  writer?.({ elkLayoutMs: rounded }, generation)
  // Interactive ≈ first paint + first map layout when ELK runs after ready.
  if (openStartedAt != null) {
    const total = Math.round((safePerformanceNow() - openStartedAt) * 100) / 100
    writer?.({ totalInteractiveMs: total }, generation)
  }
}

export function resetOpenLatencyTelemetryForTests(): void {
  openLatencyGeneration += 1
  pendingElkGeneration = null
  openStartedAt = null
  writer = null
}
