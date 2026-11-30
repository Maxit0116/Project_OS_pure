import { useEffect, useRef, useState } from 'react'
import { useVoiceAssistantStore } from '../../state/voiceAssistantStore'
import { voiceLanguageFromLocale } from '../../preferences/voiceInput'
import { useWorkbenchStore } from '../../state/workbenchStore'
import {
  createSpeechSession,
  isSpeechRecognitionSupported,
} from '../ChatPanel/voice/speechRecognition'
import { matchesWakeWord, stripWakeWord } from './wakeWordMatch'

/**
 * Always-on wake-word spotting. Fully stops when always-on is disabled,
 * muted, permission missing, or the conversation overlay is open.
 *
 * Two-effect design:
 *  1. Anchor effect — holds a getUserMedia track open the entire time
 *     always-on is active so the macOS menu-bar mic indicator stays steady
 *     instead of flashing each time the SpeechRecognition session resets.
 *  2. Spotter effect — manages the SpeechRecognition session and restarts it
 *     after unexpected session death (network timeout, browser reset, etc.)
 *     while guarding against infinite loops on fatal permission errors.
 */
export function useWakeWordListener(): void {
  const alwaysOn = useVoiceAssistantStore((s) => s.prefs.alwaysOnListening)
  const muted = useVoiceAssistantStore((s) => s.prefs.muted)
  const wakeWord = useVoiceAssistantStore((s) => s.prefs.wakeWord)
  const overlayOpen = useVoiceAssistantStore((s) => s.overlayOpen)
  const micPermission = useVoiceAssistantStore((s) => s.micPermission)
  const invokeOverlay = useVoiceAssistantStore((s) => s.invokeOverlay)
  const setWakeSpotterActive = useVoiceAssistantStore((s) => s.setWakeSpotterActive)
  const setListeningStatus = useVoiceAssistantStore((s) => s.setListeningStatus)
  const locale = useWorkbenchStore((s) => s.locale)

  const sessionRef = useRef<ReturnType<typeof createSpeechSession> | null>(null)
  const anchorStreamRef = useRef<MediaStream | null>(null)
  const restartTimerRef = useRef<number | null>(null)

  /**
   * Incrementing this counter forces the spotter effect to re-run, which
   * creates a fresh SpeechRecognition session. Used by the onEnd handler to
   * recover from unexpected session death without changing any user-visible
   * preference dependency.
   */
  const [restartGen, setRestartGen] = useState(0)

  // ── Effect 1: Mic anchor ─────────────────────────────────────────────────
  // Keeps a getUserMedia audio track open the entire time always-on is
  // active. macOS counts the mic as "in use" for any live track, so the
  // menu-bar indicator shows as a steady dot rather than flashing on/off
  // whenever the SpeechRecognition engine internally resets its session.
  useEffect(() => {
    const canAnchor =
      alwaysOn &&
      !muted &&
      micPermission === 'granted' &&
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices?.getUserMedia)

    if (!canAnchor) {
      anchorStreamRef.current?.getTracks().forEach((t) => t.stop())
      anchorStreamRef.current = null
      return
    }

    let disposed = false
    void navigator.mediaDevices
      .getUserMedia({ audio: true })
      .then((stream) => {
        if (disposed) {
          stream.getTracks().forEach((t) => t.stop())
          return
        }
        // Replace any stale anchor (e.g. permission was revoked and re-granted)
        anchorStreamRef.current?.getTracks().forEach((t) => t.stop())
        anchorStreamRef.current = stream
      })
      .catch(() => {
        // Permission revoked at OS level — the SpeechRecognition session will
        // report its own error; we just don't hold an anchor.
      })

    return () => {
      disposed = true
      anchorStreamRef.current?.getTracks().forEach((t) => t.stop())
      anchorStreamRef.current = null
    }
  }, [alwaysOn, muted, micPermission])

  // ── Effect 2: Wake-word spotter ──────────────────────────────────────────
  useEffect(() => {
    const shouldListen =
      alwaysOn &&
      !muted &&
      !overlayOpen &&
      micPermission === 'granted' &&
      isSpeechRecognitionSupported()

    if (!shouldListen) {
      if (restartTimerRef.current != null) {
        window.clearTimeout(restartTimerRef.current)
        restartTimerRef.current = null
      }
      sessionRef.current?.stop()
      sessionRef.current = null
      setWakeSpotterActive(false)
      if (!alwaysOn) {
        setListeningStatus(overlayOpen ? 'conversation' : 'off')
      } else if (muted) {
        setListeningStatus(overlayOpen ? 'conversation' : 'muted')
      } else if (micPermission !== 'granted') {
        setListeningStatus(overlayOpen ? 'conversation' : 'permission_needed')
      }
      return
    }

    const language = voiceLanguageFromLocale(locale)
    let disposed = false
    // Track the last error so onEnd can decide whether to restart
    let lastError: string | null = null

    try {
      const session = createSpeechSession(language, {
        onPartial: () => {
          /* wake matching uses final segments for stability */
        },
        onFinalSegment: (text) => {
          if (disposed) return
          if (!matchesWakeWord(text, wakeWord)) return
          const residual = stripWakeWord(text, wakeWord)
          sessionRef.current?.stop()
          sessionRef.current = null
          setWakeSpotterActive(false)
          invokeOverlay('wake', residual || undefined)
        },
        onError: (err) => {
          if (disposed) return
          lastError = err
          setWakeSpotterActive(false)
          setListeningStatus('permission_needed')
        },
        onEnd: () => {
          if (disposed) return
          setWakeSpotterActive(false)
          // After a permission or unrecoverable service error, do not loop —
          // the user must re-enable always-on in Settings after granting access.
          if (lastError === 'not-allowed' || lastError === 'service-not-available') {
            return
          }
          // Session died for a recoverable reason (network glitch, browser
          // session timeout, etc.). Schedule a restart so the spotter stays
          // alive without tight-looping.
          restartTimerRef.current = window.setTimeout(() => {
            if (!disposed) setRestartGen((g) => g + 1)
          }, 500)
        },
      })
      sessionRef.current = session
      session.start()
      setWakeSpotterActive(true)
      setListeningStatus('listening')
    } catch {
      setWakeSpotterActive(false)
      setListeningStatus('permission_needed')
    }

    return () => {
      disposed = true
      if (restartTimerRef.current != null) {
        window.clearTimeout(restartTimerRef.current)
        restartTimerRef.current = null
      }
      sessionRef.current?.stop()
      sessionRef.current = null
      setWakeSpotterActive(false)
    }
  }, [
    alwaysOn,
    muted,
    wakeWord,
    overlayOpen,
    micPermission,
    locale,
    invokeOverlay,
    setWakeSpotterActive,
    setListeningStatus,
    restartGen,
  ])
}
