import { describe, expect, it } from 'vitest'
import {
  STAGE_RADIAL_COLLAPSE_DELAY_MS,
  STAGE_RADIAL_DRAG_THRESHOLD_PX,
  armCollapse,
  beginDragSession,
  cancelArmedCollapse,
  commitCollapse,
  createStageRadialUiState,
  endDragSession,
  expandFromCollapsed,
  isCollapsedPillVisible,
  moveDragSession,
  settleCollapseAfterDelay,
} from './stageRadialInteraction'

const viewport = { width: 1280, height: 800 }
const hub = { x: 640, y: 56 }

describe('stageRadialInteraction', () => {
  it('starts collapsed with a visible pill', () => {
    const state = createStageRadialUiState(hub)
    expect(state.phase).toBe('collapsed')
    expect(isCollapsedPillVisible(state)).toBe(true)
  })

  it('expands the radial ring on collapsed-pill hover', () => {
    const expanded = expandFromCollapsed(createStageRadialUiState(hub))
    expect(expanded.phase).toBe('expanded')
    expect(isCollapsedPillVisible(expanded)).toBe(false)
  })

  it('collapses back to the visible pill after leave grace delay', () => {
    let state = expandFromCollapsed(createStageRadialUiState(hub))
    state = armCollapse(state)
    expect(state.collapseArmed).toBe(true)
    expect(settleCollapseAfterDelay(state, STAGE_RADIAL_COLLAPSE_DELAY_MS - 1).phase).toBe(
      'expanded',
    )
    const settled = settleCollapseAfterDelay(state, STAGE_RADIAL_COLLAPSE_DELAY_MS)
    expect(settled.phase).toBe('collapsed')
    expect(isCollapsedPillVisible(settled)).toBe(true)
  })

  it('cancels an armed collapse when the pointer re-enters the dial', () => {
    let state = expandFromCollapsed(createStageRadialUiState(hub))
    state = armCollapse(state)
    state = cancelArmedCollapse(state)
    expect(state.collapseArmed).toBe(false)
    expect(settleCollapseAfterDelay(state, STAGE_RADIAL_COLLAPSE_DELAY_MS * 2).phase).toBe(
      'expanded',
    )
  })

  it('collapses immediately on explicit commit (sector select / Escape)', () => {
    const state = commitCollapse(expandFromCollapsed(createStageRadialUiState(hub)))
    expect(state.phase).toBe('collapsed')
    expect(isCollapsedPillVisible(state)).toBe(true)
  })

  it('does not expand while dragging', () => {
    let state = createStageRadialUiState(hub)
    const drag = beginDragSession(hub, 640, 56)
    const moved = moveDragSession(
      state,
      drag,
      640 + STAGE_RADIAL_DRAG_THRESHOLD_PX + 2,
      56,
      viewport,
    )
    state = moved.state
    expect(state.phase).toBe('dragging')
    expect(expandFromCollapsed(state).phase).toBe('dragging')
  })

  it('collapses the ring and repositions the hub once drag threshold is crossed', () => {
    let state = expandFromCollapsed(createStageRadialUiState(hub))
    let drag = beginDragSession(hub, 640, 56)

    const still = moveDragSession(
      state,
      drag,
      640 + STAGE_RADIAL_DRAG_THRESHOLD_PX - 1,
      56,
      viewport,
    )
    expect(still.state.phase).toBe('expanded')
    expect(still.drag.moved).toBe(false)

    const dragged = moveDragSession(
      still.state,
      still.drag,
      700,
      120,
      viewport,
    )
    state = dragged.state
    drag = dragged.drag
    expect(drag.moved).toBe(true)
    expect(state.phase).toBe('dragging')
    expect(isCollapsedPillVisible(state)).toBe(true)
    expect(state.hubPoint.x).toBeGreaterThan(hub.x)
    expect(state.hubPoint.y).toBeGreaterThan(hub.y)

    const ended = endDragSession(state, drag, viewport)
    expect(ended.state.phase).toBe('collapsed')
    expect(isCollapsedPillVisible(ended.state)).toBe(true)
    expect(ended.persisted).toEqual({
      rx: ended.state.hubPoint.x / viewport.width,
      ry: ended.state.hubPoint.y / viewport.height,
    })
  })

  it('clamps dragged hub points inside the viewport', () => {
    const state = createStageRadialUiState(hub)
    const drag = beginDragSession(hub, 640, 56)
    const dragged = moveDragSession(state, drag, 10_000, -500, viewport)
    expect(dragged.state.hubPoint.x).toBeLessThan(viewport.width)
    expect(dragged.state.hubPoint.y).toBeGreaterThan(0)
  })
})
