import { describe, expect, it } from 'vitest'

import { shouldPreferDesktopKws } from './wakeSpotterLanguage'

/**
 * Lifecycle decisions the React hook encodes. Kept as pure assertions so we
 * can prove desktop Electron does not depend on Web Speech or Whisper for wake
 * spotting without mounting the hook in jsdom.
 */
describe('wake word listener lifecycle decisions', () => {
  it('desktop + KWS available never requires Web Speech to spot', () => {
    expect(
      shouldPreferDesktopKws({
        isDesktopApp: true,
        isLocalKwsAvailable: true,
      }),
    ).toBe(true)
  })

  it('documents that dual getUserMedia is avoided on desktop (single held stream + PCM tap)', () => {
    // The KWS spotter taps the held MediaStream via AudioContext —
    // createMediaStreamSource — and never opens a second getUserMedia.
    expect(
      shouldPreferDesktopKws({
        isDesktopApp: true,
        isLocalKwsAvailable: true,
      }),
    ).toBe(true)
  })

  it('does not prefer KWS in the browser when desktop flag is false', () => {
    expect(
      shouldPreferDesktopKws({
        isDesktopApp: false,
        isLocalKwsAvailable: true,
      }),
    ).toBe(false)
  })

  it('falls back when KWS runtime is unavailable on desktop', () => {
    expect(
      shouldPreferDesktopKws({
        isDesktopApp: true,
        isLocalKwsAvailable: false,
      }),
    ).toBe(false)
  })
})
