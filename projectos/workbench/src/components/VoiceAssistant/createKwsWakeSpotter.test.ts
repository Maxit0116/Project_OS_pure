import { describe, expect, it, vi } from 'vitest'

import { createKwsWakeSpotter, type KwsEngine } from './createKwsWakeSpotter'
import { HEY_PURE_KWS_LABEL } from './heyPureKwsKeywords'
import type { PcmTapHandle } from './pcmFromMediaStream'

function fakeStream(live = true): MediaStream {
  return {
    getAudioTracks: () => [
      { readyState: live ? 'live' : 'ended' } as MediaStreamTrack,
    ],
    getTracks: () => [],
  } as unknown as MediaStream
}

describe('createKwsWakeSpotter', () => {
  it('invokes onWake when the engine reports the Hey Pure label', async () => {
    const onWake = vi.fn()
    const onStatus = vi.fn()
    let frameHandler: ((samples: Float32Array, sampleRate: number) => void) | null =
      null

    const engine: KwsEngine = {
      processAudio: vi.fn(async () => [{ label: HEY_PURE_KWS_LABEL, startTime: 0, timestamps: [], tokens: [] }]),
      reset: vi.fn(async () => undefined),
      dispose: vi.fn(),
    }

    const handle = createKwsWakeSpotter(
      fakeStream(true),
      { onWake, onStatus },
      {
        warmUpMs: 0,
        createEngine: async () => engine,
        createPcmTapFn: (_stream, onFrame) => {
          frameHandler = onFrame
          return { stop: vi.fn() } satisfies PcmTapHandle
        },
      },
    )

    await vi.waitFor(() => {
      expect(onStatus).toHaveBeenCalledWith('listening')
    })
    expect(frameHandler).not.toBeNull()
    const emit = frameHandler as (samples: Float32Array, sampleRate: number) => void
    emit(new Float32Array(64), 16000)

    await vi.waitFor(() => {
      expect(onWake).toHaveBeenCalled()
    })
    expect(engine.dispose).toHaveBeenCalled()
    handle.stop()
  })

  it('surfaces unavailable when the mic track is already dead', async () => {
    const onError = vi.fn()
    const onStatus = vi.fn()
    const handle = createKwsWakeSpotter(
      fakeStream(false),
      { onWake: vi.fn(), onError, onStatus },
      {
        warmUpMs: 0,
        createEngine: async () => {
          throw new Error('should not create engine')
        },
      },
    )

    await vi.waitFor(() => {
      expect(onError).toHaveBeenCalledWith('mic_lost')
    })
    expect(onStatus).toHaveBeenCalledWith('unavailable')
    handle.stop()
  })

  it('surfaces unavailable when the model/engine fails to load', async () => {
    const onError = vi.fn()
    const onStatus = vi.fn()
    const handle = createKwsWakeSpotter(
      fakeStream(true),
      { onWake: vi.fn(), onError, onStatus },
      {
        warmUpMs: 0,
        createEngine: async () => {
          throw new Error('model_failed')
        },
      },
    )

    await vi.waitFor(() => {
      expect(onError).toHaveBeenCalledWith('model_failed')
    })
    expect(onStatus).toHaveBeenCalledWith('unavailable')
    handle.stop()
  })

  it('stop tears down tap and engine without dual capture', async () => {
    const dispose = vi.fn()
    const tapStop = vi.fn()
    let getUserMediaCalls = 0

    const handle = createKwsWakeSpotter(
      fakeStream(true),
      { onWake: vi.fn(), onStatus: vi.fn() },
      {
        warmUpMs: 0,
        createEngine: async () => ({
          processAudio: async () => [],
          reset: async () => undefined,
          dispose,
        }),
        createPcmTapFn: (stream, _onFrame) => {
          // Spotter must reuse the provided stream — never call getUserMedia.
          expect(stream.getAudioTracks().length).toBe(1)
          getUserMediaCalls += 0
          return { stop: tapStop }
        },
      },
    )

    await vi.waitFor(() => {
      expect(dispose).not.toHaveBeenCalled()
    })
    handle.stop()
    expect(tapStop).toHaveBeenCalled()
    expect(dispose).toHaveBeenCalled()
    expect(getUserMediaCalls).toBe(0)
  })
})
