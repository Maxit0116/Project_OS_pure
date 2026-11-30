import { describe, expect, it, vi } from 'vitest'
import {
  concatFloat32,
  createGrowingWindowDictationSession,
  resampleTo16k,
} from './growingWindowDictation'
import type { PcmTapHandle } from './pcmFromMediaStream'

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

describe('resampleTo16k', () => {
  it('is a no-op when sample rate is already 16000', () => {
    const input = new Float32Array([0.1, 0.2, 0.3])
    const out = resampleTo16k(input, 16000)
    expect(out).toBe(input)
  })

  it('downsamples 48000 → 16000 (3x ratio)', () => {
    // Three identical samples at 48k should become one sample at 16k
    const input = new Float32Array([0.5, 0.5, 0.5])
    const out = resampleTo16k(input, 48000)
    expect(out.length).toBe(1)
    expect(out[0]).toBeCloseTo(0.5)
  })

  it('downsamples 44100 → 16000 and preserves length estimate', () => {
    // 44100 samples → ~16031 samples at 16k
    const input = new Float32Array(44100).fill(0.1)
    const out = resampleTo16k(input, 44100)
    expect(out.length).toBeGreaterThan(15900)
    expect(out.length).toBeLessThan(16200)
  })
})

describe('concatFloat32', () => {
  it('merges multiple chunks into one contiguous buffer', () => {
    const a = new Float32Array([1, 2])
    const b = new Float32Array([3, 4, 5])
    const result = concatFloat32([a, b])
    expect(Array.from(result)).toEqual([1, 2, 3, 4, 5])
  })

  it('handles an empty array', () => {
    expect(concatFloat32([]).length).toBe(0)
  })
})

// ---------------------------------------------------------------------------
// Session integration
// ---------------------------------------------------------------------------

/** Builds a minimal live MediaStream mock. */
function fakeStream(live = true): MediaStream {
  return {
    getAudioTracks: () => [{ readyState: live ? 'live' : 'ended' } as MediaStreamTrack],
  } as unknown as MediaStream
}

/** Creates a controllable PCM tap: returns pump() to inject frames and stop spy. */
function controllableTap(sampleRate = 16000) {
  let _onFrame: ((samples: Float32Array, rate: number) => void) | null = null
  const stopSpy = vi.fn()

  const createTap = (
    _stream: MediaStream,
    onFrame: (samples: Float32Array, rate: number) => void,
  ): PcmTapHandle => {
    _onFrame = onFrame
    return { stop: stopSpy }
  }

  const pump = (samples: Float32Array) => {
    _onFrame?.(samples, sampleRate)
  }

  return { createTap, pump, stopSpy }
}

/** Returns a fake setInterval that exposes a tick() function to advance one interval. */
function fakeIntervalEnv() {
  let _fn: (() => void) | null = null
  const clear = vi.fn()
  const set = ((fn: () => void) => {
    _fn = fn
    return 1 as unknown as ReturnType<typeof setInterval>
  }) as typeof setInterval
  const tick = () => _fn?.()
  return { set, clear, tick }
}

