import { create } from 'zustand'
import { resolveChatContextProfile, squadSeed } from '../notifications/chatContextProfiles'
import { GITHUB_BOT_ID } from '../notifications/chatIdentity'
import { extractMentionedIds } from '../notifications/chatMentions'
import {
  MOCK_CHANNELS,
  SELF_PERSON_ID,
  agentById,
  agentDmThreadId,
  channelById,
  channelThreadId,
  dmThreadId,
  personById,
  squadThreadId,
  workThreadId,
} from '../notifications/collaborationDirectory'
import type {
  ChatContextProfile,
  ChatContextSection,
  ChatContextSubjectKey,
  ChatGithubEvent,
  ChatMessage,
  ChatTaskCard,
  ChatTaskStatus,
  ChatThread,
  DirectoryLens,
  NotificationCenterMode,
} from '../notifications/collaborationChatTypes'
import { squadSubjectKey } from '../notifications/collaborationChatTypes'

const STORAGE_KEY = 'projectos_collab_chat_v2'

/** Simulated transport latencies (the mock backend answers locally). */
export const CHAT_TIMING = {
  deliveryMs: 350,
  agentReplyMs: 900,
  agentReplyStaggerMs: 450,
  taskEventMs: 700,
}

type PersistedChat = {
  mode: NotificationCenterMode
  lens: DirectoryLens
  threads: ChatThread[]
  messages: ChatMessage[]
  tasks: ChatTaskCard[]
  profiles: Record<string, ChatContextProfile>
}

function seedState(now = Date.now()): Pick<PersistedChat, 'threads' | 'messages' | 'tasks'> {
  const webGeneral = channelThreadId('ch_web_general')
  const bobDm = dmThreadId('person_bob')
  const feAgent = agentDmThreadId('agent_fe_specialist')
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
    {
      id: feAgent,
      kind: 'dm',
      title: 'Frontend Specialist',
      agentId: 'agent_fe_specialist',
      memberIds: [SELF_PERSON_ID, 'agent_fe_specialist'],
      unread: 0,
      updatedAt: now - 30_000,
    },
  ]
  const messages: ChatMessage[] = [
    {
      id: 'seed_web_1',
      threadId: webGeneral,
      authorId: 'person_alice',
      body: 'Login handoff is blocked on the session cookie shape.',
      createdAt: now - 120_000,
      kind: 'text',
    },
    {
      id: 'seed_gh_1',
      threadId: webGeneral,
      authorId: GITHUB_BOT_ID,
      body: 'CI failed on fix: session cookie shape',
      createdAt: now - 90_000,
      kind: 'github_event',
      githubEvent: {
        type: 'ci_failed',
        repo: 'acme/app-web',
        number: 128,
        title: 'fix: session cookie shape',
        actor: 'alice',
      },
    },
    {
      id: 'seed_bob_1',
      threadId: bobDm,
      authorId: 'person_bob',
      body: 'API contract for /session is in acme/api-core. Want me to walk through it?',
      createdAt: now - 10_000,
      kind: 'text',
    },
    {
      id: 'seed_fe_1',
      threadId: feAgent,
      authorId: 'agent_fe_specialist',
      body: 'Ready for UI tasks on Reminder Graph / Notification Center. Assign when you have a concrete surface.',
      createdAt: now - 28_000,
      kind: 'text',
    },
  ]
  return { threads, messages, tasks: [] }
}

function isProfileRecord(value: unknown): value is Record<string, ChatContextProfile> {
  return Boolean(value && typeof value === 'object')
}

function parseLens(value: unknown): DirectoryLens {
  if (value === 'org' || value === 'role' || value === 'agents' || value === 'direct') return value
  return 'repo'
}

/** A message still "sending" when the app was closed never got delivered. */
function normalizeLoadedMessage(message: ChatMessage): ChatMessage {
  return message.status === 'sending' ? { ...message, status: 'failed' } : message
}

function loadPersisted(): PersistedChat {
  const seeded = seedState()
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) {
      return { mode: 'mailbox', lens: 'repo', profiles: {}, ...seeded }
    }
    const parsed = JSON.parse(raw) as Partial<PersistedChat>
    return {
      mode: parsed.mode === 'chat' ? 'chat' : 'mailbox',
      lens: parseLens(parsed.lens),
      threads: Array.isArray(parsed.threads) ? parsed.threads : seeded.threads,
      messages: Array.isArray(parsed.messages)
        ? parsed.messages.map(normalizeLoadedMessage)
        : seeded.messages,
      tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
      profiles: isProfileRecord(parsed.profiles) ? parsed.profiles : {},
    }
  } catch {
    return { mode: 'mailbox', lens: 'repo', profiles: {}, ...seeded }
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
        messages: state.messages.slice(-500),
        tasks: state.tasks.slice(-200),
        profiles: state.profiles,
      }),
    )
  } catch {
    /* ignore quota */
  }
}

