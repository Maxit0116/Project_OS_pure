/**
 * Shared prompt-composer keyboard contract:
 * - Enter → send (when allowed)
 * - Enter while a run is active → queue follow-up (when text present)
 * - Ctrl/Cmd+Enter → insert newline
 * - Stop is via the stop button only (Enter never cancels)
 * - IME composition → never send / queue
 */

import type { KeyboardEvent as ReactKeyboardEvent } from 'react'

export interface ComposerKeyboardHandlers {
  /** True when the submit action may run (idle + has text + can submit). */
  canSend: boolean
  /**
   * Running / in-flight — Enter must not start a parallel turn.
   * When true and there is draft text, Enter queues via `onQueue` (or `onSend`
   * when `onQueue` is omitted) instead of silently no-oping.
   */
  stopVisible?: boolean
  /** True when the draft may be queued mid-run (typically non-empty text). */
  canQueue?: boolean
  onSend: () => void
  /** Optional mid-run queue handler; defaults to `onSend` when omitted. */
  onQueue?: () => void
  /** Current controlled value (for Ctrl/Cmd+Enter newline). */
  getValue: () => string
  /** Apply value + caret after inserting a newline. */
  setValue: (next: string, cursor: number) => void
  getTextarea: () => HTMLTextAreaElement | null
}

export function isComposerImeComposing(
  event: ReactKeyboardEvent<HTMLTextAreaElement> | {
    isComposing?: boolean
    keyCode?: number
    nativeEvent: { isComposing?: boolean; keyCode?: number }
  },
): boolean {
  const native = event.nativeEvent
  if (native.isComposing) return true
  if ('isComposing' in event && event.isComposing) return true
  // Legacy IME signal still emitted by some browsers during composition.
  const keyCode =
    'keyCode' in event && typeof event.keyCode === 'number'
      ? event.keyCode
      : native.keyCode
  if (keyCode === 229) return true
  return false
}

export function insertNewlineAtSelection(
  value: string,
  selectionStart: number,
  selectionEnd: number = selectionStart,
): { next: string; cursor: number } {
  const start = Math.max(0, Math.min(selectionStart, value.length))
  const end = Math.max(start, Math.min(selectionEnd, value.length))
  const next = `${value.slice(0, start)}\n${value.slice(end)}`
  return { next, cursor: start + 1 }
}

/**
 * Handle Enter / Ctrl|Cmd+Enter for a prompt textarea.
 * Returns true when the event was consumed (caller should skip further handlers).
 */
export function handleComposerReactKeyDown(
  event: ReactKeyboardEvent<HTMLTextAreaElement>,
  handlers: ComposerKeyboardHandlers,
): boolean {
  if (event.key !== 'Enter') return false
  if (isComposerImeComposing(event)) return false

  const withPrimary = event.metaKey || event.ctrlKey

  // Ctrl/Cmd+Enter → newline (even while stop is visible, so the user can keep drafting).
  if (withPrimary && !event.altKey) {
    event.preventDefault()
    const textarea = handlers.getTextarea()
    const value = handlers.getValue()
    const start = textarea?.selectionStart ?? value.length
    const end = textarea?.selectionEnd ?? start
    const { next, cursor } = insertNewlineAtSelection(value, start, end)
    handlers.setValue(next, cursor)
    return true
  }

  // Shift+Enter: allow native newline (compat). Alt+Enter: leave alone.
  if (event.shiftKey || event.altKey) {
    return false
  }

  event.preventDefault()
  if (handlers.stopVisible) {
    const canQueue =
      handlers.canQueue ??
      Boolean(handlers.getValue().trim())
    if (canQueue) {
      ;(handlers.onQueue ?? handlers.onSend)()
    }
    return true
  }
  if (!handlers.canSend) return true
  handlers.onSend()
  return true
}
