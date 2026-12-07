import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatMessage, ProjectOSApi } from '@contracts/index'
import { useWorkbenchStore } from './workbenchStore'
import { useChatSessionStore } from './chatSessionStore'

const now = '2026-01-01T00:00:00.000Z'

function userMessage(id: string, content: string): ChatMessage {
  return {
    id,
    role: 'user',
    content,
    createdAt: now,
  }
}

function record(
  id: string,
  messages: ChatMessage[] = [],
  title = id,
) {
  return {
    version: '0.2.0' as const,
    head: {
      id,
      title,
      createdAt: now,
      lastUpdatedAt: now,
      chatMode: 'ask' as const,
      isArchived: false,
      status: 'idle' as const,
      classification: 'topic' as const,
    },
    messages,
    draftComposer: { text: '', attachments: [] },
  }
}

describe('openSessionAtMessage', () => {
  beforeEach(() => {
    useWorkbenchStore.setState({
      project: {
        projectId: 'proj_1',
        name: 'Test',
        rootPath: '/tmp/proj',
        createdAt: now,
        updatedAt: now,
      } as never,
      locale: 'en',
      messages: [],
      composerDraft: { text: '', attachments: [] },
      rightPanelOpen: false,
      rightPanelTab: 'files',
      chatMode: 'ask',
      pendingIntent: null,
      pendingRefinement: null,
      pendingPlan: null,
      flowStatus: 'idle',
      activeRunId: null,
      runDecisions: [],
    })
    useChatSessionStore.setState({
      activeSessionId: 'chat_a',
      heads: [record('chat_a').head, record('chat_b').head],
      pinnedIds: [],
      historyOpen: false,
      pendingRevealMessageId: null,
      pendingRevealNonce: 0,
      pendingRevealMotion: 'direct',
      pendingRevealConfirmTarget: null,
    })
  })

  it('same session only arms a direct reveal without replacing the active id', async () => {
    const target = record('chat_a', [userMessage('u1', 'Hello')])
    useWorkbenchStore.setState({
      client: {
        getChatSession: vi.fn(async () => target),
        upsertChatSession: vi.fn(async () => undefined),
        setLastActiveChatSession: vi.fn(async () => undefined),
        getChatSessionIndex: vi.fn(async () => ({
          version: '0.2.0',
          heads: [target.head],
          pinnedIds: [],
          lastActiveId: 'chat_a',
        })),
        deleteChatSession: vi.fn(async () => undefined),
      } as unknown as ProjectOSApi,
      messages: target.messages,
    })

    await useChatSessionStore.getState().openSessionAtMessage('chat_a', 'u1')

    const chat = useChatSessionStore.getState()
    expect(chat.activeSessionId).toBe('chat_a')
    expect(chat.pendingRevealMessageId).toBe('u1')
    expect(chat.pendingRevealMotion).toBe('direct')
    expect(useWorkbenchStore.getState().rightPanelTab).toBe('chat')
    expect(useWorkbenchStore.getState().rightPanelOpen).toBe(true)
  })

  it('cross session switches once and arms a sweep reveal to the turn', async () => {
    const target = record('chat_b', [userMessage('u2', 'Other')], 'Other topic')
    const getChatSession = vi.fn(async (_projectId: string, id: string) =>
      id === 'chat_b' ? target : record(id),
    )
    useWorkbenchStore.setState({
      client: {
        getChatSession,
        upsertChatSession: vi.fn(async () => undefined),
        setLastActiveChatSession: vi.fn(async () => undefined),
        getChatSessionIndex: vi.fn(async () => ({
          version: '0.2.0',
          heads: [record('chat_a').head, target.head],
          pinnedIds: [],
          lastActiveId: 'chat_b',
        })),
        deleteChatSession: vi.fn(async () => undefined),
        listRunDecisions: vi.fn(async () => []),
        getAgentRun: vi.fn(async () => null),
        getAgentRunEvents: vi.fn(async () => []),
      } as unknown as ProjectOSApi,
      messages: [userMessage('old', 'from A')],
    })

    await useChatSessionStore.getState().openSessionAtMessage('chat_b', 'u2')

    const chat = useChatSessionStore.getState()
    expect(chat.activeSessionId).toBe('chat_b')
    expect(chat.pendingRevealMessageId).toBe('u2')
    expect(chat.pendingRevealMotion).toBe('sweep')
    expect(useWorkbenchStore.getState().messages.map((m) => m.id)).toEqual(['u2'])
  })

  it('does not let a slower blank createSession steal focus after a graph jump', async () => {
    const target = record('chat_b', [userMessage('u2', 'Jump here')], 'Jump here')
    let releaseUpsert: (() => void) | null = null
    const upsertGate = new Promise<void>((resolve) => {
      releaseUpsert = resolve
    })

    const records: Record<string, ReturnType<typeof record>> = {
      chat_a: record('chat_a', [userMessage('u0', 'A')]),
      chat_b: target,
    }

    useWorkbenchStore.setState({
      client: {
        getChatSession: vi.fn(async (_projectId: string, id: string) => records[id] ?? null),
        upsertChatSession: vi.fn(async (_projectId: string, next) => {
          // Only stall the blank scratch create — not persist of the active session.
          const isBlankScratch =
            !next.head.title?.trim() &&
            (!next.messages || next.messages.length === 0)
          if (isBlankScratch) await upsertGate
          records[next.head.id] = next as ReturnType<typeof record>
        }),
        setLastActiveChatSession: vi.fn(async () => undefined),
        getChatSessionIndex: vi.fn(async () => ({
          version: '0.2.0',
          heads: Object.values(records).map((item) => item.head),
          pinnedIds: [],
          lastActiveId: useChatSessionStore.getState().activeSessionId,
        })),
        deleteChatSession: vi.fn(async (_projectId: string, id: string) => {
          delete records[id]
        }),
        listRunDecisions: vi.fn(async () => []),
        getAgentRun: vi.fn(async () => null),
        getAgentRunEvents: vi.fn(async () => []),
      } as unknown as ProjectOSApi,
      messages: records.chat_a.messages,
    })

    const createPromise = useChatSessionStore.getState().createSession({
      seedWelcome: false,
    })
    await useChatSessionStore.getState().openSessionAtMessage('chat_b', 'u2')
    releaseUpsert?.()
    await createPromise

    expect(useChatSessionStore.getState().activeSessionId).toBe('chat_b')
    expect(useChatSessionStore.getState().pendingRevealMessageId).toBe('u2')
    expect(useWorkbenchStore.getState().messages.map((m) => m.id)).toEqual(['u2'])
  })
})