function messageId(): string {
  return `chat_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
}

function taskId(): string {
  return `task_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
}

function sectionId(): string {
  return `sec_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
}

function upsertProfile(
  profiles: Record<string, ChatContextProfile>,
  subjectKey: ChatContextSubjectKey,
  sections: ChatContextSection[],
): Record<string, ChatContextProfile> {
  return {
    ...profiles,
    [subjectKey]: { subjectKey, sections },
  }
}

interface CollaborationChatState extends PersistedChat {
  activeThreadId: string | null
  /** First unread message captured when a thread was last opened (drives the "N unread" divider). */
  unreadMarkers: Record<string, { messageId: string; count: number }>
  /** Agents currently composing a reply, per thread (not persisted). */
  typing: Record<string, string[]>
  setMode: (mode: NotificationCenterMode) => void
  setLens: (lens: DirectoryLens) => void
  openThread: (threadId: string) => void
  sendMessage: (threadId: string, body: string, options?: { replyToId?: string }) => void
  retryMessage: (messageId: string) => void
  toggleReaction: (messageId: string, emoji: string) => void
  pinMessage: (threadId: string, messageId: string | null) => void
  appendGithubEvent: (input: { threadId: string; event: ChatGithubEvent }) => void
  appendProposalMessage: (input: {
    threadId: string
    proposalId: string
    title: string
    body: string
  }) => void
  openWorkThread: (input: { notificationId: string; title: string; body: string }) => void
  createSquad: (input: {
    title: string
    goal?: string
    memberIds: string[]
    linkedRepoKey?: string
  }) => string
  assignTask: (input: {
    threadId: string
    title: string
    body?: string
    assigneeId: string
  }) => string
  advanceTask: (taskId: string, status?: ChatTaskStatus) => void
  getContextProfile: (subjectKey: ChatContextSubjectKey) => ChatContextProfile
  updateContextSection: (
    subjectKey: ChatContextSubjectKey,
    sectionId: string,
    patch: Partial<Pick<ChatContextSection, 'title' | 'body'>>,
  ) => void
  addCustomContextSection: (
    subjectKey: ChatContextSubjectKey,
    input?: { title?: string; body?: string },
  ) => string
  removeContextSection: (subjectKey: ChatContextSubjectKey, sectionId: string) => void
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

function ensureAgentThread(threads: ChatThread[], agentId: string, now: number): ChatThread[] {
  const id = agentDmThreadId(agentId)
  if (threads.some((thread) => thread.id === id)) return threads
  const agent = agentById(agentId)
  if (!agent) return threads
  return [
    {
      id,
      kind: 'dm',
      title: agent.displayName,
      agentId,
      memberIds: [SELF_PERSON_ID, agentId],
      unread: 0,
      updatedAt: now,
    },
    ...threads,
  ]
}

const TASK_FLOW: ChatTaskStatus[] = ['queued', 'running', 'review', 'done']

export function nextTaskStatus(status: ChatTaskStatus): ChatTaskStatus {
  const index = TASK_FLOW.indexOf(status)
  if (index < 0) return 'queued'
  return TASK_FLOW[Math.min(index + 1, TASK_FLOW.length - 1)]!
}

const initial = loadPersisted()

export const useCollaborationChatStore = create<CollaborationChatState>((set, get) => ({
  ...initial,
  activeThreadId: null,
  unreadMarkers: {},
  typing: {},

  setMode: (mode) => {
    set({ mode })
    persist(get())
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
      } else if (threadId.startsWith('agent:')) {
        threads = ensureAgentThread(threads, threadId.slice('agent:'.length), now)
      }
      // Re-opening the already-active thread must not wipe its unread divider.
      const wasActive = state.activeThreadId === threadId
      const previousUnread = threads.find((thread) => thread.id === threadId)?.unread ?? 0
      threads = threads.map((thread) =>
        thread.id === threadId ? { ...thread, unread: 0 } : thread,
      )
      let unreadMarkers = state.unreadMarkers
      if (!wasActive) {
        const unreadMessages = state.messages
          .filter((message) => message.threadId === threadId && message.authorId !== SELF_PERSON_ID)
          .sort((a, b) => a.createdAt - b.createdAt)
          .slice(-previousUnread)
        const first = previousUnread > 0 ? unreadMessages[0] : undefined
        const { [threadId]: _dropped, ...rest } = state.unreadMarkers
        unreadMarkers = first
          ? { ...rest, [threadId]: { messageId: first.id, count: unreadMessages.length } }
          : rest
      }
      return { threads, activeThreadId: threadId, unreadMarkers }
    })
    persist(get())
  },

  sendMessage: (threadId, body, options) => {
    const text = body.trim()
    if (!text) return
    const now = Date.now()
    const id = messageId()
    const replyToId =
      options?.replyToId &&
      get().messages.some((item) => item.id === options.replyToId && item.threadId === threadId)
        ? options.replyToId
        : undefined
    set((state) => {
      const messages: ChatMessage[] = [
        ...state.messages,
        {
          id,
          threadId,
          authorId: SELF_PERSON_ID,
          body: text,
          createdAt: now,
          kind: 'text',
          status: 'sending',
          ...(replyToId ? { replyToId } : {}),
        },
      ]
      const threads = state.threads.map((item) =>
        item.id === threadId ? { ...item, updatedAt: now, unread: 0 } : item,
      )
      return { messages, threads }
    })
    persist(get())
    deliverMessage(id)

    // Agents answer when DM'd directly, or when @-mentioned in a shared thread.
    const thread = get().threads.find((item) => item.id === threadId)
    const responders = thread?.agentId
      ? [thread.agentId]
      : extractMentionedIds(text).filter((participantId) => Boolean(agentById(participantId)))
    responders.forEach((agentId, index) => {
      queueAgentReply(threadId, agentId, CHAT_TIMING.agentReplyMs + index * CHAT_TIMING.agentReplyStaggerMs, {
        kind: 'text',
        body: agentAckBody(agentId),
      })
    })
  },

  retryMessage: (id) => {
    const target = get().messages.find((item) => item.id === id)
    if (!target || target.status !== 'failed') return
    set((state) => ({
      messages: state.messages.map((item) =>
        item.id === id ? { ...item, status: 'sending' as const } : item,
      ),
    }))
    persist(get())
    deliverMessage(id)
  },

  toggleReaction: (id, emoji) => {
    set((state) => ({
      messages: state.messages.map((item) => {
        if (item.id !== id) return item
        const reactions = { ...(item.reactions ?? {}) }
        const reactors = reactions[emoji] ?? []
        const next = reactors.includes(SELF_PERSON_ID)
          ? reactors.filter((participantId) => participantId !== SELF_PERSON_ID)
          : [...reactors, SELF_PERSON_ID]
        if (next.length === 0) delete reactions[emoji]
        else reactions[emoji] = next
        const { reactions: _previous, ...rest } = item
        return Object.keys(reactions).length > 0 ? { ...rest, reactions } : rest
      }),
    }))
    persist(get())
  },

  pinMessage: (threadId, id) => {
    set((state) => {
      if (id && !state.messages.some((item) => item.id === id && item.threadId === threadId)) {
        return state
      }
      return {
        threads: state.threads.map((thread) => {
          if (thread.id !== threadId) return thread
          const { pinnedMessageId: _previous, ...rest } = thread
          return id ? { ...rest, pinnedMessageId: id } : rest
        }),
      }
    })
    persist(get())
  },

  appendGithubEvent: ({ threadId, event }) => {
    const now = Date.now()
    set((state) => {
      if (!state.threads.some((thread) => thread.id === threadId)) return state
      const active = state.activeThreadId === threadId
      return {
        messages: [
          ...state.messages,
          {
            id: messageId(),
            threadId,
            authorId: GITHUB_BOT_ID,
            kind: 'github_event' as const,
            body: event.title,
            githubEvent: event,
            createdAt: now,
          },
        ],
        threads: state.threads.map((thread) =>
          thread.id === threadId
            ? { ...thread, updatedAt: now, unread: active ? 0 : thread.unread + 1 }
            : thread,
        ),
      }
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
              kind: 'system' as const,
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

  createSquad: ({ title, goal, memberIds, linkedRepoKey }) => {
    const now = Date.now()
    const id = squadThreadId(`${Date.now().toString(36)}`)
    const members = [...new Set([SELF_PERSON_ID, ...memberIds])]
    const name = title.trim() || 'Project squad'
    set((state) => {
      const thread: ChatThread = {
        id,
        kind: 'squad',
        title: name,
        memberIds: members,
        repoKey: linkedRepoKey,
        squad: {
          goal: goal?.trim() || undefined,
          memberIds: members,
          linkedRepoKey,
        },
        unread: 0,
        updatedAt: now,
      }
      const intro = members
        .filter((memberId) => memberId !== SELF_PERSON_ID)
        .map((memberId) => {
          const agent = agentById(memberId)
          const person = personById(memberId)
          if (agent) return `· ${agent.displayName} (${agent.roleLabel} Agent)`
          if (person) return `· ${person.displayName}`
          return `· ${memberId}`
        })
        .join('\n')
      const messages: ChatMessage[] = [
        ...state.messages,
        {
          id: messageId(),
          threadId: id,
          authorId: 'system',
          kind: 'system',
          cardTitle: name,
          body: [
            goal?.trim() ? `Goal: ${goal.trim()}` : 'Squad created.',
            intro ? `Members:\n${intro}` : 'Add members anytime.',
            'Assign tasks to specialist agents from the composer.',
          ].join('\n\n'),
          createdAt: now,
        },
      ]
      const subjectKey = squadSubjectKey(id)
      const seed = squadSeed(subjectKey, members, goal)
      const profiles = upsertProfile(state.profiles, subjectKey, seed.sections)
      return {
        mode: 'chat' as const,
        lens: 'agents' as const,
        threads: [thread, ...state.threads],
        messages,
        profiles,
        activeThreadId: id,
      }
    })
    persist(get())
    return id
  },

  assignTask: ({ threadId, title, body, assigneeId }) => {
    const id = taskId()
    const now = Date.now()
    const taskTitle = title.trim() || 'Untitled task'
    set((state) => {
      const task: ChatTaskCard = {
        id,
        threadId,
        title: taskTitle,
        body: body?.trim() || taskTitle,
        assigneeId,
        status: 'queued',
        createdAt: now,
        updatedAt: now,
      }
      const agent = agentById(assigneeId)
      const messages: ChatMessage[] = [
        ...state.messages,
        {
          id: messageId(),
          threadId,
          authorId: SELF_PERSON_ID,
          kind: 'task_card',
          taskId: id,
          cardTitle: taskTitle,
          body: body?.trim() || `Assigned to ${agent?.displayName ?? assigneeId}`,
          createdAt: now,
        },
      ]
      const threads = state.threads.map((thread) =>
        thread.id === threadId ? { ...thread, updatedAt: now, unread: 0 } : thread,
      )
      return { tasks: [task, ...state.tasks], messages, threads }
    })
    persist(get())
    const assignee = agentById(assigneeId)
    queueAgentReply(threadId, assigneeId, CHAT_TIMING.taskEventMs, {
      kind: 'agent_event',
      taskId: id,
      cardTitle: taskTitle,
      body: assignee
        ? `Queued. I'll work this as a ${assignee.roleLabel} task and report back for review.`
        : 'Queued.',
    })
    return id
  },

  advanceTask: (id, status) => {
    const now = Date.now()
    set((state) => {
      const current = state.tasks.find((task) => task.id === id)
      if (!current) return state
      const nextStatus = status ?? nextTaskStatus(current.status)
      const tasks = state.tasks.map((task) =>
        task.id === id ? { ...task, status: nextStatus, updatedAt: now } : task,
      )
      const agent = agentById(current.assigneeId)
      const statusLine =
        nextStatus === 'running'
          ? 'Started work.'
          : nextStatus === 'review'
            ? 'Ready for review.'
            : nextStatus === 'done'
              ? 'Marked done.'
              : `Status → ${nextStatus}`
      const messages: ChatMessage[] = [
        ...state.messages,
        {
          id: messageId(),
          threadId: current.threadId,
          authorId: current.assigneeId,
          kind: 'agent_event',
          taskId: id,
          cardTitle: current.title,
          body: agent ? `${statusLine}` : statusLine,
          createdAt: now,
        },
      ]
      return { tasks, messages }
    })
    persist(get())
  },

  getContextProfile: (subjectKey) => {
    return resolveChatContextProfile(subjectKey, get().profiles[subjectKey])
  },

  updateContextSection: (subjectKey, targetId, patch) => {
    set((state) => {
      const current = resolveChatContextProfile(subjectKey, state.profiles[subjectKey])
      const sections = current.sections.map((section) =>
        section.id === targetId
          ? {
              ...section,
              ...(typeof patch.title === 'string' ? { title: patch.title } : {}),
              ...(typeof patch.body === 'string' ? { body: patch.body } : {}),
            }
          : section,
      )
      return { profiles: upsertProfile(state.profiles, subjectKey, sections) }
    })
    persist(get())
  },

  addCustomContextSection: (subjectKey, input) => {
    const id = sectionId()
    set((state) => {
      const current = resolveChatContextProfile(subjectKey, state.profiles[subjectKey])
      const order =
        current.sections.reduce((max, section) => Math.max(max, section.order), -1) + 1
      const next: ChatContextSection = {
        id,
        kind: 'custom',
        title: input?.title?.trim() || 'Custom note',
        body: input?.body ?? '',
        builtin: false,
        order,
      }
      return {
        profiles: upsertProfile(state.profiles, subjectKey, [...current.sections, next]),
      }
    })
    persist(get())
    return id
  },

  removeContextSection: (subjectKey, targetId) => {
    set((state) => {
      const current = resolveChatContextProfile(subjectKey, state.profiles[subjectKey])
      const target = current.sections.find((section) => section.id === targetId)
      if (!target || target.builtin) return state
      return {
        profiles: upsertProfile(
          state.profiles,
          subjectKey,
          current.sections.filter((section) => section.id !== targetId),
        ),
      }
    })
    persist(get())
  },

  appendProposalMessage: ({ threadId, proposalId, title, body }) => {
    const now = Date.now()
    set((state) => {
      if (state.messages.some((msg) => msg.proposalId === proposalId)) {
        return state
      }
      if (!state.threads.some((thread) => thread.id === threadId)) {
        return state
      }
      const nextMsg: ChatMessage = {
        id: messageId(),
        threadId,
        authorId: 'person_agent',
        kind: 'board_digest_proposal',
        proposalId,
        cardTitle: title,
        body,
        createdAt: now,
      }
      const threads = state.threads
        .map((thread) =>
          thread.id === threadId
            ? {
                ...thread,
                unread: state.activeThreadId === threadId ? 0 : thread.unread + 1,
                updatedAt: now,
              }
            : thread,
        )
        .sort((a, b) => b.updatedAt - a.updatedAt)
      return {
        threads,
        messages: [...state.messages, nextMsg],
      }
    })
    persist(get())
  },
}))


