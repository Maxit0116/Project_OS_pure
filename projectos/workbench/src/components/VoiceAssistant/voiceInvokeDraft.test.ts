import { describe, expect, it } from 'vitest'

import {
  validateVoiceInvokeDraft,
  voiceInvokeDraftDirty,
} from './voiceInvokeDraft'

describe('validateVoiceInvokeDraft', () => {
  it('accepts the product defaults', () => {
    const result = validateVoiceInvokeDraft({
      wakeWord: 'Hey Pure',
      shortcut: 'Control+Shift+Space',
    })
    expect(result.ok).toBe(true)
    expect(result.errors).toEqual([])
    expect(result.value.wakeWord).toBe('Hey Pure')
  })

  it('rejects empty wake word without silently saving a default', () => {
    const result = validateVoiceInvokeDraft({
      wakeWord: '   ',
      shortcut: 'Control+Shift+Space',
    })
    expect(result.ok).toBe(false)
    expect(result.errors).toContain('wake_empty')
  })

  it('rejects unusable shortcuts', () => {
    const result = validateVoiceInvokeDraft({
      wakeWord: 'Hey Pure',
      shortcut: 'NotAReal+++Shortcut',
    })
    expect(result.ok).toBe(false)
    expect(result.errors).toContain('shortcut_invalid')
  })

  it('rejects empty shortcut', () => {
    const result = validateVoiceInvokeDraft({
      wakeWord: 'Hey Pure',
      shortcut: '',
    })
    expect(result.ok).toBe(false)
    expect(result.errors).toContain('shortcut_empty')
  })
})

describe('voiceInvokeDraftDirty', () => {
  it('is dirty only when drafts differ from saved values', () => {
    expect(
      voiceInvokeDraftDirty(
        { wakeWord: 'Hey Pure', shortcut: 'Control+Shift+Space' },
        { wakeWord: 'Hey Pure', shortcut: 'Control+Shift+Space' },
      ),
    ).toBe(false)
    expect(
      voiceInvokeDraftDirty(
        { wakeWord: 'Okay Pure', shortcut: 'Control+Shift+Space' },
        { wakeWord: 'Hey Pure', shortcut: 'Control+Shift+Space' },
      ),
    ).toBe(true)
  })

  it('does not treat mid-edit whitespace-only wake changes as matching saved', () => {
    expect(
      voiceInvokeDraftDirty(
        { wakeWord: 'Hey  Pure', shortcut: 'Control+Shift+Space' },
        { wakeWord: 'Hey Pure', shortcut: 'Control+Shift+Space' },
      ),
    ).toBe(false)
  })
})
