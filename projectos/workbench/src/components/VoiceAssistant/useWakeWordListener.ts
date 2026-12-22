import { useEffect, useRef, useState } from 'react'
import { isDesktopApp } from '../../data/clientMode'
import { DEFAULT_VOICE_WAKE_WORD } from '../../preferences/voiceAssistant'
import { useVoiceAssistantStore } from '../../state/voiceAssistantStore'
import { useWorkbenchStore } from '../../state/workbenchStore'
import {
  createSpeechSession,
  isSpeechRecognitionSupported,
} from '../ChatPanel/voice/speechRecognition'
import { createKwsWakeSpotter } from './createKwsWakeSpotter'
import {
  acquireHeldMicStream,
  releaseHeldMicStream,
} from './heldMicStream'
import { isLocalKwsRuntimeAvailable } from './kwsModelLoader'
import { disposeKwsSpotterError } from './kwsSpotterErrorPolicy'
import {
  isMicCaptureBlocked,
  micPermissionFromCaptureError,
} from './micPermission'
import { armWakePreroll } from './wakePreroll'
import { matchesWakeWord, stripWakeWord } from './wakeWordMatch'
import {
  shouldHoldAlwaysOnMicStream,
  shouldPreferDesktopKws,
  shouldRunWakeSpotter,
  wakeSpotterLanguage,
} from './wakeSpotterLanguage'

/**
 * Always-on wake-word spotting.
 *
 * On the Electron desktop app, Chromium's Web Speech API does not ship Google's
 * recognition service, so spotting uses dedicated on-device keyword spotting
 * (sherpa-onnx via @sherpaw/kws) over a single held MediaStream — continuous
 * PCM, steady macOS mic indicator, fixed phrase "Hey Pure".
 *
 * Browser fallback may still use Web Speech. Post-wake conversation ASR uses
 * on-device Whisper dictation (see useVoiceDictation); Whisper is not the
 * always-on spotter.
 *
 * Two-effect design:
 *  1. Mic stream — held open only while always-on is enabled and unmuted, via
 *     heldMicStream so dictation can reuse the same tracks (no second
 *     getUserMedia). Shortcut-only sessions never take this owner, so the
 *     macOS menu-bar indicator stays off until the overlay actually listens.
 *  2. Spotter — KWS (desktop) or Web Speech (browser); stops while the
 *     conversation overlay is open (pauses during post-wake dictation).
 */
