import { useEffect, useRef } from 'react'
import { isLocalWhisperAvailable } from '../ChatPanel/voice/localWhisperTranscribe'
import { useVoiceAssistantStore } from '../../state/voiceAssistantStore'
import type { WhisperDictationHandle } from './createWhisperDictationSession'
import { createGrowingWindowDictationSession, resampleTo16k } from './growingWindowDictation'
import {
  acquireHeldMicStream,
  hasLiveHeldMicStream,
  releaseHeldMicStream,
} from './heldMicStream'
import {
  isMicCaptureBlocked,
  micPermissionFromCaptureError,
} from './micPermission'
import { consumeWakePreroll, discardWakePreroll } from './wakePreroll'

let activeFinishNow: (() => void) | null = null

/** Explicit “I’m done” / 「我说完了」 from the overlay. */
export function finishVoiceDictationNow(): void {
  if (activeFinishNow) {
    activeFinishNow()
    return
  }
  useVoiceAssistantStore.getState().finishDictationUtterance()
}

/**
 * Auto-starts on-device Whisper dictation whenever the voice overlay opens
 * (shortcut or Hey Pure). Reuses the held always-on MediaStream when present
 * so macOS does not get a second getUserMedia / flashing mic indicator.
 * Shortcut sessions own the stream only while the overlay is open.
 *
 * After each end-of-utterance (silence or I’m-done), a new listen starts while
 * the overlay stays open so the user can revise by speaking again.
 *
 * KWS is already paused by useWakeWordListener while overlayOpen is true.
 */
export function useVoiceDictation(): void {
  const overlayOpen = useVoiceAssistantStore((s) => s.overlayOpen)
  const dictationSessionId = useVoiceAssistantStore((s) => s.dictationSessionId)
  const applyDictationTranscript = useVoiceAssistantStore((s) => s.applyDictationTranscript)
  const finishDictationUtterance = useVoiceAssistantStore((s) => s.finishDictationUtterance)
  const setDictationPhase = useVoiceAssistantStore((s) => s.setDictationPhase)
  const setMicPermission = useVoiceAssistantStore((s) => s.setMicPermission)

  const handleRef = useRef<WhisperDictationHandle | null>(null)
  const restartTimerRef = useRef<number | null>(null)

  useEffect(() => {
    if (!overlayOpen) {
      if (restartTimerRef.current != null) {
        window.clearTimeout(restartTimerRef.current)
        restartTimerRef.current = null
      }
      handleRef.current?.stop()
      handleRef.current = null
      activeFinishNow = null
      discardWakePreroll()
      releaseHeldMicStream('dictation')
      setDictationPhase('idle')
      return
    }

    if (!isLocalWhisperAvailable()) {
      discardWakePreroll()
      setDictationPhase('unavailable')
      return
    }

    let disposed = false
    let listenGeneration = 0
    // Wake preroll is a one-shot handoff — only the first listen of this overlay
    // session seeds Whisper with the audio captured during the KWS handoff.
    let prerollConsumed = false

    const clearRestart = () => {
      if (restartTimerRef.current != null) {
        window.clearTimeout(restartTimerRef.current)
        restartTimerRef.current = null
      }
    }

    const startListen = async () => {
      const gen = ++listenGeneration
      setDictationPhase('starting')

      const permission = useVoiceAssistantStore.getState().micPermission
      if (isMicCaptureBlocked(permission) && !hasLiveHeldMicStream()) {
        setDictationPhase('unavailable')
        return
      }

      // Prefer the already-held always-on stream — acquireHeldMicStream reuses it
      // without a second getUserMedia when hasLiveHeldMicStream() is true.
      // Do not probe permission with a throwaway capture first: that extra
      // open/stop cycle flashes the macOS menu-bar microphone indicator.
      const reused = hasLiveHeldMicStream()
      let stream: MediaStream
      try {
        stream = await acquireHeldMicStream('dictation')
        setMicPermission('granted')
      } catch (error: unknown) {
        if (!disposed && gen === listenGeneration) {
          setMicPermission(micPermissionFromCaptureError(error))
          setDictationPhase('unavailable')
        }
        return
      }
      if (disposed || gen !== listenGeneration) {
        releaseHeldMicStream('dictation')
        return
      }
      void reused

      // Drain the wake preroll right before the live tap starts so the command
      // spoken during the KWS→dictation handoff is not lost. Only the first
      // listen consumes it; restarts for revision start clean.
      let prerollSamples16k: Float32Array | undefined
      if (!prerollConsumed) {
        prerollConsumed = true
        const raw = consumeWakePreroll()
        if (raw && raw.samples.length > 0) {
          prerollSamples16k = resampleTo16k(raw.samples, raw.sampleRate)
        }
      }

      // New listen segment: keep prior draft for revision, but the session transcript
      // starts empty and appends via applyDictationTranscript with merge in the store.
      const baseDraft = useVoiceAssistantStore.getState().composerDraft.trim()

      const handle = createGrowingWindowDictationSession(
        stream,
        {
          onTranscript: (text) => {
            if (disposed || gen !== listenGeneration) return
            const merged = baseDraft ? `${baseDraft} ${text}`.trim() : text
            applyDictationTranscript(merged)
          },
          onStatus: (status) => {
            if (disposed || gen !== listenGeneration) return
            if (status === 'listening') setDictationPhase('listening')
            else if (status === 'preparing') setDictationPhase('starting')
            else if (status === 'unavailable') setDictationPhase('unavailable')
          },
          onUtteranceEnd: (segmentText) => {
            if (disposed || gen !== listenGeneration) return
            handleRef.current = null
            activeFinishNow = null
            const merged = segmentText.trim()
              ? baseDraft
                ? `${baseDraft} ${segmentText}`.trim()
                : segmentText.trim()
              : useVoiceAssistantStore.getState().composerDraft
            finishDictationUtterance(merged)
            // Restart listening for revision / next utterance while overlay stays open.
            clearRestart()
            restartTimerRef.current = window.setTimeout(() => {
              if (!disposed) void startListen()
            }, 400)
          },
          onError: () => {
            if (disposed || gen !== listenGeneration) return
            setDictationPhase('unavailable')
          },
        },
        prerollSamples16k ? { prerollSamples16k } : undefined,
      )
      handleRef.current = handle
      activeFinishNow = () => handle.finishNow()
    }

    void startListen()

    return () => {
      disposed = true
      clearRestart()
      handleRef.current?.stop()
      handleRef.current = null
      activeFinishNow = null
      // Release a preroll tap that was never consumed (e.g. torn down mid-handoff).
      if (!prerollConsumed) discardWakePreroll()
      releaseHeldMicStream('dictation')
    }
  }, [
    overlayOpen,
    dictationSessionId,
    applyDictationTranscript,
    finishDictationUtterance,
    setDictationPhase,
    setMicPermission,
  ])
}
