import type {
  ChatThread,
  CollabChannel,
  CollabDepartment,
  CollabPerson,
  CollabRepo,
  DirectoryLens,
  DirectoryNode,
} from './collaborationChatTypes'

export const SELF_PERSON_ID = 'person_me'

export const MOCK_DEPARTMENTS: CollabDepartment[] = [
  { id: 'dept_platform', name: 'Platform' },
]

export const MOCK_PEOPLE: CollabPerson[] = [
  {
    id: SELF_PERSON_ID,
    displayName: 'You',
    roleTags: ['frontend'],
    departmentId: 'dept_platform',
    managerId: 'person_carol',
    githubLogin: 'you',
    isSelf: true,
  },
  {
    id: 'person_carol',
    displayName: 'Carol',
    roleTags: ['manager'],
    departmentId: 'dept_platform',
    githubLogin: 'carol',
  },
  {
    id: 'person_alice',
    displayName: 'Alice',
    roleTags: ['frontend'],
    departmentId: 'dept_platform',
    managerId: 'person_carol',
    githubLogin: 'alice',
  },
  {
    id: 'person_bob',
    displayName: 'Bob',
    roleTags: ['backend'],
    departmentId: 'dept_platform',
    managerId: 'person_carol',
    githubLogin: 'bob',
  },
  {
    id: 'person_agent',
    displayName: 'Loop Agent',
    roleTags: ['agent'],
    departmentId: 'dept_platform',
    githubLogin: 'loop-agent',
    isAgent: true,
  },
  {
    id: 'person_dave',
    displayName: 'Dave',
    roleTags: ['frontend'],
    departmentId: 'dept_platform',
    managerId: SELF_PERSON_ID,
    githubLogin: 'dave',
  },
]

export const MOCK_REPOS: CollabRepo[] = [
  { key: 'acme/app-web', current: true },
  { key: 'acme/api-core' },
]

export const MOCK_CHANNELS: CollabChannel[] = [
  {
    id: 'ch_web_general',
    title: 'general',
    kind: 'general',
    repoKey: 'acme/app-web',
    memberIds: ['person_me', 'person_alice', 'person_bob', 'person_agent'],
  },
  {
    id: 'ch_web_fe',
    title: 'frontend',
    kind: 'role',
    roleTag: 'frontend',
    repoKey: 'acme/app-web',
    memberIds: ['person_me', 'person_alice'],
  },
  {
    id: 'ch_web_be',
    title: 'backend',
    kind: 'role',
    roleTag: 'backend',
    repoKey: 'acme/app-web',
    memberIds: ['person_bob'],
  },
  {
    id: 'ch_web_agent',
    title: 'agent-logic',
    kind: 'role',
    roleTag: 'agent',
    repoKey: 'acme/app-web',
    memberIds: ['person_me', 'person_agent'],
  },
  {
    id: 'ch_api_general',
    title: 'general',
    kind: 'general',
    repoKey: 'acme/api-core',
    memberIds: ['person_me', 'person_bob'],
  },
  {
    id: 'ch_dept_platform',
    title: 'platform',
    kind: 'dept',
    departmentId: 'dept_platform',
    memberIds: ['person_me', 'person_carol', 'person_alice', 'person_bob', 'person_agent'],
  },
]

export function channelThreadId(channelId: string): string {
  return `channel:${channelId}`
}

export function dmThreadId(personId: string): string {
  return `dm:${personId}`
}

export function workThreadId(notificationId: string): string {
  return `work:notif:${notificationId}`
}

export function personById(id: string): CollabPerson | undefined {
  return MOCK_PEOPLE.find((person) => person.id === id)
}

export function channelById(id: string): CollabChannel | undefined {
  return MOCK_CHANNELS.find((channel) => channel.id === id)
}

function unreadFor(threads: ChatThread[], threadId: string): number {
  return threads.find((thread) => thread.id === threadId)?.unread ?? 0
}

