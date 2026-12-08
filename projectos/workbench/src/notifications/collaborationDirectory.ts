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

/** Mock installed workforce / specialist-pool Instances. */
export const MOCK_AGENTS: CollabAgent[] = [
  {
    id: 'agent_fe_specialist',
    displayName: 'Frontend Specialist',
    roleLabel: 'Frontend',
    departmentId: 'software_development',
    departmentLabel: 'Software Development',
    responsibilities:
      'Workbench UI, notification surfaces, Reminder Graph chrome, design-token hygiene.',
    boundaries: 'Does not own API contracts or infra deploy. Hands off auth protocol to Backend.',
    capabilities: 'React · CSS Modules · a11y review · UI regression notes',
    taskTypes: 'UI implementation · polish · empty states · interaction bugs',
    installed: true,
  },
  {
    id: 'agent_be_specialist',
    displayName: 'Backend Specialist',
    roleLabel: 'Backend',
    departmentId: 'software_development',
    departmentLabel: 'Software Development',
    responsibilities: 'Session/API contracts, graph sync endpoints, auth edge cases.',
    boundaries: 'Does not change workbench chrome. Asks before breaking public schemas.',
    capabilities: 'HTTP APIs · schema design · sync reliability',
    taskTypes: 'API design · endpoint fixes · contract reviews',
    installed: true,
  },
  {
    id: 'agent_qa_specialist',
    displayName: 'QA Specialist',
    roleLabel: 'QA',
    departmentId: 'quality_infrastructure',
    departmentLabel: 'Quality & Infrastructure',
    responsibilities: 'Acceptance criteria, regression plans, risk callouts before merge.',
    boundaries: 'Does not implement features. Flags gaps; humans decide ship/no-ship.',
    capabilities: 'Test plans · edge-case matrices · release checklist',
    taskTypes: 'Acceptance review · regression plan · bug triage',
    installed: true,
  },
  {
    id: 'agent_arch_specialist',
    displayName: 'Architecture Specialist',
    roleLabel: 'Architecture',
    departmentId: 'product_architecture',
    departmentLabel: 'Product & Architecture',
    responsibilities: 'Cross-cutting design, module boundaries, long-term tradeoffs.',
    boundaries: 'Advisory unless explicitly assigned an implementation task.',
    capabilities: 'System design · ADR drafts · dependency maps',
    taskTypes: 'Design review · ADR · decomposition',
    installed: true,
  },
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

export function agentDmThreadId(agentId: string): string {
  return `agent:${agentId}`
}

export function squadThreadId(squadKey: string): string {
  return `squad:${squadKey}`
}

export function personById(id: string): CollabPerson | undefined {
  return MOCK_PEOPLE.find((person) => person.id === id)
}

export function agentById(id: string): CollabAgent | undefined {
  return MOCK_AGENTS.find((agent) => agent.id === id)
}

export function channelById(id: string): CollabChannel | undefined {
  return MOCK_CHANNELS.find((channel) => channel.id === id)
}

export function displayNameForParticipant(id: string): string {
  if (id === 'system') return 'Project OS'
  return personById(id)?.displayName ?? agentById(id)?.displayName ?? id
}

export function installedAgents(): CollabAgent[] {
  return MOCK_AGENTS.filter((agent) => agent.installed)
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
  if (lens === 'agents') return buildAgentsLens(threads)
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
