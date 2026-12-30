const STORAGE_KEY = 'projectos.mainPrompt.routeLog'
const MAX_ENTRIES = 80

export interface MainPromptRouteLogEntry {
  at: string
  from: string
  to: string
  disposition: string
  corrected: boolean
  failed: boolean
}

function readLog(): MainPromptRouteLogEntry[] {
  if (typeof localStorage === 'undefined') return []
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? (parsed as MainPromptRouteLogEntry[]) : []
  } catch {
    return []
  }
}

export function recordMainPromptRouteEvent(entry: Omit<MainPromptRouteLogEntry, 'at'>): void {
  if (typeof localStorage === 'undefined') return
  const next = [...readLog(), { ...entry, at: new Date().toISOString() }].slice(-MAX_ENTRIES)
  localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
}

export function readMainPromptRouteLog(): MainPromptRouteLogEntry[] {
  return readLog()
}

export function summarizeMainPromptRouteLog(entries = readLog()): {
  total: number
  corrected: number
  failed: number
} {
  return {
    total: entries.length,
    corrected: entries.filter((item) => item.corrected).length,
    failed: entries.filter((item) => item.failed).length,
  }
}
