import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { personSubjectKey } from '../notifications/collaborationChatTypes'
import {
  agentDmThreadId,
  hydrateCollaborationDirectory,
  resetCollaborationDirectory,
  workThreadId,
} from '../notifications/collaborationDirectory'
import { CHAT_TIMING, useCollaborationChatStore } from './collaborationChatStore'
import { useWorkbenchStore } from './workbenchStore'

const SELF_CHECK_AUTHOR = 'person_me'

function hydrateTestDirectory() {
  hydrateCollaborationDirectory({
    people: [
      {
        id: 'person_me',
        displayName: 'You',
        roleTags: ['frontend'],
        isSelf: true,
        githubLogin: 'you',
      },
      {
        id: 'person_bob',
        displayName: 'Bob',
        roleTags: ['backend'],
        githubLogin: 'bob',
      },
    ],
    channels: [
      {
        id: 'ch_web_general',
        title: 'general',
        kind: 'general',
        repoKey: 'acme/app-web',
        memberIds: ['person_me', 'person_bob'],
      },
    ],
    repos: [{ key: 'acme/app-web', current: true }],
    agents: [
      {
        id: 'agent_fe_specialist',
        displayName: 'Frontend Specialist',
        roleLabel: 'Frontend',
        departmentId: 'software_development',
        departmentLabel: 'Software Development',
        responsibilities: '',
        boundaries: '',
        capabilities: '',
        taskTypes: '',
        installed: true,
      },
      {
        id: 'agent_be_specialist',
        displayName: 'Backend Specialist',
        roleLabel: 'Backend',
        departmentId: 'software_development',
        departmentLabel: 'Software Development',
        responsibilities: '',
        boundaries: '',
        capabilities: '',
        taskTypes: '',
        installed: true,
      },
      {
        id: 'agent_qa_specialist',
        displayName: 'QA Specialist',
        roleLabel: 'QA',
        departmentId: 'quality_infrastructure',
        departmentLabel: 'Quality & Infrastructure',
        responsibilities: '',
        boundaries: '',
        capabilities: '',
        taskTypes: '',
        installed: true,
      },
    ],
  })
}

describe('collaborationChatStore', () => {
  beforeEach(() => {
    resetCollaborationDirectory()
    hydrateTestDirectory()
    useWorkbenchStore.setState({
      client: {
        saveCollaborationChat: vi.fn(async (_projectId, document) => document),
        getCollaborationChat: vi.fn(async () => ({
          version: 1,
          mode: 'mailbox',
          lens: 'repo',
          threads: [],
          messages: [],
          tasks: [],
          profiles: {},
          updatedAt: new Date().toISOString(),
        })),
        runCollaborationAgentTurn: vi.fn(async (request) => ({
          agentId: request.agentId,
          threadId: request.threadId,
          body: `Real answer for: ${request.message}`,
          status: 'ok' as const,
          answerId: 'ans_test',
        })),
      } as never,
      project: { projectId: 'proj_test' } as never,
    })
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

  it('creates a multi-agent squad and assigns a tracked task', async () => {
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

    await vi.waitFor(() => {
      expect(
        useWorkbenchStore.getState().client.runCollaborationAgentTurn,
      ).toHaveBeenCalled()
    })
  })

  it('opens agent DMs and dispatches a real agent turn (no hardcoded ack)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const threadId = agentDmThreadId('agent_be_specialist')
    useCollaborationChatStore.getState().openThread(threadId)
    useCollaborationChatStore.getState().sendMessage(threadId, 'Need /session schema help')
    let state = useCollaborationChatStore.getState()
    expect(state.threads.some((thread) => thread.agentId === 'agent_be_specialist')).toBe(true)
    expect(state.messages.filter((message) => message.threadId === threadId)).toHaveLength(1)
    expect(state.messages.find((message) => message.threadId === threadId)?.status).toBe('sending')
    expect(state.typing[threadId]).toEqual(['agent_be_specialist'])

    await vi.advanceTimersByTimeAsync(CHAT_TIMING.deliveryMs)
    expect(
      useCollaborationChatStore.getState().messages.find((message) => message.threadId === threadId)
        ?.status,
    ).toBe('sent')

    await vi.waitFor(() => {
      const messages = useCollaborationChatStore
        .getState()
        .messages.filter((message) => message.threadId === threadId)
      expect(messages.map((message) => message.authorId)).toEqual([
        SELF_CHECK_AUTHOR,
        'agent_be_specialist',
      ])
      expect(messages[1]?.body).toContain('Real answer for:')
      expect(messages[1]?.body).not.toMatch(/Acknowledged/i)
    })
  })

  it('pulls a mentioned agent into a channel and counts unread when away', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const threadId = 'channel:ch_web_general'
    useCollaborationChatStore.getState().openThread(threadId)
    useCollaborationChatStore
      .getState()
      .sendMessage(threadId, '@frontend-specialist can you look at this?')
    useCollaborationChatStore.getState().openThread(agentDmThreadId('agent_qa_specialist'))
    await vi.waitFor(() => {
      const state = useCollaborationChatStore.getState()
      const reply = state.messages.find((message) => message.authorId === 'agent_fe_specialist')
      expect(reply?.threadId).toBe(threadId)
      expect(state.threads.find((thread) => thread.id === threadId)?.unread).toBe(1)
    })
  })

  it('stores replies, reactions and a single pinned message', () => {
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

  it('retries failed messages and posts GitHub event cards', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const threadId = 'channel:ch_web_general'
    useCollaborationChatStore.getState().openThread(threadId)
    useCollaborationChatStore.setState({
      messages: [
        {
          id: 'f1',
          threadId,
          authorId: SELF_CHECK_AUTHOR,
          body: 'x',
          createdAt: 1,
          kind: 'text',
          status: 'failed',
        },
      ],
    })
    useCollaborationChatStore.getState().retryMessage('f1')
    expect(useCollaborationChatStore.getState().messages[0]?.status).toBe('sending')
    await vi.advanceTimersByTimeAsync(CHAT_TIMING.deliveryMs)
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

    useCollaborationChatStore.getState().openThread(threadId)
    expect(useCollaborationChatStore.getState().unreadMarkers[threadId]?.messageId).toBe('m1')
    useCollaborationChatStore.setState({ activeThreadId: null })
    useCollaborationChatStore.getState().openThread(threadId)
    state = useCollaborationChatStore.getState()
    expect(state.unreadMarkers[threadId]).toBeUndefined()
  })

  it('hydrates empty chat from workspace without seeded fake conversations', async () => {
    await useCollaborationChatStore.getState().hydrateFromWorkspace()
    const state = useCollaborationChatStore.getState()
    expect(state.threads).toEqual([])
    expect(state.messages).toEqual([])
    expect(useWorkbenchStore.getState().client.getCollaborationChat).toHaveBeenCalled()
  })
})
