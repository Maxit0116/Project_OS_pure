import { beforeEach, describe, expect, it } from 'vitest'
import { useChatSessionStore } from '../state/chatSessionStore'
import { useCollaborationChatStore } from '../state/collaborationChatStore'
import { useReminderGraphStore } from '../state/reminderGraphStore'
import { useWorkbenchStore } from '../state/workbenchStore'
import {
  openReminderChat,
  openReminderMailbox,
  openReminderSchedule,
  openReminderTeamboard,
} from './openReminderNotifications'

describe('openReminderNotifications helpers', () => {
  beforeEach(() => {
    useChatSessionStore.setState({ reminderGraphOpen: false })
    useReminderGraphStore.setState({ page: 'timeline' })
    useCollaborationChatStore.setState({ mode: 'mailbox' })
    useWorkbenchStore.setState({ centerTab: 'function-map' })
  })

  it('opens schedule on the Reminder Graph timeline page', async () => {
    await openReminderSchedule()
    expect(useChatSessionStore.getState().reminderGraphOpen).toBe(true)
    expect(useReminderGraphStore.getState().page).toBe('timeline')
    expect(useWorkbenchStore.getState().centerTab).toBe('reminder-graph')
  })

  it('opens teamboard on the board page', async () => {
    await openReminderTeamboard()
    expect(useReminderGraphStore.getState().page).toBe('board')
  })

  it('opens mailbox mode under notifications', async () => {
    await openReminderMailbox()
    expect(useReminderGraphStore.getState().page).toBe('notifications')
    expect(useCollaborationChatStore.getState().mode).toBe('mailbox')
  })

  it('opens chat mode under notifications', async () => {
    await openReminderChat()
    expect(useReminderGraphStore.getState().page).toBe('notifications')
    expect(useCollaborationChatStore.getState().mode).toBe('chat')
  })
})
