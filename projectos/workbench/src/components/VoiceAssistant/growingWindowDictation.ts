import { createPcmTap } from './pcmFromMediaStream'
import { transcribeRawAudio } from '../ChatPanel/voice/localWhisperTranscribe'
import type { WhisperDictationCallbacks, WhisperDictationHandle } from './createWhisperDictationSession'

export interface GrowingWindowOptions {
  /**
   * Milliseconds between successive transcription attempts. Each pass re-transcribes
   * the full accumulated audio from the start, so Whisper gets growing phrase context.
   * Default 1500 ms.
   */
  windowMs?: number
  /**
   * Consecutive window passes with no transcript change that trigger utterance end.
   * Combined with windowMs this gives the effective silence threshold.
   * Default: ceil(2000 / windowMs), i.e. ~2 s.
   */
  silenceWindowCount?: number
  /**
   * Hard cap on accumulated audio in ms. When the buffer exceeds this, the oldest
   * samples are dropped. 30 s = Whisper's native context window. Default 29000 ms.
   */
  maxBufferMs?: number
  /** Preferred PCM sample rate for the AudioContext tap. Default 16000 Hz. */
  tapSampleRate?: number
  /**
   * Post-wake preroll audio (already resampled to 16 kHz) captured by KWS during
   * the wake→dictation handoff. Prepended to every transcription window so the
   * command spoken right after "Hey Pure" is not lost before the live tap starts.
   */
  prerollSamples16k?: Float32Array
  /**
   * Injected for tests — replaces createPcmTap.
   * Must call onFrame with (samples, sampleRate) repeatedly, then call stop().
   */
  createTap?: typeof createPcmTap
  /**
   * Injected for tests — replaces transcribeRawAudio.
   */
  transcribeAudio?: (audio: Float32Array) => Promise<string>
  setIntervalFn?: typeof setInterval
  clearIntervalFn?: typeof clearInterval
}

/** Minimum 16 kHz samples Whisper needs to avoid pure hallucination (~0.3 s). */
const MIN_SAMPLES_16K = 16000 * 0.3

/**
 * Resample a mono Float32Array from `fromRate` to 16000 Hz using linear interpolation.
 * Quality is sufficient for speech recognition; avoids a heavyweight DSP dependency.
 */
export function resampleTo16k(samples: Float32Array, fromRate: number): Float32Array {
  const TO_RATE = 16000
  if (fromRate === TO_RATE) return samples
  const ratio = fromRate / TO_RATE
  const outputLen = Math.ceil(samples.length / ratio)
  const out = new Float32Array(outputLen)
  for (let i = 0; i < outputLen; i++) {
    const srcIdx = i * ratio
    const lo = Math.floor(srcIdx)
    const hi = Math.min(lo + 1, samples.length - 1)
    const frac = srcIdx - lo
    out[i] = (samples[lo] ?? 0) * (1 - frac) + (samples[hi] ?? 0) * frac
  }
  return out
}

/**
 * Concatenate an array of Float32Array chunks into one contiguous Float32Array.
 * Avoids repeated allocations in the main PCM accumulator.
 */
export function concatFloat32(chunks: Float32Array[]): Float32Array {
  const totalLen = chunks.reduce((s, c) => s + c.length, 0)
  const out = new Float32Array(totalLen)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}

/**
 * Post-wake / post-shortcut dictation that re-transcribes the growing utterance from
 * scratch on every window pass, so Whisper always sees full phrase context.
 *
 * Strategy vs. the original chunk-append approach:
 *  - A single continuous PCM tap replaces chunked MediaRecorder stop/start cycles.
 *  - Every `windowMs`, the full accumulated 16 kHz buffer is passed to Whisper.
 *  - Because Whisper receives the whole utterance each time, Chinese syllables and
 *    mixed zh/en phrases are decoded in context rather than as isolated 1–2 s slices.
 *  - Silence is detected as N consecutive windows where the transcript does not grow.
 *
 * The upgrade from whisper-base to whisper-small (see whisperModelFiles.ts) also
 * dramatically improves Chinese recognition quality; this pipeline change compounds
 * that gain by preventing context-loss hallucinations.
 */
