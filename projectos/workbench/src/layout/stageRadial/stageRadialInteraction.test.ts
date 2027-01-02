import { describe, expect, it } from 'vitest'
import { STAGE_RADIAL_R_SECONDARY_OUTER } from './radialGeometry'
import {
  STAGE_RADIAL_COLLAPSE_DELAY_MS,
  STAGE_RADIAL_DRAG_THRESHOLD_PX,
  STAGE_RADIAL_POST_DRAG_SUPPRESS_MS,
  alignedDialCenter,
  armCollapse,
  beginDragSession,
  cancelArmedCollapse,
  commitCollapse,
  createStageRadialUiState,
  endDragSession,
  expandClampDelta,
  expandFromCollapsed,
  hubPointUnchangedOnPhaseToggle,
  isCollapsedPillVisible,
  moveDragSession,
  resolveCollapsedPillRelease,
  settleCollapseAfterDelay,
  shouldSuppressExpand,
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

  it('uses a leave-grace delay long enough for hub→sector travel', () => {
    expect(STAGE_RADIAL_COLLAPSE_DELAY_MS).toBeGreaterThanOrEqual(450)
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

  it('requires a drag threshold before collapsing / moving (avoids click fights)', () => {
    expect(STAGE_RADIAL_DRAG_THRESHOLD_PX).toBeGreaterThanOrEqual(6)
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

    const dragged = moveDragSession(still.state, still.drag, 700, 120, viewport)
    state = dragged.state
    drag = dragged.drag
    expect(drag.moved).toBe(true)
    expect(state.phase).toBe('dragging')
    expect(isCollapsedPillVisible(state)).toBe(true)
    expect(state.hubPoint.x).toBeGreaterThan(hub.x)
    expect(state.hubPoint.y).toBeGreaterThan(hub.y)

    const ended = endDragSession(state, drag, viewport, 1_000)
    expect(ended.state.phase).toBe('collapsed')
    expect(isCollapsedPillVisible(ended.state)).toBe(true)
    expect(ended.persisted).toEqual({
      rx: ended.state.hubPoint.x / viewport.width,
      ry: ended.state.hubPoint.y / viewport.height,
    })
    expect(ended.state.suppressExpandUntil).toBe(1_000 + STAGE_RADIAL_POST_DRAG_SUPPRESS_MS)
  })

  it('suppresses hover-expand briefly after a drag ends', () => {
    let state = createStageRadialUiState(hub)
    const drag = beginDragSession(hub, 640, 56)
    const dragged = moveDragSession(state, drag, 700, 120, viewport)
    const ended = endDragSession(dragged.state, dragged.drag, viewport, 5_000)
    state = ended.state
    expect(shouldSuppressExpand(state, 5_000 + 10)).toBe(true)
    expect(expandFromCollapsed(state, 5_000 + 10).phase).toBe('collapsed')
    expect(shouldSuppressExpand(state, 5_000 + STAGE_RADIAL_POST_DRAG_SUPPRESS_MS + 1)).toBe(
      false,
    )
    expect(
      expandFromCollapsed(state, 5_000 + STAGE_RADIAL_POST_DRAG_SUPPRESS_MS + 1).phase,
    ).toBe('expanded')
  })

  it('clamps dragged hub points inside the viewport', () => {
    const state = createStageRadialUiState(hub)
    const drag = beginDragSession(hub, 640, 56)
    const dragged = moveDragSession(state, drag, 10_000, -500, viewport)
    expect(dragged.state.hubPoint.x).toBeLessThan(viewport.width)
    expect(dragged.state.hubPoint.y).toBeGreaterThan(0)
  })

  it('never mutates hubPoint on hover expand or leave-collapse (even near edges)', () => {
    const nearTop = { x: 640, y: 56 }
    const nearCorner = { x: 80, y: 40 }

    for (const point of [nearTop, nearCorner, hub]) {
      const collapsed = alignedDialCenter(point, viewport, false, STAGE_RADIAL_R_SECONDARY_OUTER)
      const expanded = alignedDialCenter(point, viewport, true, STAGE_RADIAL_R_SECONDARY_OUTER)
      expect(hubPointUnchangedOnPhaseToggle(collapsed, expanded)).toBe(true)
      expect(expanded).toEqual(collapsed)

      const delta = expandClampDelta(point, viewport, STAGE_RADIAL_R_SECONDARY_OUTER)
      expect(delta).toEqual({ x: 0, y: 0 })

      let state = createStageRadialUiState(point)
      const before = { ...state.hubPoint }
      state = expandFromCollapsed(state)
      expect(hubPointUnchangedOnPhaseToggle(before, state.hubPoint)).toBe(true)
      state = armCollapse(state)
      state = settleCollapseAfterDelay(state, STAGE_RADIAL_COLLAPSE_DELAY_MS)
      expect(hubPointUnchangedOnPhaseToggle(before, state.hubPoint)).toBe(true)
      expect(state.phase).toBe('collapsed')
    }
  })

  it('only updates hubPoint when the center hub is dragged past threshold', () => {
    let state = expandFromCollapsed(createStageRadialUiState(hub))
    const origin = { ...state.hubPoint }
    let drag = beginDragSession(hub, 640, 56)

    const underThreshold = moveDragSession(
      state,
      drag,
      640 + STAGE_RADIAL_DRAG_THRESHOLD_PX - 1,
      56,
      viewport,
    )
    expect(underThreshold.state.hubPoint).toEqual(origin)
    expect(underThreshold.drag.moved).toBe(false)

    const dragged = moveDragSession(underThreshold.state, underThreshold.drag, 720, 140, viewport)
    expect(dragged.drag.moved).toBe(true)
    expect(dragged.state.hubPoint).not.toEqual(origin)
    expect(dragged.state.hubPoint.x).toBeGreaterThan(origin.x)
  })

  it('treats a no-travel pill release as click (composer morph), travel as drag', () => {
    const clickDrag = beginDragSession(hub, 640, 56)
    expect(resolveCollapsedPillRelease(clickDrag)).toBe('click')

    const moved = moveDragSession(
      createStageRadialUiState(hub),
      clickDrag,
      640 + STAGE_RADIAL_DRAG_THRESHOLD_PX + 4,
      56,
      viewport,
    )
    expect(resolveCollapsedPillRelease(moved.drag)).toBe('drag')
  })
})
