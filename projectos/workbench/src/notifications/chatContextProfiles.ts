import {
  channelSubjectKey,
  personSubjectKey,
  type ChatContextProfile,
  type ChatContextSection,
  type ChatContextSubjectKey,
} from './collaborationChatTypes'
import {
  MOCK_DEPARTMENTS,
  MOCK_PEOPLE,
  agentById,
  displayNameForParticipant,
  personById,
} from './collaborationDirectory'

function section(
  partial: Omit<ChatContextSection, 'order'> & { order?: number },
  order: number,
): ChatContextSection {
  return {
    ...partial,
    order: partial.order ?? order,
    builtin: partial.builtin ?? true,
  }
}

function personSeed(personId: string): ChatContextProfile | null {
  const person = personById(personId)
  if (!person) return null
  const dept = MOCK_DEPARTMENTS.find((item) => item.id === person.departmentId)
  const manager = person.managerId ? personById(person.managerId) : undefined
  const reports = MOCK_PEOPLE.filter((item) => item.managerId === person.id && !item.isSelf)

  const seeds: Record<string, { summary: string; org: string; tasks: string; lines: string }> = {
    person_carol: {
      summary:
        'Engineering manager for Platform. Owns delivery cadence, staffing, and cross-team unblocks.',
      org: dept
        ? `Manager · ${dept.name}${reports.length ? `\nDirect reports: ${reports.map((r) => r.displayName).join(', ')}` : ''}`
        : 'Manager',
      tasks:
        'acme/app-web — review FE/BE handoffs, unblock login session cookie decision.\nacme/api-core — staffing for auth contract work.',
      lines: 'Platform runtime · Developer experience · Team capacity',
    },
    person_alice: {
      summary: 'Frontend engineer focused on workbench surfaces and notification UX.',
      org: [
        dept ? `${dept.name} · Frontend` : 'Frontend',
        manager ? `Reports to ${manager.displayName}` : null,
      ]
        .filter(Boolean)
        .join('\n'),
      tasks:
        'acme/app-web — Reminder Graph notification mailbox / chat shell.\nacme/app-web — Login handoff UI polish.',
      lines: 'Workbench UI · Notification Center · Design-system tokens',
    },
    person_bob: {
      summary: 'Backend engineer owning session/API contracts for auth and graph sync.',
      org: [
        dept ? `${dept.name} · Backend` : 'Backend',
        manager ? `Reports to ${manager.displayName}` : null,
      ]
        .filter(Boolean)
        .join('\n'),
      tasks:
        'acme/api-core — /session cookie + token shape.\nacme/app-web — wire reminder sync endpoints.',
      lines: 'Auth & session · Graph sync APIs · Reliability',
    },
    person_agent: {
      summary: 'Loop Agent persona for implement/verify loops inside Project OS.',
      org: dept ? `${dept.name} · Agent collaborator` : 'Agent collaborator',
      tasks:
        'acme/app-web — agent_ask / agent_diff notification payloads.\nLoop Graph — execute assigned work-group nodes.',
      lines: 'Agent orchestration · Diff review · Decision prompts',
    },
    person_dave: {
      summary: 'Frontend IC reporting to you; owns secondary workbench panels.',
      org: [
        dept ? `${dept.name} · Frontend` : 'Frontend',
        'Reports to You',
      ].join('\n'),
      tasks: 'acme/app-web — settings / team roster polish.\nacme/app-web — empty states for chat directory.',
      lines: 'Settings UX · Onboarding · Empty states',
    },
    person_me: {
      summary: 'You — frontend lead on the current workspace.',
      org: [
        dept ? `${dept.name} · Frontend` : 'Frontend',
        manager ? `Reports to ${manager.displayName}` : null,
        reports.length ? `Direct reports: ${reports.map((r) => r.displayName).join(', ')}` : null,
      ]
        .filter(Boolean)
        .join('\n'),
      tasks: 'acme/app-web — Notification Center dual-mode (mailbox + chat).\nacme/app-web — Reminder Graph collaboration flows.',
      lines: 'Notification Center · Reminder Graph · Collaboration chat',
    },
  }

  const seed = seeds[personId] ?? {
    summary: `${person.displayName} collaborator profile.`,
    org: [
      dept?.name,
      person.roleTags.join(', '),
      manager ? `Reports to ${manager.displayName}` : null,
    ]
      .filter(Boolean)
      .join('\n'),
    tasks: 'No seeded repo tasks yet — add what they own in this workspace.',
    lines: 'Add the business lines this person covers.',
  }

  return {
    subjectKey: personSubjectKey(personId),
    sections: [
      section({ id: 'summary', kind: 'summary', title: 'Summary', body: seed.summary }, 0),
      section({ id: 'org_role', kind: 'org_role', title: 'Org & role', body: seed.org }, 1),
      section(
        { id: 'repo_tasks', kind: 'repo_tasks', title: 'Repo tasks', body: seed.tasks },
        2,
      ),
      section(
        {
          id: 'business_lines',
          kind: 'business_lines',
          title: 'Business lines',
          body: seed.lines,
        },
        3,
      ),
    ],
  }
}

