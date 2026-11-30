/**
 * Post-wake preroll handoff.
 *
 * KWS stops its own PCM inference the instant it hears "Hey Pure", but the
 * growing-window dictation session that transcribes the command into the
 * overlay composer only starts a few hundred ms later (React commit +
 * requestMicAccess + acquireHeldMicStream). Any speech the user utters in that
 * window — i.e. the command spoken right after the wake phrase — would be lost.
 *
 * To bridge that gap the KWS spotter does not tear its PCM tap down on wake:
 * it keeps capturing into a short rolling buffer and hands a {@link WakePrerollHandle}
 * to this module. The dictation session consumes it on its first listen and
 * seeds Whisper with the captured PCM so nothing between the wake word and the
 * first live dictation frame is dropped.
 *
 * This is a one-shot handoff (wake → first dictation listen). The shortcut and
 * settings-test invoke paths never arm it, so they simply see `null`.
 */

export interface WakePrerollHandle {
  /**
   * Snapshot the captured native-rate PCM and stop the underlying tap. Returns
   * `null` when nothing was captured. Idempotent: a second call returns `null`.
   */
  take: () => { samples: Float32Array; sampleRate: number } | null
  /** Stop the underlying tap and discard any captured PCM. Idempotent. */
  stop: () => void
}

/**
 * Backstop: if a handed-off tap is never consumed or discarded (e.g. the overlay
 * closes before dictation starts), stop it after this long so the mic tap does
 * not leak. Dictation normally consumes within a few hundred ms.
 */
const PREROLL_SAFETY_TIMEOUT_MS = 15000

let armed: WakePrerollHandle | null = null
let safetyTimer: ReturnType<typeof setTimeout> | null = null

function clearSafetyTimer(): void {
  if (safetyTimer != null) {
    clearTimeout(safetyTimer)
    safetyTimer = null
  }
}

/** Arm the handoff with a live preroll handle. Replacing an existing one stops it. */
export function armWakePreroll(handle: WakePrerollHandle): void {
  if (armed && armed !== handle) {
    armed.stop()
  }
  clearSafetyTimer()
  armed = handle
  safetyTimer = setTimeout(() => {
    discardWakePreroll()
  }, PREROLL_SAFETY_TIMEOUT_MS)
}

/**
 * Consume the armed preroll: returns its captured native PCM (and stops the tap),
 * or `null` when nothing is armed. Clears the armed handle either way.
 */
export function consumeWakePreroll(): { samples: Float32Array; sampleRate: number } | null {
  const handle = armed
  armed = null
  clearSafetyTimer()
  if (!handle) return null
  return handle.take()
}

/** Discard the armed preroll without reading it (stops the tap). */
export function discardWakePreroll(): void {
  const handle = armed
  armed = null
  clearSafetyTimer()
  handle?.stop()
}

export function hasArmedWakePreroll(): boolean {
  return armed != null
}

/** Test helper: clear any armed preroll between unit tests. */
export function resetWakePrerollForTests(): void {
  discardWakePreroll()
}
