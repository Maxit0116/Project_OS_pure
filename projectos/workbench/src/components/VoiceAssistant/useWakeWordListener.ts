import { useEffect, useRef, useState } from 'react'
import { isDesktopApp } from '../../data/clientMode'
import { useVoiceAssistantStore } from '../../state/voiceAssistantStore'
import { useWorkbenchStore } from '../../state/workbenchStore'
import {
  createSpeechSession,
  isSpeechRecognitionSupported,
} from '../ChatPanel/voice/speechRecognition'
import {
  isLocalWhisperAvailable,
  preloadLocalWhisper,
  transcribeBlobLocally,
} from '../ChatPanel/voice/localWhisperTranscribe'
import { createWhisperWakeSpotter } from './createWhisperWakeSpotter'
import { matchesWakeWord, stripWakeWord } from './wakeWordMatch'
import {
  shouldPreferWhisperWakeSpotter,
  wakeSpotterLanguage,
} from './wakeSpotterLanguage'

/**
 * Always-on wake-word spotting.
 *
 * On the Electron desktop app, Chromium's Web Speech API does not ship Google's
 * recognition service, so spotting uses on-device Whisper over a single held
 * MediaStream (steady macOS mic indicator, no dual getUserMedia conflict).
 *
 * Two-effect design:
 *  1. Mic stream — held open for the entire always-on lifetime so the menu-bar
 *     indicator stays steady across overlay open/close and spotter restarts.
 *  2. Spotter — Whisper chunk loop (desktop) or Web Speech (browser fallback);
 *     stops while the conversation overlay is open.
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

  const speechSessionRef = useRef<ReturnType<typeof createSpeechSession> | null>(null)
  const whisperHandleRef = useRef<ReturnType<typeof createWhisperWakeSpotter> | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const restartTimerRef = useRef<number | null>(null)
  const wakeWordRef = useRef(wakeWord)
  wakeWordRef.current = wakeWord

  const [restartGen, setRestartGen] = useState(0)
  /** Bumps when the shared mic stream becomes ready for the spotter effect. */
  const [streamGen, setStreamGen] = useState(0)

  useEffect(() => {
    whisperHandleRef.current?.setWakeWord(wakeWord)
  }, [wakeWord])

  // ── Effect 1: hold one MediaStream for the always-on lifetime ────────────
  useEffect(() => {
    const canHold =
      alwaysOn &&
      !muted &&
      micPermission === 'granted' &&
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices?.getUserMedia)

    if (!canHold) {
      streamRef.current?.getTracks().forEach((track) => track.stop())
      streamRef.current = null
      return
    }

    let disposed = false
    void navigator.mediaDevices
      .getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      })
      .then((stream) => {
        if (disposed) {
          stream.getTracks().forEach((track) => track.stop())
          return
        }
        streamRef.current?.getTracks().forEach((track) => track.stop())
        streamRef.current = stream
        setStreamGen((g) => g + 1)
      })
      .catch(() => {
        if (!disposed) {
          setListeningStatus('permission_needed')
          setWakeSpotterActive(false)
        }
      })

    return () => {
      disposed = true
      streamRef.current?.getTracks().forEach((track) => track.stop())
      streamRef.current = null
    }
  }, [alwaysOn, muted, micPermission, setListeningStatus, setWakeSpotterActive])

  // ── Effect 2: wake-word spotter ──────────────────────────────────────────
  useEffect(() => {
    const preferWhisper = shouldPreferWhisperWakeSpotter({
      isDesktopApp: isDesktopApp(),
      isLocalWhisperAvailable: isLocalWhisperAvailable(),
      isSpeechRecognitionSupported: isSpeechRecognitionSupported(),
    })

    const shouldListen =
      alwaysOn &&
      !muted &&
      !overlayOpen &&
      micPermission === 'granted' &&
      (preferWhisper || isSpeechRecognitionSupported())

    if (!shouldListen) {
      if (restartTimerRef.current != null) {
        window.clearTimeout(restartTimerRef.current)
        restartTimerRef.current = null
      }
      whisperHandleRef.current?.stop()
      whisperHandleRef.current = null
      speechSessionRef.current?.stop()
      speechSessionRef.current = null
      setWakeSpotterActive(false)

      if (!alwaysOn) {
        setListeningStatus(overlayOpen ? 'conversation' : 'off')
      } else if (muted) {
        setListeningStatus(overlayOpen ? 'conversation' : 'muted')
      } else if (micPermission !== 'granted') {
        setListeningStatus(overlayOpen ? 'conversation' : 'permission_needed')
      } else if (overlayOpen) {
        setListeningStatus('conversation')
      } else if (!preferWhisper && !isSpeechRecognitionSupported()) {
        setListeningStatus('unavailable')
      }
      return
    }

    let disposed = false

    const startWhisperSpotter = () => {
      const stream = streamRef.current
      if (!stream) {
        // Stream effect still acquiring — status stays preparing until streamGen bumps.
        setListeningStatus('preparing')
        setWakeSpotterActive(false)
        return
      }

      setListeningStatus('preparing')
      preloadLocalWhisper()

      const handle = createWhisperWakeSpotter(
        stream,
        {
          onWake: (residual) => {
            if (disposed) return
            handle.stop()
            whisperHandleRef.current = null
            setWakeSpotterActive(false)
            invokeOverlay('wake', residual)
          },
          onStatus: (status) => {
            if (disposed) return
            if (status === 'listening') {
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
          onError: () => {
            if (disposed) return
            setWakeSpotterActive(false)
            setListeningStatus('unavailable')
          },
        },
        {
          wakeWord: wakeWordRef.current,
          // Omit language so Whisper auto-detects mixed zh/en wake phrases.
          transcribe: (blob) => transcribeBlobLocally(blob),
        },
      )
      whisperHandleRef.current = handle
    }

    const startWebSpeechSpotter = () => {
      let lastError: string | null = null
      const language = wakeSpotterLanguage(locale, wakeWordRef.current)

      try {
        const session = createSpeechSession(language, {
          onPartial: (text) => {
            if (disposed) return
            if (!matchesWakeWord(text, wakeWordRef.current)) return
            const residual = stripWakeWord(text, wakeWordRef.current)
            speechSessionRef.current?.stop()
            speechSessionRef.current = null
            setWakeSpotterActive(false)
            invokeOverlay('wake', residual || undefined)
          },
          onFinalSegment: (text) => {
            if (disposed) return
            if (!matchesWakeWord(text, wakeWordRef.current)) return
            const residual = stripWakeWord(text, wakeWordRef.current)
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

    if (preferWhisper) {
      startWhisperSpotter()
    } else {
      startWebSpeechSpotter()
    }

    return () => {
      disposed = true
      if (restartTimerRef.current != null) {
        window.clearTimeout(restartTimerRef.current)
        restartTimerRef.current = null
      }
      whisperHandleRef.current?.stop()
      whisperHandleRef.current = null
      speechSessionRef.current?.stop()
      speechSessionRef.current = null
      setWakeSpotterActive(false)
    }
  }, [
    alwaysOn,
    muted,
    overlayOpen,
    micPermission,
    locale,
    invokeOverlay,
    setWakeSpotterActive,
    setListeningStatus,
    restartGen,
    streamGen,
  ])
}
