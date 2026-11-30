import { describe, expect, it, vi } from 'vitest'

import {
  considerWakeAcrossChunks,
  createWhisperWakeSpotter,
} from './createWhisperWakeSpotter'

function fakeStream(live = true): MediaStream {
  return {
    getAudioTracks: () => [
      { readyState: live ? 'live' : 'ended' } as MediaStreamTrack,
    ],
    getTracks: () => [],
  } as unknown as MediaStream
}

describe('considerWakeAcrossChunks', () => {
  it('matches when the wake phrase spans two consecutive chunks', () => {
    expect(considerWakeAcrossChunks('hey', 'pure open settings', 'Hey Pure')).toEqual({
      matched: true,
      residual: 'open settings',
    })
  })

  it('matches inside a single chunk', () => {
    expect(considerWakeAcrossChunks('', 'hey pure', 'Hey Pure')).toEqual({
      matched: true,
      residual: '',
    })
  })

  it('does not match bare pure', () => {
    expect(considerWakeAcrossChunks('', 'pure', 'Hey Pure').matched).toBe(false)
  })
})

describe('createWhisperWakeSpotter', () => {
  it('invokes onWake on the first matching transcription', async () => {
    const onWake = vi.fn()
    const onStatus = vi.fn()

    const handle = createWhisperWakeSpotter(
      fakeStream(true),
      { onWake, onStatus },
      {
        wakeWord: 'Hey Pure',
        chunkMs: 10,
        gapMs: 0,
        recordChunk: async () => new Blob(['chunk']),
        transcribe: async () => 'hey pure open safari',
        setTimeoutFn: ((fn: TimerHandler) => {
          if (typeof fn === 'function') fn()
          return 0
        }) as typeof setTimeout,
        clearTimeoutFn: (() => undefined) as typeof clearTimeout,
      },
    )

    await vi.waitFor(() => {
      expect(onWake).toHaveBeenCalledWith('open safari')
    })
    expect(onStatus).toHaveBeenCalledWith('preparing')
    handle.stop()
  })

  it('surfaces unavailable when the mic track is already dead', async () => {
    const onError = vi.fn()
    const onStatus = vi.fn()
    const handle = createWhisperWakeSpotter(
      fakeStream(false),
      { onWake: vi.fn(), onError, onStatus },
      {
        wakeWord: 'Hey Pure',
        chunkMs: 10,
        gapMs: 0,
        recordChunk: async () => new Blob(['x']),
        transcribe: async () => 'hey pure',
      },
    )

    await vi.waitFor(() => {
      expect(onError).toHaveBeenCalledWith('mic_lost')
    })
    expect(onStatus).toHaveBeenCalledWith('unavailable')
    handle.stop()
  })

  it('honors setWakeWord for a later matching chunk', async () => {
    const onWake = vi.fn()
    let n = 0
    const handle = createWhisperWakeSpotter(
      fakeStream(true),
      { onWake },
      {
        wakeWord: 'Hey Pure',
        chunkMs: 10,
        gapMs: 0,
        recordChunk: async () => new Blob([String(++n)]),
        transcribe: async () => (n === 1 ? 'noise only' : 'okay pure'),
        setTimeoutFn: ((fn: TimerHandler) => {
          if (typeof fn === 'function') queueMicrotask(() => (fn as () => void)())
          return 0
        }) as typeof setTimeout,
        clearTimeoutFn: (() => undefined) as typeof clearTimeout,
      },
    )

    handle.setWakeWord('Okay Pure')

    await vi.waitFor(() => {
      expect(onWake).toHaveBeenCalled()
    })
    handle.stop()
  })

  it('treats no-speech as recoverable and keeps listening', async () => {
    const onWake = vi.fn()
    const onError = vi.fn()
    let n = 0
    const handle = createWhisperWakeSpotter(
      fakeStream(true),
      { onWake, onError },
      {
        wakeWord: 'Hey Pure',
        chunkMs: 10,
        gapMs: 0,
        recordChunk: async () => new Blob([String(++n)]),
        transcribe: async () => {
          if (n < 2) throw new Error('No speech detected')
          return 'hey pure'
        },
        setTimeoutFn: ((fn: TimerHandler) => {
          if (typeof fn === 'function') queueMicrotask(() => (fn as () => void)())
          return 0
        }) as typeof setTimeout,
        clearTimeoutFn: (() => undefined) as typeof clearTimeout,
      },
    )

    await vi.waitFor(() => {
      expect(onWake).toHaveBeenCalledWith(undefined)
    })
    expect(onError).not.toHaveBeenCalled()
    handle.stop()
  })
})
