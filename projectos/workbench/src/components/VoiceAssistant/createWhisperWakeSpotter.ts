import { recordStreamChunk } from './recordStreamChunk'
import { matchesWakeWord, stripWakeWord } from './wakeWordMatch'

export type WhisperWakeSpotterStatus =
  | 'starting'
  | 'listening'
  | 'preparing'
  | 'unavailable'

export interface WhisperWakeSpotterCallbacks {
  onWake: (residual?: string) => void
  onStatus?: (status: WhisperWakeSpotterStatus) => void
  onError?: (code: 'model_failed' | 'recorder_error' | 'mic_lost') => void
}

export interface WhisperWakeSpotterOptions {
  wakeWord: string
  /** Chunk length for each transcription window. Default 2200 ms. */
  chunkMs?: number
  /** Pause between chunks. Default 120 ms. */
  gapMs?: number
  transcribe: (blob: Blob) => Promise<string>
  /** Optional gate: skip transcription when the chunk is near-silent. */
  shouldTranscribeChunk?: (blob: Blob) => Promise<boolean>
  recordChunk?: (stream: MediaStream, durationMs: number) => Promise<Blob>
  setTimeoutFn?: typeof setTimeout
  clearTimeoutFn?: typeof clearTimeout
}

export interface WhisperWakeSpotterHandle {
  stop: () => void
  setWakeWord: (next: string) => void
}

/**
 * Legacy always-on wake-word loop using rolling MediaRecorder chunks + on-device
 * Whisper. Desktop always-on spotting now uses `createKwsWakeSpotter` (sherpa-onnx
 * KWS). Kept for unit coverage of the old chunk/match path; not wired into
 * `useWakeWordListener`.
 */
export function createWhisperWakeSpotter(
  stream: MediaStream,
  callbacks: WhisperWakeSpotterCallbacks,
  options: WhisperWakeSpotterOptions,
): WhisperWakeSpotterHandle {
  const chunkMs = options.chunkMs ?? 2200
  const gapMs = options.gapMs ?? 120
  const setTimeoutFn = options.setTimeoutFn ?? setTimeout
  const clearTimeoutFn = options.clearTimeoutFn ?? clearTimeout
  const recordChunk = options.recordChunk ?? recordStreamChunk

  let stopped = false
  let timer: ReturnType<typeof setTimeout> | null = null
  let recentTranscript = ''
  let wakeWord = options.wakeWord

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

  const considerTranscript = (text: string): boolean => {
    const trimmed = text.trim()
    if (!trimmed) return false
    const combined = `${recentTranscript} ${trimmed}`.trim()
    recentTranscript = trimmed
    if (matchesWakeWord(trimmed, wakeWord)) {
      callbacks.onWake(stripWakeWord(trimmed, wakeWord) || undefined)
      return true
    }
    if (matchesWakeWord(combined, wakeWord)) {
      callbacks.onWake(stripWakeWord(combined, wakeWord) || undefined)
      return true
    }
    return false
  }

  const loop = async () => {
    if (stopped) return

    // Abort if the OS revoked the track mid-session.
    if (stream.getAudioTracks().every((track) => track.readyState !== 'live')) {
      callbacks.onError?.('mic_lost')
      callbacks.onStatus?.('unavailable')
      return
    }

    try {
      callbacks.onStatus?.('listening')
      const blob = await recordChunk(stream, chunkMs)
      if (stopped) return

      const gate = options.shouldTranscribeChunk
      if (gate && !(await gate(blob))) {
        schedule(() => {
          void loop()
        }, gapMs)
        return
      }

      let text = ''
      try {
        text = await options.transcribe(blob)
      } catch (error) {
        if (stopped) return
        const message = error instanceof Error ? error.message : String(error)
        // Empty / no-speech chunks are normal while waiting for the wake word.
        if (
          message === 'No speech detected' ||
          message.toLowerCase().includes('no speech')
        ) {
          schedule(() => {
            void loop()
          }, gapMs)
          return
        }
        if (
          message === 'model_load_failed' ||
          message === 'model_download_failed'
        ) {
          callbacks.onError?.('model_failed')
          callbacks.onStatus?.('unavailable')
          return
        }
        // Transient decode/transcribe errors: keep listening.
        schedule(() => {
          void loop()
        }, gapMs)
        return
      }

      if (stopped) return
      if (considerTranscript(text)) {
        stopped = true
        clearTimer()
        return
      }
    } catch {
      if (stopped) return
      callbacks.onError?.('recorder_error')
      // Recoverable recorder glitch — retry shortly.
      schedule(() => {
        void loop()
      }, 750)
      return
    }

    schedule(() => {
      void loop()
    }, gapMs)
  }

  callbacks.onStatus?.('preparing')
  void loop()

  return {
    stop() {
      stopped = true
      clearTimer()
    },
    setWakeWord(next: string) {
      wakeWord = next
    },
  }
}

/** Test helper: evaluate whether consecutive transcripts should fire a wake. */
export function considerWakeAcrossChunks(
  previous: string,
  current: string,
  wakeWord: string,
): { matched: boolean; residual: string } {
  const trimmed = current.trim()
  const combined = `${previous} ${trimmed}`.trim()
  if (matchesWakeWord(trimmed, wakeWord)) {
    return { matched: true, residual: stripWakeWord(trimmed, wakeWord) }
  }
  if (matchesWakeWord(combined, wakeWord)) {
    return { matched: true, residual: stripWakeWord(combined, wakeWord) }
  }
  return { matched: false, residual: '' }
}
