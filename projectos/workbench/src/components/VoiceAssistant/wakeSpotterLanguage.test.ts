import { describe, expect, it } from 'vitest'

import {
  shouldHoldAlwaysOnMicStream,
  shouldPreferDesktopKws,
  wakeSpotterLanguage,
} from './wakeSpotterLanguage'

describe('wakeSpotterLanguage', () => {
  it('forces en-US for Latin wake words even under zh UI locale', () => {
    expect(wakeSpotterLanguage('zh', 'Hey Pure')).toBe('en-US')
    expect(wakeSpotterLanguage('zh', 'Okay Pure')).toBe('en-US')
  })

  it('keeps zh for Chinese wake words', () => {
    expect(wakeSpotterLanguage('zh', '嘿纯')).toBe('zh-CN')
  })
})

describe('shouldPreferDesktopKws', () => {
  it('prefers KWS on desktop when the local runtime is available', () => {
    expect(
      shouldPreferDesktopKws({
        isDesktopApp: true,
        isLocalKwsAvailable: true,
      }),
    ).toBe(true)
  })

  it('does not prefer KWS in the browser (Web Speech fallback remains)', () => {
    expect(
      shouldPreferDesktopKws({
        isDesktopApp: false,
        isLocalKwsAvailable: true,
      }),
    ).toBe(false)
  })

  it('does not prefer KWS when the runtime is missing', () => {
    expect(
      shouldPreferDesktopKws({
        isDesktopApp: true,
        isLocalKwsAvailable: false,
      }),
    ).toBe(false)
  })
})

describe('shouldHoldAlwaysOnMicStream', () => {
  it('does not hold the microphone for the default shortcut-only path', () => {
    expect(
      shouldHoldAlwaysOnMicStream({
        alwaysOn: false,
        muted: false,
        micBlocked: false,
        captureAvailable: true,
      }),
    ).toBe(false)
  })
})
