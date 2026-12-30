import { create } from 'zustand'
import type { CollaborationChatDocument, ProjectOSApi } from '@contracts/index'
import { resolveChatContextProfile, squadSeed } from '../notifications/chatContextProfiles'
import { GITHUB_BOT_ID } from '../notifications/chatIdentity'
import { extractMentionedIds } from '../notifications/chatMentions'
import {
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
import { useWorkbenchStore } from './workbenchStore'
import { reminderGraphSampleEnabled } from '../components/ReminderGraph/sample/reminderGraphSampleStore'
import { sampleChatAgentReply } from '../components/ReminderGraph/sample/reminderGraphSampleNotification'

/** Delivery timing for optimistic UI (persist happens immediately; agent reply is async). */
export const CHAT_TIMING = {
  deliveryMs: 120,
  agentReplyMs: 0,
  agentReplyStaggerMs: 0,
  taskEventMs: 0,
}

type PersistedChat = {
  mode: NotificationCenterMode
  lens: DirectoryLens
  threads: ChatThread[]
  messages: ChatMessage[]
  tasks: ChatTaskCard[]
  profiles: Record<string, ChatContextProfile>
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

function emptyPersisted(): PersistedChat {
  return {
    mode: 'mailbox',
    lens: 'repo',
    threads: [],
    messages: [],
    tasks: [],
    profiles: {},
  }
}

function documentToPersisted(document: CollaborationChatDocument): PersistedChat {
  return {
    mode: document.mode === 'chat' ? 'chat' : 'mailbox',
    lens: parseLens(document.lens),
    threads: document.threads as ChatThread[],
    messages: (document.messages as ChatMessage[]).map(normalizeLoadedMessage),
    tasks: document.tasks as ChatTaskCard[],
    profiles: isProfileRecord(document.profiles)
      ? (document.profiles as Record<string, ChatContextProfile>)
      : {},
  }
}

function persistedToDocument(state: PersistedChat): CollaborationChatDocument {
  return {
    version: 1,
    mode: state.mode,
    lens: state.lens,
    threads: state.threads,
    messages: state.messages.slice(-500) as CollaborationChatDocument['messages'],
    tasks: state.tasks.slice(-200),
    profiles: state.profiles,
    updatedAt: new Date().toISOString(),
  }
}

function projectClient(): { client: ProjectOSApi; projectId: string } | null {
  try {
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) return null
    return { client, projectId: project.projectId }
  } catch {
    return null
  }
}

let persistTimer: ReturnType<typeof setTimeout> | null = null

function persist(state: PersistedChat) {
  if (reminderGraphSampleEnabled()) return
  const ctx = projectClient()
  if (!ctx) return
  if (persistTimer) clearTimeout(persistTimer)
  persistTimer = setTimeout(() => {
    void ctx.client.saveCollaborationChat(ctx.projectId, persistedToDocument(state)).catch(() => {
      /* best-effort workspace persist */
    })
  }, 50)
}

async function hydrateFromWorkspace(): Promise<void> {
  if (reminderGraphSampleEnabled()) return
  const ctx = projectClient()
  if (!ctx) {
    useCollaborationChatStore.setState({
      ...emptyPersisted(),
      activeThreadId: null,
      unreadMarkers: {},
      typing: {},
    })
    return
  }
  try {
    const document = await ctx.client.getCollaborationChat(ctx.projectId)
    const loaded = documentToPersisted(document)
    useCollaborationChatStore.setState({
      ...loaded,
      activeThreadId: null,
      unreadMarkers: {},
      typing: {},
    })
  } catch {
    useCollaborationChatStore.setState({
      ...emptyPersisted(),
      activeThreadId: null,
      unreadMarkers: {},
      typing: {},
    })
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
  hydrateFromWorkspace: () => Promise<void>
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
  const channel = channelById(channelId)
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

const initial = emptyPersisted()

export const useCollaborationChatStore = create<CollaborationChatState>((set, get) => ({
  ...initial,
  activeThreadId: null,
  unreadMarkers: {},
  typing: {},

  hydrateFromWorkspace: () => hydrateFromWorkspace(),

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
      void dispatchAgentTurn(threadId, agentId, text, index)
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
    if (assignee) {
      void dispatchAgentTurn(
        threadId,
        assigneeId,
        `Task assigned: ${taskTitle}\n${body?.trim() || taskTitle}`,
        0,
        {
          kind: 'agent_event',
          taskId: id,
          cardTitle: taskTitle,
        },
      )
    } else {
      queueAgentReply(threadId, assigneeId, 0, {
        kind: 'agent_event',
        taskId: id,
        cardTitle: taskTitle,
        body: 'Queued.',
      })
    }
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


/** Optimistic local delivery: flips a message from "sending" to "sent". */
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

function beginTyping(threadId: string, agentId: string): void {
  useCollaborationChatStore.setState((state) => ({
    typing: {
      ...state.typing,
      [threadId]: [...new Set([...(state.typing[threadId] ?? []), agentId])],
    },
  }))
}

function endTyping(threadId: string, agentId: string): void {
  useCollaborationChatStore.setState((state) => {
    const remaining = (state.typing[threadId] ?? []).filter(
      (participantId) => participantId !== agentId,
    )
    const typing = { ...state.typing }
    if (remaining.length > 0) typing[threadId] = remaining
    else delete typing[threadId]
    return { typing }
  })
}

function appendAgentMessage(
  threadId: string,
  agentId: string,
  reply: { kind: ChatMessage['kind']; body: string; taskId?: string; cardTitle?: string },
): void {
  const at = Date.now()
  useCollaborationChatStore.setState((state) => {
    const active = state.activeThreadId === threadId
    return {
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
}

/** Posts a local agent event without a model turn (fallback when agent is not installed). */
function queueAgentReply(
  threadId: string,
  agentId: string,
  _delayMs: number,
  reply: { kind: ChatMessage['kind']; body: string; taskId?: string; cardTitle?: string },
): void {
  appendAgentMessage(threadId, agentId, reply)
}

/** Dispatch a real agent turn via LocalApi (askAgent pathway). Never uses a hardcoded ack string. */
async function dispatchAgentTurn(
  threadId: string,
  agentId: string,
  userMessage: string,
  staggerIndex: number,
  extras?: { kind?: ChatMessage['kind']; taskId?: string; cardTitle?: string },
): Promise<void> {
  beginTyping(threadId, agentId)
  if (staggerIndex > 0) {
    await new Promise((resolve) => setTimeout(resolve, staggerIndex * 150))
  }
  if (reminderGraphSampleEnabled()) {
    const locale = useWorkbenchStore.getState().locale === 'zh' ? 'zh' : 'en'
    appendAgentMessage(threadId, agentId, {
      kind: extras?.kind ?? 'text',
      body: sampleChatAgentReply(locale),
      taskId: extras?.taskId,
      cardTitle: extras?.cardTitle,
    })
    endTyping(threadId, agentId)
    return
  }
  const ctx = projectClient()
  const history = useCollaborationChatStore
    .getState()
    .messages.filter((message) => message.threadId === threadId)
    .slice(-20)
    .map((message) => ({
      authorId: message.authorId,
      body: message.body,
      createdAt: message.createdAt,
    }))
  try {
    if (!ctx) {
      appendAgentMessage(threadId, agentId, {
        kind: extras?.kind ?? 'text',
        body: 'Agent is unavailable until a workspace is open.',
        taskId: extras?.taskId,
        cardTitle: extras?.cardTitle,
      })
      return
    }
    const result = await ctx.client.runCollaborationAgentTurn({
      projectId: ctx.projectId,
      threadId,
      agentId,
      message: userMessage,
      history,
    })
    appendAgentMessage(threadId, agentId, {
      kind: extras?.kind ?? 'text',
      body: result.body,
      taskId: extras?.taskId,
      cardTitle: extras?.cardTitle,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Agent turn failed'
    appendAgentMessage(threadId, agentId, {
      kind: extras?.kind ?? 'text',
      body: `Agent turn failed: ${message}`,
      taskId: extras?.taskId,
      cardTitle: extras?.cardTitle,
    })
  } finally {
    endTyping(threadId, agentId)
  }
}
