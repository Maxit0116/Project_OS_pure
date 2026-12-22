import { beforeEach, describe, expect, it } from 'vitest'
import {
  applyMention,
  extractMentionedIds,
  filterMentionCandidates,
  findMentionQuery,
  mentionCandidates,
  mentionsSelf,
  slugForName,
} from './chatMentions'
import { installTestCollaborationDirectory } from './testDirectoryFixture'

describe('chatMentions', () => {
  beforeEach(() => {
    installTestCollaborationDirectory()
  })

  it('slugs agent names', () => {
    expect(slugForName('Frontend Specialist')).toBe('frontend-specialist')
  })

  it('offers thread members plus installed agents, never self', () => {
    const list = mentionCandidates(['person_me', 'person_alice'])
    const handles = list.map((candidate) => candidate.handle)
    expect(handles).toContain('alice')
    expect(handles).toContain('frontend-specialist')
    expect(handles).not.toContain('you')
    expect(handles).not.toContain('bob')
  })

  it('extracts mentioned participant ids', () => {
    expect(extractMentionedIds('ping @alice and @frontend-specialist, not @nobody')).toEqual([
      'person_alice',
      'agent_fe_specialist',
    ])
    expect(extractMentionedIds('mail me@alice.dev')).toEqual([])
  })

  it('detects self mentions', () => {
    expect(mentionsSelf('hey @you look')).toBe(true)
    expect(mentionsSelf('hey @alice')).toBe(false)
  })

  it('finds the mention token at the caret and applies a completion', () => {
    const text = 'hi @al'
    const query = findMentionQuery(text, text.length)
    expect(query).toEqual({ start: 3, query: 'al' })
    expect(findMentionQuery('no mention here', 5)).toBeNull()
    expect(findMentionQuery('mail a@b', 8)).toBeNull()
    const applied = applyMention(text, query!, text.length, 'alice')
    expect(applied).toEqual({ text: 'hi @alice ', caret: 10 })
  })

  it('ranks handle-prefix matches first', () => {
    const list = mentionCandidates(['person_alice', 'person_bob'])
    const filtered = filterMentionCandidates(list, 'b')
    expect(filtered[0]?.handle).toBe('bob')
  })
})
