import type {
  ChatThread,
  CollabAgent,
  CollabChannel,
  CollabDepartment,
  CollabPerson,
  CollabRepo,
  DirectoryLens,
  DirectoryNode,
} from './collaborationChatTypes'
import { LOCAL_SELF_PERSON_ID } from '@contracts/index'

export const SELF_PERSON_ID = LOCAL_SELF_PERSON_ID

type DirectoryState = {
  people: CollabPerson[]
  agents: CollabAgent[]
  departments: CollabDepartment[]
  repos: CollabRepo[]
  channels: CollabChannel[]
}

const emptyDirectory = (): DirectoryState => ({
  people: [
    {
      id: SELF_PERSON_ID,
      displayName: 'You',
      roleTags: [],
      isSelf: true,
    },
  ],
  agents: [],
  departments: [],
  repos: [{ key: 'workspace', current: true }],
  channels: [],
})

let directory: DirectoryState = emptyDirectory()

/** Replace hardcoded mock directory with workspace roster + real agents. */
export function hydrateCollaborationDirectory(next: {
  people: CollabPerson[]
  agents?: CollabAgent[]
  departments?: CollabDepartment[]
  repos?: CollabRepo[]
  channels?: CollabChannel[]
  selfPersonId?: string
}): void {
  const people = next.people.map((person) =>
    person.id === (next.selfPersonId ?? SELF_PERSON_ID) || person.isSelf
      ? { ...person, isSelf: true }
      : { ...person, isSelf: false },
  )
  const hasSelf = people.some((person) => person.isSelf)
  directory = {
    people: hasSelf
      ? people
      : [
          {
            id: SELF_PERSON_ID,
            displayName: 'You',
            roleTags: [],
            isSelf: true,
          },
          ...people,
        ],
    agents: next.agents ?? [],
    departments: next.departments ?? [],
    repos: next.repos?.length ? next.repos : [{ key: 'workspace', current: true }],
    channels: next.channels ?? [],
  }
}

export function resetCollaborationDirectory(): void {
  directory = emptyDirectory()
}

/** @deprecated Use hydrateCollaborationDirectory — kept empty so tests don't rely on hardcoded people. */
export const MOCK_PEOPLE: CollabPerson[] = []

export const MOCK_DEPARTMENTS: CollabDepartment[] = []
export const MOCK_REPOS: CollabRepo[] = []
export const MOCK_AGENTS: CollabAgent[] = []
export const MOCK_CHANNELS: CollabChannel[] = []

export function listPeople(): CollabPerson[] {
  return directory.people
}

export function listDepartments(): CollabDepartment[] {
  return directory.departments
}

export function listRepos(): CollabRepo[] {
  return directory.repos
}

export function listChannels(): CollabChannel[] {
  return directory.channels
}

/** Snapshot of the in-memory roster. Used by the Reminder Graph DEV sample to restore later. */
export function captureCollaborationDirectory(): {
  people: CollabPerson[]
  agents: CollabAgent[]
  departments: CollabDepartment[]
  repos: CollabRepo[]
  channels: CollabChannel[]
} {
  return {
    people: directory.people.map((person) => ({ ...person, roleTags: [...person.roleTags] })),
    agents: directory.agents.map((agent) => ({ ...agent })),
    departments: directory.departments.map((department) => ({ ...department })),
    repos: directory.repos.map((repo) => ({ ...repo })),
    channels: directory.channels.map((channel) => ({
      ...channel,
      memberIds: [...channel.memberIds],
    })),
  }
}

export function channelThreadId(channelId: string): string {
  return `channel:${channelId}`
}

export function dmThreadId(personId: string): string {
  return `dm:${personId}`
}

export function workThreadId(notificationId: string): string {
  return `work:notif:${notificationId}`
}

export function agentDmThreadId(agentId: string): string {
  return `agent:${agentId}`
}

export function squadThreadId(squadKey: string): string {
  return `squad:${squadKey}`
}

export function personById(id: string): CollabPerson | undefined {
  return directory.people.find((person) => person.id === id)
}

export function agentById(id: string): CollabAgent | undefined {
  return directory.agents.find((agent) => agent.id === id)
}

export function channelById(id: string): CollabChannel | undefined {
  return directory.channels.find((channel) => channel.id === id)
}

export function displayNameForParticipant(id: string): string {
  if (id === 'system') return 'Project OS'
  return personById(id)?.displayName ?? agentById(id)?.displayName ?? id
}

export function installedAgents(): CollabAgent[] {
  return directory.agents.filter((agent) => agent.installed)
}

function unreadFor(threads: ChatThread[], threadId: string): number {
  return threads.find((thread) => thread.id === threadId)?.unread ?? 0
}

function peopleExceptSelf(): CollabPerson[] {
  return directory.people.filter((person) => !person.isSelf)
}