function channelSeed(channelId: string): ChatContextProfile | null {
  const catalog: Record<string, { summary: string; org: string; tasks: string; lines: string }> = {
    ch_web_general: {
      summary: 'Default channel for acme/app-web collaborators.',
      org: 'Repo-wide · all roles',
      tasks: 'Cross-cutting handoffs, release notes, blockers.',
      lines: 'Product delivery for app-web',
    },
    ch_web_fe: {
      summary: 'Frontend working channel for workbench UI.',
      org: 'Role channel · Frontend',
      tasks: 'Mailbox / chat UI, Reminder Graph chrome, token hygiene.',
      lines: 'Workbench surfaces',
    },
    ch_web_be: {
      summary: 'Backend channel for API contracts touching the workbench.',
      org: 'Role channel · Backend',
      tasks: 'Session API, sync endpoints, auth edge cases.',
      lines: 'API contracts',
    },
    ch_web_agent: {
      summary: 'Agent-logic coordination for loop runs on this repo.',
      org: 'Role channel · Agent',
      tasks: 'Ask/diff notification wiring, work-group dispatch.',
      lines: 'Agent loops',
    },
    ch_api_general: {
      summary: 'General channel for acme/api-core.',
      org: 'Repo-wide',
      tasks: 'Auth service ownership and API reviews.',
      lines: 'Core APIs',
    },
    ch_dept_platform: {
      summary: 'Platform department room.',
      org: 'Department · Platform',
      tasks: 'Staffing, prioritization, cross-repo dependencies.',
      lines: 'Platform org',
    },
  }
  const seed = catalog[channelId]
  if (!seed) return null
  return {
    subjectKey: channelSubjectKey(channelId),
    sections: [
      section({ id: 'summary', kind: 'summary', title: 'Summary', body: seed.summary }, 0),
      section({ id: 'org_role', kind: 'org_role', title: 'Scope', body: seed.org }, 1),
      section(
        { id: 'repo_tasks', kind: 'repo_tasks', title: 'Active topics', body: seed.tasks },
        2,
      ),
      section(
        {
          id: 'business_lines',
          kind: 'business_lines',
          title: 'Business lines',
          body: seed.lines,
        },
        3,
      ),
    ],
  }
}

function agentSeed(agentId: string): ChatContextProfile | null {
  const agent = agentById(agentId)
  if (!agent) return null
  return {
    subjectKey: `agent:${agentId}`,
    sections: [
      section(
        {
          id: 'summary',
          kind: 'summary',
          title: 'Summary',
          body: `${agent.displayName} · installed workforce Instance.\n${agent.responsibilities}`,
        },
        0,
      ),
      section(
        {
          id: 'org_role',
          kind: 'org_role',
          title: 'Role & department',
          body: `${agent.roleLabel} · ${agent.departmentLabel}\nBoundaries: ${agent.boundaries}`,
        },
        1,
      ),
      section(
        {
          id: 'repo_tasks',
          kind: 'repo_tasks',
          title: 'Task types',
          body: agent.taskTypes,
        },
        2,
      ),
      section(
        {
          id: 'business_lines',
          kind: 'business_lines',
          title: 'Capabilities',
          body: agent.capabilities,
        },
        3,
      ),
    ],
  }
}

