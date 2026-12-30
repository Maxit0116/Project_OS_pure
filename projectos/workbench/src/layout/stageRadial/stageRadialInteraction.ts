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

/** Local collapse grace — do not share with ComposerStageDock timing. */
export const STAGE_RADIAL_COLLAPSE_DELAY_MS = 320
export const STAGE_RADIAL_DRAG_THRESHOLD_PX = 4

export type StageRadialUiPhase = 'collapsed' | 'expanded' | 'dragging'

export interface StageRadialUiState {
  phase: StageRadialUiPhase
  hubPoint: Point
  /** True while a collapse timer is conceptually armed (leave-dial grace). */
  collapseArmed: boolean
}

export function createStageRadialUiState(hubPoint: Point): StageRadialUiState {
  return {
    phase: 'collapsed',
    hubPoint,
    collapseArmed: false,
  }
}

/** Hover / focus on the collapsed pill expands the sector ring. */
export function expandFromCollapsed(state: StageRadialUiState): StageRadialUiState {
  if (state.phase === 'dragging') return state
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

/** Pointer up after a drag — persist ratios and return to the visible collapsed pill. */
export function endDragSession(
  state: StageRadialUiState,
  drag: DragSession,
  viewport: ViewportSize,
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
    },
    persisted: ratios,
  }
}

export function isCollapsedPillVisible(state: StageRadialUiState): boolean {
  return state.phase === 'collapsed' || state.phase === 'dragging'
}
