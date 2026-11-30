export type MicPermissionState = 'unknown' | 'granted' | 'denied' | 'prompt' | 'unsupported'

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
 * Prompt the browser/OS for microphone access and immediately release the track.
 * Returns the resulting permission state.
 */
export async function requestMicrophonePermission(): Promise<MicPermissionState> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return 'unsupported'
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    stream.getTracks().forEach((track) => track.stop())
    return 'granted'
  } catch (error) {
    const name = error instanceof DOMException ? error.name : ''
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      return 'denied'
    }
    if (name === 'NotFoundError') return 'unsupported'
    return 'denied'
  }
}
