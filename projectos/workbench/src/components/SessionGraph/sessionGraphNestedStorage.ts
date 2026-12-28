import type { NestedCardSettings, NestedViewState, NestedViewport } from './sessionGraphNestedLayout'

export interface NestedHistory {
  entries: Array<string | null>
  index: number
}

export interface NestedSavedState {
  version: 1
  layoutVersion: 2
  history: NestedHistory
  views: Record<string, NestedViewState>
}

export const NESTED_STORAGE_PREFIX = 'projectos_session_graph_nested_v1_'

export function nestedStorageKey(projectId: string, graphId: string): string {
  return `${NESTED_STORAGE_PREFIX}${encodeURIComponent(projectId)}_${encodeURIComponent(graphId)}`
}

export function nestedViewKey(focusId: string | null): string {
  return focusId === null ? 'overview' : `session:${focusId}`
}

export function emptyNestedState(): NestedSavedState {
  return { version: 1, layoutVersion: 2, history: { entries: [null], index: 0 }, views: {} }
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

export function hasNestedState(key: string | null): boolean {
  if (!key || typeof localStorage === 'undefined') return false
  try {
    return localStorage.getItem(key) !== null
  } catch {
    return false
  }
}

export function loadNestedState(key: string | null): NestedSavedState {
  if (!key || typeof localStorage === 'undefined') return emptyNestedState()
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return emptyNestedState()
    const parsed: unknown = JSON.parse(raw)
    if (!record(parsed) || parsed.version !== 1) return emptyNestedState()
    const result = emptyNestedState()
    if (record(parsed.history) && Array.isArray(parsed.history.entries)) {
      const entries = parsed.history.entries.filter(
        (entry): entry is string | null => entry === null || typeof entry === 'string',
      )
      if (entries.length) {
        result.history = {
          entries,
          index: finite(parsed.history.index)
            ? Math.max(0, Math.min(entries.length - 1, Math.floor(parsed.history.index)))
            : 0,
        }
      }
    }
    if (record(parsed.views)) {
      for (const [viewKey, value] of Object.entries(parsed.views)) {
        if (!record(value)) continue
        const view: NestedViewState = { cards: {} }
        if (record(value.viewport)) {
          const v = value.viewport
          if (finite(v.x) && finite(v.y) && finite(v.scale) && v.scale > 0) {
            view.viewport = { x: v.x, y: v.y, scale: v.scale } satisfies NestedViewport
          }
        }
        if (record(value.cards)) {
          for (const [id, rawCard] of Object.entries(value.cards)) {
            if (!record(rawCard)) continue
            const card: NestedCardSettings = {}
            if (finite(rawCard.width)) card.width = rawCard.width
            if (finite(rawCard.height)) card.height = rawCard.height
            if (rawCard.expanded === true) card.expanded = true
            if (record(rawCard.offset) && finite(rawCard.offset.x) && finite(rawCard.offset.y)) {
              card.offset = { x: rawCard.offset.x, y: rawCard.offset.y }
            }
            if (record(rawCard.gaps)) {
              const gaps: Record<string, number> = {}
              for (const [gap, size] of Object.entries(rawCard.gaps)) {
                if (finite(size) && size >= 0) gaps[gap] = size
              }
              card.gaps = gaps
            }
            view.cards[id] = card
          }
        }
        if (record(value.pages)) {
          view.pages = {}
          for (const [id, page] of Object.entries(value.pages)) {
            if (finite(page) && page >= 0) view.pages[id] = Math.floor(page)
          }
        }
        if (parsed.layoutVersion !== 2 && viewKey !== 'overview') {
          // Old offsets and cameras refer to the previous left-to-right layout.
          delete view.viewport
          delete view.pages
          for (const card of Object.values(view.cards)) delete card.offset
        }
        result.views[viewKey] = view
      }
    }
    if (parsed.layoutVersion !== 2) {
      try {
        const backupKey = `${key}_before_tree`
        if (localStorage.getItem(backupKey) === null) localStorage.setItem(backupKey, raw)
      } catch {
        // Migration can continue in memory if storage is full.
      }
    }
    return result
  } catch {
    return emptyNestedState()
  }
}

export function saveNestedState(key: string | null, state: NestedSavedState): void {
  if (!key || typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(key, JSON.stringify(state))
  } catch {
    // The current view remains usable when browser storage is unavailable.
  }
}

export function clearNestedSampleState(projectId: string): void {
  if (typeof localStorage === 'undefined') return
  try {
    const prefix = `${NESTED_STORAGE_PREFIX}${encodeURIComponent(projectId)}_`
    const keys: string[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (key?.startsWith(prefix)) keys.push(key)
    }
    for (const key of keys) localStorage.removeItem(key)
  } catch {
    // Ignore unavailable storage.
  }
}
