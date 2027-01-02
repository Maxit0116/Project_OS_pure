import { beforeEach, describe, expect, it } from 'vitest'
import { resolveChatContextProfile, seedChatContextProfile } from './chatContextProfiles'
import { personSubjectKey } from './collaborationChatTypes'
import { installTestCollaborationDirectory } from './testDirectoryFixture'

describe('chatContextProfiles', () => {
  beforeEach(() => {
    installTestCollaborationDirectory()
  })

  it('seeds person profiles with summary, org, tasks, and business lines', () => {
    const profile = seedChatContextProfile(personSubjectKey('person_bob'))
    expect(profile?.sections.map((section) => section.kind)).toEqual([
      'summary',
      'org_role',
      'repo_tasks',
      'business_lines',
    ])
    expect(profile?.sections.find((section) => section.kind === 'repo_tasks')?.body).toContain(
      'acme/api-core',
    )
  })

  it('seeds installed agent profiles with role and capabilities', () => {
    const profile = seedChatContextProfile('agent:agent_qa_specialist')
    expect(profile?.sections.map((section) => section.kind)).toEqual([
      'summary',
      'org_role',
      'repo_tasks',
      'business_lines',
    ])
    expect(profile?.sections[0]?.body).toContain('QA Specialist')
  })

  it('keeps custom sections when merging stored overrides', () => {
    const subjectKey = personSubjectKey('person_bob')
    const merged = resolveChatContextProfile(subjectKey, {
      subjectKey,
      sections: [
        {
          id: 'summary',
          kind: 'summary',
          title: 'Summary',
          body: 'Custom summary override',
          builtin: true,
          order: 0,
        },
        {
          id: 'sec_custom',
          kind: 'custom',
          title: 'On-call',
          body: 'Weekends',
          builtin: false,
          order: 10,
        },
      ],
    })
    expect(merged.sections.find((section) => section.id === 'summary')?.body).toBe(
      'Custom summary override',
    )
    expect(merged.sections.some((section) => section.id === 'sec_custom')).toBe(true)
    expect(merged.sections.some((section) => section.kind === 'repo_tasks')).toBe(true)
  })
})