function agentAckBody(agentId: string): string {
  const agent = agentById(agentId)
  return agent
    ? `Acknowledged. I can take this as a ${agent.roleLabel.toLowerCase()} task — use Assign task when you want it tracked.`
    : 'Acknowledged.'
}

/** Mock transport: flips a local message from "sending" to "sent" after a short delay. */
function deliverMessage(id: string): void {
  setTimeout(() => {
    useCollaborationChatStore.setState((state) => ({
      messages: state.messages.map((item) =>
        item.id === id && item.status === 'sending' ? { ...item, status: 'sent' as const } : item,
      ),
    }))
    persist(useCollaborationChatStore.getState())
  }, CHAT_TIMING.deliveryMs)
}

/** Shows the agent as "typing" in the thread, then posts its message. */
function queueAgentReply(
  threadId: string,
  agentId: string,
  delayMs: number,
  reply: { kind: ChatMessage['kind']; body: string; taskId?: string; cardTitle?: string },
): void {
  useCollaborationChatStore.setState((state) => ({
    typing: {
      ...state.typing,
      [threadId]: [...new Set([...(state.typing[threadId] ?? []), agentId])],
    },
  }))
  setTimeout(() => {
    const at = Date.now()
    useCollaborationChatStore.setState((state) => {
      const remaining = (state.typing[threadId] ?? []).filter((participantId) => participantId !== agentId)
      const typing = { ...state.typing }
      if (remaining.length > 0) typing[threadId] = remaining
      else delete typing[threadId]
      const active = state.activeThreadId === threadId
      return {
        typing,
        messages: [
          ...state.messages,
          {
            id: messageId(),
            threadId,
            authorId: agentId,
            createdAt: at,
            ...reply,
          },
        ],
        threads: state.threads.map((thread) =>
          thread.id === threadId
            ? { ...thread, updatedAt: at, unread: active ? 0 : thread.unread + 1 }
            : thread,
        ),
      }
    })
    persist(useCollaborationChatStore.getState())
  }, delayMs)
}
