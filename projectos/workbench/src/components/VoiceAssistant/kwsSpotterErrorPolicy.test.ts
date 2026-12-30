import { describe, expect, it } from 'vitest'

import {
  disposeKwsSpotterError,
  kwsSpotterRetryDelayMs,
} from './kwsSpotterErrorPolicy'

describe('kwsSpotterErrorPolicy', () => {
  it('treats model_failed and engine_error as permanent unavailable (no 1s init loop)', () => {
    expect(disposeKwsSpotterError('model_failed')).toEqual({
      kind: 'permanent',
      status: 'unavailable',
    })
    expect(disposeKwsSpotterError('engine_error', 0)).toEqual({
      kind: 'permanent',
      status: 'unavailable',
    })
    expect(disposeKwsSpotterError('engine_error', 99)).toEqual({
      kind: 'permanent',
      status: 'unavailable',
    })
  })

  it('retries mic_lost / audio_unavailable while keeping status unavailable (no preparing fight)', () => {
    expect(disposeKwsSpotterError('mic_lost', 0)).toEqual({
      kind: 'retry',
      status: 'unavailable',
      delayMs: 1000,
    })
    expect(disposeKwsSpotterError('audio_unavailable', 1)).toEqual({
      kind: 'retry',
      status: 'unavailable',
      delayMs: 2000,
    })
  })

  it('backs off retry delays up to a capped ceiling', () => {
    expect(kwsSpotterRetryDelayMs(0)).toBe(1000)
    expect(kwsSpotterRetryDelayMs(1)).toBe(2000)
    expect(kwsSpotterRetryDelayMs(2)).toBe(4000)
    expect(kwsSpotterRetryDelayMs(3)).toBe(8000)
    expect(kwsSpotterRetryDelayMs(10)).toBe(8000)
  })
})
