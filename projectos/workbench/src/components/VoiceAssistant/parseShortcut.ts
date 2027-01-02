export interface ParsedShortcut {
  key: string
  ctrl: boolean
  meta: boolean
  alt: boolean
  shift: boolean
}

/**
 * Parse accelerators like "Control+Shift+Space" or "Meta+Shift+V".
 * "CommandOrControl" matches either Ctrl (Win/Linux) or Meta (macOS).
 */
export function parseShortcut(accelerator: string): ParsedShortcut | null {
  const parts = accelerator
    .split('+')
    .map((part) => part.trim())
    .filter(Boolean)
  if (parts.length === 0) return null

  const keyRaw = parts[parts.length - 1]
  if (!keyRaw) return null

  let ctrl = false
  let meta = false
  let alt = false
  let shift = false
  let commandOrControl = false

  for (const mod of parts.slice(0, -1)) {
    const lower = mod.toLowerCase()
    if (lower === 'control' || lower === 'ctrl') ctrl = true
    else if (lower === 'meta' || lower === 'cmd' || lower === 'command') meta = true
    else if (lower === 'alt' || lower === 'option') alt = true
    else if (lower === 'shift') shift = true
    else if (lower === 'commandorcontrol' || lower === 'cmdorctrl') commandOrControl = true
    else return null
  }

  if (commandOrControl) {
    // Resolved at match time against the event platform.
    ctrl = true
    meta = true
  }

  return {
    key: normalizeKeyName(keyRaw),
    ctrl,
    meta,
    alt,
    shift,
  }
}

function normalizeKeyName(key: string): string {
  const lower = key.toLowerCase()
  if (lower === 'space' || lower === ' ') return ' '
  if (lower === 'esc' || lower === 'escape') return 'escape'
  if (lower.length === 1) return lower
  return lower
}

export function eventMatchesShortcut(
  event: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>,
  accelerator: string,
): boolean {
  const parsed = parseShortcut(accelerator)
  if (!parsed) return false

  const eventKey = normalizeKeyName(event.key === ' ' ? 'space' : event.key)
  const codeFallback =
    event.code === 'Space' ? ' ' : event.code?.toLowerCase().replace(/^key/, '') ?? ''
  const keyOk = eventKey === parsed.key || codeFallback === parsed.key
  if (!keyOk) return false

  const parts = accelerator.split('+').map((p) => p.trim().toLowerCase())
  const isCommandOrControl = parts.some(
    (p) => p === 'commandorcontrol' || p === 'cmdorctrl',
  )

  if (isCommandOrControl) {
    const primary = event.ctrlKey || event.metaKey
    if (!primary) return false
  } else {
    if (parsed.ctrl !== event.ctrlKey) return false
    if (parsed.meta !== event.metaKey) return false
  }

  if (parsed.alt !== event.altKey) return false
  if (parsed.shift !== event.shiftKey) return false
  return true
}

/** Human-readable label for settings UI. */
export function formatShortcutLabel(accelerator: string, isMac: boolean): string {
  const parsed = parseShortcut(accelerator)
  if (!parsed) return accelerator
  const parts = accelerator.split('+').map((p) => p.trim())
  const mods = parts.slice(0, -1)
  const key = parts[parts.length - 1] ?? ''
  const labels: string[] = []
  for (const mod of mods) {
    const lower = mod.toLowerCase()
    if (lower === 'commandorcontrol' || lower === 'cmdorctrl') {
      labels.push(isMac ? '⌘' : 'Ctrl')
    } else if (lower === 'meta' || lower === 'cmd' || lower === 'command') {
      labels.push(isMac ? '⌘' : 'Meta')
    } else if (lower === 'control' || lower === 'ctrl') {
      labels.push(isMac ? '⌃' : 'Ctrl')
    } else if (lower === 'alt' || lower === 'option') {
      labels.push(isMac ? '⌥' : 'Alt')
    } else if (lower === 'shift') {
      labels.push(isMac ? '⇧' : 'Shift')
    }
  }
  const keyLabel = key.toLowerCase() === 'space' ? 'Space' : key.length === 1 ? key.toUpperCase() : key
  labels.push(keyLabel)
  return isMac ? labels.join('') : labels.join('+')
}