function peopleExceptSelf(): CollabPerson[] {
  return MOCK_PEOPLE.filter((person) => !person.isSelf)
}

export function buildChatDirectory(
  lens: DirectoryLens,
  threads: ChatThread[],
): DirectoryNode[] {
  if (lens === 'repo') return buildRepoLens(threads)
  if (lens === 'org') return buildOrgLens(threads)
  if (lens === 'role') return buildRoleLens(threads)
  return buildDirectLens(threads)
}

function buildRepoLens(threads: ChatThread[]): DirectoryNode[] {
  const nodes: DirectoryNode[] = [
    { id: 'sec-repos', kind: 'section', depth: 0, label: 'Repos', labelKey: 'lensSection.repos' },
  ]
  const ordered = [...MOCK_REPOS].sort((a, b) => Number(Boolean(b.current)) - Number(Boolean(a.current)))
  for (const repo of ordered) {
    nodes.push({
      id: `repo:${repo.key}`,
      kind: 'group',
      depth: 0,
      label: repo.current ? `${repo.key}` : repo.key,
      labelKey: repo.current ? undefined : undefined,
    })
    const channels = MOCK_CHANNELS.filter((channel) => channel.repoKey === repo.key)
    for (const channel of channels) {
      const threadId = channelThreadId(channel.id)
      nodes.push({
        id: threadId,
        kind: 'channel',
        depth: 1,
        label: `#${channel.title}`,
        threadId,
        channelId: channel.id,
        unread: unreadFor(threads, threadId),
      })
    }
    const memberIds = new Set(channels.flatMap((channel) => channel.memberIds))
    for (const person of MOCK_PEOPLE) {
      if (!memberIds.has(person.id) || person.isSelf) continue
      const threadId = dmThreadId(person.id)
      nodes.push({
        id: `${repo.key}:${threadId}`,
        kind: 'person',
        depth: 1,
        label: person.displayName,
        threadId,
        personId: person.id,
        unread: unreadFor(threads, threadId),
      })
    }
  }
  return nodes
}

function buildOrgLens(threads: ChatThread[]): DirectoryNode[] {
  const self = personById(SELF_PERSON_ID)
  const dept = MOCK_DEPARTMENTS.find((item) => item.id === self?.departmentId)
  const nodes: DirectoryNode[] = [
    { id: 'sec-org', kind: 'section', depth: 0, label: 'Org', labelKey: 'lensSection.org' },
  ]
  if (dept) {
    nodes.push({ id: `dept:${dept.id}`, kind: 'group', depth: 0, label: dept.name })
    const deptChannel = MOCK_CHANNELS.find((channel) => channel.departmentId === dept.id)
    if (deptChannel) {
      const threadId = channelThreadId(deptChannel.id)
      nodes.push({
        id: threadId,
        kind: 'channel',
        depth: 1,
        label: `#${deptChannel.title}`,
        threadId,
        channelId: deptChannel.id,
        unread: unreadFor(threads, threadId),
      })
    }
  }
  const manager = self?.managerId ? personById(self.managerId) : undefined
  if (manager) {
    const threadId = dmThreadId(manager.id)
    nodes.push({
      id: `mgr:${threadId}`,
      kind: 'person',
      depth: 1,
      label: manager.displayName,
      threadId,
      personId: manager.id,
      unread: unreadFor(threads, threadId),
    })
  }
  const reports = peopleExceptSelf().filter((person) => person.managerId === SELF_PERSON_ID)
  if (reports.length > 0) {
    nodes.push({
      id: 'sec-reports',
      kind: 'section',
      depth: 1,
      label: 'Direct reports',
      labelKey: 'lensSection.reports',
    })
    for (const person of reports) {
      const threadId = dmThreadId(person.id)
      nodes.push({
        id: `report:${threadId}`,
        kind: 'person',
        depth: 2,
        label: person.displayName,
        threadId,
        personId: person.id,
        unread: unreadFor(threads, threadId),
      })
    }
  }
  const peers = peopleExceptSelf().filter(
    (person) =>
      person.departmentId === self?.departmentId &&
      person.id !== manager?.id &&
      person.managerId === self?.managerId,
  )
  if (peers.length > 0) {
    nodes.push({
      id: 'sec-peers',
      kind: 'section',
      depth: 1,
      label: 'Peers',
      labelKey: 'lensSection.peers',
    })
    for (const person of peers) {
      const threadId = dmThreadId(person.id)
      nodes.push({
        id: `peer:${threadId}`,
        kind: 'person',
        depth: 2,
        label: person.displayName,
        threadId,
        personId: person.id,
        unread: unreadFor(threads, threadId),
      })
    }
  }
  return nodes
}

