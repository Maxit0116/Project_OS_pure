import { useEffect } from 'react'
import { useVoiceAssistantStore } from '../../state/voiceAssistantStore'
import { eventMatchesShortcut } from './parseShortcut'

/**
 * Registers the customizable voice-assistant keyboard shortcut on window.
 * Invokes the same overlay as wake-word spotting.
 */
export function useVoiceShortcut(): void {
  const shortcut = useVoiceAssistantStore((s) => s.prefs.shortcut)
  const invokeOverlay = useVoiceAssistantStore((s) => s.invokeOverlay)
  const closeOverlay = useVoiceAssistantStore((s) => s.closeOverlay)
  const overlayOpen = useVoiceAssistantStore((s) => s.overlayOpen)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return
      const target = event.target as HTMLElement | null
      if (target) {
        const tag = target.tagName
        const editable =
          target.isContentEditable ||
          tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          tag === 'SELECT'
        // Allow the shortcut even from inputs — Siri-like invoke should win.
        void editable
      }

      if (!eventMatchesShortcut(event, shortcut)) return
      event.preventDefault()
      event.stopPropagation()
      if (overlayOpen) {
        closeOverlay()
      } else {
        invokeOverlay('shortcut')
      }
    }

    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [shortcut, invokeOverlay, closeOverlay, overlayOpen])
}
