import { pickRecorderMimeType } from '../ChatPanel/voice/batchRecorder'

/**
 * Record a finite audio chunk from an existing MediaStream without stopping
 * its tracks. Used by the always-on Whisper wake spotter so the macOS mic
 * indicator stays steady across chunk boundaries.
 */
export function recordStreamChunk(
  stream: MediaStream,
  durationMs: number,
  options: {
    MediaRecorderImpl?: typeof MediaRecorder
    setTimeoutFn?: typeof setTimeout
    clearTimeoutFn?: typeof clearTimeout
  } = {},
): Promise<Blob> {
  const MediaRecorderImpl = options.MediaRecorderImpl ?? MediaRecorder
  const setTimeoutFn = options.setTimeoutFn ?? setTimeout
  const clearTimeoutFn = options.clearTimeoutFn ?? clearTimeout

  if (typeof MediaRecorderImpl === 'undefined') {
    return Promise.reject(new Error('recorder_unsupported'))
  }

  const mimeType = pickRecorderMimeType()
  const recorder = mimeType
    ? new MediaRecorderImpl(stream, { mimeType })
    : new MediaRecorderImpl(stream)
  const chunks: Blob[] = []

  return new Promise<Blob>((resolve, reject) => {
    let settled = false
    let timer: ReturnType<typeof setTimeout> | null = null

    const finish = (blob: Blob) => {
      if (settled) return
      settled = true
      if (timer != null) clearTimeoutFn(timer)
      resolve(blob)
    }

    const fail = (error: Error) => {
      if (settled) return
      settled = true
      if (timer != null) clearTimeoutFn(timer)
      reject(error)
    }

    recorder.ondataavailable = (event: BlobEvent) => {
      if (event.data.size > 0) chunks.push(event.data)
    }
    recorder.onerror = () => fail(new Error('recorder_error'))
    recorder.onstop = () => {
      const type = mimeType || chunks[0]?.type || 'audio/webm'
      finish(new Blob(chunks, { type }))
    }

    try {
      recorder.start()
    } catch (error) {
      fail(error instanceof Error ? error : new Error('recorder_error'))
      return
    }

    timer = setTimeoutFn(() => {
      try {
        if (recorder.state !== 'inactive') recorder.stop()
        else finish(new Blob(chunks, { type: mimeType || 'audio/webm' }))
      } catch (error) {
        fail(error instanceof Error ? error : new Error('recorder_error'))
      }
    }, Math.max(200, durationMs))
  })
}
