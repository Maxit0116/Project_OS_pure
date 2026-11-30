import { describe, expect, it } from 'vitest'
import type {
  ChatSessionRecord,
  ImplementationPlan,
  PromptRefinement,
  RequestIntent,
  RunDecision,
} from '@contracts/index'
import {
  earliestPendingConfirmation,
  listPendingConfirmations,
  parsePendingConfirmKey,
  pendingConfirmInputFromRecord,
  pendingConfirmKey,
  sessionGraphShowsNeedsYou,
  sessionHasPendingConfirmation,
} from './sessionPendingConfirmation'

function decision(
  partial: Pick<RunDecision, 'id' | 'createdAt'> & Partial<RunDecision>,
): RunDecision {
  return {
    version: '0.1.0',
    projectId: 'proj',
    rootRunId: 'run',
    runId: 'run',
    kind: 'clarification',
    question: 'Continue?',
    options: [{ id: 'yes', label: 'Yes' }],
    status: 'pending',
    revision: 1,
    ...partial,
  }
}

function intent(id: string, status: RequestIntent['status'] = 'draft'): RequestIntent {
  return { id, revision: 1, status } as unknown as RequestIntent
}

function refinement(id: string): PromptRefinement {
  return {
    id,
    understood: 'Do the thing',
    ambiguities: [],
    suggestions: [],
    affectedNodeIds: [],
    affectedFiles: [],
    confidence: 'medium',
    mode: 'model',
  }
}

function plan(id: string): ImplementationPlan {
  return {
    id,
    objective: 'Ship it',
    status: 'ready',
    createdAt: '2026-01-01T00:00:00.000Z',
  } as unknown as ImplementationPlan
}

