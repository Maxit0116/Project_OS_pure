import { createKeywordSpotter, type Detection, type KeywordSpotter } from '@sherpaw/kws'

import { HEY_PURE_KWS_KEYWORDS, HEY_PURE_KWS_LABEL } from './heyPureKwsKeywords'
import { loadKwsModelPack } from './kwsModelLoader'
import { createPcmTap, type PcmTapHandle } from './pcmFromMediaStream'
import type { WakePrerollHandle } from './wakePreroll'

export type KwsWakeSpotterStatus = 'preparing' | 'listening' | 'unavailable'

export interface KwsWakeSpotterCallbacks {
  /**
   * Fires once when "Hey Pure" is heard. Receives a live preroll handle (unless
   * preroll is disabled): the PCM tap keeps capturing so the command spoken
   * right after the wake word survives the handoff to dictation. The consumer
   * must `take()` or `stop()` the handle to release the tap.
   */
  onWake: (preroll?: WakePrerollHandle) => void
  onStatus?: (status: KwsWakeSpotterStatus) => void
  onError?: (code: 'model_failed' | 'engine_error' | 'mic_lost' | 'audio_unavailable') => void
}

export interface KwsEngine {
  processAudio: (samples: Float32Array, sampleRate: number) => Promise<Detection[]>
  reset: () => Promise<void>
  dispose: () => void
}

export interface KwsWakeSpotterOptions {
  /** Injected for unit tests — skips model download + WASM init. */
  createEngine?: () => Promise<KwsEngine>
  createPcmTapFn?: typeof createPcmTap
  /** Ignore detections for this many ms after start (avoids boot noise). Default 400. */
  warmUpMs?: number
  /**
   * Rolling window of recent audio kept before a wake so the command onset that
   * overlaps KWS detection latency is not clipped. A little of the wake phrase
   * tail may bleed in; Whisper tolerates it and losing command speech is worse.
   * Set 0 to retain strictly from the wake frame onward. Default 600 ms.
   */
  prerollMs?: number
  /**
   * Backstop cap on audio retained after a wake, while waiting for dictation to
   * consume the preroll. Default 29000 ms (Whisper's context window).
   */
  maxPrerollBufferMs?: number
}

export interface KwsWakeSpotterHandle {
  stop: () => void
}

function wrapKeywordSpotter(spotter: KeywordSpotter): KwsEngine {
  return {
    processAudio: (samples, sampleRate) => spotter.processAudio(samples, sampleRate),
    reset: () => spotter.reset(),
    dispose: () => spotter.dispose(),
  }
}

async function createDefaultEngine(): Promise<KwsEngine> {
  const model = await loadKwsModelPack()
  if (!model) {
    throw new Error('model_failed')
  }
  const spotter = await createKeywordSpotter({
    model,
    keywords: HEY_PURE_KWS_KEYWORDS,
    maxActivePaths: 4,
  })
  return wrapKeywordSpotter(spotter)
}

/**
 * Always-on wake-word loop using sherpa-onnx keyword spotting over a single
 * held MediaStream. Continuous PCM — no MediaRecorder chunk gaps.
 */
