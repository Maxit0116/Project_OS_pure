import { recordStreamChunk } from './recordStreamChunk'

export type WhisperDictationStatus = 'preparing' | 'listening' | 'unavailable'

export interface WhisperDictationCallbacks {
  /** Full transcript from the start of this listen until now. */
  onTranscript: (text: string) => void
  onStatus?: (status: WhisperDictationStatus) => void
  /** Fired once when silence or finishNow ends the utterance (transcript may be empty). */
  onUtteranceEnd?: (text: string) => void
  onError?: (code: 'model_failed' | 'recorder_error' | 'mic_lost') => void
}

export interface WhisperDictationOptions {
  /** Chunk length for each transcription window. Default 1200 ms. */
  chunkMs?: number
  /** Pause between chunks. Default 80 ms. */
  gapMs?: number
  /** Consecutive no-speech duration that means “done speaking”. Default 2000 ms. */
  silenceMs?: number
  transcribe: (blob: Blob) => Promise<string>
  recordChunk?: (stream: MediaStream, durationMs: number) => Promise<Blob>
  setTimeoutFn?: typeof setTimeout
  clearTimeoutFn?: typeof clearTimeout
}

export interface WhisperDictationHandle {
  stop: () => void
  /** Explicit “I’m done” / 「我说完了」 — ends listen even if silence detection missed. */
  finishNow: () => void
  getTranscript: () => string
}

function isNoSpeechError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return message === 'No speech detected' || message.toLowerCase().includes('no speech')
}

function appendTranscript(previous: string, next: string): string {
  const trimmed = next.trim()
  if (!trimmed) return previous
  if (!previous.trim()) return trimmed
  if (previous.endsWith(' ') || trimmed.startsWith(' ')) return `${previous}${trimmed}`.trim()
  return `${previous} ${trimmed}`.trim()
}

/**
 * Post-wake / post-shortcut on-device dictation over an existing MediaStream.
 * Rolling Whisper chunks update a continuous transcript; ~2s of no-speech (or
 * finishNow) ends the utterance without auto-submitting.
 */
export function createWhisperDictationSession(
  stream: MediaStream,
  callbacks: WhisperDictationCallbacks,
  options: WhisperDictationOptions,
): WhisperDictationHandle {
  const chunkMs = options.chunkMs ?? 1200
  const gapMs = options.gapMs ?? 80
  const silenceMs = options.silenceMs ?? 2000
  const setTimeoutFn = options.setTimeoutFn ?? setTimeout
  const clearTimeoutFn = options.clearTimeoutFn ?? clearTimeout
  const recordChunk = options.recordChunk ?? recordStreamChunk

  let stopped = false
  let ended = false
  let timer: ReturnType<typeof setTimeout> | null = null
  let transcript = ''
  let silenceAccumMs = 0

  const clearTimer = () => {
    if (timer != null) {
      clearTimeoutFn(timer)
      timer = null
    }
  }

  const schedule = (fn: () => void, delay: number) => {
    clearTimer()
    timer = setTimeoutFn(() => {
      timer = null
      fn()
    }, delay)
  }

  const endUtterance = () => {
    if (ended || stopped) return
    ended = true
    stopped = true
    clearTimer()
    callbacks.onUtteranceEnd?.(transcript)
  }

  const loop = async () => {
    if (stopped || ended) return

    if (stream.getAudioTracks().every((track) => track.readyState !== 'live')) {
      callbacks.onError?.('mic_lost')
      callbacks.onStatus?.('unavailable')
      stopped = true
      return
    }

    try {
      callbacks.onStatus?.('listening')
      const blob = await recordChunk(stream, chunkMs)
      if (stopped || ended) return

      let text = ''
      try {
        text = (await options.transcribe(blob)).trim()
      } catch (error) {
        if (stopped || ended) return
        if (isNoSpeechError(error)) {
          silenceAccumMs += chunkMs
          if (silenceAccumMs >= silenceMs && transcript.trim()) {
            endUtterance()
            return
          }
          schedule(() => {
            void loop()
          }, gapMs)
          return
        }
        const message = error instanceof Error ? error.message : String(error)
        if (message === 'model_load_failed' || message === 'model_download_failed') {
          callbacks.onError?.('model_failed')
          callbacks.onStatus?.('unavailable')
          stopped = true
          return
        }
        // Transient decode/transcribe errors: keep listening.
        schedule(() => {
          void loop()
        }, gapMs)
        return
      }

      if (stopped || ended) return

      if (!text) {
        silenceAccumMs += chunkMs
        if (silenceAccumMs >= silenceMs && transcript.trim()) {
          endUtterance()
          return
        }
      } else {
        silenceAccumMs = 0
        transcript = appendTranscript(transcript, text)
        callbacks.onTranscript(transcript)
      }

      schedule(() => {
        void loop()
      }, gapMs)
    } catch {
      if (stopped || ended) return
      callbacks.onError?.('recorder_error')
      schedule(() => {
        void loop()
      }, 750)
    }
  }

  callbacks.onStatus?.('preparing')
  void loop()

  return {
    stop() {
      stopped = true
      clearTimer()
    },
    finishNow() {
      endUtterance()
    },
    getTranscript() {
      return transcript
    },
  }
}

/** Pure helper for tests: accumulate silence and decide whether utterance ended. */
export function shouldEndDictationOnSilence(options: {
  silenceAccumMs: number
  silenceThresholdMs: number
  transcript: string
}): boolean {
  return options.silenceAccumMs >= options.silenceThresholdMs && Boolean(options.transcript.trim())
}

/** Pure helper for tests: join rolling chunk transcripts. */
export function appendDictationTranscript(previous: string, next: string): string {
  return appendTranscript(previous, next)
}
