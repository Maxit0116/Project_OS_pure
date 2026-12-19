import { describe, expect, it } from 'vitest'
import type { ExecutionOverlay, LiveNodeActivity, LiveNodeSummary } from '@contracts/index'
import {
  buildAgentEntries,
  buildBlockerDetail,
  disambiguateFilePaths,
  formatQuickCardTime,
  partitionQuickFiles,
  selectFocusIntent,
} from './liveQuickCardModel'

function makeActivity(overrides: Partial<LiveNodeActivity> = {}): LiveNodeActivity {
  return {
    id: 'act-1',
    runId: 'run-1',
    kind: 'editing',
    status: 'running',
    nodeIds: ['node-1'],
    label: 'auth.ts',
    path: 'src/auth.ts',
    startedAt: '2026-12-19T05:00:00.000Z',
    sourceEventIds: ['ev-1'],
    ...overrides,
  }
}

function makeSummary(overrides: Partial<LiveNodeSummary> = {}): LiveNodeSummary {
  return {
    nodeId: 'node-1',
    primaryKind: 'editing',
    primaryStatus: 'running',
    activeCount: 1,
    totalCount: 1,
    label: 'auth.ts',
    agentLabels: ['A1'],
    ...overrides,
  }
}

function makeOverlay(overrides: Partial<ExecutionOverlay> = {}): ExecutionOverlay {
  return {
    runId: 'run-1',
    runIds: ['run-1'],
    childRunParentById: {},
    agentLabelByRunId: { 'run-1': 'A1' },
    delegationLinks: [],
    updatedAt: '2026-12-19T05:01:00.000Z',
    activitiesById: {},
    activityIdsByNodeId: {},
    unmappedActivityIds: [],
    seenEventIds: [],
    ...overrides,
  }
}

describe('liveQuickCardModel', () => {
  it('disambiguates colliding basenames with minimal trailing segments', () => {
    const map = disambiguateFilePaths([
      'src/a/index.ts',
      'src/b/index.ts',
      'src/deep/c/index.ts',
      'src/auth.ts',
    ])
    expect(map.get('src/a/index.ts')).toBe('a/index.ts')
    expect(map.get('src/b/index.ts')).toBe('b/index.ts')
    expect(map.get('src/deep/c/index.ts')).toBe('c/index.ts')
    expect(map.get('src/auth.ts')).toBe('auth.ts')
  })

  it('formats elapsed duration while running and relative age once settled', () => {
    const start = '2026-12-19T05:00:00.000Z'
    const base = Date.parse(start)
    expect(formatQuickCardTime(start, base + 42_000, true)).toEqual({
      kind: 'duration',
      text: '42s',
    })
    expect(formatQuickCardTime(start, base + 130_000, true)).toEqual({
      kind: 'duration',
      text: '2m',
    })
    expect(formatQuickCardTime(start, base + 3_900_000, true)).toEqual({
      kind: 'duration',
      text: '1h 5m',
    })
    expect(formatQuickCardTime(start, base + 5_000, false)).toEqual({
      kind: 'ago',
      key: 'justNow',
    })
    expect(formatQuickCardTime(start, base + 180_000, false)).toEqual({
      kind: 'ago',
      key: 'minutesAgo',
      count: 3,
    })
  })

  it('prefers agent title for intent and suppresses redundant filenames', () => {
    const summary = makeSummary({ label: 'auth.ts' })
    const act = makeActivity({ path: 'src/auth.ts', label: 'auth.ts' })
    const { editRows } = partitionQuickFiles([act], summary)

    expect(
      selectFocusIntent({
        summary,
        primaryAgent: undefined,
        editRows,
        activities: [act],
        kindLabel: 'Editing',
      }),
    ).toBeNull()

    expect(
      selectFocusIntent({
        summary,
        primaryAgent: {
          runId: 'run-1',
          label: 'A1',
          role: 'Coder',
          title: 'Refresh OAuth token logic',
          kind: 'editing',
          status: 'running',
          isRunning: true,
        },
        editRows,
        activities: [act],
        kindLabel: 'Editing',
      }),
    ).toEqual({
      role: 'Coder',
      text: 'Refresh OAuth token logic',
    })
  })

  it('keeps read-only activities out of editRows and reports readOnlyCount', () => {
    const acts = [
      makeActivity({ id: 'r1', kind: 'reading', path: 'src/a.ts', label: 'a.ts' }),
      makeActivity({ id: 'r2', kind: 'reading', path: 'src/b.ts', label: 'b.ts' }),
    ]
    const result = partitionQuickFiles(
      acts,
      makeSummary({ primaryKind: 'reading', totalEditCount: 0, rolledUpFileCount: 2 }),
    )
    expect(result.editRows).toEqual([])
    expect(result.readOnlyCount).toBe(2)
  })

  it('names conflicting agents and shared file, and skips blocker on passed verification', () => {
    const acts = [
      makeActivity({ id: 'a1', runId: 'run-1', path: 'src/auth.ts' }),
      makeActivity({ id: 'a2', runId: 'run-2', path: 'src/auth.ts' }),
    ]
    const overlay = makeOverlay({
      runIds: ['run-1', 'run-2'],
      agentLabelByRunId: { 'run-1': 'A1', 'run-2': 'A2' },
    })
    expect(
      buildBlockerDetail({
        summary: makeSummary({ hasConflict: true, conflictKind: 'write_write' }),
        activities: acts,
        overlay,
      }),
    ).toEqual({
      tone: 'error',
      kind: 'conflict',
      conflictKind: 'write_write',
      agents: ['A1', 'A2'],
      file: 'auth.ts',
    })

    expect(
      buildBlockerDetail({
        summary: makeSummary({ primaryKind: 'completed', primaryStatus: 'complete', verificationStatus: 'passed' }),
        activities: [],
        overlay,
      }),
    ).toBeNull()
  })

  it('resolves child run sessionId via parent run and sorts running agents first', () => {
    const overlay = makeOverlay({
      runIds: ['root', 'child'],
      childRunParentById: { child: 'root' },
      agentLabelByRunId: { root: 'A1', child: 'A2' },
      agentMetaByRunId: {
        root: { label: 'A1', sessionId: 'sess-1' },
        child: { label: 'A2', title: 'Update tests' },
      },
    })
    const acts = [
      makeActivity({
        id: '1',
        runId: 'root',
        status: 'complete',
        startedAt: '2026-12-19T05:00:00.000Z',
        completedAt: '2026-12-19T05:01:00.000Z',
      }),
      makeActivity({
        id: '2',
        runId: 'child',
        status: 'running',
        startedAt: '2026-12-19T05:00:30.000Z',
      }),
    ]
    const entries = buildAgentEntries(acts, overlay, makeSummary({ agentLabels: ['A1', 'A2'] }))
    expect(entries.map((e) => e.label)).toEqual(['A2', 'A1'])
    expect(entries[0]?.sessionId).toBe('sess-1')
    expect(entries[0]?.title).toBe('Update tests')
  })
})
