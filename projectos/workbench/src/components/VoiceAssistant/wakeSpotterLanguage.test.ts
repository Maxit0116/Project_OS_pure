import { describe, expect, it } from 'vitest'

import {
  shouldPreferWhisperWakeSpotter,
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

describe('shouldPreferWhisperWakeSpotter', () => {
  it('prefers Whisper on desktop when local Whisper is available', () => {
    expect(
      shouldPreferWhisperWakeSpotter({
        isDesktopApp: true,
        isLocalWhisperAvailable: true,
        isSpeechRecognitionSupported: true,
      }),
    ).toBe(true)
  })

  it('falls back to Web Speech in the browser when Whisper is unavailable', () => {
    expect(
      shouldPreferWhisperWakeSpotter({
        isDesktopApp: false,
        isLocalWhisperAvailable: false,
        isSpeechRecognitionSupported: true,
      }),
    ).toBe(false)
  })

  it('uses Whisper when Web Speech is missing', () => {
    expect(
      shouldPreferWhisperWakeSpotter({
        isDesktopApp: false,
        isLocalWhisperAvailable: true,
        isSpeechRecognitionSupported: false,
      }),
    ).toBe(true)
  })
})
