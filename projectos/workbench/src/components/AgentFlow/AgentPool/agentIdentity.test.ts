import { describe, expect, it } from 'vitest'
import {
  avatarMark,
  composeAgentIdentity,
  generalAgentIdentity,
  hashHue,
  resolveLaneAgent,
  workforceAgentIdentity,
} from './agentIdentity'

describe('agentIdentity', () => {
  it('keeps a stable general identity independent of the model name', () => {
    const general = generalAgentIdentity('General Agent')
    expect(general.kind).toBe('general')
    expect(general.mark).toBe('GA')
    expect(general.seed).toBe('general-agent')
    expect(hashHue(general.seed)).toBe(hashHue('general-agent'))
  })

  it('gives workforce agents distinct marks and seeds', () => {
    const polish = workforceAgentIdentity(
      { definitionId: 'sample_agent_ui', displayName: 'UI Polish', roleLabel: 'Frontend' },
      'General Agent',
    )
    const auth = workforceAgentIdentity(
      { definitionId: 'sample_agent_auth', displayName: 'Auth Guard', roleLabel: 'Auth' },
      'General Agent',
    )
    expect(polish.kind).toBe('workforce')
    expect(polish.mark).toBe('UP')
    expect(auth.mark).toBe('AG')
    expect(polish.seed).not.toBe(auth.seed)
    expect(hashHue(polish.seed)).not.toBe(hashHue(auth.seed))
  })

  it('uses compose slot identity unless a workforce definition is bound', () => {
    const slot = composeAgentIdentity('sample_slot_explorer', 'Explorer')
    expect(slot.kind).toBe('compose')
    expect(slot.mark).toBe('E')
    const bound = resolveLaneAgent({
      kind: 'compose',
      slotId: 'sample_slot_explorer',
      slotName: 'Explorer',
      agent: { definitionId: 'sample_agent_ui', displayName: 'UI Polish' },
      generalName: 'General Agent',
    })
    expect(bound.kind).toBe('workforce')
    expect(bound.mark).toBe('UP')
  })

  it('falls back to the general agent when no definition is bound', () => {
    expect(
      resolveLaneAgent({
        agent: { definitionId: null, displayName: 'UI Polish' },
        generalName: 'General Agent',
      }).kind,
    ).toBe('general')
    expect(avatarMark('登录顾问')).toBe('登')
  })
})
