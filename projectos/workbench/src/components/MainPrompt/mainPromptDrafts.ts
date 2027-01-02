import {
  mainPromptDraftKey,
  type MainPromptDraftKeyParts,
} from '@contracts/main-prompt'

const STORAGE_KEY = 'projectos.mainPrompt.drafts'

export type MainPromptDraftMap = Record<string, string>

function readStore(): MainPromptDraftMap {
  if (typeof localStorage === 'undefined') return {}
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object') return {}
    const next: MainPromptDraftMap = {}
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === 'string') next[key] = value
    }
    return next
  } catch {
    return {}
  }
}

function writeStore(map: MainPromptDraftMap): void {
  if (typeof localStorage === 'undefined') return
  localStorage.setItem(STORAGE_KEY, JSON.stringify(map))
}

export function loadMainPromptDraft(parts: MainPromptDraftKeyParts): string {
  return readStore()[mainPromptDraftKey(parts)] ?? ''
}

export function saveMainPromptDraft(parts: MainPromptDraftKeyParts, text: string): void {
  const map = readStore()
  const key = mainPromptDraftKey(parts)
  if (!text.trim()) delete map[key]
  else map[key] = text
  writeStore(map)
}

export function clearMainPromptDraft(parts: MainPromptDraftKeyParts): void {
  saveMainPromptDraft(parts, '')
}

export { mainPromptDraftKey }
