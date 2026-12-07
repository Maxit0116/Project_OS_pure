export type NotificationCenterMode = 'mailbox' | 'chat'

export type DirectoryLens = 'repo' | 'org' | 'role' | 'direct'

export type CollabRoleTag = 'frontend' | 'backend' | 'agent' | 'design' | 'manager'

export type CollabPerson = {
  id: string
  displayName: string
  roleTags: CollabRoleTag[]
  departmentId?: string
  managerId?: string
  githubLogin?: string
  isSelf?: boolean
  isAgent?: boolean
}

export type CollabDepartment = {
  id: string
  name: string
}

export type CollabRepo = {
  key: string
  current?: boolean
}

export type CollabChannelKind = 'general' | 'role' | 'dept'

export type CollabChannel = {
  id: string
  title: string
  kind: CollabChannelKind
  repoKey?: string
  departmentId?: string
  roleTag?: CollabRoleTag
  memberIds: string[]
}

export type ChatThreadKind = 'dm' | 'channel' | 'work'

export type ChatThread = {
  id: string
  kind: ChatThreadKind
  title: string
  memberIds: string[]
  personId?: string
  channelId?: string
  notificationId?: string
  repoKey?: string
  unread: number
  updatedAt: number
}

export type ChatMessage = {
  id: string
  threadId: string
  authorId: string
  body: string
  createdAt: number
  /** System card quoting a notification / work item. */
  cardTitle?: string
}

export type DirectoryNodeKind = 'section' | 'group' | 'channel' | 'person' | 'queue'

export type DirectoryNode = {
  id: string
  kind: DirectoryNodeKind
  depth: number
  label: string
  /** i18n key under notificationCenter.chat, when set the UI prefers it over label. */
  labelKey?: string
  threadId?: string
  personId?: string
  channelId?: string
  unread?: number
}
