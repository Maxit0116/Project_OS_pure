/**
 * Stage Manager–style right-edge Lab panel controller (pure).
 * Pin persists for the current Lab session; hover reveal collapses after leave delay.
 * Mutual exclusion: Lab and StencilLibrary must not both be expanded.
 */

export const LAB_DESKTOP_EDGE_ZONE_PX = 18
/** Delay before auto-collapse after pointer leaves panel/edge. */
export const LAB_DESKTOP_COLLAPSE_DELAY_MS = 280

export type RightEdgeOwner = 'none' | 'lab' | 'stencil'

export interface LabDesktopPanelState {
  /** User pinned the panel open for this Lab session. */
  pinned: boolean
  /** Transient hover / auto-expand reveal. */
  hoverOpen: boolean
  /**
   * When > 0 and not yet consumed, the next evaluate should open once
   * (e.g. after jump-to-dev-surface). Cleared after apply.
   */
  pendingAutoExpand: boolean
  /** Which right-edge drawer currently owns the expanded slot. */
  rightEdgeOwner: RightEdgeOwner
}

export function createLabDesktopPanelState(
  overrides: Partial<LabDesktopPanelState> = {},
): LabDesktopPanelState {
  return {
    pinned: false,
    hoverOpen: false,
    pendingAutoExpand: false,
    rightEdgeOwner: 'none',
    ...overrides,
  }
}

/** Visually expanded for Lab (pin or hover), and Lab owns the edge. */
export function isLabDesktopRevealed(state: LabDesktopPanelState): boolean {
  if (state.rightEdgeOwner === 'stencil') return false
  return state.pinned || state.hoverOpen
}

export function requestLabHoverOpen(
  state: LabDesktopPanelState,
): LabDesktopPanelState {
  return {
    ...state,
    hoverOpen: true,
    rightEdgeOwner: 'lab',
  }
}

export function requestLabHoverCollapse(
  state: LabDesktopPanelState,
): LabDesktopPanelState {
  if (state.pinned) {
    return { ...state, hoverOpen: false, rightEdgeOwner: 'lab' }
  }
  return {
    ...state,
    hoverOpen: false,
    rightEdgeOwner: state.rightEdgeOwner === 'lab' ? 'none' : state.rightEdgeOwner,
  }
}

export function setLabDesktopPinned(
  state: LabDesktopPanelState,
  pinned: boolean,
): LabDesktopPanelState {
  if (pinned) {
    return {
      ...state,
      pinned: true,
      hoverOpen: true,
      rightEdgeOwner: 'lab',
    }
  }
  return {
    ...state,
    pinned: false,
    // Stay open until pointer leaves (caller schedules collapse).
    rightEdgeOwner: state.hoverOpen ? 'lab' : 'none',
  }
}

/** One-shot expand after jump — consumed on apply. */
export function queueLabAutoExpand(
  state: LabDesktopPanelState,
): LabDesktopPanelState {
  return { ...state, pendingAutoExpand: true }
}

export function applyLabAutoExpandIfPending(
  state: LabDesktopPanelState,
): LabDesktopPanelState {
  if (!state.pendingAutoExpand) return state
  return {
    ...state,
    pendingAutoExpand: false,
    hoverOpen: true,
    rightEdgeOwner: 'lab',
  }
}

/** Stencil expanded — Lab must not show expanded chrome (pin state kept). */
export function noteStencilExpanded(
  state: LabDesktopPanelState,
): LabDesktopPanelState {
  return {
    ...state,
    hoverOpen: false,
    rightEdgeOwner: 'stencil',
  }
}

/** Stencil collapsed — restore Lab if pinned. */
export function noteStencilCollapsed(
  state: LabDesktopPanelState,
): LabDesktopPanelState {
  if (state.rightEdgeOwner !== 'stencil') return state
  if (state.pinned) {
    return { ...state, hoverOpen: true, rightEdgeOwner: 'lab' }
  }
  return { ...state, rightEdgeOwner: 'none' }
}

/** Reset pin/hover for a new Lab session (or end). */
export function resetLabDesktopPanelSession(): LabDesktopPanelState {
  return createLabDesktopPanelState()
}
