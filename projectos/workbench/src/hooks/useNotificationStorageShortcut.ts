import { useEffect } from 'react'
import { useNotificationCenterStore } from '../state/notificationCenterStore'

/**
 * Mac-like Notification Center toggle: ⌘⇧N (macOS) / Ctrl+Shift+N (elsewhere).
 */
export function useNotificationStorageShortcut() {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase()
      if (key !== 'n') return
      if (!event.shiftKey) return
      if (!(event.metaKey || event.ctrlKey)) return
      // Avoid stealing browser "incognito window" style chords when only Ctrl+Shift+N
      // without meta on mac — prefer meta on Apple, ctrl elsewhere is fine for Electron.
      event.preventDefault()
      event.stopPropagation()
      useNotificationCenterStore.getState().toggleStorageCenter()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
}
