import { useChatSessionStore } from '../state/chatSessionStore'
import { useCollaborationChatStore } from '../state/collaborationChatStore'
import type { AppNotification } from './notificationCenterTypes'

export function countUnreadNotifications(items: AppNotification[]): number {
  return items.filter((item) => item.status === 'active' && !item.ephemeral).length
}

export async function openReminderNotifications(): Promise<void> {
  const { useReminderGraphStore } = await import('../state/reminderGraphStore')
  useReminderGraphStore.getState().setPage('notifications')
  useCollaborationChatStore.getState().setMode('mailbox')
  useChatSessionStore.getState().setReminderGraphOpen(true)
}
