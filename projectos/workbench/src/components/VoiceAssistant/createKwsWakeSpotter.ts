import { createKeywordSpotter, type Detection, type KeywordSpotter } from '@sherpaw/kws'

import { HEY_PURE_KWS_KEYWORDS, HEY_PURE_KWS_LABEL } from './heyPureKwsKeywords'
import { loadKwsModelPack } from './kwsModelLoader'
import { createPcmTap, type PcmTapHandle } from './pcmFromMediaStream'

export type KwsWakeSpotterStatus = 'preparing' | 'listening' | 'unavailable'

export interface KwsWakeSpotterCallbacks {
  onWake: () => void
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

  let stopped = false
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

  const fail = (
    code: 'model_failed' | 'engine_error' | 'mic_lost' | 'audio_unavailable',
  ) => {
    if (stopped) return
    callbacks.onError?.(code)
    callbacks.onStatus?.('unavailable')
  }

  const stopInternal = () => {
    stopped = true
    tap?.stop()
    tap = null
    engine?.dispose()
    engine = null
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
        if (stopped || !engine) return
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
            if (stopped || !active) return
            if (hits.some((hit) => hit.label === HEY_PURE_KWS_LABEL)) {
              stopInternal()
              callbacks.onWake()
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
