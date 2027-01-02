import { describe, expect, it } from 'vitest'
import {
  applyLabAutoExpandIfPending,
  armLabDesktopRail,
  createLabDesktopPanelState,
  isLabDesktopRailLive,
  isLabDesktopRevealed,
  LAB_DESKTOP_PIN_IDLE_MS,
  LAB_DESKTOP_RAIL_IDLE_MS,
  noteLabDesktopRailActivity,
  noteStencilCollapsed,
  noteStencilExpanded,
  queueLabAutoExpand,
  requestLabHoverCollapse,
  requestLabHoverOpen,
  resetLabDesktopPanelSession,
  setLabDesktopIdleHold,
  setLabDesktopPinned,
  shouldDismissLabDesktopRail,
} from './labDesktopPanelController'

function armedState(now = 1_000) {
  return armLabDesktopRail(createLabDesktopPanelState(), now)
}

describe('labDesktopPanelController', () => {
  it('reveals on hover and collapses when not pinned', () => {
    let state = armedState()
    expect(isLabDesktopRevealed(state)).toBe(false)

    state = requestLabHoverOpen(state, 1_100)
    expect(isLabDesktopRevealed(state)).toBe(true)
    expect(state.rightEdgeOwner).toBe('lab')

    state = requestLabHoverCollapse(state)
    expect(isLabDesktopRevealed(state)).toBe(false)
    expect(state.rightEdgeOwner).toBe('none')
  })

  it('does not hover-open while the desktop rail is disarmed', () => {
    const state = requestLabHoverOpen(createLabDesktopPanelState(), 1_000)
    expect(state.armed).toBe(false)
    expect(isLabDesktopRevealed(state)).toBe(false)
  })

  it('pin keeps panel open after leave; unpin returns to hover-only', () => {
    let state = requestLabHoverOpen(armedState(), 1_100)
    state = setLabDesktopPinned(state, true, 1_200)
    expect(state.pinned).toBe(true)
    expect(isLabDesktopRevealed(state)).toBe(true)

    state = requestLabHoverCollapse(state)
    expect(isLabDesktopRevealed(state)).toBe(true)
    expect(state.pinned).toBe(true)

    state = setLabDesktopPinned(state, false, 1_300)
    expect(state.pinned).toBe(false)
    state = requestLabHoverCollapse(state)
    expect(isLabDesktopRevealed(state)).toBe(false)
  })

  it('auto-expands once after jump then clears the pending flag', () => {
    let state = queueLabAutoExpand(armedState())
    expect(state.pendingAutoExpand).toBe(true)

    state = applyLabAutoExpandIfPending(state, 1_400)
    expect(state.pendingAutoExpand).toBe(false)
    expect(isLabDesktopRevealed(state)).toBe(true)

    const again = applyLabAutoExpandIfPending(state)
    expect(again).toEqual(state)
  })

  it('does not expand Lab while Stencil owns the right edge; restores pin after', () => {
    let state = setLabDesktopPinned(armedState(), true, 1_100)
    expect(isLabDesktopRevealed(state)).toBe(true)

    state = noteStencilExpanded(state)
    expect(isLabDesktopRevealed(state)).toBe(false)
    expect(state.pinned).toBe(true)
    expect(state.rightEdgeOwner).toBe('stencil')

    state = noteStencilCollapsed(state)
    expect(isLabDesktopRevealed(state)).toBe(true)
    expect(state.rightEdgeOwner).toBe('lab')
  })

  it('keeps the rail live only while the Lab session is active and armed', () => {
    const armed = armedState()
    expect(isLabDesktopRailLive(true, armed)).toBe(true)
    expect(isLabDesktopRailLive(true, createLabDesktopPanelState())).toBe(false)
    expect(isLabDesktopRailLive(false, armed)).toBe(false)
  })

  it('dismisses an unpinned rail after the idle window', () => {
    const state = noteLabDesktopRailActivity(armedState(1_000), 1_000)
    expect(shouldDismissLabDesktopRail(state, 1_000 + LAB_DESKTOP_RAIL_IDLE_MS - 1)).toBe(
      false,
    )
    expect(shouldDismissLabDesktopRail(state, 1_000 + LAB_DESKTOP_RAIL_IDLE_MS)).toBe(
      true,
    )
  })

  it('pauses idle dismiss while a field is focused, then uses the longer pin cap', () => {
    let state = setLabDesktopIdleHold(armedState(1_000), true, 2_000)
    expect(shouldDismissLabDesktopRail(state, 2_000 + LAB_DESKTOP_RAIL_IDLE_MS)).toBe(
      false,
    )

    state = setLabDesktopIdleHold(state, false, 3_000)
    state = setLabDesktopPinned(state, true, 3_000)
    expect(shouldDismissLabDesktopRail(state, 3_000 + LAB_DESKTOP_RAIL_IDLE_MS)).toBe(
      false,
    )
    expect(shouldDismissLabDesktopRail(state, 3_000 + LAB_DESKTOP_PIN_IDLE_MS)).toBe(
      true,
    )
  })

  it('resets pin and arm state for a new Lab session', () => {
    const state = resetLabDesktopPanelSession()
    expect(state).toEqual(createLabDesktopPanelState())
    expect(state.armed).toBe(false)
  })
})
