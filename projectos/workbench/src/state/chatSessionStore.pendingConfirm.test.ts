import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProjectOSApi, RequestIntent, RunDecision } from '@contracts/index'
import { useWorkbenchStore } from './workbenchStore'
import { useChatSessionStore } from './chatSessionStore'

const now = '2026-01-01T00:00:00.000Z'

function record(
  id: string,
  snapshot: Record<string, unknown> = {},
  status: 'idle' | 'awaiting_review' = 'idle',
) {
  return {
    version: '0.2.0',
    head: {
      id,
      title: id,
      createdAt: now,
      lastUpdatedAt: now,
      chatMode: 'change' as const,
      isArchived: false,
      status,
    },
    messages: [],
    snapshot: { flowStatus: status, ...snapshot },
  }
}

const draftIntent = {
  id: 'intent_wait',
  status: 'draft',
  revision: 1,
} as unknown as RequestIntent

const earlyDecision = {
  version: '0.1.0',
  id: 'decision_early',
  projectId: 'proj_1',
  rootRunId: 'run_wait',
  runId: 'run_wait',
  kind: 'clarification',
  question: 'First gate?',
  options: [{ id: 'yes', label: 'Yes' }],
  status: 'pending',
  revision: 1,
  createdAt: '2026-01-01T00:00:00.000Z',
} as unknown as RunDecision

const lateDecision = {
  ...earlyDecision,
  id: 'decision_late',
  createdAt: '2026-01-02T00:00:00.000Z',
  question: 'Second gate?',
} as unknown as RunDecision

function clientFor(
  records: Record<string, ReturnType<typeof record>>,
  decisions: RunDecision[] = [],
) {
  return {
    getChatSession: vi.fn(async (_projectId: string, id: string) => records[id] ?? null),
    upsertChatSession: vi.fn(async () => undefined),
    setLastActiveChatSession: vi.fn(async () => undefined),
    getChatSessionIndex: vi.fn(async () => ({
      version: '0.2.0',
      heads: Object.values(records).map((item) => item.head),
      pinnedIds: [],
      lastActiveId: null,
    })),
    listRunDecisions: vi.fn(async () => decisions),
    deleteChatSession: vi.fn(async () => undefined),
    getAgentRun: vi.fn(async () => ({ status: 'awaiting_review' })),
    getAgentRunEvents: vi.fn(async () => []),
  } as unknown as ProjectOSApi
}

