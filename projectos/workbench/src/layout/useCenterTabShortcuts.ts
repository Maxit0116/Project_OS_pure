import { useEffect } from 'react'
import { useWorkbenchStore } from '../state/workbenchStore'

/**
 * Cmd/Ctrl+Shift+[ / ] cycles open center tabs.
 * Cmd/Ctrl+W for closable tabs is handled via the app-menu close-editor command.
 */
export function useCenterTabShortcuts(): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.repeat) return
      if (!(event.metaKey || event.ctrlKey) || !event.shiftKey || event.altKey) return
      if (useWorkbenchStore.getState().phase !== 'ready') return

      const bracketLeft =
        event.code === 'BracketLeft' || event.key === '[' || event.key === '{'
      const bracketRight =
        event.code === 'BracketRight' || event.key === ']' || event.key === '}'
      if (!bracketLeft && !bracketRight) return

      event.preventDefault()
      useWorkbenchStore.getState().cycleCenterTab(bracketLeft ? -1 : 1)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
}