export function useWakeWordListener(): void {
  const alwaysOn = useVoiceAssistantStore((s) => s.prefs.alwaysOnListening)
  const muted = useVoiceAssistantStore((s) => s.prefs.muted)
  const overlayOpen = useVoiceAssistantStore((s) => s.overlayOpen)
  const micPermission = useVoiceAssistantStore((s) => s.micPermission)
  const micBlocked = isMicCaptureBlocked(micPermission)
  const invokeOverlay = useVoiceAssistantStore((s) => s.invokeOverlay)
  const setWakeSpotterActive = useVoiceAssistantStore((s) => s.setWakeSpotterActive)
  const setListeningStatus = useVoiceAssistantStore((s) => s.setListeningStatus)
  const setMicPermission = useVoiceAssistantStore((s) => s.setMicPermission)
  const locale = useWorkbenchStore((s) => s.locale)

  const speechSessionRef = useRef<ReturnType<typeof createSpeechSession> | null>(null)
  const kwsHandleRef = useRef<ReturnType<typeof createKwsWakeSpotter> | null>(null)
  const restartTimerRef = useRef<number | null>(null)
  /** Consecutive transient KWS failures — drives backoff; reset on listening. */
  const kwsRetryAttemptRef = useRef(0)

  const [restartGen, setRestartGen] = useState(0)
  /** Bumps when the shared mic stream becomes ready for the spotter effect. */
  const [streamGen, setStreamGen] = useState(0)

  // ── Effect 1: hold one MediaStream for the always-on lifetime ────────────
  useEffect(() => {
    const canHold = shouldHoldAlwaysOnMicStream({
      alwaysOn,
      muted,
      micBlocked,
      captureAvailable:
        typeof navigator !== 'undefined' &&
        Boolean(navigator.mediaDevices?.getUserMedia),
    })

    if (!canHold) {
      releaseHeldMicStream('always-on')
      return
    }

    let disposed = false
    void acquireHeldMicStream('always-on')
      .then(() => {
        if (disposed) {
          releaseHeldMicStream('always-on')
          return
        }
        setMicPermission('granted')
        setStreamGen((g) => g + 1)
      })
      .catch((error: unknown) => {
        if (!disposed) {
          setMicPermission(micPermissionFromCaptureError(error))
          setListeningStatus('permission_needed')
          setWakeSpotterActive(false)
        }
      })

    return () => {
      disposed = true
      releaseHeldMicStream('always-on')
    }
  }, [
    alwaysOn,
    muted,
    micBlocked,
    setListeningStatus,
    setMicPermission,
    setWakeSpotterActive,
  ])

  // ── Effect 2: wake-word spotter ──────────────────────────────────────────
  useEffect(() => {
    const preferKws = shouldPreferDesktopKws({
      isDesktopApp: isDesktopApp(),
      isLocalKwsAvailable: isLocalKwsRuntimeAvailable(),
    })

    // Pause KWS / Web Speech while the overlay (and post-wake dictation) is open.
    const shouldListen = shouldRunWakeSpotter({
      alwaysOn,
      muted,
      overlayOpen,
      micGranted: !micBlocked,
      spotterAvailable: preferKws || isSpeechRecognitionSupported(),
    })

    if (!shouldListen) {
      if (restartTimerRef.current != null) {
        window.clearTimeout(restartTimerRef.current)
        restartTimerRef.current = null
      }
      kwsHandleRef.current?.stop()
      kwsHandleRef.current = null
      speechSessionRef.current?.stop()
      speechSessionRef.current = null
      setWakeSpotterActive(false)
      kwsRetryAttemptRef.current = 0

      if (!alwaysOn) {
        setListeningStatus(overlayOpen ? 'conversation' : 'off')
      } else if (muted) {
        setListeningStatus(overlayOpen ? 'conversation' : 'muted')
      } else if (micBlocked) {
        setListeningStatus(overlayOpen ? 'conversation' : 'permission_needed')
      } else if (overlayOpen) {
        setListeningStatus('conversation')
      } else if (!preferKws && !isSpeechRecognitionSupported()) {
        setListeningStatus('unavailable')
      }
      return
    }

    let disposed = false

    const startKwsSpotter = async () => {
      let stream
      try {
        stream = await acquireHeldMicStream('always-on')
      } catch (error: unknown) {
        if (!disposed) {
          setMicPermission(micPermissionFromCaptureError(error))
          setListeningStatus('permission_needed')
          setWakeSpotterActive(false)
        }
        return
      }
      if (disposed) return

      setListeningStatus('preparing')

      const handle = createKwsWakeSpotter(stream, {
        onWake: (preroll) => {
          if (disposed) {
            // Effect is tearing down — drop the still-live preroll tap.
            preroll?.stop()
            handle.stop()
            return
          }
          // The KWS tap stays live inside `preroll` to capture the command
          // spoken during the handoff; detach the ref so effect teardown does
          // not stop it, and let dictation consume it on its first listen.
          kwsHandleRef.current = null
          setWakeSpotterActive(false)
          if (preroll) {
            armWakePreroll(preroll)
          }
          invokeOverlay('wake')
        },
        onStatus: (status) => {
          if (disposed) return
          if (status === 'listening') {
            kwsRetryAttemptRef.current = 0
            setWakeSpotterActive(true)
            setListeningStatus('listening')
          } else if (status === 'preparing') {
            setWakeSpotterActive(false)
            setListeningStatus('preparing')
          } else if (status === 'unavailable') {
            setWakeSpotterActive(false)
            setListeningStatus('unavailable')
          }
        },
        onError: (code) => {
          if (disposed) return
          setWakeSpotterActive(false)
          // fail() also calls onStatus('unavailable'). Keep the same status
          // here so we never bounce preparing↔unavailable in one fail turn
          // (that flash toggles the Settings permission-help row).
          const disposition = disposeKwsSpotterError(code, kwsRetryAttemptRef.current)
          setListeningStatus(disposition.status)
          if (disposition.kind !== 'retry') {
            // Persistent init failures (model_failed, engine_error) settle —
            // do not 1s-loop restartGen.
            return
          }
          kwsRetryAttemptRef.current += 1
          restartTimerRef.current = window.setTimeout(() => {
            if (!disposed) setRestartGen((g) => g + 1)
          }, disposition.delayMs)
        },
      })
      kwsHandleRef.current = handle
    }

    const startWebSpeechSpotter = () => {
      let lastError: string | null = null
      const wakeWord = DEFAULT_VOICE_WAKE_WORD
      const language = wakeSpotterLanguage(locale, wakeWord)

      try {
        const session = createSpeechSession(language, {
          onPartial: (text) => {
            if (disposed) return
            if (!matchesWakeWord(text, wakeWord)) return
            const residual = stripWakeWord(text, wakeWord)
            speechSessionRef.current?.stop()
            speechSessionRef.current = null
            setWakeSpotterActive(false)
            invokeOverlay('wake', residual || undefined)
          },
          onFinalSegment: (text) => {
            if (disposed) return
            if (!matchesWakeWord(text, wakeWord)) return
            const residual = stripWakeWord(text, wakeWord)
            speechSessionRef.current?.stop()
            speechSessionRef.current = null
            setWakeSpotterActive(false)
            invokeOverlay('wake', residual || undefined)
          },
          onError: (err) => {
            if (disposed) return
            lastError = err
            setWakeSpotterActive(false)
            if (err === 'not-allowed') {
              setListeningStatus('permission_needed')
            } else if (
              err === 'service-not-available' ||
              err === 'network' ||
              err === 'audio-capture'
            ) {
              setListeningStatus('unavailable')
            } else {
              setListeningStatus('permission_needed')
            }
          },
          onEnd: () => {
            if (disposed) return
            setWakeSpotterActive(false)
            if (
              lastError === 'not-allowed' ||
              lastError === 'service-not-available'
            ) {
              return
            }
            restartTimerRef.current = window.setTimeout(() => {
              if (!disposed) setRestartGen((g) => g + 1)
            }, 500)
          },
        })
        speechSessionRef.current = session
        session.start()
        setWakeSpotterActive(true)
        setListeningStatus('listening')
      } catch {
        setWakeSpotterActive(false)
        setListeningStatus('unavailable')
      }
    }

    if (preferKws) {
      void startKwsSpotter()
    } else {
      startWebSpeechSpotter()
    }

    return () => {
      disposed = true
      if (restartTimerRef.current != null) {
        window.clearTimeout(restartTimerRef.current)
        restartTimerRef.current = null
      }
      kwsHandleRef.current?.stop()
      kwsHandleRef.current = null
      speechSessionRef.current?.stop()
      speechSessionRef.current = null
      setWakeSpotterActive(false)
    }
  }, [
    alwaysOn,
    muted,
    overlayOpen,
    micBlocked,
    locale,
    invokeOverlay,
    setWakeSpotterActive,
    setListeningStatus,
    setMicPermission,
    restartGen,
    streamGen,
  ])
}
