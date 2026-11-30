import { describe, expect, it } from 'vitest'

import {
  validateVoiceInvokeDraft,
  voiceInvokeDraftDirty,
} from './voiceInvokeDraft'

describe('validateVoiceInvokeDraft', () => {
  it('accepts the product defaults and locks wake word to Hey Pure', () => {
    const result = validateVoiceInvokeDraft({
      wakeWord: 'Anything Else',
      shortcut: 'Control+Shift+Space',
    })
    expect(result.ok).toBe(true)
    expect(result.errors).toEqual([])
    expect(result.value.wakeWord).toBe('Hey Pure')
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
  it('is dirty only when the shortcut draft differs', () => {
    expect(
      voiceInvokeDraftDirty(
        { wakeWord: 'Hey Pure', shortcut: 'Control+Shift+Space' },
        { wakeWord: 'Hey Pure', shortcut: 'Control+Shift+Space' },
      ),
    ).toBe(false)
    expect(
      voiceInvokeDraftDirty(
        { wakeWord: 'Hey Pure', shortcut: 'Meta+Shift+V' },
        { wakeWord: 'Hey Pure', shortcut: 'Control+Shift+Space' },
      ),
    ).toBe(true)
  })

  it('ignores wake-word draft differences because the phrase is fixed', () => {
    expect(
      voiceInvokeDraftDirty(
        { wakeWord: 'Okay Pure', shortcut: 'Control+Shift+Space' },
        { wakeWord: 'Hey Pure', shortcut: 'Control+Shift+Space' },
      ),
    ).toBe(false)
  })
})