function buildRoleLens(threads: ChatThread[]): DirectoryNode[] {
  const roles: Array<'frontend' | 'backend' | 'agent'> = ['frontend', 'backend', 'agent']
  const nodes: DirectoryNode[] = [
    { id: 'sec-roles', kind: 'section', depth: 0, label: 'Roles', labelKey: 'lensSection.roles' },
  ]
  for (const role of roles) {
    nodes.push({
      id: `role:${role}`,
      kind: 'group',
      depth: 0,
      label: role,
      labelKey: `role.${role}`,
    })
    const channels = MOCK_CHANNELS.filter((channel) => channel.roleTag === role)
    for (const channel of channels) {
      const threadId = channelThreadId(channel.id)
      nodes.push({
        id: threadId,
        kind: 'channel',
        depth: 1,
        label: `#${channel.title}`,
        threadId,
        channelId: channel.id,
        unread: unreadFor(threads, threadId),
      })
    }
    for (const person of peopleExceptSelf().filter((item) => item.roleTags.includes(role))) {
      const threadId = dmThreadId(person.id)
      nodes.push({
        id: `role-${role}:${threadId}`,
        kind: 'person',
        depth: 1,
        label: person.displayName,
        threadId,
        personId: person.id,
        unread: unreadFor(threads, threadId),
      })
    }
  }
  return nodes
}

function buildDirectLens(threads: ChatThread[]): DirectoryNode[] {
  const nodes: DirectoryNode[] = [
    { id: 'sec-direct', kind: 'section', depth: 0, label: 'Direct', labelKey: 'lensSection.direct' },
  ]
  const people = [...peopleExceptSelf()].sort((a, b) => {
    const aUnread = unreadFor(threads, dmThreadId(a.id))
    const bUnread = unreadFor(threads, dmThreadId(b.id))
    if (bUnread !== aUnread) return bUnread - aUnread
    const aUpdated = threads.find((thread) => thread.id === dmThreadId(a.id))?.updatedAt ?? 0
    const bUpdated = threads.find((thread) => thread.id === dmThreadId(b.id))?.updatedAt ?? 0
    return bUpdated - aUpdated
  })
  for (const person of people) {
    const threadId = dmThreadId(person.id)
    nodes.push({
      id: threadId,
      kind: 'person',
      depth: 0,
      label: person.displayName,
      threadId,
      personId: person.id,
      unread: unreadFor(threads, threadId),
    })
  }
  const work = threads.filter((thread) => thread.kind === 'work')
  if (work.length > 0) {
    nodes.push({
      id: 'sec-work',
      kind: 'section',
      depth: 0,
      label: 'From mailbox',
      labelKey: 'lensSection.work',
    })
    for (const thread of work) {
      nodes.push({
        id: thread.id,
        kind: 'queue',
        depth: 0,
        label: thread.title,
        threadId: thread.id,
        unread: thread.unread,
      })
    }
  }
  return nodes
}

export function countChatUnread(threads: ChatThread[]): number {
  return threads.reduce((sum, thread) => sum + thread.unread, 0)
}