export function createGrowingWindowDictationSession(
  stream: MediaStream,
  callbacks: WhisperDictationCallbacks,
  options: GrowingWindowOptions = {},
): WhisperDictationHandle {
  const windowMs = options.windowMs ?? 1500
  const maxBufferMs = options.maxBufferMs ?? 29000
  const seed16k =
    options.prerollSamples16k && options.prerollSamples16k.length > 0
      ? options.prerollSamples16k
      : null
  const tapImpl = options.createTap ?? createPcmTap
  const transcribeImpl = options.transcribeAudio ?? transcribeRawAudio
  const setIntervalFn = options.setIntervalFn ?? setInterval
  const clearIntervalFn = options.clearIntervalFn ?? clearInterval

  let stopped = false
  let ended = false

  // Native-rate PCM accumulator (before resampling).
  const nativeChunks: Float32Array[] = []
  let nativeSampleRate = 16000
  let totalNativeSamples = 0

  // Transcript tracking.
  let transcript = ''
  let previousTranscriptOnWindow = ''
  let silenceCount = 0
  const silenceWindowThreshold =
    options.silenceWindowCount ?? Math.ceil(2000 / windowMs)

  // Whether a transcription is already running (avoid parallel Whisper calls).
  let transcribing = false

  const tap = tapImpl(
    stream,
    (samples, sampleRate) => {
      if (stopped || ended) return
      nativeSampleRate = sampleRate

      // Cap the accumulator to `maxBufferMs` worth of native samples.
      const maxNative = Math.ceil((maxBufferMs / 1000) * sampleRate)
      if (totalNativeSamples + samples.length > maxNative) {
        const overflow = totalNativeSamples + samples.length - maxNative
        let dropped = 0
        while (nativeChunks.length > 0 && dropped < overflow) {
          const first = nativeChunks[0]!
          if (dropped + first.length <= overflow) {
            dropped += first.length
            nativeChunks.shift()
          } else {
            const keep = first.subarray(overflow - dropped)
            nativeChunks[0] = keep
            dropped = overflow
          }
        }
        totalNativeSamples = Math.max(0, totalNativeSamples + samples.length - overflow)
      } else {
        totalNativeSamples += samples.length
      }

      nativeChunks.push(new Float32Array(samples))
    },
  )

  const endUtterance = () => {
    if (ended || stopped) return
    ended = true
    stopped = true
    clearIntervalFn(timer)
    tap.stop()
    callbacks.onUtteranceEnd?.(transcript)
  }

  const runWindow = async () => {
    if (stopped || ended || transcribing) return

    if (stream.getAudioTracks().every((track) => track.readyState !== 'live')) {
      callbacks.onError?.('mic_lost')
      callbacks.onStatus?.('unavailable')
      stopped = true
      tap.stop()
      return
    }

    // Nothing to decode unless we have live audio or a wake preroll to seed from.
    if ((nativeChunks.length === 0 || totalNativeSamples === 0) && !seed16k) return

    // Merge native-rate chunks, resample to 16 kHz, and prepend any wake preroll
    // so Whisper sees the command from right after "Hey Pure".
    const native = concatFloat32(nativeChunks)
    const resampled = resampleTo16k(native, nativeSampleRate)
    let audio16k = seed16k ? concatFloat32([seed16k, resampled]) : resampled

    // Keep the combined (preroll + live) buffer within Whisper's context window.
    const maxSamples16k = Math.ceil((maxBufferMs / 1000) * 16000)
    if (audio16k.length > maxSamples16k) {
      audio16k = audio16k.subarray(audio16k.length - maxSamples16k)
    }

    if (audio16k.length < MIN_SAMPLES_16K) return

    transcribing = true
    callbacks.onStatus?.('listening')

    let newText: string
    try {
      newText = (await transcribeImpl(audio16k)).trim()
    } catch (error) {
      transcribing = false
      if (stopped || ended) return
      const msg = error instanceof Error ? error.message : String(error)
      if (msg === 'No speech detected' || msg.toLowerCase().includes('no speech')) {
        silenceCount++
        if (silenceCount >= silenceWindowThreshold && transcript.trim()) {
          endUtterance()
        }
        return
      }
      if (msg === 'model_load_failed' || msg === 'model_download_failed') {
        callbacks.onError?.('model_failed')
        callbacks.onStatus?.('unavailable')
        stopped = true
        tap.stop()
        return
      }
      // Transient decode error — keep listening.
      return
    }
    transcribing = false
    if (stopped || ended) return

    if (newText && newText !== previousTranscriptOnWindow) {
      silenceCount = 0
      previousTranscriptOnWindow = newText
      transcript = newText
      callbacks.onTranscript(transcript)
    } else {
      silenceCount++
      if (silenceCount >= silenceWindowThreshold && transcript.trim()) {
        endUtterance()
      }
    }
  }

  callbacks.onStatus?.('preparing')

  const timer = setIntervalFn(() => {
    void runWindow()
  }, windowMs)

  return {
    stop() {
      stopped = true
      clearIntervalFn(timer)
      tap.stop()
    },
    finishNow() {
      endUtterance()
    },
    getTranscript() {
      return transcript
    },
  }
}