describe('openSessionAtPendingConfirmation', () => {
  beforeEach(() => {
    useWorkbenchStore.setState({
      project: {
        projectId: 'proj_1',
        name: 'Test',
        rootPath: '/tmp/proj',
        createdAt: now,
        updatedAt: now,
      } as never,
      chatMode: 'change',
      messages: [],
      pendingIntent: null,
      pendingRefinement: null,
      refinementConfirmed: false,
      pendingPlan: null,
      planConfirmed: false,
      runDecisions: [],
      focusedDecisionId: null,
      activeRunId: null,
      flowStatus: 'idle',
      rightPanelOpen: false,
      rightPanelTab: 'files',
      generatedDiff: null,
      applyResult: null,
      settings: null,
    })
    useChatSessionStore.setState({
      activeSessionId: 'chat_other',
      heads: [],
      pendingRevealConfirmTarget: null,
      pendingRevealConfirmNonce: 0,
      pendingRevealMessageId: null,
    })
  })

  it('opens chat on the session and focuses the earliest pending decision', async () => {
    useWorkbenchStore.setState({
      client: clientFor(
        {
          chat_wait: record(
            'chat_wait',
            {
              pendingIntent: draftIntent,
              activeRunId: 'run_wait',
              flowStatus: 'awaiting_review',
            },
            'awaiting_review',
          ),
        },
        [lateDecision, earlyDecision],
      ),
    })

    const ok = await useChatSessionStore
      .getState()
      .openSessionAtPendingConfirmation('chat_wait')

    expect(ok).toBe(true)
    const wb = useWorkbenchStore.getState()
    expect(wb.rightPanelOpen).toBe(true)
    expect(wb.rightPanelTab).toBe('chat')
    expect(useChatSessionStore.getState().activeSessionId).toBe('chat_wait')
    expect(useChatSessionStore.getState().pendingRevealConfirmTarget).toEqual({
      kind: 'decision',
      id: 'decision_early',
      createdAt: '2026-01-01T00:00:00.000Z',
    })
    expect(wb.focusedDecisionId).toBe('decision_early')
    // Later pending decisions remain loaded for the sidebar list.
    expect(wb.runDecisions.map((item) => item.id).sort()).toEqual([
      'decision_early',
      'decision_late',
    ])
  })

  it('refuses an empty jump when the session has no real pending confirmation', async () => {
    useWorkbenchStore.setState({
      client: clientFor({
        chat_idle: record('chat_idle', { flowStatus: 'idle' }, 'idle'),
      }),
    })

    const before = useChatSessionStore.getState().activeSessionId
    const ok = await useChatSessionStore
      .getState()
      .openSessionAtPendingConfirmation('chat_idle')

    expect(ok).toBe(false)
    expect(useChatSessionStore.getState().activeSessionId).toBe(before)
    expect(useChatSessionStore.getState().pendingRevealConfirmTarget).toBeNull()
    expect(useWorkbenchStore.getState().rightPanelTab).toBe('files')
  })

  it('lands on a draft intent when there are no pending decisions', async () => {
    useWorkbenchStore.setState({
      client: clientFor({
        chat_intent: record(
          'chat_intent',
          { pendingIntent: draftIntent, flowStatus: 'awaiting_review' },
          'awaiting_review',
        ),
      }),
    })

    const ok = await useChatSessionStore
      .getState()
      .openSessionAtPendingConfirmation('chat_intent')

    expect(ok).toBe(true)
    expect(useChatSessionStore.getState().pendingRevealConfirmTarget).toEqual({
      kind: 'intent',
      id: 'intent_wait',
    })
  })

  it('refuses a stale awaiting_review session with flag-only snapshot (no real card)', async () => {
    useWorkbenchStore.setState({
      client: clientFor({
        chat_stale: record(
          'chat_stale',
          {
            // Stale boolean without a real PromptRefinement payload.
            hasPendingRefinement: true,
            flowStatus: 'awaiting_review',
          },
          'awaiting_review',
        ),
      }),
    })

    const before = useChatSessionStore.getState().activeSessionId
    const ok = await useChatSessionStore
      .getState()
      .openSessionAtPendingConfirmation('chat_stale')

    expect(ok).toBe(false)
    expect(useChatSessionStore.getState().activeSessionId).toBe(before)
    expect(useChatSessionStore.getState().pendingRevealConfirmTarget).toBeNull()
    expect(useWorkbenchStore.getState().rightPanelTab).toBe('files')
  })

  it('refuses after hydrate when live Chat lost the peeked card (out of sync)', async () => {
    const client = clientFor({
      chat_desync: record(
        'chat_desync',
        { pendingIntent: draftIntent, flowStatus: 'awaiting_review' },
        'awaiting_review',
      ),
    })
    // First getChatSession (peek) returns the intent; switchSession hydrate returns empty.
    let getCalls = 0
    client.getChatSession = vi.fn(async () => {
      getCalls += 1
      if (getCalls === 1) {
        return record(
          'chat_desync',
          { pendingIntent: draftIntent, flowStatus: 'awaiting_review' },
          'awaiting_review',
        )
      }
      return record('chat_desync', { flowStatus: 'idle' }, 'idle')
    })
    useWorkbenchStore.setState({ client })

    const beforeTab = useWorkbenchStore.getState().rightPanelTab
    const ok = await useChatSessionStore
      .getState()
      .openSessionAtPendingConfirmation('chat_desync')

    expect(ok).toBe(false)
    expect(useChatSessionStore.getState().pendingRevealConfirmTarget).toBeNull()
    // Fail closed: do not open Chat when live hydrate has no real card.
    expect(useWorkbenchStore.getState().rightPanelTab).toBe(beforeTab)
  })
})
