import { describe, expect, it } from 'vitest'
import { buildChatDirectory, dmThreadId, agentDmThreadId } from './collaborationDirectory'
import type { ChatThread } from './collaborationChatTypes'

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

describe('buildChatDirectory', () => {
  it('nests collaborators under the current repo', () => {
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
    expect(nodes.some((node) => node.personId === 'person_agent')).toBe(true)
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
