import type { Locale } from '../../i18n/types'
import { normalizeWakePhrase } from './wakeWordMatch'

/**
 * Choose a SpeechRecognition language hint for the browser Web Speech fallback.
 *
 * Desktop always-on spotting uses dedicated KWS (sherpa-onnx), not Whisper and
 * not Web Speech. When a language *is* needed (browser Web Speech), prefer
 * English if the wake phrase is Latin-script so a Chinese UI locale does not
 * force zh ASR over "Hey Pure".
 */
export function wakeSpotterLanguage(locale: Locale, wakeWord: string): string {
  const needle = normalizeWakePhrase(wakeWord)
  const latinHeavy = /^[a-z0-9\s]+$/.test(needle) && /[a-z]/.test(needle)
  if (latinHeavy) return 'en-US'

  if (typeof navigator !== 'undefined') {
    const nav = navigator.language
    if (locale === 'zh' || nav.startsWith('zh')) {
      return nav.startsWith('zh') ? nav : 'zh-CN'
    }
    if (nav) return nav
  }
  return locale === 'zh' ? 'zh-CN' : 'en-US'
}

/**
 * True when desktop should prefer on-device KWS over Web Speech.
 * Whisper is not used for always-on spotting.
 */
export function shouldPreferDesktopKws(options: {
  isDesktopApp: boolean
  isLocalKwsAvailable: boolean
}): boolean {
  return options.isDesktopApp && options.isLocalKwsAvailable
}

/**
 * Always-on KWS / Web Speech must pause while the conversation overlay is open
 * so post-wake Whisper dictation can use the held mic without fighting the spotter.
 * Resume when the overlay closes (and always-on is still enabled).
 *
 * `micGranted` means capture may be attempted: granted, prompt, or unknown.
 * Denied / unsupported stay blocked. Electron often reports unknown after a
 * prior grant, so requiring a fresh granted query would keep always-on from
 * starting until a throwaway getUserMedia probe.
 */
export function shouldRunWakeSpotter(options: {
  alwaysOn: boolean
  muted: boolean
  overlayOpen: boolean
  micGranted: boolean
  spotterAvailable: boolean
}): boolean {
  return (
    options.alwaysOn &&
    !options.muted &&
    !options.overlayOpen &&
    options.micGranted &&
    options.spotterAvailable
  )
}

/** Hold the always-on mic only while wake spotting is actually enabled. */
export function shouldHoldAlwaysOnMicStream(options: {
  alwaysOn: boolean
  muted: boolean
  micBlocked: boolean
  captureAvailable: boolean
}): boolean {
  return (
    options.alwaysOn &&
    !options.muted &&
    !options.micBlocked &&
    options.captureAvailable
  )
}
