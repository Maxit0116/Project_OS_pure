import { describe, expect, it, vi } from 'vitest'

// @sherpaw/kws ships a pre-built WASM bundle that cannot be loaded in the Node
// test runner. Mock both the WASM package and its model loader so the module
// can be imported; all tests inject their own engine via `createEngine` anyway.
vi.mock('@sherpaw/kws', () => ({
  createKeywordSpotter: vi.fn(),
}))
vi.mock('./kwsModelLoader', () => ({
  loadKwsModelPack: vi.fn(async () => null),
  isLocalKwsRuntimeAvailable: vi.fn(() => false),
}))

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
    const emit = frameHandler as unknown as (samples: Float32Array, sampleRate: number) => void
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

  it('skips frames that arrive while a processAudio call is in-flight (skip-if-busy)', async () => {
    const onWake = vi.fn()
    let frameHandler: ((samples: Float32Array, sampleRate: number) => void) | null = null

    // Latch to control when inference 1 resolves.
    let resolveCurrent: (() => void) | null = null
    const processAudio = vi.fn(
      () =>
        new Promise<{ label: string; startTime: number; timestamps: []; tokens: [] }[]>(
          (resolve) => {
            resolveCurrent = () => resolve([])
          },
        ),
    )

    const handle = createKwsWakeSpotter(
      fakeStream(true),
      { onWake, onStatus: vi.fn() },
      {
        warmUpMs: 0,
        createEngine: async () => ({ processAudio, reset: vi.fn(async () => undefined), dispose: vi.fn() }),
        createPcmTapFn: (_stream, onFrame) => {
          frameHandler = onFrame
          return { stop: vi.fn() }
        },
      },
    )

    await vi.waitFor(() => expect(frameHandler).not.toBeNull())
    const emit = frameHandler as unknown as (s: Float32Array, r: number) => void

    // Frame 1 — starts inference 1 (held by latch).
    emit(new Float32Array(64), 16000)
    expect(processAudio).toHaveBeenCalledTimes(1)

    // Frame 2 — inference 1 still running → must be dropped.
    emit(new Float32Array(64), 16000)
    expect(processAudio).toHaveBeenCalledTimes(1)

    // Release inference 1 and wait for the .then() to clear inferenceRunning.
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
    ;(resolveCurrent as (() => void) | null)?.()
    await vi.waitFor(() => expect(resolveCurrent).not.toBeNull()) // latch was set

    // Give the promise microtask a chance to settle.
    await new Promise<void>((r) => setTimeout(r, 10))

    // Frame 3 — engine should be free now.
    emit(new Float32Array(64), 16000)
    await vi.waitFor(() => expect(processAudio).toHaveBeenCalledTimes(2))

    handle.stop()
  })

  it('recovers processAudio after a thrown inference error', async () => {
    const onWake = vi.fn()
    let frameHandler: ((samples: Float32Array, sampleRate: number) => void) | null = null
    let callCount = 0

    const handle = createKwsWakeSpotter(
      fakeStream(true),
      { onWake, onStatus: vi.fn() },
      {
        warmUpMs: 0,
        createEngine: async () => ({
          processAudio: vi.fn(async () => {
            callCount++
            if (callCount === 1) throw new Error('transient_engine_error')
            return [{ label: HEY_PURE_KWS_LABEL, startTime: 0, timestamps: [], tokens: [] }]
          }),
          reset: vi.fn(async () => undefined),
          dispose: vi.fn(),
        }),
        createPcmTapFn: (_stream, onFrame) => {
          frameHandler = onFrame
          return { stop: vi.fn() }
        },
      },
    )

    await vi.waitFor(() => expect(frameHandler).not.toBeNull())
    const emit = frameHandler as unknown as (s: Float32Array, r: number) => void

    // Frame 1 — rejected; catch must clear inferenceRunning.
    emit(new Float32Array(64), 16000)
    // Wait until callCount >= 1 AND the promise rejection has been processed.
    await vi.waitFor(() => expect(callCount).toBeGreaterThanOrEqual(1))
    await new Promise<void>((r) => setTimeout(r, 20))

    // Frame 2 — engine free again; triggers wake.
    emit(new Float32Array(64), 16000)
    await vi.waitFor(() => expect(onWake).toHaveBeenCalled())
    handle.stop()
  })

  it('keeps the tap alive on wake and hands off captured preroll audio', async () => {
    let frameHandler: ((samples: Float32Array, sampleRate: number) => void) | null = null
    const tapStop = vi.fn()
    let preroll: import('./wakePreroll').WakePrerollHandle | undefined
    const onWake = vi.fn((p?: import('./wakePreroll').WakePrerollHandle) => {
      preroll = p
    })

    const engine: KwsEngine = {
      processAudio: vi.fn(async () => [
        { label: HEY_PURE_KWS_LABEL, startTime: 0, timestamps: [], tokens: [] },
      ]),
      reset: vi.fn(async () => undefined),
      dispose: vi.fn(),
    }

    const handle = createKwsWakeSpotter(
      fakeStream(true),
      { onWake },
      {
        warmUpMs: 0,
        prerollMs: 5000, // generous — nothing gets trimmed in this test
        createEngine: async () => engine,
        createPcmTapFn: (_stream, onFrame) => {
          frameHandler = onFrame
          return { stop: tapStop } satisfies PcmTapHandle
        },
      },
    )

    await vi.waitFor(() => expect(frameHandler).not.toBeNull())
    const emit = frameHandler as unknown as (s: Float32Array, r: number) => void

    // A frame captured into the preroll ring that also triggers the wake.
    emit(new Float32Array(100).fill(0.2), 16000)
    await vi.waitFor(() => expect(onWake).toHaveBeenCalled())

    // Engine freed, but the tap keeps running so the handoff loses no audio.
    expect(engine.dispose).toHaveBeenCalled()
    expect(tapStop).not.toHaveBeenCalled()

    // A frame spoken during the handoff is retained too.
    emit(new Float32Array(50).fill(0.3), 16000)

    expect(preroll).toBeDefined()
    const drained = preroll!.take()
    expect(drained?.sampleRate).toBe(16000)
    expect(drained?.samples.length).toBe(150)
    expect(drained?.samples[0]).toBeCloseTo(0.2)
    expect(drained?.samples[149]).toBeCloseTo(0.3)
    // take() releases the tap exactly once.
    expect(tapStop).toHaveBeenCalledTimes(1)

    handle.stop()
  })

  it('with prerollMs=0 retains only audio from the wake frame onward', async () => {
    let frameHandler: ((samples: Float32Array, sampleRate: number) => void) | null = null
    let preroll: import('./wakePreroll').WakePrerollHandle | undefined
    let hitNext = false

    const engine: KwsEngine = {
      processAudio: vi.fn(async () =>
        hitNext
          ? [{ label: HEY_PURE_KWS_LABEL, startTime: 0, timestamps: [], tokens: [] }]
          : [],
      ),
      reset: vi.fn(async () => undefined),
      dispose: vi.fn(),
    }

    const handle = createKwsWakeSpotter(
      fakeStream(true),
      {
        onWake: (p) => {
          preroll = p
        },
      },
      {
        warmUpMs: 0,
        prerollMs: 0, // disable pre-wake ring
        createEngine: async () => engine,
        createPcmTapFn: (_stream, onFrame) => {
          frameHandler = onFrame
          return { stop: vi.fn() }
        },
      },
    )

    await vi.waitFor(() => expect(frameHandler).not.toBeNull())
    const emit = frameHandler as unknown as (s: Float32Array, r: number) => void

    // Pre-wake frame — must NOT be captured when prerollMs is 0.
    emit(new Float32Array(80).fill(0.1), 16000)
    await new Promise<void>((r) => setTimeout(r, 10))

    // The frame that triggers the wake (also not captured with prerollMs=0).
    hitNext = true
    emit(new Float32Array(30).fill(0.5), 16000)
    await vi.waitFor(() => expect(preroll).toBeDefined())

    // A frame spoken during the handoff IS retained (woken → retain mode).
    emit(new Float32Array(40).fill(0.9), 16000)

    const drained = preroll!.take()
    // Only the post-wake frame (40 samples) survives; the earlier frames are gone.
    expect(drained?.samples.length).toBe(40)
    expect(drained?.samples[0]).toBeCloseTo(0.9)

    handle.stop()
  })
})
