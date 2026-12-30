import { useEffect } from 'react'
import './resizeCursor.css'

interface CursorLock {
  cursor: string
}

const locks: CursorLock[] = []

function render() {
  const html = document.documentElement
  if (!html) return
  const active = locks[locks.length - 1]
  if (active) {
    html.style.setProperty('--resize-gesture-cursor', active.cursor)
    html.setAttribute('data-resize-gesture-cursor', '')
  } else {
    html.removeAttribute('data-resize-gesture-cursor')
    html.style.removeProperty('--resize-gesture-cursor')
  }
}

/** Keep the resize cursor visible across every element until the gesture ends. */
export function lockResizeCursor(cursor: string): () => void {
  if (typeof document === 'undefined' || !document.documentElement) return () => {}
  const lock = { cursor }
  locks.push(lock)
  render()
  return () => {
    const index = locks.indexOf(lock)
    if (index < 0) return
    locks.splice(index, 1)
    render()
  }
}

export function useResizeCursor(cursor: string | null) {
  useEffect(() => {
    if (!cursor) return
    return lockResizeCursor(cursor)
  }, [cursor])
}
