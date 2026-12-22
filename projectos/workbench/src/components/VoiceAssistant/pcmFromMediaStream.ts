/**
 * Tap mono PCM from an existing MediaStream without opening a second capture.
 * Same live tracks keep a single macOS menu-bar mic indicator instead of flashing.
 */

export interface PcmTapHandle {
  stop: () => void
}

export interface PcmTapOptions {
  /** Preferred AudioContext sample rate. Browser may ignore; engine resamples. */
  sampleRate?: number
  /** ScriptProcessor buffer size (power of 2). Default 4096. */
  bufferSize?: number
  AudioContextImpl?: typeof AudioContext
}

/**
 * Create a PCM tap on `stream`. Invokes `onFrame` with Float32 mono samples in
 * [-1, 1] at the AudioContext's actual sample rate.
 */
export function createPcmTap(
  stream: MediaStream,
  onFrame: (samples: Float32Array, sampleRate: number) => void,
  options: PcmTapOptions = {},
): PcmTapHandle {
  const AudioContextImpl = options.AudioContextImpl ?? AudioContext
  if (typeof AudioContextImpl === 'undefined') {
    throw new Error('audio_context_unavailable')
  }

  const bufferSize = options.bufferSize ?? 4096
  const ctx = new AudioContextImpl(
    options.sampleRate != null ? { sampleRate: options.sampleRate } : undefined,
  )
  const source = ctx.createMediaStreamSource(stream)

  // ScriptProcessor is deprecated but universally available in Electron/Chromium
  // without a separate worklet asset URL — acceptable for a long-lived tap.
  const processor = ctx.createScriptProcessor(bufferSize, 1, 1)
  processor.onaudioprocess = (event: AudioProcessingEvent) => {
    const input = event.inputBuffer.getChannelData(0)
    // Copy — the underlying buffer is reused by the audio thread.
    onFrame(new Float32Array(input), ctx.sampleRate)
  }

  source.connect(processor)
  // Keep the processor graph alive without audible monitor output.
  const mute = ctx.createGain()
  mute.gain.value = 0
  processor.connect(mute)
  mute.connect(ctx.destination)

  void ctx.resume().catch(() => {
    /* autoplay / suspended policies — periodic check below will retry */
  })

  // macOS / Chromium can suspend an AudioContext when the window loses focus.
  // Poll and resume so KWS and dictation keep receiving frames without requiring
  // a user gesture — wake-word detection is specifically always-on.
  const resumeIntervalId = setInterval(() => {
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {})
    }
  }, 1000)

  return {
    stop() {
      clearInterval(resumeIntervalId)
      try {
        processor.onaudioprocess = null
        processor.disconnect()
        source.disconnect()
        mute.disconnect()
      } catch {
        /* already torn down */
      }
      void ctx.close().catch(() => undefined)
    },
  }
}
