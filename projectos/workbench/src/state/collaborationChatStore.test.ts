import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { personSubjectKey } from '../notifications/collaborationChatTypes'
import { agentDmThreadId, workThreadId } from '../notifications/collaborationDirectory'
import { CHAT_TIMING, useCollaborationChatStore } from './collaborationChatStore'

describe('collaborationChatStore', () => {
  beforeEach(() => {
    try {
      localStorage?.clear?.()
    } catch {
      /* node env */
    }
    useCollaborationChatStore.setState({
      mode: 'mailbox',
      lens: 'repo',
      threads: [],
      messages: [],
      tasks: [],
      profiles: {},
      activeThreadId: null,
      unreadMarkers: {},
      typing: {},
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('opens a work thread from a mailbox notification and switches to chat', () => {
    useCollaborationChatStore.getState().openWorkThread({
      notificationId: 'notif_1',
      title: 'Review diff',
      body: 'Auth middleware changed',
    })
    const state = useCollaborationChatStore.getState()
    expect(state.mode).toBe('chat')
    expect(state.lens).toBe('direct')
    expect(state.activeThreadId).toBe(workThreadId('notif_1'))
    expect(state.messages.some((message) => message.cardTitle === 'Review diff')).toBe(true)

    useCollaborationChatStore.getState().sendMessage(workThreadId('notif_1'), '  Let us sync  ')
    const after = useCollaborationChatStore.getState()
    expect(
      after.messages.filter((message) => message.threadId === workThreadId('notif_1')),
    ).toHaveLength(2)
  })

  it('lets users edit seeded sections and add custom ones', () => {
    const subjectKey = personSubjectKey('person_bob')
    const before = useCollaborationChatStore.getState().getContextProfile(subjectKey)
    expect(before.sections.some((section) => section.kind === 'summary')).toBe(true)

    useCollaborationChatStore.getState().updateContextSection(subjectKey, 'summary', {
      body: 'Owns session API end-to-end.',
    })
    const id = useCollaborationChatStore.getState().addCustomContextSection(subjectKey, {
      title: 'Timezone',
      body: 'UTC+8',
    })
    const profile = useCollaborationChatStore.getState().getContextProfile(subjectKey)
    expect(profile.sections.find((section) => section.id === 'summary')?.body).toBe(
      'Owns session API end-to-end.',
    )
    expect(profile.sections.find((section) => section.id === id)?.body).toBe('UTC+8')

    useCollaborationChatStore.getState().removeContextSection(subjectKey, 'summary')
    expect(
      useCollaborationChatStore
        .getState()
        .getContextProfile(subjectKey)
        .sections.some((section) => section.id === 'summary'),
    ).toBe(true)

    useCollaborationChatStore.getState().removeContextSection(subjectKey, id)
    expect(
      useCollaborationChatStore
        .getState()
        .getContextProfile(subjectKey)
        .sections.some((section) => section.id === id),
    ).toBe(false)
  })

  it('creates a multi-agent squad and assigns a tracked task', () => {
    const squadId = useCollaborationChatStore.getState().createSquad({
      title: 'Session rebuild squad',
      goal: 'Ship cookie contract + UI',
      memberIds: ['agent_fe_specialist', 'agent_be_specialist', 'person_bob'],
      linkedRepoKey: 'acme/app-web',
    })
    const afterCreate = useCollaborationChatStore.getState()
    expect(afterCreate.mode).toBe('chat')
    expect(afterCreate.lens).toBe('agents')
    expect(afterCreate.activeThreadId).toBe(squadId)
    expect(afterCreate.threads.find((thread) => thread.id === squadId)?.kind).toBe('squad')

    const taskId = useCollaborationChatStore.getState().assignTask({
      threadId: squadId,
      title: 'Adapt login error states',
      assigneeId: 'agent_fe_specialist',
    })
    const afterTask = useCollaborationChatStore.getState()
    expect(afterTask.tasks.find((task) => task.id === taskId)?.status).toBe('queued')
    expect(afterTask.messages.some((message) => message.kind === 'task_card')).toBe(true)

    useCollaborationChatStore.getState().advanceTask(taskId)
    expect(useCollaborationChatStore.getState().tasks.find((task) => task.id === taskId)?.status).toBe(
      'running',
    )
  })

  it('opens agent DMs and acknowledges messages after a typing delay', () => {
    vi.useFakeTimers()
    const threadId = agentDmThreadId('agent_be_specialist')
    useCollaborationChatStore.getState().openThread(threadId)
    useCollaborationChatStore.getState().sendMessage(threadId, 'Need /session schema help')
    let state = useCollaborationChatStore.getState()
    expect(state.threads.some((thread) => thread.agentId === 'agent_be_specialist')).toBe(true)
    // Just sent: own message is "sending" and the agent is typing, no reply yet.
    expect(state.messages.filter((message) => message.threadId === threadId)).toHaveLength(1)
    expect(state.messages.find((message) => message.threadId === threadId)?.status).toBe('sending')
    expect(state.typing[threadId]).toEqual(['agent_be_specialist'])

    vi.advanceTimersByTime(CHAT_TIMING.deliveryMs)
    expect(
      useCollaborationChatStore.getState().messages.find((message) => message.threadId === threadId)
        ?.status,
    ).toBe('sent')

    vi.advanceTimersByTime(CHAT_TIMING.agentReplyMs)
    state = useCollaborationChatStore.getState()
    expect(state.typing[threadId]).toBeUndefined()
    expect(
      state.messages.filter((message) => message.threadId === threadId).map((message) => message.authorId),
    ).toEqual([SELF_CHECK_AUTHOR, 'agent_be_specialist'])
  })

  it('pulls a mentioned agent into a channel and counts unread when away', () => {
    vi.useFakeTimers()
    const threadId = 'channel:ch_web_general'
    useCollaborationChatStore.getState().openThread(threadId)
    useCollaborationChatStore.getState().sendMessage(threadId, '@frontend-specialist can you look at this?')
    // User switches to another thread before the agent answers.
    useCollaborationChatStore.getState().openThread(agentDmThreadId('agent_qa_specialist'))
    vi.advanceTimersByTime(CHAT_TIMING.agentReplyMs)
    const state = useCollaborationChatStore.getState()
    const reply = state.messages.find((message) => message.authorId === 'agent_fe_specialist')
    expect(reply?.threadId).toBe(threadId)
    expect(state.threads.find((thread) => thread.id === threadId)?.unread).toBe(1)
  })

  it('stores replies, reactions and a single pinned message', () => {
    vi.useFakeTimers()
    const threadId = 'dm:person_bob'
    useCollaborationChatStore.getState().openThread(threadId)
    useCollaborationChatStore.getState().sendMessage(threadId, 'first')
    const first = useCollaborationChatStore.getState().messages.find((m) => m.body === 'first')!
    useCollaborationChatStore.getState().sendMessage(threadId, 'second', { replyToId: first.id })
    useCollaborationChatStore.getState().sendMessage(threadId, 'third', { replyToId: 'does-not-exist' })
    const after = useCollaborationChatStore.getState().messages
    expect(after.find((m) => m.body === 'second')?.replyToId).toBe(first.id)
    expect(after.find((m) => m.body === 'third')?.replyToId).toBeUndefined()

    useCollaborationChatStore.getState().toggleReaction(first.id, '👍')
    expect(
      useCollaborationChatStore.getState().messages.find((m) => m.id === first.id)?.reactions,
    ).toEqual({ '👍': [SELF_CHECK_AUTHOR] })
    useCollaborationChatStore.getState().toggleReaction(first.id, '👍')
    expect(
      useCollaborationChatStore.getState().messages.find((m) => m.id === first.id)?.reactions,
    ).toBeUndefined()

    useCollaborationChatStore.getState().pinMessage(threadId, first.id)
    expect(
      useCollaborationChatStore.getState().threads.find((t) => t.id === threadId)?.pinnedMessageId,
    ).toBe(first.id)
    useCollaborationChatStore.getState().pinMessage(threadId, null)
    expect(
      useCollaborationChatStore.getState().threads.find((t) => t.id === threadId)?.pinnedMessageId,
    ).toBeUndefined()
  })

  it('retries failed messages and posts GitHub event cards', () => {
    vi.useFakeTimers()
    const threadId = 'channel:ch_web_general'
    useCollaborationChatStore.getState().openThread(threadId)
    useCollaborationChatStore.setState({
      messages: [
        { id: 'f1', threadId, authorId: SELF_CHECK_AUTHOR, body: 'x', createdAt: 1, kind: 'text', status: 'failed' },
      ],
    })
    useCollaborationChatStore.getState().retryMessage('f1')
    expect(useCollaborationChatStore.getState().messages[0]?.status).toBe('sending')
    vi.advanceTimersByTime(CHAT_TIMING.deliveryMs)
    expect(useCollaborationChatStore.getState().messages[0]?.status).toBe('sent')

    useCollaborationChatStore.getState().appendGithubEvent({
      threadId,
      event: { type: 'pr_opened', repo: 'acme/app-web', number: 9, title: 'Add chat avatars' },
    })
    const event = useCollaborationChatStore.getState().messages.find((m) => m.kind === 'github_event')
    expect(event?.authorId).toBe('github')
    expect(event?.githubEvent?.number).toBe(9)
  })

  it('captures the first unread message when a thread is opened', () => {
    const threadId = 'dm:person_bob'
    useCollaborationChatStore.setState({
      threads: [
        {
          id: threadId,
          kind: 'dm',
          title: 'Bob',
          personId: 'person_bob',
          memberIds: ['person_me', 'person_bob'],
          unread: 2,
          updatedAt: 3,
        },
      ],
      messages: [
        { id: 'm0', threadId, authorId: 'person_bob', body: 'old', createdAt: 1, kind: 'text' },
        { id: 'm1', threadId, authorId: 'person_bob', body: 'new 1', createdAt: 2, kind: 'text' },
        { id: 'm2', threadId, authorId: 'person_bob', body: 'new 2', createdAt: 3, kind: 'text' },
      ],
      unreadMarkers: {},
    })
    useCollaborationChatStore.getState().openThread(threadId)
    let state = useCollaborationChatStore.getState()
    expect(state.threads[0]?.unread).toBe(0)
    expect(state.unreadMarkers[threadId]).toEqual({ messageId: 'm1', count: 2 })

    // Re-selecting the active thread keeps the divider; opening a read thread clears it.
    useCollaborationChatStore.getState().openThread(threadId)
    expect(useCollaborationChatStore.getState().unreadMarkers[threadId]?.messageId).toBe('m1')
    useCollaborationChatStore.setState({ activeThreadId: null })
    useCollaborationChatStore.getState().openThread(threadId)
    state = useCollaborationChatStore.getState()
    expect(state.unreadMarkers[threadId]).toBeUndefined()
  })
})

const SELF_CHECK_AUTHOR = 'person_me'
