import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatSessionRecord, ProjectOSApi } from '@contracts/index'
import { useWorkbenchStore } from './workbenchStore'
import { useChatSessionStore } from './chatSessionStore'

const now = '2026-01-01T00:00:00.000Z'

function record(
  id: string,
  options: {
    title?: string
    messages?: ChatSessionRecord['messages']
    classification?: 'topic' | 'misc'
    lastUpdatedAt?: string
  } = {},
): ChatSessionRecord {
  return {
    version: '0.2.0',
    head: {
      id,
      title: options.title ?? id,
      createdAt: now,
      lastUpdatedAt: options.lastUpdatedAt ?? now,
      chatMode: 'change',
      isArchived: false,
      status: 'idle',
      classification: options.classification ?? 'misc',
      classificationSource: 'auto',
    },
    messages: options.messages ?? [],
    draftComposer: { text: '', attachments: [] },
  }
}

function memoryClient(initial: ChatSessionRecord[], lastActiveId: string) {
  const records = new Map(initial.map((item) => [item.head.id, item]))
  let pinnedIds: string[] = []
  let activeId: string | undefined = lastActiveId
  let upsertGate: Promise<void> | null = null
  let releaseUpsert: (() => void) | null = null

  const index = () => ({
    version: '0.2.0' as const,
    heads: [...records.values()].map((item) => item.head),
    pinnedIds,
    lastActiveId: activeId,
  })

  const client = {
    getChatSessionIndex: vi.fn(async () => index()),
    getChatSession: vi.fn(async (_projectId: string, id: string) => records.get(id) ?? null),
    upsertChatSession: vi.fn(async (_projectId: string, next: ChatSessionRecord) => {
      if (upsertGate) await upsertGate
      records.set(next.head.id, next)
      if (!activeId) activeId = next.head.id
      return next
    }),
    deleteChatSession: vi.fn(async (_projectId: string, id: string) => {
      const existed = records.delete(id)
      pinnedIds = pinnedIds.filter((item) => item !== id)
      if (activeId === id) activeId = undefined
      return existed
    }),
    setLastActiveChatSession: vi.fn(async (_projectId: string, id: string) => {
      activeId = id
    }),
    getSessionWorkspacePrefs: vi.fn(async () => ({
      affinityMode: 'suggest',
    })),
    listSessionWorkspaceDocs: vi.fn(async () => []),
    holdNextUpsert() {
      upsertGate = new Promise<void>((resolve) => {
        releaseUpsert = resolve
      })
    },
    releaseHeldUpsert() {
      releaseUpsert?.()
      upsertGate = null
      releaseUpsert = null
    },
    has(id: string) {
      return records.has(id)
    },
    lastActive() {
      return activeId
    },
  }

  return client
}

describe('chat session delete and empty scratch hydrate', () => {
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
      chatMode: 'change',
      pendingIntent: null,
      pendingRefinement: null,
      pendingPlan: null,
      flowStatus: 'idle',
      activeRunId: null,
      runDecisions: [],
    })
    useChatSessionStore.setState({
      loading: false,
      heads: [],
      pinnedIds: [],
      activeSessionId: null,
      historyOpen: false,
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('does not let a delayed persist recreate a session deleted from the graph', async () => {
    const empty = record('chat_empty', { title: '', classification: 'misc' })
    const kept = record('chat_kept', {
      title: 'Login',
      classification: 'topic',
      lastUpdatedAt: '2026-01-02T00:00:00.000Z',
      messages: [
        {
          id: 'm1',
          role: 'user',
          content: 'How does login work?',
          timestamp: now,
        },
      ],
    })
    const client = memoryClient([empty, kept], empty.head.id)
    useWorkbenchStore.setState({
      client: client as unknown as ProjectOSApi,
      messages: [],
      chatMode: 'change',
    })
    useChatSessionStore.setState({
      loading: false,
      activeSessionId: empty.head.id,
      heads: [empty.head, kept.head],
    })

    client.holdNextUpsert()
    const persistPromise = useChatSessionStore.getState().persistActiveSession()
    const deletePromise = useChatSessionStore.getState().deleteSession(empty.head.id)
    client.releaseHeldUpsert()
    await persistPromise
    await expect(deletePromise).resolves.toBe(true)

    expect(client.has(empty.head.id)).toBe(false)
    expect(client.has(kept.head.id)).toBe(true)
    expect(useChatSessionStore.getState().activeSessionId).toBe(kept.head.id)
    expect(useChatSessionStore.getState().heads.map((head) => head.id)).toEqual([kept.head.id])
  })

  it('drops a queued persist so deleting the empty scratch chat sticks', async () => {
    vi.useFakeTimers()
    const empty = record('chat_empty', { title: '', classification: 'misc' })
    const kept = record('chat_kept', {
      title: 'Login',
      classification: 'topic',
      messages: [
        {
          id: 'm1',
          role: 'user',
          content: 'How does login work?',
          timestamp: now,
        },
      ],
    })
    const client = memoryClient([empty, kept], empty.head.id)
    useWorkbenchStore.setState({
      client: client as unknown as ProjectOSApi,
      messages: [],
      chatMode: 'change',
    })
    useChatSessionStore.setState({
      loading: false,
      activeSessionId: empty.head.id,
      heads: [empty.head, kept.head],
    })

    useChatSessionStore.getState().schedulePersist()
    const deleted = await useChatSessionStore.getState().deleteSession(empty.head.id)
    await vi.advanceTimersByTimeAsync(800)

    expect(deleted).toBe(true)
    expect(client.has(empty.head.id)).toBe(false)
    expect(client.upsertChatSession).not.toHaveBeenCalled()
  })

  it('does not reopen a leftover empty scratch session as lastActive', async () => {
    const empty = record('chat_empty', {
      title: '',
      classification: 'misc',
      lastUpdatedAt: '2026-01-03T00:00:00.000Z',
    })
    const kept = record('chat_kept', {
      title: 'Login',
      classification: 'topic',
      lastUpdatedAt: '2026-01-02T00:00:00.000Z',
      messages: [
        {
          id: 'm1',
          role: 'user',
          content: 'How does login work?',
          timestamp: now,
        },
      ],
    })
    const client = memoryClient([empty, kept], empty.head.id)
    useWorkbenchStore.setState({
      client: client as unknown as ProjectOSApi,
    })

    await useChatSessionStore.getState().loadForWorkspace()

    expect(client.has(empty.head.id)).toBe(false)
    expect(useChatSessionStore.getState().activeSessionId).toBe(kept.head.id)
    expect(useWorkbenchStore.getState().messages).toEqual(kept.messages)
    expect(useChatSessionStore.getState().loading).toBe(false)
  })
})
