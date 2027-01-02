import { describe, expect, it } from 'vitest'

import { eventMatchesShortcut } from './parseShortcut'
import { DEFAULT_VOICE_SHORTCUT } from '../../preferences/voiceAssistant'

describe('shortcut invoke', () => {
  it('matches the product default shortcut for invoke', () => {
    expect(
      eventMatchesShortcut(
        {
          key: ' ',
          code: 'Space',
          ctrlKey: true,
          metaKey: false,
          altKey: false,
          shiftKey: true,
        },
        DEFAULT_VOICE_SHORTCUT,
      ),
    ).toBe(true)
  })

  it('supports a customized Meta+Shift+V shortcut', () => {
    expect(
      eventMatchesShortcut(
        {
          key: 'v',
          code: 'KeyV',
          ctrlKey: false,
          metaKey: true,
          altKey: false,
          shiftKey: true,
        },
        'Meta+Shift+V',
      ),
    ).toBe(true)
  })
})
