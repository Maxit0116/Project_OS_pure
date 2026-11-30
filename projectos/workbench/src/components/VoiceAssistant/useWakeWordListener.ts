import { useEffect, useRef } from 'react'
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

  useEffect(() => {
    const shouldListen =
      alwaysOn &&
      !muted &&
      !overlayOpen &&
      micPermission === 'granted' &&
      isSpeechRecognitionSupported()

    if (!shouldListen) {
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
        onError: () => {
          if (disposed) return
          setWakeSpotterActive(false)
          setListeningStatus('permission_needed')
        },
        onEnd: () => {
          if (disposed) return
          setWakeSpotterActive(false)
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
  ])
}
