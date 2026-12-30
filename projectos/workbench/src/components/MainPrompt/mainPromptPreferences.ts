import {
  DEFAULT_MAIN_PROMPT_HOLD_MS,
  DEFAULT_MAIN_PROMPT_SHORTCUT,
  MAIN_PROMPT_HOLD_MS_MAX,
  MAIN_PROMPT_HOLD_MS_MIN,
  type MainPromptShortcutChord,
} from '@contracts/main-prompt'

const STORAGE_KEY = 'projectos.mainPrompt.prefs'

export interface MainPromptPreferences {
  longPressEnabled: boolean
  holdMs: number
  shortcut: MainPromptShortcutChord
}

export const DEFAULT_MAIN_PROMPT_PREFERENCES: MainPromptPreferences = {
  longPressEnabled: true,
  holdMs: DEFAULT_MAIN_PROMPT_HOLD_MS,
  shortcut: { ...DEFAULT_MAIN_PROMPT_SHORTCUT },
}

function clampHoldMs(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_MAIN_PROMPT_HOLD_MS
  return Math.min(MAIN_PROMPT_HOLD_MS_MAX, Math.max(MAIN_PROMPT_HOLD_MS_MIN, Math.round(value)))
}

function readShortcut(value: unknown): MainPromptShortcutChord {
  if (!value || typeof value !== 'object') return { ...DEFAULT_MAIN_PROMPT_SHORTCUT }
  const record = value as Record<string, unknown>
  const key = typeof record.key === 'string' && record.key.trim()
    ? record.key.trim().toLowerCase()
    : DEFAULT_MAIN_PROMPT_SHORTCUT.key
  return {
    key,
    meta: record.meta !== false,
    ctrl: record.ctrl !== false,
    shift: record.shift === true,
    alt: record.alt === true,
  }
}

export function loadMainPromptPreferences(): MainPromptPreferences {
  if (typeof localStorage === 'undefined') return { ...DEFAULT_MAIN_PROMPT_PREFERENCES }
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return { ...DEFAULT_MAIN_PROMPT_PREFERENCES }
    const parsed = JSON.parse(raw) as Record<string, unknown>
    return {
      longPressEnabled: parsed.longPressEnabled !== false,
      holdMs: clampHoldMs(Number(parsed.holdMs)),
      shortcut: readShortcut(parsed.shortcut),
    }
  } catch {
    return { ...DEFAULT_MAIN_PROMPT_PREFERENCES }
  }
}

export function saveMainPromptPreferences(
  prefs: MainPromptPreferences,
): MainPromptPreferences {
  const next: MainPromptPreferences = {
    longPressEnabled: prefs.longPressEnabled,
    holdMs: clampHoldMs(prefs.holdMs),
    shortcut: readShortcut(prefs.shortcut),
  }
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  }
  return next
}

const listeners = new Set<(prefs: MainPromptPreferences) => void>()

export function subscribeMainPromptPreferences(
  listener: (prefs: MainPromptPreferences) => void,
): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function updateMainPromptPreferences(
  patch: Partial<MainPromptPreferences>,
): MainPromptPreferences {
  const current = loadMainPromptPreferences()
  const next = saveMainPromptPreferences({
    ...current,
    ...patch,
    shortcut: patch.shortcut ?? current.shortcut,
  })
  for (const listener of listeners) listener(next)
  return next
}
