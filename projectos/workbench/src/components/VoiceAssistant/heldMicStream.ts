/**
 * Shared microphone capture for always-on wake spotting and post-wake dictation.
 * One held MediaStream avoids a second getUserMedia while overlay dictation
 * reuses the same tracks. Tracks stop when no owners remain, so a shortcut-only
 * session releases the microphone (and the macOS menu-bar indicator) on close.
 */

export type MicStreamOwner = 'always-on' | 'dictation'

const owners = new Set<MicStreamOwner>()
let stream: MediaStream | null = null
let acquirePromise: Promise<MediaStream> | null = null

const DEFAULT_AUDIO_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
}

function isLive(candidate: MediaStream | null): candidate is MediaStream {
  return Boolean(
    candidate && candidate.getAudioTracks().some((track) => track.readyState === 'live'),
  )
}

function stopStream(candidate: MediaStream | null): void {
  candidate?.getTracks().forEach((track) => {
    try {
      track.stop()
    } catch {
      /* already stopped */
    }
  })
}

/** Current held stream, if any (may be ended). */
export function getHeldMicStream(): MediaStream | null {
  return stream
}

/** True when a live stream is already held — callers must not open a second capture. */
export function hasLiveHeldMicStream(): boolean {
  return isLive(stream)
}

export function listHeldMicStreamOwners(): MicStreamOwner[] {
  return [...owners]
}

/**
 * Acquire (or reuse) the shared mic stream for `owner`.
 * Reuses a live held stream without calling getUserMedia again.
 */
export async function acquireHeldMicStream(
  owner: MicStreamOwner,
  options: {
    getUserMediaFn?: typeof navigator.mediaDevices.getUserMedia
    audioConstraints?: MediaTrackConstraints
  } = {},
): Promise<MediaStream> {
  owners.add(owner)

  if (isLive(stream)) {
    return stream
  }

  if (acquirePromise) {
    const shared = await acquirePromise
    owners.add(owner)
    return shared
  }

  const getUserMediaFn =
    options.getUserMediaFn ??
    (typeof navigator !== 'undefined'
      ? navigator.mediaDevices?.getUserMedia?.bind(navigator.mediaDevices)
      : undefined)

  if (!getUserMediaFn) {
    owners.delete(owner)
    throw new Error('mic_unsupported')
  }

  acquirePromise = getUserMediaFn({
    audio: options.audioConstraints ?? DEFAULT_AUDIO_CONSTRAINTS,
  })
    .then((next) => {
      stopStream(stream)
      stream = next
      acquirePromise = null
      return next
    })
    .catch((error) => {
      acquirePromise = null
      owners.delete(owner)
      throw error
    })

  return acquirePromise
}

/**
 * Release one owner. Stops tracks only when no owners remain.
 */
export function releaseHeldMicStream(owner: MicStreamOwner): void {
  owners.delete(owner)
  if (owners.size > 0) return
  stopStream(stream)
  stream = null
  acquirePromise = null
}

/** Test helper: clear owners and stop any held stream. */
export function resetHeldMicStreamForTests(): void {
  owners.clear()
  stopStream(stream)
  stream = null
  acquirePromise = null
}