export function createKwsWakeSpotter(
  stream: MediaStream,
  callbacks: KwsWakeSpotterCallbacks,
  options: KwsWakeSpotterOptions = {},
): KwsWakeSpotterHandle {
  const createEngine = options.createEngine ?? createDefaultEngine
  const createPcmTapFn = options.createPcmTapFn ?? createPcmTap
  const warmUpMs = options.warmUpMs ?? 400
  const prerollMs = options.prerollMs ?? 600
  const maxPrerollBufferMs = options.maxPrerollBufferMs ?? 29000

  let stopped = false
  let woken = false
  let engine: KwsEngine | null = null
  let tap: PcmTapHandle | null = null
  /**
   * True while a processAudio() promise is in-flight. New frames are dropped
   * rather than queued when the engine is busy, keeping KWS near real-time even
   * when WASM inference is slower than the PCM buffer arrival rate. The engine
   * resets its own state correctly on the next fed frame.
   */
  let inferenceRunning = false
  const startedAt = Date.now()

  // Rolling native-rate PCM for the post-wake preroll handoff (see wakePreroll.ts).
  const prerollChunks: Float32Array[] = []
  let prerollSampleRate = 16000
  let prerollNativeSamples = 0

  const trimPreroll = (capMs: number, sampleRate: number) => {
    const maxNative = Math.ceil((capMs / 1000) * sampleRate)
    while (prerollNativeSamples > maxNative && prerollChunks.length > 0) {
      const first = prerollChunks[0]!
      const overflow = prerollNativeSamples - maxNative
      if (first.length <= overflow) {
        prerollChunks.shift()
        prerollNativeSamples -= first.length
      } else {
        prerollChunks[0] = first.subarray(overflow)
        prerollNativeSamples -= overflow
      }
    }
  }

  const capturePrerollFrame = (samples: Float32Array, sampleRate: number) => {
    prerollSampleRate = sampleRate
    prerollChunks.push(new Float32Array(samples))
    prerollNativeSamples += samples.length
    trimPreroll(woken ? maxPrerollBufferMs : prerollMs, sampleRate)
  }

  const concatPreroll = (): Float32Array => {
    const out = new Float32Array(prerollNativeSamples)
    let offset = 0
    for (const chunk of prerollChunks) {
      out.set(chunk, offset)
      offset += chunk.length
    }
    return out
  }

  const clearPreroll = () => {
    prerollChunks.length = 0
    prerollNativeSamples = 0
  }

  const fail = (
    code: 'model_failed' | 'engine_error' | 'mic_lost' | 'audio_unavailable',
  ) => {
    if (stopped) return
    callbacks.onError?.(code)
    callbacks.onStatus?.('unavailable')
  }

  const stopTapOnly = () => {
    tap?.stop()
    tap = null
  }

  const stopInternal = () => {
    stopped = true
    stopTapOnly()
    engine?.dispose()
    engine = null
    clearPreroll()
  }

  /**
   * Transition to the woken state: free the WASM engine but keep the PCM tap
   * running so the command spoken during the handoff is retained. Returns the
   * handle dictation consumes to drain the captured audio and release the tap.
   */
  const handoffPreroll = (): WakePrerollHandle => {
    woken = true
    engine?.dispose()
    engine = null
    let released = false
    return {
      take() {
        if (released) return null
        released = true
        stopped = true
        const result =
          prerollNativeSamples > 0
            ? { samples: concatPreroll(), sampleRate: prerollSampleRate }
            : null
        stopTapOnly()
        clearPreroll()
        return result
      },
      stop() {
        if (released) return
        released = true
        stopped = true
        stopTapOnly()
        clearPreroll()
      },
    }
  }

  callbacks.onStatus?.('preparing')

  void (async () => {
    if (stream.getAudioTracks().every((track) => track.readyState !== 'live')) {
      fail('mic_lost')
      return
    }

    try {
      engine = await createEngine()
    } catch (error) {
      if (stopped) return
      const message = error instanceof Error ? error.message : String(error)
      fail(message === 'model_failed' ? 'model_failed' : 'engine_error')
      return
    }

    if (stopped) {
      engine.dispose()
      engine = null
      return
    }

    try {
      tap = createPcmTapFn(stream, (samples, sampleRate) => {
        if (stopped) return

        // Capture into the rolling preroll buffer: before a wake only when
        // preroll is enabled, and always after a wake so the command spoken
        // during the KWS→dictation handoff is retained.
        if (woken || prerollMs > 0) {
          capturePrerollFrame(samples, sampleRate)
        }

        // After a wake the engine is gone — keep buffering, do not infer.
        if (woken || !engine) return
        if (Date.now() - startedAt < warmUpMs) return

        if (stream.getAudioTracks().every((track) => track.readyState !== 'live')) {
          fail('mic_lost')
          stopInternal()
          return
        }

        // Skip this frame if the engine is already processing one — prevents the
        // promise queue from growing unbounded when WASM inference is slow.
        if (inferenceRunning) return

        const frame = new Float32Array(samples) // snapshot before AudioContext reuses buffer
        const rate = sampleRate
        const active = engine
        inferenceRunning = true
        void active
          .processAudio(frame, rate)
          .then((hits) => {
            inferenceRunning = false
            if (stopped || woken || !active) return
            if (hits.some((hit) => hit.label === HEY_PURE_KWS_LABEL)) {
              const preroll = handoffPreroll()
              callbacks.onWake(preroll)
            }
          })
          .catch(() => {
            inferenceRunning = false
            // Drop a single inference failure; keep listening.
          })
      })
    } catch {
      if (stopped) return
      fail('audio_unavailable')
      engine.dispose()
      engine = null
      return
    }

    if (stopped) {
      stopInternal()
      return
    }
    callbacks.onStatus?.('listening')
  })()

  return {
    stop() {
      stopInternal()
    },
  }
}
