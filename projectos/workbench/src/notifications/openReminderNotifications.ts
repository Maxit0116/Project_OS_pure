import { useChatSessionStore } from '../state/chatSessionStore'
import { useCollaborationChatStore } from '../state/collaborationChatStore'
import { useWorkbenchStore } from '../state/workbenchStore'
import type { AppNotification } from './notificationCenterTypes'

export function countUnreadNotifications(items: AppNotification[]): number {
  return items.filter((item) => item.status === 'active' && !item.ephemeral).length
}

async function openReminderGraphPage(
  page: 'timeline' | 'notifications' | 'board',
  mode?: 'mailbox' | 'chat',
): Promise<void> {
  const { useReminderGraphStore } = await import('../state/reminderGraphStore')
  useReminderGraphStore.getState().setPage(page)
  if (mode) {
    useCollaborationChatStore.getState().setMode(mode)
  }
  useChatSessionStore.getState().setReminderGraphOpen(true)
  useWorkbenchStore.getState().openCenterTab('reminder-graph')
}

/** Legacy entry: open Reminder Graph on the mailbox (notifications) page. */
export async function openReminderNotifications(): Promise<void> {
  await openReminderMailbox()
}

export async function openReminderSchedule(): Promise<void> {
  await openReminderGraphPage('timeline')
}

export async function openReminderTeamboard(): Promise<void> {
  await openReminderGraphPage('board')
}

export async function openReminderMailbox(): Promise<void> {
  await openReminderGraphPage('notifications', 'mailbox')
}

export async function openReminderChat(): Promise<void> {
  await openReminderGraphPage('notifications', 'chat')
}
