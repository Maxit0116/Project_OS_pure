export type NotificationCenterMode = 'mailbox' | 'chat'

export type DirectoryLens = 'repo' | 'org' | 'role' | 'agents' | 'direct'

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

/** Installed workforce / specialist-pool Instance (Chat-addressable). */
export type CollabAgent = {
  id: string
  displayName: string
  roleLabel: string
  departmentId: string
  departmentLabel: string
  responsibilities: string
  boundaries: string
  capabilities: string
  taskTypes: string
  installed: boolean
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

export type ChatThreadKind = 'dm' | 'channel' | 'work' | 'squad'

export type ChatTaskStatus = 'draft' | 'queued' | 'running' | 'review' | 'done' | 'cancelled'

export type ChatTaskCard = {
  id: string
  threadId: string
  title: string
  body: string
  assigneeId: string
  status: ChatTaskStatus
  createdAt: number
  updatedAt: number
}

export type ChatSquadMeta = {
  goal?: string
  memberIds: string[]
  linkedRepoKey?: string
}

export type ChatThread = {
  id: string
  kind: ChatThreadKind
  title: string
  memberIds: string[]
  personId?: string
  /** Workforce agent definition id when this is an agent DM. */
  agentId?: string
  channelId?: string
  notificationId?: string
  repoKey?: string
  squad?: ChatSquadMeta
  unread: number
  updatedAt: number
}

export type ChatMessageKind =
  | 'text'
  | 'system'
  | 'task_card'
  | 'agent_event'
  | 'board_digest_proposal'

export type ChatMessage = {
  id: string
  threadId: string
  authorId: string
  body: string
  createdAt: number
  kind?: ChatMessageKind
  /** System / work card title. */
  cardTitle?: string
  taskId?: string
  proposalId?: string
}

export type DirectoryNodeKind =
  | 'section'
  | 'group'
  | 'channel'
  | 'person'
  | 'agent'
  | 'squad'
  | 'queue'

export type DirectoryNode = {
  id: string
  kind: DirectoryNodeKind
  depth: number
  label: string
  /** i18n key under notificationCenter.chat, when set the UI prefers it over label. */
  labelKey?: string
  threadId?: string
  personId?: string
  agentId?: string
  channelId?: string
  unread?: number
}

/** Built-in or user-authored blocks in the chat context rail. */
export type ChatContextSectionKind =
  | 'summary'
  | 'org_role'
  | 'repo_tasks'
  | 'business_lines'
  | 'custom'

export type ChatContextSection = {
  id: string
  kind: ChatContextSectionKind
  title: string
  body: string
  /** Seeded system sections cannot be deleted; titles remain editable. */
  builtin?: boolean
  order: number
}

export type ChatContextSubjectKey = string

export type ChatContextProfile = {
  subjectKey: ChatContextSubjectKey
  sections: ChatContextSection[]
}

export function personSubjectKey(personId: string): ChatContextSubjectKey {
  return `person:${personId}`
}

export function channelSubjectKey(channelId: string): ChatContextSubjectKey {
  return `channel:${channelId}`
}

export function workSubjectKey(threadId: string): ChatContextSubjectKey {
  return `work:${threadId}`
}

export function agentSubjectKey(agentId: string): ChatContextSubjectKey {
  return `agent:${agentId}`
}

export function squadSubjectKey(threadId: string): ChatContextSubjectKey {
  return `squad:${threadId}`
}
