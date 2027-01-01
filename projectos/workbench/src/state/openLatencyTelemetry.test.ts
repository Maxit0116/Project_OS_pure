import { afterEach, describe, expect, it } from 'vitest'
import {
  beginOpenLatencySession,
  emptyOpenLatencyTelemetry,
  noteOpenLatencyFirstPaint,
  noteOpenLatencyInteractive,
  noteOpenLatencySnapshot,
  noteOpenLatencyWorkspaceReady,
  resetOpenLatencyTelemetryForTests,
  registerOpenLatencyTelemetryWriter,
  type OpenLatencyTelemetry,
} from './openLatencyTelemetry'

afterEach(() => {
  resetOpenLatencyTelemetryForTests()
})

describe('openLatencyTelemetry', () => {
  it('records structured open timings through the registered writer', () => {
    let latest: OpenLatencyTelemetry | null = null
    registerOpenLatencyTelemetryWriter((patch, generation) => {
      latest = {
        ...(latest ?? emptyOpenLatencyTelemetry('/tmp/demo')),
        ...patch,
      }
      void generation
    })

    const generation = beginOpenLatencySession('/tmp/demo', false)
    noteOpenLatencyWorkspaceReady(generation, 12.5)
    noteOpenLatencySnapshot(generation, 40)
    noteOpenLatencyFirstPaint(generation, false)
    noteOpenLatencyInteractive(generation)

    expect(latest?.workspacePath).toBe('/tmp/demo')
    expect(latest?.cacheHit).toBe(false)
    expect(latest?.openWorkspaceMs).toBe(12.5)
    expect(latest?.snapshotMs).toBe(40)
    expect(typeof latest?.firstPaintReadyMs === 'number' || latest?.firstPaintReadyMs === null).toBe(
      true,
    )
    expect(typeof latest?.totalInteractiveMs === 'number' || latest?.totalInteractiveMs === null).toBe(
      true,
    )
  })

  it('ignores stale generation writes after a newer open begins', () => {
    const firstPaintGenerations: number[] = []
    registerOpenLatencyTelemetryWriter((patch, generation) => {
      // noteOpenLatencyFirstPaint always includes firstPaintReadyMs.
      if ('firstPaintReadyMs' in patch) {
        firstPaintGenerations.push(generation)
      }
    })

    const first = beginOpenLatencySession('/tmp/a', true)
    const second = beginOpenLatencySession('/tmp/b', false)
    noteOpenLatencyFirstPaint(first, true)
    noteOpenLatencyFirstPaint(second, false)

    expect(firstPaintGenerations).not.toContain(first)
    expect(firstPaintGenerations).toContain(second)
  })
})
