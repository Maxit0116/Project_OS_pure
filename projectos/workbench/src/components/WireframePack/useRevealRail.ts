import { useCallback, useEffect, useRef, useState } from 'react'

const EXPAND_DELAY_MS = 220
const COLLAPSE_DELAY_MS = 280

function readPinned(storageKey: string): boolean {
  try {
    return window.localStorage.getItem(storageKey) === '1'
  } catch {
    return false
  }
}

function writePinned(storageKey: string, pinned: boolean) {
  try {
    if (pinned) window.localStorage.setItem(storageKey, '1')
    else window.localStorage.removeItem(storageKey)
  } catch {
    /* ignore quota / private mode */
  }
}

/**
 * Hover-reveal + pin rail, matching DiagramNotebookRail timing.
 */
export function useRevealRail(storageKey: string) {
  const [pinned, setPinned] = useState(() =>
    typeof window !== 'undefined' ? readPinned(storageKey) : false,
  )
  const [hoverOpen, setHoverOpen] = useState(false)
  const expandTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const collapseTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const revealed = pinned || hoverOpen

  useEffect(() => {
    return () => {
      if (expandTimer.current) clearTimeout(expandTimer.current)
      if (collapseTimer.current) clearTimeout(collapseTimer.current)
    }
  }, [])

  const clearExpandTimer = useCallback(() => {
    if (expandTimer.current) {
      clearTimeout(expandTimer.current)
      expandTimer.current = null
    }
  }, [])

  const clearCollapseTimer = useCallback(() => {
    if (collapseTimer.current) {
      clearTimeout(collapseTimer.current)
      collapseTimer.current = null
    }
  }, [])

  const onPointerEnter = useCallback(() => {
    clearCollapseTimer()
    if (pinned || hoverOpen) return
    clearExpandTimer()
    expandTimer.current = setTimeout(() => setHoverOpen(true), EXPAND_DELAY_MS)
  }, [clearCollapseTimer, clearExpandTimer, hoverOpen, pinned])

  const onPointerLeave = useCallback(() => {
    clearExpandTimer()
    if (pinned) return
    clearCollapseTimer()
    collapseTimer.current = setTimeout(() => setHoverOpen(false), COLLAPSE_DELAY_MS)
  }, [clearCollapseTimer, clearExpandTimer, pinned])

  const togglePin = useCallback(() => {
    setPinned((value) => {
      const next = !value
      writePinned(storageKey, next)
      if (next) setHoverOpen(true)
      return next
    })
  }, [storageKey])

  return {
    pinned,
    revealed,
    onPointerEnter,
    onPointerLeave,
    togglePin,
  }
}
