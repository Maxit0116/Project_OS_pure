import type { LabStateDocument } from '@contracts/index'
import type { LabDesktopPanelState } from './labDesktopPanelController'
import { createLabDesktopPanelState } from './labDesktopPanelController'

/** Shared snapshot between Workbench Lab Card and Overlay Lab desktop panel. */
export interface LabDesktopSnapshot {
  projectId: string | null
  document: LabStateDocument | null
  noteDraft: string
  draftDebugListIds: string[]
  panel: LabDesktopPanelState
  /** True when an active (non-ended) Lab session exists. */
  sessionActive: boolean
  /** Bumped on every broadcast so listeners can detect realtime updates. */
  revision: number
  lastJumpDetail: string | null
}

export type LabDesktopCommand =
  | { type: 'setNoteDraft'; value: string }
  | { type: 'recordManualFinding' }
  | { type: 'toggleAcceptanceItem'; itemId: string; done: boolean }
  | { type: 'addAcceptanceItem'; text?: string }
  | { type: 'updateAcceptanceItemText'; itemId: string; text: string }
  | { type: 'removeAcceptanceItem'; itemId: string }
  | { type: 'dismissFinding'; findingId: string }
  | { type: 'setPanelPinned'; pinned: boolean }
  | { type: 'requestHoverOpen' }
  | { type: 'requestHoverCollapse' }
  | { type: 'applyAutoExpand' }
  | { type: 'noteStencilExpanded' }
  | { type: 'noteStencilCollapsed' }
  | { type: 'noteDesktopRailActivity' }
  | { type: 'setDesktopRailIdleHold'; hold: boolean }
  | { type: 'dismissDesktopRail' }
  | { type: 'presentRail' }
  | { type: 'hideRail' }
  | { type: 'jumpToDevSurface' }

export function emptyLabDesktopSnapshot(
  overrides: Partial<LabDesktopSnapshot> = {},
): LabDesktopSnapshot {
  return {
    projectId: null,
    document: null,
    noteDraft: '',
    draftDebugListIds: [],
    panel: createLabDesktopPanelState(),
    sessionActive: false,
    revision: 0,
    lastJumpDetail: null,
    ...overrides,
  }
}

/** Shallow equality for sync tests — panel + drafts + revision. */
export function labDesktopSnapshotsInSync(
  a: LabDesktopSnapshot,
  b: LabDesktopSnapshot,
): boolean {
  return (
    a.revision === b.revision &&
    a.noteDraft === b.noteDraft &&
    a.sessionActive === b.sessionActive &&
    JSON.stringify(a.draftDebugListIds) === JSON.stringify(b.draftDebugListIds) &&
    JSON.stringify(a.document) === JSON.stringify(b.document) &&
    JSON.stringify(a.panel) === JSON.stringify(b.panel)
  )
}
