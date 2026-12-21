import { create } from 'zustand'

/**
 * How much the agent may do on its own when it decides a diagram would help.
 *  - auto:    generate in the background and attach it to the reply
 *  - suggest: attach a "generate" card; the person decides
 *  - off:     the agent is not offered the create_diagram tool at all
 */
export type DiagramAutonomy = 'auto' | 'suggest' | 'off'

const KEY = 'projectos_diagram_autonomy'

export function loadDiagramAutonomy(): DiagramAutonomy {
  try {
    const stored = localStorage.getItem(KEY)
    if (stored === 'auto' || stored === 'suggest' || stored === 'off') return stored
  } catch {
    /* ignore */
  }
  return 'auto'
}

function saveDiagramAutonomy(value: DiagramAutonomy): void {
  try {
    localStorage.setItem(KEY, value)
  } catch {
    /* ignore */
  }
}

interface DiagramAutonomyState {
  mode: DiagramAutonomy
  setMode: (mode: DiagramAutonomy) => void
}

export const useDiagramAutonomyStore = create<DiagramAutonomyState>((set) => ({
  mode: loadDiagramAutonomy(),
  setMode: (mode) => {
    saveDiagramAutonomy(mode)
    set({ mode })
  },
}))
