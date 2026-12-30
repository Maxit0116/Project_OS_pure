import { beforeEach, describe, expect, it } from 'vitest'
import {
  buildChatDirectory,
  dmThreadId,
  agentDmThreadId,
  hydrateCollaborationDirectory,
  listPeople,
  MOCK_PEOPLE,
  resetCollaborationDirectory,
} from './collaborationDirectory'
import type { ChatThread } from './collaborationChatTypes'

describe('buildChatDirectory', () => {
  beforeEach(() => {
    resetCollaborationDirectory()
    hydrateCollaborationDirectory({
      people: [
        {
          id: 'person_me',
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
          id: 'person_dave',
          displayName: 'Dave',
          roleTags: ['frontend'],
          departmentId: 'dept_platform',
          managerId: 'person_me',
          githubLogin: 'dave',
        },
      ],
      departments: [{ id: 'dept_platform', name: 'Platform' }],
      repos: [{ key: 'acme/app-web', current: true }],
      channels: [
        {
          id: 'ch_web_general',
          title: 'general',
          kind: 'general',
          repoKey: 'acme/app-web',
          memberIds: ['person_me', 'person_alice', 'person_bob'],
        },
        {
          id: 'ch_web_agent',
          title: 'agent-logic',
          kind: 'role',
          roleTag: 'agent',
          repoKey: 'acme/app-web',
          memberIds: ['person_me'],
        },
      ],
      agents: [
        {
          id: 'agent_fe_specialist',
          displayName: 'Frontend Specialist',
          roleLabel: 'Frontend',
          departmentId: 'software_development',
          departmentLabel: 'Software Development',
          responsibilities: '',
          boundaries: '',
          capabilities: '',
          taskTypes: '',
          installed: true,
        },
        {
          id: 'agent_be_specialist',
          displayName: 'Backend Specialist',
          roleLabel: 'Backend',
          departmentId: 'software_development',
          departmentLabel: 'Software Development',
          responsibilities: '',
          boundaries: '',
          capabilities: '',
          taskTypes: '',
          installed: true,
        },
      ],
    })
  })

  it('does not ship hardcoded MOCK_PEOPLE', () => {
    expect(MOCK_PEOPLE).toEqual([])
    expect(listPeople().some((person) => person.displayName === 'Bob')).toBe(true)
  })

  it('nests collaborators under the current repo', () => {
    const threads: ChatThread[] = [
      {
        id: dmThreadId('person_bob'),
        kind: 'dm',
        title: 'Bob',
        personId: 'person_bob',
        memberIds: ['person_me', 'person_bob'],
        unread: 2,
        updatedAt: 10,
      },
    ]
    const nodes = buildChatDirectory('repo', threads)
    const labels = nodes.map((node) => node.label)
    expect(labels[0]).toBe('Repos')
    expect(labels).toContain('acme/app-web')
    expect(labels).toContain('Bob')
    expect(nodes.find((node) => node.personId === 'person_bob')?.unread).toBe(2)
  })

  it('shows manager, peers, and direct reports in the org lens', () => {
    const nodes = buildChatDirectory('org', [])
    expect(nodes.map((node) => node.label)).toEqual(
      expect.arrayContaining(['Platform', 'Carol', 'Alice', 'Dave']),
    )
    expect(nodes.some((node) => node.labelKey === 'lensSection.reports')).toBe(true)
    expect(nodes.some((node) => node.personId === 'person_dave')).toBe(true)
  })

  it('groups role channels separately from people', () => {
    const nodes = buildChatDirectory('role', [])
    expect(nodes.some((node) => node.label === '#agent-logic')).toBe(true)
  })

  it('lists installed specialist agents under the agents lens', () => {
    const nodes = buildChatDirectory('agents', [])
    expect(nodes.some((node) => node.agentId === 'agent_fe_specialist')).toBe(true)
    expect(nodes.some((node) => node.threadId === agentDmThreadId('agent_be_specialist'))).toBe(
      true,
    )
    expect(nodes.some((node) => node.labelKey === 'lensSection.squads')).toBe(true)
  })
})
