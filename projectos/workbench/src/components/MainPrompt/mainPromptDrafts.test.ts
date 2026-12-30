import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  loadMainPromptDraft,
  saveMainPromptDraft,
} from './mainPromptDrafts'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('mainPromptDrafts', () => {
  it('keeps drafts isolated by project, surface, and selected object', () => {
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value)
      },
    })

    saveMainPromptDraft(
      { projectId: 'p1', surfaceId: 'diagram', primaryRefId: 'd1' },
      'draw login',
    )
    saveMainPromptDraft(
      { projectId: 'p1', surfaceId: 'chat', primaryRefId: 's1' },
      'explain this',
    )

    expect(
      loadMainPromptDraft({ projectId: 'p1', surfaceId: 'diagram', primaryRefId: 'd1' }),
    ).toBe('draw login')
    expect(
      loadMainPromptDraft({ projectId: 'p1', surfaceId: 'chat', primaryRefId: 's1' }),
    ).toBe('explain this')
    expect(
      loadMainPromptDraft({ projectId: 'p1', surfaceId: 'diagram', primaryRefId: 'd2' }),
    ).toBe('')
  })
})
