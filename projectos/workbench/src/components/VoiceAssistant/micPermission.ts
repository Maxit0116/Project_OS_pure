import { hasLiveHeldMicStream } from './heldMicStream'

export type MicPermissionState = 'unknown' | 'granted' | 'denied' | 'prompt' | 'unsupported'

/** True when capture must not be attempted (denied or no microphone API). */
export function isMicCaptureBlocked(state: MicPermissionState): boolean {
  return state === 'denied' || state === 'unsupported'
}

export function micPermissionFromCaptureError(error: unknown): MicPermissionState {
  if (error instanceof Error && error.message === 'mic_unsupported') {
    return 'unsupported'
  }
  const name = error instanceof DOMException ? error.name : ''
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'denied'
  }
  if (name === 'NotFoundError') return 'unsupported'
  return 'denied'
}

export async function queryMicrophonePermission(): Promise<MicPermissionState> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return 'unsupported'
  }
  try {
    if (navigator.permissions?.query) {
      const status = await navigator.permissions.query({
        name: 'microphone' as PermissionName,
      })
      if (status.state === 'granted') return 'granted'
      if (status.state === 'denied') return 'denied'
      return 'prompt'
    }
  } catch {
    /* Permissions API may reject microphone name in some browsers */
  }
  return 'unknown'
}

/**
 * Resolve microphone permission without leaving a live capture behind.
 *
 * A live held stream already proves access. When the Permissions API reports
 * granted or denied, skip the throwaway getUserMedia probe so macOS does not
 * flash the menu-bar microphone indicator. Only prompt/unknown still opens a
 * short-lived stream, then immediately stops it.
 */
export async function requestMicrophonePermission(): Promise<MicPermissionState> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return 'unsupported'
  }
  if (hasLiveHeldMicStream()) return 'granted'

  const queried = await queryMicrophonePermission()
  if (queried === 'granted' || queried === 'denied' || queried === 'unsupported') {
    return queried
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    stream.getTracks().forEach((track) => track.stop())
    return 'granted'
  } catch (error) {
    return micPermissionFromCaptureError(error)
  }
}