describe('createGrowingWindowDictationSession', () => {
  it('calls onTranscript with the growing transcript when new speech appears', async () => {
    const { createTap, pump } = controllableTap(16000)
    const { set, tick } = fakeIntervalEnv()
    const onTranscript = vi.fn()

    // 1 s of non-zero samples (> MIN_SAMPLES_16K = 4800)
    const speechSamples = new Float32Array(16000).fill(0.1)
    let callCount = 0

    const handle = createGrowingWindowDictationSession(
      fakeStream(true),
      { onTranscript },
      {
        createTap,
        transcribeAudio: async () => {
          callCount++
          return callCount === 1 ? 'hello world' : 'hello world how are you'
        },
        setIntervalFn: set,
        clearIntervalFn: vi.fn(),
      },
    )

    pump(speechSamples)
    tick() // first window
    await vi.waitFor(() => expect(onTranscript).toHaveBeenCalledWith('hello world'))

    pump(speechSamples)
    tick() // second window — same audio but transcript changes
    await vi.waitFor(() =>
      expect(onTranscript).toHaveBeenCalledWith('hello world how are you'),
    )

    handle.stop()
  })

  it('ends utterance after silence threshold windows with no transcript change', async () => {
    const { createTap, pump } = controllableTap(16000)
    const { set, tick } = fakeIntervalEnv()
    const onUtteranceEnd = vi.fn()
    const speechSamples = new Float32Array(16000).fill(0.2)

    const handle = createGrowingWindowDictationSession(
      fakeStream(true),
      { onTranscript: vi.fn(), onUtteranceEnd },
      {
        createTap,
        // Always return the same text (no progress → silence)
        transcribeAudio: async () => 'open settings',
        setIntervalFn: set,
        clearIntervalFn: vi.fn(),
        // silenceWindowCount=2 → ends after 2 windows with no change (once transcript is set)
        silenceWindowCount: 2,
      },
    )

    pump(speechSamples)
    tick() // window 1 — transcript set for first time
    await vi.waitFor(() => {
      /* transcript registered */
    })

    pump(new Float32Array(16000).fill(0.2))
    tick() // window 2 — silence count = 1
    await vi.waitFor(() => {
      /* still not done */
    })

    pump(new Float32Array(16000).fill(0.2))
    tick() // window 3 — silence count = 2 → endUtterance
    await vi.waitFor(() => expect(onUtteranceEnd).toHaveBeenCalledWith('open settings'))

    handle.stop()
  })

  it('finishNow ends utterance immediately regardless of silence state', async () => {
    const { createTap, pump } = controllableTap(16000)
    const { set } = fakeIntervalEnv()
    const onUtteranceEnd = vi.fn()

    const handle = createGrowingWindowDictationSession(
      fakeStream(true),
      { onTranscript: vi.fn(), onUtteranceEnd },
      {
        createTap,
        transcribeAudio: () => new Promise(() => undefined), // never resolves
        setIntervalFn: set,
        clearIntervalFn: vi.fn(),
      },
    )

    pump(new Float32Array(100).fill(0))
    handle.finishNow()
    expect(onUtteranceEnd).toHaveBeenCalledWith('')
  })

  it('reports mic_lost when audio track dies', async () => {
    const { createTap } = controllableTap(16000)
    const { set, tick } = fakeIntervalEnv()
    const onError = vi.fn()
    const onStatus = vi.fn()

    const handle = createGrowingWindowDictationSession(
      fakeStream(false), // dead track
      { onTranscript: vi.fn(), onError, onStatus },
      {
        createTap,
        transcribeAudio: async () => 'x',
        setIntervalFn: set,
        clearIntervalFn: vi.fn(),
      },
    )

    tick()
    await vi.waitFor(() => expect(onError).toHaveBeenCalledWith('mic_lost'))
    expect(onStatus).toHaveBeenCalledWith('unavailable')
    handle.stop()
  })

  it('caps accumulated buffer at maxBufferMs', () => {
    // Inject more samples than a 1 s cap allows at 16k (16000 samples = 1 s)
    const { createTap, pump } = controllableTap(16000)
    const { set } = fakeIntervalEnv()

    const handle = createGrowingWindowDictationSession(
      fakeStream(true),
      { onTranscript: vi.fn() },
      {
        createTap,
        transcribeAudio: async () => '',
        setIntervalFn: set,
        clearIntervalFn: vi.fn(),
        maxBufferMs: 1000, // 16000 samples at 16k
      },
    )

    // Pump 3× the cap
    for (let i = 0; i < 3; i++) {
      pump(new Float32Array(16000).fill(0.1))
    }
    // No assertion on internal state; we're verifying it doesn't throw/OOM
    handle.stop()
  })

  it('prepends preroll samples to the transcribed audio window', async () => {
    const { createTap, pump } = controllableTap(16000)
    const { set, tick } = fakeIntervalEnv()
    const seen: number[] = []

    // 0.5 s of preroll at 16k (8000 samples) captured during the wake handoff.
    const preroll = new Float32Array(8000).fill(0.4)

    const handle = createGrowingWindowDictationSession(
      fakeStream(true),
      { onTranscript: vi.fn() },
      {
        createTap,
        prerollSamples16k: preroll,
        transcribeAudio: async (audio) => {
          seen.push(audio.length)
          return 'open my notes'
        },
        setIntervalFn: set,
        clearIntervalFn: vi.fn(),
      },
    )

    // 1 s of live audio (16000 samples).
    pump(new Float32Array(16000).fill(0.1))
    tick()
    await vi.waitFor(() => expect(seen.length).toBeGreaterThan(0))
    // Window = preroll (8000) + live (16000).
    expect(seen[0]).toBe(24000)

    handle.stop()
  })

  it('transcribes preroll even before any live frame arrives', async () => {
    const { createTap } = controllableTap(16000)
    const { set, tick } = fakeIntervalEnv()
    const onTranscript = vi.fn()

    // Preroll alone exceeds MIN_SAMPLES_16K, so the first window can decode it.
    const preroll = new Float32Array(8000).fill(0.4)

    const handle = createGrowingWindowDictationSession(
      fakeStream(true),
      { onTranscript },
      {
        createTap,
        prerollSamples16k: preroll,
        transcribeAudio: async () => 'hey there',
        setIntervalFn: set,
        clearIntervalFn: vi.fn(),
      },
    )

    tick() // no live frames pumped yet
    await vi.waitFor(() => expect(onTranscript).toHaveBeenCalledWith('hey there'))

    handle.stop()
  })

  it('reports model_failed and stops when transcription returns a fatal error', async () => {
    const { createTap, pump } = controllableTap(16000)
    const { set, tick } = fakeIntervalEnv()
    const onError = vi.fn()
    const onStatus = vi.fn()

    const handle = createGrowingWindowDictationSession(
      fakeStream(true),
      { onTranscript: vi.fn(), onError, onStatus },
      {
        createTap,
        transcribeAudio: async () => {
          throw new Error('model_load_failed')
        },
        setIntervalFn: set,
        clearIntervalFn: vi.fn(),
      },
    )

    pump(new Float32Array(16000).fill(0.1))
    tick()
    await vi.waitFor(() => expect(onError).toHaveBeenCalledWith('model_failed'))
    expect(onStatus).toHaveBeenCalledWith('unavailable')
    handle.stop()
  })
})
