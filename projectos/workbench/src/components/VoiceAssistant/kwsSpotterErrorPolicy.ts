/**
 * How the always-on KWS spotter should react to createKwsWakeSpotter errors.
 *
 * Persistent engine *init* failures (missing/invalid model, unknown keyword
 * tokens, WASM abort) must settle on `unavailable` — never tight-loop every
 * 1s, and never bounce through `preparing` in the same fail() turn (that
 * flash shows/hides the Settings permission-help row).
 *
 * True runtime transients may still retry with exponential backoff.
 */

export type KwsSpotterErrorCode =
  | 'model_failed'
  | 'engine_error'
  | 'mic_lost'
  | 'audio_unavailable'

export type KwsSpotterErrorDisposition =
  | { kind: 'permanent'; status: 'unavailable' }
  | { kind: 'retry'; status: 'unavailable'; delayMs: number }

const RETRYABLE: ReadonlySet<KwsSpotterErrorCode> = new Set([
  'mic_lost',
  'audio_unavailable',
])

const BASE_RETRY_MS = 1000
const MAX_RETRY_MS = 8000

/** Delay for attempt `attempt` (0-based) before the next start. */
export function kwsSpotterRetryDelayMs(attempt: number): number {
  const exp = Math.max(0, Math.floor(attempt))
  return Math.min(BASE_RETRY_MS * 2 ** exp, MAX_RETRY_MS)
}

/**
 * Classify a KWS spotter error. Always reports status `unavailable` so
 * `onError` and `onStatus('unavailable')` from `fail()` agree and do not
 * fight (no preparing→unavailable flash in one fail turn).
 */
export function disposeKwsSpotterError(
  code: KwsSpotterErrorCode,
  attempt = 0,
): KwsSpotterErrorDisposition {
  if (!RETRYABLE.has(code)) {
    return { kind: 'permanent', status: 'unavailable' }
  }
  return {
    kind: 'retry',
    status: 'unavailable',
    delayMs: kwsSpotterRetryDelayMs(attempt),
  }
}
