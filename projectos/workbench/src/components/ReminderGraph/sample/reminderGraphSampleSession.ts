/**
 * DEV-ONLY apply / restore for Reminder Graph mailbox + chat sample state.
 * Delete with `sample/` before shipping.
 */
import {
  captureCollaborationDirectory,
  hydrateCollaborationDirectory,
} from '../../../notifications/collaborationDirectory'
import type { AppNotification } from '../../../notifications/notificationCenterTypes'
import { useCollaborationChatStore } from '../../../state/collaborationChatStore'
import { useNotificationCenterStore } from '../../../state/notificationCenterStore'
import { useWorkbenchStore } from '../../../state/workbenchStore'
import type { ReminderGraphSampleSnapshot } from './reminderGraphSampleData'

type LiveChat = {
  mode: ReturnType<typeof useCollaborationChatStore.getState>['mode']
  lens: ReturnType<typeof useCollaborationChatStore.getState>['lens']
  threads: ReturnType<typeof useCollaborationChatStore.getState>['threads']
  messages: ReturnType<typeof useCollaborationChatStore.getState>['messages']
  tasks: ReturnType<typeof useCollaborationChatStore.getState>['tasks']
  profiles: ReturnType<typeof useCollaborationChatStore.getState>['profiles']
  activeThreadId: string | null
  unreadMarkers: ReturnType<typeof useCollaborationChatStore.getState>['unreadMarkers']
  typing: ReturnType<typeof useCollaborationChatStore.getState>['typing']
}

type LiveSession = {
  notifications: AppNotification[]
  chat: LiveChat
  directory: ReturnType<typeof captureCollaborationDirectory>
}

let liveSession: LiveSession | null = null

function captureChat(): LiveChat {
  const state = useCollaborationChatStore.getState()
  return {
    mode: state.mode,
    lens: state.lens,
    threads: state.threads,
    messages: state.messages,
    tasks: state.tasks,
    profiles: state.profiles,
    activeThreadId: state.activeThreadId,
    unreadMarkers: state.unreadMarkers,
    typing: state.typing,
  }
}

export function reminderGraphSampleSessionApplied(): boolean {
  return liveSession != null
}

export function applyReminderGraphSampleSession(snapshot: ReminderGraphSampleSnapshot): void {
  if (!liveSession) {
    liveSession = {
      notifications: useNotificationCenterStore.getState().items,
      chat: captureChat(),
      directory: captureCollaborationDirectory(),
    }
  }

  hydrateCollaborationDirectory(snapshot.directory)
  useNotificationCenterStore.setState({
    items: snapshot.notifications,
    expandedGroups: {},
  })
  useCollaborationChatStore.setState({
    mode: snapshot.chat.mode,
    lens: snapshot.chat.lens,
    threads: snapshot.chat.threads,
    messages: snapshot.chat.messages,
    tasks: snapshot.chat.tasks,
    profiles: snapshot.chat.profiles,
    activeThreadId: snapshot.chat.activeThreadId,
    unreadMarkers: {},
    typing: {},
  })
}

export function restoreReminderGraphSampleSession(): void {
  if (!liveSession) return
  const saved = liveSession
  liveSession = null
  hydrateCollaborationDirectory(saved.directory)
  useNotificationCenterStore.setState({ items: saved.notifications })
  useCollaborationChatStore.setState(saved.chat)
  const project = useWorkbenchStore.getState().project
  if (project) {
    void useCollaborationChatStore.getState().hydrateFromWorkspace()
  }
}
