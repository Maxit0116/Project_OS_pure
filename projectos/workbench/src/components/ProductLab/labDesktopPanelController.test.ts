import { describe, expect, it } from 'vitest'
import {
  applyLabAutoExpandIfPending,
  createLabDesktopPanelState,
  isLabDesktopRevealed,
  noteStencilCollapsed,
  noteStencilExpanded,
  queueLabAutoExpand,
  requestLabHoverCollapse,
  requestLabHoverOpen,
  resetLabDesktopPanelSession,
  setLabDesktopPinned,
} from './labDesktopPanelController'

describe('labDesktopPanelController', () => {
  it('reveals on hover and collapses when not pinned', () => {
    let state = createLabDesktopPanelState()
    expect(isLabDesktopRevealed(state)).toBe(false)

    state = requestLabHoverOpen(state)
    expect(isLabDesktopRevealed(state)).toBe(true)
    expect(state.rightEdgeOwner).toBe('lab')

    state = requestLabHoverCollapse(state)
    expect(isLabDesktopRevealed(state)).toBe(false)
    expect(state.rightEdgeOwner).toBe('none')
  })

  it('pin keeps panel open after leave; unpin returns to hover-only', () => {
    let state = requestLabHoverOpen(createLabDesktopPanelState())
    state = setLabDesktopPinned(state, true)
    expect(state.pinned).toBe(true)
    expect(isLabDesktopRevealed(state)).toBe(true)

    state = requestLabHoverCollapse(state)
    expect(isLabDesktopRevealed(state)).toBe(true)
    expect(state.pinned).toBe(true)

    state = setLabDesktopPinned(state, false)
    expect(state.pinned).toBe(false)
    state = requestLabHoverCollapse(state)
    expect(isLabDesktopRevealed(state)).toBe(false)
  })

  it('auto-expands once after jump then clears the pending flag', () => {
    let state = queueLabAutoExpand(createLabDesktopPanelState())
    expect(state.pendingAutoExpand).toBe(true)

    state = applyLabAutoExpandIfPending(state)
    expect(state.pendingAutoExpand).toBe(false)
    expect(isLabDesktopRevealed(state)).toBe(true)

    const again = applyLabAutoExpandIfPending(state)
    expect(again).toEqual(state)
  })

  it('does not expand Lab while Stencil owns the right edge; restores pin after', () => {
    let state = setLabDesktopPinned(createLabDesktopPanelState(), true)
    expect(isLabDesktopRevealed(state)).toBe(true)

    state = noteStencilExpanded(state)
    expect(isLabDesktopRevealed(state)).toBe(false)
    expect(state.pinned).toBe(true)
    expect(state.rightEdgeOwner).toBe('stencil')

    state = noteStencilCollapsed(state)
    expect(isLabDesktopRevealed(state)).toBe(true)
    expect(state.rightEdgeOwner).toBe('lab')
  })

  it('resets pin state for a new Lab session', () => {
    const state = resetLabDesktopPanelSession()
    expect(state).toEqual(createLabDesktopPanelState())
  })
})
