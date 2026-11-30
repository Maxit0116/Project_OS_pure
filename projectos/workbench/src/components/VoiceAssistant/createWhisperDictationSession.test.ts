import { describe, expect, it, vi } from 'vitest'

import {
  appendDictationTranscript,
  createWhisperDictationSession,
  shouldEndDictationOnSilence,
} from './createWhisperDictationSession'

function fakeStream(live = true): MediaStream {
  return {
    getAudioTracks: () => [
      { readyState: live ? 'live' : 'ended' } as MediaStreamTrack,
    ],
    getTracks: () => [],
  } as unknown as MediaStream
}

describe('appendDictationTranscript', () => {
  it('joins rolling chunks into a continuous transcript from the start of listen', () => {
    expect(appendDictationTranscript('', 'open settings')).toBe('open settings')
    expect(appendDictationTranscript('open settings', 'and terminal')).toBe(
      'open settings and terminal',
    )
  })
})

describe('shouldEndDictationOnSilence', () => {
  it('treats about 2 seconds of silence with a transcript as done speaking', () => {
    expect(
      shouldEndDictationOnSilence({
        silenceAccumMs: 2000,
        silenceThresholdMs: 2000,
        transcript: 'hello',
      }),
    ).toBe(true)
  })

  it('does not end on silence when nothing was said yet', () => {
    expect(
      shouldEndDictationOnSilence({
        silenceAccumMs: 5000,
        silenceThresholdMs: 2000,
        transcript: '',
      }),
    ).toBe(false)
  })
})

describe('createWhisperDictationSession', () => {
  it('emits a running transcript then ends after silence threshold', async () => {
    const onTranscript = vi.fn()
    const onUtteranceEnd = vi.fn()
    let calls = 0

    const handle = createWhisperDictationSession(
      fakeStream(true),
      { onTranscript, onUtteranceEnd },
      {
        chunkMs: 1000,
        gapMs: 0,
        silenceMs: 2000,
        recordChunk: async () => new Blob(['x']),
        transcribe: async () => {
          calls += 1
          if (calls === 1) return 'open settings please'
          throw new Error('No speech detected')
        },
        setTimeoutFn: ((fn: TimerHandler) => {
          if (typeof fn === 'function') fn()
          return 0
        }) as typeof setTimeout,
        clearTimeoutFn: (() => undefined) as typeof clearTimeout,
      },
    )

    await vi.waitFor(() => {
      expect(onTranscript).toHaveBeenCalledWith('open settings please')
    })
    await vi.waitFor(() => {
      expect(onUtteranceEnd).toHaveBeenCalledWith('open settings please')
    })
    handle.stop()
  })

  it('finishNow ends immediately even if silence detection has not fired', async () => {
    const onUtteranceEnd = vi.fn()
    const handle = createWhisperDictationSession(
      fakeStream(true),
      {
        onTranscript: vi.fn(),
        onUtteranceEnd,
      },
      {
        chunkMs: 10_000,
        gapMs: 10_000,
        silenceMs: 60_000,
        recordChunk: () => new Promise(() => undefined),
        transcribe: async () => 'never',
      },
    )

    // Inject transcript via internal path: call finish after manually... we only
    // have getTranscript empty until chunks land. finishNow still ends.
    handle.finishNow()
    expect(onUtteranceEnd).toHaveBeenCalledWith('')
  })

  it('surfaces unavailable when the mic track is already dead', async () => {
    const onError = vi.fn()
    const onStatus = vi.fn()
    const handle = createWhisperDictationSession(
      fakeStream(false),
      { onTranscript: vi.fn(), onError, onStatus },
      {
        chunkMs: 10,
        gapMs: 0,
        recordChunk: async () => new Blob(['x']),
        transcribe: async () => 'hi',
      },
    )

    await vi.waitFor(() => {
      expect(onError).toHaveBeenCalledWith('mic_lost')
      expect(onStatus).toHaveBeenCalledWith('unavailable')
    })
    handle.stop()
  })
})
