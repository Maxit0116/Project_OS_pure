import { beforeEach, describe, expect, it } from 'vitest'
import { workThreadId } from '../notifications/collaborationDirectory'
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
    expect(after.messages.filter((message) => message.threadId === workThreadId('notif_1'))).toHaveLength(
      2,
    )
  })
})
