import { describe, expect, it } from 'vitest'

import {
  eventMatchesShortcut,
  formatShortcutLabel,
  parseShortcut,
} from './parseShortcut'

describe('parseShortcut', () => {
  it('parses Control+Shift+Space', () => {
    expect(parseShortcut('Control+Shift+Space')).toEqual({
      key: ' ',
      ctrl: true,
      meta: false,
      alt: false,
      shift: true,
    })
  })

  it('matches a keyboard event for the default accelerator', () => {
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
        'Control+Shift+Space',
      ),
    ).toBe(true)
  })

  it('does not match when a required modifier is missing', () => {
    expect(
      eventMatchesShortcut(
        {
          key: ' ',
          code: 'Space',
          ctrlKey: false,
          metaKey: false,
          altKey: false,
          shiftKey: true,
        },
        'Control+Shift+Space',
      ),
    ).toBe(false)
  })

  it('formats a mac-friendly label', () => {
    expect(formatShortcutLabel('Control+Shift+Space', true)).toContain('Space')
  })
})
