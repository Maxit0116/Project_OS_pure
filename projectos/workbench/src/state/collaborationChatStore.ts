import { create } from 'zustand'
import {
  MOCK_CHANNELS,
  SELF_PERSON_ID,
  channelById,
  channelThreadId,
  dmThreadId,
  personById,
  workThreadId,
} from '../notifications/collaborationDirectory'
import type {
  ChatMessage,
  ChatThread,
  DirectoryLens,
  NotificationCenterMode,
} from '../notifications/collaborationChatTypes'

const STORAGE_KEY = 'projectos_collab_chat_v1'

type PersistedChat = {
  mode: NotificationCenterMode
  lens: DirectoryLens
  threads: ChatThread[]
  messages: ChatMessage[]
}

function seedState(now = Date.now()): Pick<PersistedChat, 'threads' | 'messages'> {
  const webGeneral = channelThreadId('ch_web_general')
  const bobDm = dmThreadId('person_bob')
  const threads: ChatThread[] = [
    {
      id: webGeneral,
      kind: 'channel',
      title: '#general',
      channelId: 'ch_web_general',
      repoKey: 'acme/app-web',
      memberIds: channelById('ch_web_general')?.memberIds ?? [],
      unread: 0,
      updatedAt: now - 60_000,
    },
    {
      id: bobDm,
      kind: 'dm',
      title: 'Bob',
      personId: 'person_bob',
      memberIds: [SELF_PERSON_ID, 'person_bob'],
      unread: 1,
      updatedAt: now - 10_000,
    },
  ]
  const messages: ChatMessage[] = [
    {
      id: 'seed_web_1',
      threadId: webGeneral,
      authorId: 'person_alice',
      body: 'Login handoff is blocked on the session cookie shape.',
      createdAt: now - 120_000,
    },
    {
      id: 'seed_bob_1',
      threadId: bobDm,
      authorId: 'person_bob',
      body: 'API contract for /session is in acme/api-core. Want me to walk through it?',
      createdAt: now - 10_000,
    },
  ]
  return { threads, messages }
}

function loadPersisted(): PersistedChat {
  const seeded = seedState()
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) {
      return { mode: 'mailbox', lens: 'repo', ...seeded }
    }
    const parsed = JSON.parse(raw) as Partial<PersistedChat>
    return {
      mode: parsed.mode === 'chat' ? 'chat' : 'mailbox',
      lens:
        parsed.lens === 'org' || parsed.lens === 'role' || parsed.lens === 'direct'
          ? parsed.lens
          : 'repo',
      threads: Array.isArray(parsed.threads) ? parsed.threads : seeded.threads,
      messages: Array.isArray(parsed.messages) ? parsed.messages : seeded.messages,
    }
  } catch {
    return { mode: 'mailbox', lens: 'repo', ...seeded }
  }
}

function persist(state: PersistedChat) {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        mode: state.mode,
        lens: state.lens,
        threads: state.threads,
        messages: state.messages.slice(-400),
      }),
    )
  } catch {
    /* ignore quota */
  }
}

function messageId(): string {
  return `chat_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
}

interface CollaborationChatState extends PersistedChat {
  activeThreadId: string | null
  setMode: (mode: NotificationCenterMode) => void
  setLens: (lens: DirectoryLens) => void
  openThread: (threadId: string) => void
  sendMessage: (threadId: string, body: string) => void
  openWorkThread: (input: { notificationId: string; title: string; body: string }) => void
}

function ensureChannelThread(threads: ChatThread[], channelId: string, now: number): ChatThread[] {
  const id = channelThreadId(channelId)
  if (threads.some((thread) => thread.id === id)) return threads
  const channel = channelById(channelId) ?? MOCK_CHANNELS.find((item) => item.id === channelId)
  if (!channel) return threads
  return [
    {
      id,
      kind: 'channel',
      title: `#${channel.title}`,
      channelId,
      repoKey: channel.repoKey,
      memberIds: channel.memberIds,
      unread: 0,
      updatedAt: now,
    },
    ...threads,
  ]
}

function ensureDmThread(threads: ChatThread[], personId: string, now: number): ChatThread[] {
  const id = dmThreadId(personId)
  if (threads.some((thread) => thread.id === id)) return threads
  const person = personById(personId)
  if (!person) return threads
  return [
    {
      id,
      kind: 'dm',
      title: person.displayName,
      personId,
      memberIds: [SELF_PERSON_ID, personId],
      unread: 0,
      updatedAt: now,
    },
    ...threads,
  ]
}

const initial = loadPersisted()

export const useCollaborationChatStore = create<CollaborationChatState>((set, get) => ({
  ...initial,
  activeThreadId: null,

  setMode: (mode) => {
    set({ mode })
    const state = get()
    persist(state)
  },

  setLens: (lens) => {
    set({ lens })
    persist(get())
  },

  openThread: (threadId) => {
    const now = Date.now()
    set((state) => {
      let threads = state.threads
      if (threadId.startsWith('channel:')) {
        threads = ensureChannelThread(threads, threadId.slice('channel:'.length), now)
      } else if (threadId.startsWith('dm:')) {
        threads = ensureDmThread(threads, threadId.slice('dm:'.length), now)
      }
      threads = threads.map((thread) =>
        thread.id === threadId ? { ...thread, unread: 0 } : thread,
      )
      return { threads, activeThreadId: threadId }
    })
    persist(get())
  },

  sendMessage: (threadId, body) => {
    const text = body.trim()
    if (!text) return
    const now = Date.now()
    set((state) => {
      const messages: ChatMessage[] = [
        ...state.messages,
        {
          id: messageId(),
          threadId,
          authorId: SELF_PERSON_ID,
          body: text,
          createdAt: now,
        },
      ]
      const threads = state.threads.map((thread) =>
        thread.id === threadId ? { ...thread, updatedAt: now, unread: 0 } : thread,
      )
      return { messages, threads }
    })
    persist(get())
  },

  openWorkThread: ({ notificationId, title, body }) => {
    const id = workThreadId(notificationId)
    const now = Date.now()
    set((state) => {
      const exists = state.threads.some((thread) => thread.id === id)
      const threads = exists
        ? state.threads.map((thread) =>
            thread.id === id ? { ...thread, unread: 0, updatedAt: now } : thread,
          )
        : [
            {
              id,
              kind: 'work' as const,
              title,
              notificationId,
              memberIds: [SELF_PERSON_ID, 'person_bob', 'person_alice'],
              unread: 0,
              updatedAt: now,
            },
            ...state.threads,
          ]
      const messages = exists
        ? state.messages
        : [
            ...state.messages,
            {
              id: messageId(),
              threadId: id,
              authorId: 'system',
              body,
              cardTitle: title,
              createdAt: now,
            },
          ]
      return {
        mode: 'chat' as const,
        lens: 'direct' as const,
        threads,
        messages,
        activeThreadId: id,
      }
    })
    persist(get())
  },
}))
