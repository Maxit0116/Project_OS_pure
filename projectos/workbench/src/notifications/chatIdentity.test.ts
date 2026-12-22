import { beforeEach, describe, expect, it } from 'vitest'
import {
  githubAvatarUrl,
  hueForId,
  initialsFor,
  resolveChatIdentity,
} from './chatIdentity'
import { SELF_PERSON_ID } from './collaborationDirectory'
import { installTestCollaborationDirectory } from './testDirectoryFixture'

describe('chatIdentity', () => {
  beforeEach(() => {
    installTestCollaborationDirectory()
  })

  it('derives a stable hue per id', () => {
    expect(hueForId('person_alice')).toBe(hueForId('person_alice'))
    expect(hueForId('person_alice')).toBeGreaterThanOrEqual(0)
    expect(hueForId('person_alice')).toBeLessThan(360)
    expect(hueForId('person_alice')).not.toBe(hueForId('person_bob'))
  })

  it('resolves humans with a github login and role tag', () => {
    const alice = resolveChatIdentity('person_alice')
    expect(alice.kind).toBe('human')
    expect(alice.githubLogin).toBe('alice')
    expect(alice.roleTag).toBe('frontend')
  })

  it('never exposes a github login for self, agents, or system', () => {
    expect(resolveChatIdentity(SELF_PERSON_ID).githubLogin).toBeUndefined()
    expect(resolveChatIdentity(SELF_PERSON_ID).kind).toBe('self')
    const specialist = resolveChatIdentity('agent_fe_specialist')
    expect(specialist.kind).toBe('agent')
    expect(specialist.githubLogin).toBeUndefined()
    expect(specialist.agentRoleLabel).toBe('Frontend')
    expect(resolveChatIdentity('person_agent').kind).toBe('agent')
    expect(resolveChatIdentity('system').kind).toBe('system')
  })

  it('falls back for unknown ids', () => {
    const unknown = resolveChatIdentity('ghost')
    expect(unknown.displayName).toBe('ghost')
    expect(unknown.githubLogin).toBeUndefined()
  })

  it('builds avatar urls and initials', () => {
    expect(githubAvatarUrl('octo cat', 56)).toBe('https://github.com/octo%20cat.png?size=56')
    expect(initialsFor('Frontend Specialist')).toBe('FS')
    expect(initialsFor('Bob')).toBe('BO')
    expect(initialsFor('  ')).toBe('?')
  })
})
