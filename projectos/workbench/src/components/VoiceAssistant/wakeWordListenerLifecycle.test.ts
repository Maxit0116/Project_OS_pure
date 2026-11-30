import { describe, expect, it } from 'vitest'

import { shouldPreferWhisperWakeSpotter } from './wakeSpotterLanguage'

/**
 * Lifecycle decisions the React hook encodes. Kept as pure assertions so we
 * can prove desktop Electron does not depend on Web Speech for wake spotting
 * without mounting the hook in jsdom.
 */
describe('wake word listener lifecycle decisions', () => {
  it('desktop + Whisper available never requires Web Speech to spot', () => {
    const prefer = shouldPreferWhisperWakeSpotter({
      isDesktopApp: true,
      isLocalWhisperAvailable: true,
      isSpeechRecognitionSupported: false,
    })
    expect(prefer).toBe(true)
  })

  it('documents that dual getUserMedia (anchor + SpeechRecognition) is avoided on desktop', () => {
    // The Whisper spotter holds one MediaStream for both the steady mic
    // indicator and chunk recording. Preferring Whisper on desktop is what
    // removes the PR-22 dual-acquisition path that could starve recognition.
    expect(
      shouldPreferWhisperWakeSpotter({
        isDesktopApp: true,
        isLocalWhisperAvailable: true,
        isSpeechRecognitionSupported: true,
      }),
    ).toBe(true)
  })
})
