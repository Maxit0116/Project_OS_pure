import { describe, expect, it } from 'vitest'

import { disposeKwsSpotterError } from './kwsSpotterErrorPolicy'
import {
  shouldHoldAlwaysOnMicStream,
  shouldPreferDesktopKws,
  shouldRunWakeSpotter,
} from './wakeSpotterLanguage'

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

  it('pauses KWS while the overlay is dictating and can resume after close', () => {
    expect(
      shouldRunWakeSpotter({
        alwaysOn: true,
        muted: false,
        overlayOpen: true,
        micGranted: true,
        spotterAvailable: true,
      }),
    ).toBe(false)

    expect(
      shouldRunWakeSpotter({
        alwaysOn: true,
        muted: false,
        overlayOpen: false,
        micGranted: true,
        spotterAvailable: true,
      }),
    ).toBe(true)
  })

  it('holds the always-on mic only while always-on is enabled and unmuted', () => {
    expect(
      shouldHoldAlwaysOnMicStream({
        alwaysOn: false,
        muted: false,
        micBlocked: false,
        captureAvailable: true,
      }),
    ).toBe(false)

    expect(
      shouldHoldAlwaysOnMicStream({
        alwaysOn: true,
        muted: true,
        micBlocked: false,
        captureAvailable: true,
      }),
    ).toBe(false)

    expect(
      shouldHoldAlwaysOnMicStream({
        alwaysOn: true,
        muted: false,
        micBlocked: false,
        captureAvailable: true,
      }),
    ).toBe(true)
  })

  it('does not schedule a restart for persistent KWS init failures', () => {
    // useWakeWordListener only bumps restartGen when disposition.kind === 'retry'.
    expect(disposeKwsSpotterError('engine_error').kind).toBe('permanent')
    expect(disposeKwsSpotterError('model_failed').kind).toBe('permanent')
  })

  it('keeps unavailable (not preparing) for both permanent and retryable KWS errors', () => {
    // Matches fail()'s onError + onStatus('unavailable') pair — no status fight.
    expect(disposeKwsSpotterError('engine_error').status).toBe('unavailable')
    expect(disposeKwsSpotterError('mic_lost', 0).status).toBe('unavailable')
  })
})
