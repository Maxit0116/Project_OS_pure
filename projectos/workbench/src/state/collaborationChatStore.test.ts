import { beforeEach, describe, expect, it } from 'vitest'
import { personSubjectKey } from '../notifications/collaborationChatTypes'
import { agentDmThreadId, workThreadId } from '../notifications/collaborationDirectory'
import { useCollaborationChatStore } from './collaborationChatStore'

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
    })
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

  it('opens agent DMs and acknowledges messages', () => {
    const threadId = agentDmThreadId('agent_be_specialist')
    useCollaborationChatStore.getState().openThread(threadId)
    useCollaborationChatStore.getState().sendMessage(threadId, 'Need /session schema help')
    const state = useCollaborationChatStore.getState()
    expect(state.threads.some((thread) => thread.agentId === 'agent_be_specialist')).toBe(true)
    expect(
      state.messages.filter((message) => message.threadId === threadId).map((message) => message.authorId),
    ).toEqual([SELF_CHECK_AUTHOR, 'agent_be_specialist'])
  })
})

const SELF_CHECK_AUTHOR = 'person_me'
