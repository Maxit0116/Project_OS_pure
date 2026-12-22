import { create } from 'zustand'

/**
 * How much the agent may do on its own when it decides a diagram would help.
 *  - auto:    generate in the background and attach it to the reply
 *  - suggest: attach a "generate" card; the person decides
 *  - off:     the feature is off — the agent is not offered the create_diagram tool at all
 */
export type DiagramAutonomy = 'auto' | 'suggest' | 'off'

/** What "on" means: the two modes that leave the agent free to draw. */
export type ActiveDiagramAutonomy = Exclude<DiagramAutonomy, 'off'>

/** The feature ships on, generating in the background. */
export const DEFAULT_DIAGRAM_AUTONOMY: ActiveDiagramAutonomy = 'auto'

const KEY = 'projectos_diagram_autonomy'
/** Remembered so switching the feature off and on again restores the person's own choice. */
const LAST_ACTIVE_KEY = 'projectos_diagram_autonomy_last_active'

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function writeStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* ignore */
  }
}

function parseActive(value: string | null): ActiveDiagramAutonomy | null {
  return value === 'auto' || value === 'suggest' ? value : null
}

/** An unset or unreadable preference means the default: on. */
export function loadDiagramAutonomy(): DiagramAutonomy {
  const stored = readStorage(KEY)
  if (stored === 'off') return 'off'
  return parseActive(stored) ?? DEFAULT_DIAGRAM_AUTONOMY
}

export function loadLastActiveDiagramAutonomy(): ActiveDiagramAutonomy {
  return (
    parseActive(readStorage(LAST_ACTIVE_KEY)) ??
    parseActive(readStorage(KEY)) ??
    DEFAULT_DIAGRAM_AUTONOMY
  )
}

interface DiagramAutonomyState {
  mode: DiagramAutonomy
  /** The mode to return to when the feature is switched back on. */
  lastActiveMode: ActiveDiagramAutonomy
  setMode: (mode: DiagramAutonomy) => void
  /** Master switch: off ↔ the person's last chosen on-mode. */
  setEnabled: (enabled: boolean) => void
}

export const selectDiagramsEnabled = (state: Pick<DiagramAutonomyState, 'mode'>): boolean =>
  state.mode !== 'off'

export const useDiagramAutonomyStore = create<DiagramAutonomyState>((set, get) => ({
  mode: loadDiagramAutonomy(),
  lastActiveMode: loadLastActiveDiagramAutonomy(),
  setMode: (mode) => {
    writeStorage(KEY, mode)
    if (mode === 'off') {
      set({ mode })
      return
    }
    writeStorage(LAST_ACTIVE_KEY, mode)
    set({ mode, lastActiveMode: mode })
  },
  setEnabled: (enabled) => get().setMode(enabled ? get().lastActiveMode : 'off'),
}))

// A second window (or the Settings overlay) changing the preference applies here at once.
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (event) => {
    if (event.key !== KEY && event.key !== LAST_ACTIVE_KEY) return
    useDiagramAutonomyStore.setState({
      mode: loadDiagramAutonomy(),
      lastActiveMode: loadLastActiveDiagramAutonomy(),
    })
  })
}
