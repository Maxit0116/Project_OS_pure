/**
 * Pure interaction helpers for the floating Radial Stage Dial.
 * Kept free of React so hover / collapse / drag transitions can be unit-tested
 * without a browser DOM.
 */

import {
  anchorRatiosFromPoint,
  clampHubPoint,
  type AnchorRatios,
  type Point,
  type ViewportSize,
} from './radialGeometry'

/** Leave-dial grace — long enough to cross hub→ring / sector gaps without flicker. */
export const STAGE_RADIAL_COLLAPSE_DELAY_MS = 480
/** Pointer travel before a press becomes a drag (avoids click/hover fights). */
export const STAGE_RADIAL_DRAG_THRESHOLD_PX = 6
/** Ignore hover-expand briefly after a drag so the pill does not instantly re-open. */
export const STAGE_RADIAL_POST_DRAG_SUPPRESS_MS = 280

export type StageRadialUiPhase = 'collapsed' | 'expanded' | 'dragging'

export interface StageRadialUiState {
  phase: StageRadialUiPhase
  hubPoint: Point
  /** True while a collapse timer is conceptually armed (leave-dial grace). */
  collapseArmed: boolean
  /** Epoch-ms until which expand-from-hover should be ignored (post-drag). */
  suppressExpandUntil: number
}

export function createStageRadialUiState(hubPoint: Point): StageRadialUiState {
  return {
    phase: 'collapsed',
    hubPoint,
    collapseArmed: false,
    suppressExpandUntil: 0,
  }
}

/** Hover / focus on the collapsed pill expands the sector ring. */
export function expandFromCollapsed(
  state: StageRadialUiState,
  nowMs = 0,
): StageRadialUiState {
  if (state.phase === 'dragging') return state
  if (nowMs > 0 && nowMs < state.suppressExpandUntil) return state
  return { ...state, phase: 'expanded', collapseArmed: false }
}

/** Leaving the expanded dial arms collapse; after the grace delay it settles. */
export function armCollapse(state: StageRadialUiState): StageRadialUiState {
  if (state.phase !== 'expanded') return state
  return { ...state, collapseArmed: true }
}

export function cancelArmedCollapse(state: StageRadialUiState): StageRadialUiState {
  return { ...state, collapseArmed: false }
}

export function commitCollapse(state: StageRadialUiState): StageRadialUiState {
  if (!state.collapseArmed && state.phase === 'expanded') {
    // Explicit collapse (Escape / sector commit) also returns to the visible pill.
  }
  return {
    ...state,
    phase: state.phase === 'dragging' ? 'dragging' : 'collapsed',
    collapseArmed: false,
  }
}

export function settleCollapseAfterDelay(
  state: StageRadialUiState,
  elapsedMs: number,
  delayMs = STAGE_RADIAL_COLLAPSE_DELAY_MS,
): StageRadialUiState {
  if (!state.collapseArmed || state.phase !== 'expanded') return state
  if (elapsedMs < delayMs) return state
  return commitCollapse(state)
}

export interface DragSession {
  startX: number
  startY: number
  originX: number
  originY: number
  moved: boolean
}

export function beginDragSession(
  hubPoint: Point,
  clientX: number,
  clientY: number,
): DragSession {
  return {
    startX: clientX,
    startY: clientY,
    originX: hubPoint.x,
    originY: hubPoint.y,
    moved: false,
  }
}

/**
 * Pointer move during a press. Once motion crosses the drag threshold the dial
 * collapses and the hub follows the pointer (clamped to the viewport).
 */
export function moveDragSession(
  state: StageRadialUiState,
  drag: DragSession,
  clientX: number,
  clientY: number,
  viewport: ViewportSize,
  thresholdPx = STAGE_RADIAL_DRAG_THRESHOLD_PX,
): { state: StageRadialUiState; drag: DragSession } {
  const dx = clientX - drag.startX
  const dy = clientY - drag.startY
  if (!drag.moved) {
    if (Math.hypot(dx, dy) < thresholdPx) {
      return { state, drag }
    }
    drag = { ...drag, moved: true }
    state = {
      ...state,
      phase: 'dragging',
      collapseArmed: false,
    }
  }
  const nextHub = clampHubPoint(
    { x: drag.originX + dx, y: drag.originY + dy },
    viewport,
  )
  return {
    state: { ...state, hubPoint: nextHub, phase: 'dragging', collapseArmed: false },
    drag,
  }
}

/**
 * Collapsed-pill pointer release without travel → open the universal prompt
 * composer (click). With travel → treat as a completed drag. Dial hover-bloom
 * is unchanged; callers must only fire this when the press began on the pill.
 */
export function resolveCollapsedPillRelease(
  drag: DragSession,
): 'click' | 'drag' {
  return drag.moved ? 'drag' : 'click'
}

/** Pointer up after a drag — persist ratios and return to the visible collapsed pill. */
export function endDragSession(
  state: StageRadialUiState,
  drag: DragSession,
  viewport: ViewportSize,
  nowMs = 0,
): { state: StageRadialUiState; persisted: AnchorRatios | null } {
  if (!drag.moved) {
    return {
      state: {
        ...state,
        phase: state.phase === 'dragging' ? 'collapsed' : state.phase,
      },
      persisted: null,
    }
  }
  const ratios = anchorRatiosFromPoint(state.hubPoint, viewport)
  return {
    state: {
      ...state,
      phase: 'collapsed',
      collapseArmed: false,
      suppressExpandUntil: nowMs + STAGE_RADIAL_POST_DRAG_SUPPRESS_MS,
    },
    persisted: ratios,
  }
}

export function isCollapsedPillVisible(state: StageRadialUiState): boolean {
  return state.phase === 'collapsed' || state.phase === 'dragging'
}

/**
 * Shared visual center for collapsed pill + expanded dial.
 * Position is immutable across hover expand / leave collapse — only a real
 * center-hub drag (or double-click reset / resize reclamp) may move the hub.
 * `expanded` / `outerRadius` are accepted for call-site compatibility but do
 * not affect the returned point.
 */
export function alignedDialCenter(
  hubPoint: Point,
  viewport: ViewportSize,
  _expanded = false,
  _outerRadius = 0,
): Point {
  void _expanded
  void _outerRadius
  return clampHubPoint(hubPoint, viewport)
}

/**
 * Expand/collapse must never shift the docked hub — always returns a zero delta.
 * Kept so callers can assert immutability without reaching into clamp helpers.
 */
export function expandClampDelta(
  hubPoint: Point,
  _viewport: ViewportSize,
  _outerRadius: number,
): Point {
  void hubPoint
  void _viewport
  void _outerRadius
  return { x: 0, y: 0 }
}

/** Expand / leave-collapse must leave hubPoint bitwise-identical. */
export function hubPointUnchangedOnPhaseToggle(
  before: Point,
  after: Point,
): boolean {
  return before.x === after.x && before.y === after.y
}

export function shouldSuppressExpand(state: StageRadialUiState, nowMs: number): boolean {
  return state.phase === 'dragging' || nowMs < state.suppressExpandUntil
}