function squadSeed(
  subjectKey: ChatContextSubjectKey,
  memberIds: string[] = [],
  goal?: string,
): ChatContextProfile {
  const roster =
    memberIds.length > 0
      ? memberIds.map((id) => displayNameForParticipant(id)).join('\n')
      : 'Add humans and specialist agents to this squad.'
  return {
    subjectKey,
    sections: [
      section(
        {
          id: 'summary',
          kind: 'summary',
          title: 'Squad goal',
          body: goal?.trim() || 'Describe what this project development squad should deliver.',
        },
        0,
      ),
      section(
        {
          id: 'org_role',
          kind: 'org_role',
          title: 'Members',
          body: roster,
        },
        1,
      ),
      section(
        {
          id: 'repo_tasks',
          kind: 'repo_tasks',
          title: 'Active tasks',
          body: 'Tasks assigned in this chat appear here as the squad executes.',
        },
        2,
      ),
    ],
  }
}

export function seedChatContextProfile(
  subjectKey: ChatContextSubjectKey,
): ChatContextProfile | null {
  if (subjectKey.startsWith('person:')) {
    return personSeed(subjectKey.slice('person:'.length))
  }
  if (subjectKey.startsWith('channel:')) {
    return channelSeed(subjectKey.slice('channel:'.length))
  }
  if (subjectKey.startsWith('agent:')) {
    return agentSeed(subjectKey.slice('agent:'.length))
  }
  if (subjectKey.startsWith('squad:')) {
    return squadSeed(subjectKey)
  }
  if (subjectKey.startsWith('work:')) {
    return {
      subjectKey,
      sections: [
        section(
          {
            id: 'summary',
            kind: 'summary',
            title: 'Summary',
            body: 'Work thread opened from a mailbox notification. Capture owners and next steps here.',
          },
          0,
        ),
        section(
          {
            id: 'repo_tasks',
            kind: 'repo_tasks',
            title: 'Repo tasks',
            body: 'Link the concrete tasks this discussion should unblock.',
          },
          1,
        ),
      ],
    }
  }
  return null
}

export { squadSeed }

/** Merge persisted overrides onto seeded builtins; keep custom sections. */
export function resolveChatContextProfile(
  subjectKey: ChatContextSubjectKey,
  stored: ChatContextProfile | undefined,
): ChatContextProfile {
  const seed = seedChatContextProfile(subjectKey)
  if (!seed && !stored) {
    return {
      subjectKey,
      sections: [
        section(
          {
            id: 'summary',
            kind: 'summary',
            title: 'Summary',
            body: 'Add a short description for this conversation.',
          },
          0,
        ),
      ],
    }
  }
  if (!stored) return seed ?? { subjectKey, sections: [] }
  if (!seed) return stored

  const byId = new Map(stored.sections.map((item) => [item.id, item]))
  const mergedBuiltins = seed.sections.map((seedSection) => {
    const override = byId.get(seedSection.id)
    if (!override) return seedSection
    return {
      ...seedSection,
      title: override.title || seedSection.title,
      body: override.body,
      order: override.order ?? seedSection.order,
    }
  })
  const customs = stored.sections
    .filter((item) => item.kind === 'custom' || !item.builtin)
    .filter((item) => !seed.sections.some((seedSection) => seedSection.id === item.id))
    .sort((a, b) => a.order - b.order)

  return {
    subjectKey,
    sections: [...mergedBuiltins, ...customs].sort((a, b) => a.order - b.order),
  }
}