describe('sessionPendingConfirmation', () => {
  it('orders pending decisions by createdAt and keeps later ones reachable', () => {
    const listed = listPendingConfirmations({
      runDecisions: [
        decision({ id: 'd2', createdAt: '2026-01-02T00:00:00.000Z' }),
        decision({ id: 'd1', createdAt: '2026-01-01T00:00:00.000Z' }),
        decision({
          id: 'd3',
          createdAt: '2026-01-03T00:00:00.000Z',
          status: 'resolved',
        }),
      ],
    })
    expect(listed.map((item) => item.id)).toEqual(['d1', 'd2'])
    expect(
      earliestPendingConfirmation({
        runDecisions: [
          decision({ id: 'd2', createdAt: '2026-01-02T00:00:00.000Z' }),
          decision({ id: 'd1', createdAt: '2026-01-01T00:00:00.000Z' }),
        ],
      })?.id,
    ).toBe('d1')
  })

  it('prefers the earliest decision over later card gates', () => {
    const earliest = earliestPendingConfirmation({
      pendingIntent: intent('intent_1'),
      pendingRefinement: refinement('ref_1'),
      refinementConfirmed: false,
      runDecisions: [
        decision({ id: 'd_late', createdAt: '2026-01-02T00:00:00.000Z' }),
        decision({ id: 'd_early', createdAt: '2026-01-01T00:00:00.000Z' }),
      ],
    })
    expect(earliest).toEqual({
      kind: 'decision',
      id: 'd_early',
      createdAt: '2026-01-01T00:00:00.000Z',
    })
  })

  it('falls through intent → refinement → plan → diff in ChatPanel order', () => {
    expect(
      listPendingConfirmations({
        pendingIntent: intent('intent_1'),
        pendingRefinement: refinement('ref_1'),
        refinementConfirmed: false,
        pendingPlan: plan('plan_1'),
        planConfirmed: false,
      }).map((item) => item.kind),
    ).toEqual(['intent', 'refinement', 'plan'])

    expect(
      earliestPendingConfirmation({
        pendingRefinement: refinement('ref_1'),
        refinementConfirmed: false,
      }),
    ).toEqual({ kind: 'refinement', id: 'ref_1' })

    expect(
      earliestPendingConfirmation({
        diffReviewPending: true,
      }),
    ).toEqual({ kind: 'diff', id: 'diff' })
  })

  it('does not invent a dead confirmation when nothing is pending', () => {
    expect(sessionHasPendingConfirmation({})).toBe(false)
    expect(
      sessionHasPendingConfirmation({
        flowStatus: 'idle',
        pendingIntent: intent('x', 'approved'),
        pendingRefinement: refinement('r'),
        refinementConfirmed: true,
        pendingPlan: plan('p'),
        planConfirmed: true,
        runDecisions: [
          decision({
            id: 'done',
            createdAt: '2026-01-01T00:00:00.000Z',
            status: 'resolved',
          }),
        ],
      }),
    ).toBe(false)
  })

  it('ignores stale awaiting_review / flag-only snapshots without a real card', () => {
    // Bare flowStatus used to invent a fake diff gate — that false-positive is gone.
    expect(
      sessionHasPendingConfirmation({
        flowStatus: 'awaiting_review',
      }),
    ).toBe(false)

    const staleFlagOnly = {
      version: '0.2.0',
      head: {
        id: 'chat_stale',
        title: 'Stale review',
        createdAt: '2026-01-01T00:00:00.000Z',
        lastUpdatedAt: '2026-01-01T00:00:00.000Z',
        chatMode: 'change',
        isArchived: false,
        status: 'awaiting_review',
      },
      messages: [],
      // hasPendingRefinement without a pendingRefinement payload — classic desync.
      snapshot: {
        hasPendingRefinement: true,
        flowStatus: 'awaiting_review',
      },
    } as ChatSessionRecord

    expect(
      sessionHasPendingConfirmation(pendingConfirmInputFromRecord(staleFlagOnly)),
    ).toBe(false)
    expect(
      earliestPendingConfirmation(pendingConfirmInputFromRecord(staleFlagOnly)),
    ).toBeNull()
  })

  it('shows the Session Graph needs-you chip only after real-card verification', () => {
    expect(
      sessionGraphShowsNeedsYou({
        agentWorking: false,
        active: true,
        liveHasPending: true,
        inactiveVerifiedPending: false,
      }),
    ).toBe(true)
    expect(
      sessionGraphShowsNeedsYou({
        agentWorking: false,
        active: true,
        liveHasPending: false,
        inactiveVerifiedPending: true,
      }),
    ).toBe(false)
    // Inactive: head awaiting_review alone is not enough — verifiedPending must be true.
    expect(
      sessionGraphShowsNeedsYou({
        agentWorking: false,
        active: false,
        liveHasPending: false,
        inactiveVerifiedPending: false,
      }),
    ).toBe(false)
    expect(
      sessionGraphShowsNeedsYou({
        agentWorking: false,
        active: false,
        liveHasPending: false,
        inactiveVerifiedPending: true,
      }),
    ).toBe(true)
    expect(
      sessionGraphShowsNeedsYou({
        agentWorking: true,
        active: true,
        liveHasPending: true,
        inactiveVerifiedPending: true,
      }),
    ).toBe(false)
  })

  it('reads pending gates from a session record snapshot', () => {
    const record = {
      version: '0.2.0',
      head: {
        id: 'chat_1',
        title: 'Waiting',
        createdAt: '2026-01-01T00:00:00.000Z',
        lastUpdatedAt: '2026-01-01T00:00:00.000Z',
        chatMode: 'change',
        isArchived: false,
        status: 'awaiting_review',
      },
      messages: [],
      snapshot: {
        pendingIntent: intent('intent_live'),
        flowStatus: 'awaiting_review',
        activeRunId: 'run_1',
      },
    } as ChatSessionRecord

    const input = pendingConfirmInputFromRecord(record, [
      decision({ id: 'd1', createdAt: '2026-01-01T00:00:00.000Z' }),
    ])
    expect(earliestPendingConfirmation(input)?.id).toBe('d1')
    expect(listPendingConfirmations(input).map((item) => item.kind)).toEqual([
      'decision',
      'intent',
    ])
  })

  it('round-trips confirm keys for ChatPanel reveal selectors', () => {
    const target = { kind: 'decision' as const, id: 'decision_1' }
    expect(pendingConfirmKey(target)).toBe('decision:decision_1')
    expect(parsePendingConfirmKey('intent:abc')).toEqual({
      kind: 'intent',
      id: 'abc',
    })
    expect(parsePendingConfirmKey('nope')).toBeNull()
  })
})