export function buildChatDirectory(
  lens: DirectoryLens,
  threads: ChatThread[],
): DirectoryNode[] {
  if (lens === 'repo') return buildRepoLens(threads)
  if (lens === 'org') return buildOrgLens(threads)
  if (lens === 'role') return buildRoleLens(threads)
  if (lens === 'agents') return buildAgentsLens(threads)
  return buildDirectLens(threads)
}

function buildRepoLens(threads: ChatThread[]): DirectoryNode[] {
  const nodes: DirectoryNode[] = [
    { id: 'sec-repos', kind: 'section', depth: 0, label: 'Repos', labelKey: 'lensSection.repos' },
  ]
  const ordered = [...directory.repos].sort(
    (a, b) => Number(Boolean(b.current)) - Number(Boolean(a.current)),
  )
  for (const repo of ordered) {
    nodes.push({
      id: `repo:${repo.key}`,
      kind: 'group',
      depth: 0,
      label: repo.key,
    })
    const channels = directory.channels.filter((channel) => channel.repoKey === repo.key)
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
    const peopleSource =
      memberIds.size > 0
        ? directory.people.filter((person) => memberIds.has(person.id))
        : directory.people
    for (const person of peopleSource) {
      if (person.isSelf) continue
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
  const dept = directory.departments.find((item) => item.id === self?.departmentId)
  const nodes: DirectoryNode[] = [
    { id: 'sec-org', kind: 'section', depth: 0, label: 'Org', labelKey: 'lensSection.org' },
  ]
  if (dept) {
    nodes.push({ id: `dept:${dept.id}`, kind: 'group', depth: 0, label: dept.name })
    const deptChannel = directory.channels.find((channel) => channel.departmentId === dept.id)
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
    const channels = directory.channels.filter((channel) => channel.roleTag === role)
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

function buildAgentsLens(threads: ChatThread[]): DirectoryNode[] {
  const nodes: DirectoryNode[] = [
    {
      id: 'sec-agents',
      kind: 'section',
      depth: 0,
      label: 'Installed agents',
      labelKey: 'lensSection.agents',
    },
  ]
  const byDept = new Map<string, CollabAgent[]>()
  for (const agent of installedAgents()) {
    const list = byDept.get(agent.departmentId) ?? []
    list.push(agent)
    byDept.set(agent.departmentId, list)
  }
  for (const [, agents] of byDept) {
    const label = agents[0]?.departmentLabel ?? 'Agents'
    nodes.push({ id: `adept:${agents[0]!.departmentId}`, kind: 'group', depth: 0, label })
    for (const agent of agents) {
      const threadId = agentDmThreadId(agent.id)
      nodes.push({
        id: threadId,
        kind: 'agent',
        depth: 1,
        label: agent.displayName,
        threadId,
        agentId: agent.id,
        unread: unreadFor(threads, threadId),
      })
    }
  }

  const squads = threads.filter((thread) => thread.kind === 'squad')
  nodes.push({
    id: 'sec-squads',
    kind: 'section',
    depth: 0,
    label: 'Project squads',
    labelKey: 'lensSection.squads',
  })
  if (squads.length === 0) {
    nodes.push({
      id: 'squads-empty',
      kind: 'group',
      depth: 0,
      label: 'No squads yet',
      labelKey: 'squadsEmpty',
    })
  } else {
    for (const squad of [...squads].sort((a, b) => b.updatedAt - a.updatedAt)) {
      nodes.push({
        id: squad.id,
        kind: 'squad',
        depth: 0,
        label: squad.title,
        threadId: squad.id,
        unread: squad.unread,
      })
    }
  }
  return nodes
}

function buildDirectLens(threads: ChatThread[]): DirectoryNode[] {
  const nodes: DirectoryNode[] = [
    { id: 'sec-direct', kind: 'section', depth: 0, label: 'Direct', labelKey: 'lensSection.direct' },
  ]
  const people = [...peopleExceptSelf()].filter((person) => !person.isAgent).sort((a, b) => {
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

  nodes.push({
    id: 'sec-direct-agents',
    kind: 'section',
    depth: 0,
    label: 'Agents',
    labelKey: 'lensSection.agentsShort',
  })
  for (const agent of installedAgents()) {
    const threadId = agentDmThreadId(agent.id)
    nodes.push({
      id: `direct-${threadId}`,
      kind: 'agent',
      depth: 0,
      label: agent.displayName,
      threadId,
      agentId: agent.id,
      unread: unreadFor(threads, threadId),
    })
  }

  const squads = threads.filter((thread) => thread.kind === 'squad')
  if (squads.length > 0) {
    nodes.push({
      id: 'sec-direct-squads',
      kind: 'section',
      depth: 0,
      label: 'Squads',
      labelKey: 'lensSection.squads',
    })
    for (const squad of squads) {
      nodes.push({
        id: `direct-${squad.id}`,
        kind: 'squad',
        depth: 0,
        label: squad.title,
        threadId: squad.id,
        unread: squad.unread,
      })
    }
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
