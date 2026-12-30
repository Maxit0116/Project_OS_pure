/**
 * Stage Manager–style right-edge Lab panel controller (pure).
 * Desktop rail occupancy is independent of Lab session lifetime:
 * arming presents the system edge; idle / explicit dismiss / end Lab retract it.
 * Pin persists while the rail is armed; hover reveal collapses after leave delay.
 * Mutual exclusion: Lab and StencilLibrary must not both be expanded.
 */

export const LAB_DESKTOP_EDGE_ZONE_PX = 18
/** Delay before auto-collapse after pointer leaves panel/edge. */
export const LAB_DESKTOP_COLLAPSE_DELAY_MS = 280
/** Unpinned rail retracts after this idle window. Session records stay. */
export const LAB_DESKTOP_RAIL_IDLE_MS = 90_000
/** Pinned rail still retracts after a longer idle cap so the edge cannot stick forever. */
export const LAB_DESKTOP_PIN_IDLE_MS = 300_000
/** Overlay idle poll interval. */
export const LAB_DESKTOP_IDLE_TICK_MS = 1_000
/** Minimum gap between activity heartbeats while the pointer stays on the rail. */
export const LAB_DESKTOP_ACTIVITY_HEARTBEAT_MS = 10_000

export type RightEdgeOwner = 'none' | 'lab' | 'stencil'

export interface LabDesktopPanelState {
  /** System right-edge rail is occupying the desktop. Independent of Lab session. */
  armed: boolean
  /** Last meaningful rail interaction (ms since epoch). 0 when disarmed. */
  lastActivityAt: number
  /** True while a drawer field is focused — idle dismiss is paused. */
  idleHold: boolean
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
    armed: false,
    lastActivityAt: 0,
    idleHold: false,
    pinned: false,
    hoverOpen: false,
    pendingAutoExpand: false,
    rightEdgeOwner: 'none',
    ...overrides,
  }
}

/** Visually expanded for Lab (pin or hover), and Lab owns the edge. */
export function isLabDesktopRevealed(state: LabDesktopPanelState): boolean {
  if (!state.armed) return false
  if (state.rightEdgeOwner === 'stencil') return false
  return state.pinned || state.hoverOpen
}

/** Overlay / Bridge should keep the system right-edge mapped. */
export function isLabDesktopRailLive(
  sessionActive: boolean,
  state: LabDesktopPanelState,
): boolean {
  return sessionActive && Boolean(state.armed)
}

export function armLabDesktopRail(
  state: LabDesktopPanelState,
  now = Date.now(),
): LabDesktopPanelState {
  return {
    ...state,
    armed: true,
    lastActivityAt: now,
    idleHold: false,
  }
}

export function noteLabDesktopRailActivity(
  state: LabDesktopPanelState,
  now = Date.now(),
): LabDesktopPanelState {
  if (!state.armed) return state
  return { ...state, lastActivityAt: now }
}

export function setLabDesktopIdleHold(
  state: LabDesktopPanelState,
  idleHold: boolean,
  now = Date.now(),
): LabDesktopPanelState {
  if (!state.armed) {
    return state.idleHold ? { ...state, idleHold: false } : state
  }
  if (state.idleHold === idleHold) {
    return idleHold ? noteLabDesktopRailActivity(state, now) : state
  }
  return {
    ...state,
    idleHold,
    lastActivityAt: idleHold ? now : state.lastActivityAt,
  }
}

export function shouldDismissLabDesktopRail(
  state: LabDesktopPanelState,
  now = Date.now(),
): boolean {
  if (!state.armed) return false
  if (state.idleHold) return false
  if (state.lastActivityAt <= 0) return false
  const idleFor = now - state.lastActivityAt
  if (state.pinned) return idleFor >= LAB_DESKTOP_PIN_IDLE_MS
  return idleFor >= LAB_DESKTOP_RAIL_IDLE_MS
}

export function requestLabHoverOpen(
  state: LabDesktopPanelState,
  now = Date.now(),
): LabDesktopPanelState {
  if (!state.armed) return state
  return {
    ...state,
    hoverOpen: true,
    rightEdgeOwner: 'lab',
    lastActivityAt: now,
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
  now = Date.now(),
): LabDesktopPanelState {
  if (!state.armed) return state
  if (pinned) {
    return {
      ...state,
      pinned: true,
      hoverOpen: true,
      rightEdgeOwner: 'lab',
      lastActivityAt: now,
    }
  }
  return {
    ...state,
    pinned: false,
    // Stay open until pointer leaves (caller schedules collapse).
    rightEdgeOwner: state.hoverOpen ? 'lab' : 'none',
    lastActivityAt: now,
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
  now = Date.now(),
): LabDesktopPanelState {
  if (!state.pendingAutoExpand) return state
  if (!state.armed) {
    return { ...state, pendingAutoExpand: false }
  }
  return {
    ...state,
    pendingAutoExpand: false,
    hoverOpen: true,
    rightEdgeOwner: 'lab',
    lastActivityAt: now,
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
  if (state.pinned && state.armed) {
    return { ...state, hoverOpen: true, rightEdgeOwner: 'lab' }
  }
  return { ...state, rightEdgeOwner: 'none' }
}

/** Reset pin/hover/arm for a new Lab session, dismiss, or end. */
export function resetLabDesktopPanelSession(): LabDesktopPanelState {
  return createLabDesktopPanelState()
}
