/**
 * Coordinates left-sidebar collapse/restore with center canvas overlays.
 *
 * Entering any GraphOverlayFrame surface (browser, diagram, agent-flow,
 * marketplace, settings, …) snapshots `leftPanelOpen` and collapses the rail.
 * Leaving to `none` restores the snapshot — unless a center-tab switch asked
 * to suppress restore (tab policy then owns the sidebar).
 *
 * Center-tab policy:
 * - function-map / code / sessions / organization → force open left panel
 * - spatial-captures → leave left panel as-is
 *
 * Sessions docks WorkingSessionRail into the left sidebar (not the canvas).
 * Organization docks LoopGraphRail into the left sidebar the same way.
 * Browser is an overlay and follows the collapse/restore rule above.
 */

import type { CenterTab } from './workbenchStore'

export type CanvasOverlayKind =
  | 'none'
  | 'session'
  | 'loop'
  | 'browser'
  | 'spatial'
  | 'agent-flow'
  | 'github'
  | 'marketplace'
  | 'diagram'
  | 'wireframe'
  | 'reminder'
  | 'settings'

/**
 * Organization and Sessions render in the center only when that tab is current
 * and no floating overlay is covering it. `session` / `loop` remain in the
 * overlay union so older callers can be redirected; they are not open surfaces.
 */
export function graphTabVisibility(
  centerTab: CenterTab,
  overlay: CanvasOverlayKind,
): { sessionGraphOpen: boolean; loopGraphOpen: boolean } {
  const covered = overlay !== 'none'
  return {
    sessionGraphOpen: centerTab === 'sessions' && !covered,
    loopGraphOpen: centerTab === 'organization' && !covered,
  }
}

/** Sidebar state to restore when the floating overlay closes without a tab switch. */
let leftPanelSnapshot: boolean | null = null
/** When true, the next none-transition skips restore and clears the snapshot. */
let suppressRestoreOnce = false

export function peekLeftPanelOverlaySnapshot(): boolean | null {
  return leftPanelSnapshot
}

export function clearLeftPanelOverlaySnapshot(): void {
  leftPanelSnapshot = null
  suppressRestoreOnce = false
}

export function markSuppressOverlaySidebarRestore(): void {
  suppressRestoreOnce = true
}

export function shouldForceOpenLeftPanelOnTab(tab: CenterTab): boolean {
  return (
    tab === 'function-map' ||
    tab === 'code' ||
    tab === 'sessions' ||
    tab === 'organization'
  )
}

export function isOverlaySidebarFocusActive(): boolean {
  return leftPanelSnapshot !== null
}

/**
 * While an overlay focus session is active, manual sidebar toggles update the
 * snapshot so closing the overlay respects the user's latest intent.
 */
export function noteLeftPanelChangeDuringOverlay(open: boolean): void {
  if (leftPanelSnapshot === null) return
  leftPanelSnapshot = open
}

type LeftPanelApi = {
  getLeftPanelOpen: () => boolean
  setLeftPanelOpen: (open: boolean) => void
}

/**
 * Apply sidebar focus rules for a canvasOverlay transition.
 * Safe to call for no-op transitions (prev === next).
 */
export function syncLeftPanelWithOverlayTransition(
  prev: CanvasOverlayKind,
  next: CanvasOverlayKind,
  api: LeftPanelApi,
): void {
  if (prev === next) return

  if (prev === 'none' && next !== 'none') {
    if (leftPanelSnapshot === null) {
      leftPanelSnapshot = api.getLeftPanelOpen()
    }
    if (api.getLeftPanelOpen()) {
      api.setLeftPanelOpen(false)
    }
    return
  }

  if (prev !== 'none' && next === 'none') {
    if (suppressRestoreOnce) {
      suppressRestoreOnce = false
      leftPanelSnapshot = null
      return
    }
    if (leftPanelSnapshot !== null) {
      const restore = leftPanelSnapshot
      leftPanelSnapshot = null
      if (api.getLeftPanelOpen() !== restore) {
        api.setLeftPanelOpen(restore)
      }
    }
  }

  // overlay → overlay: keep snapshot; do not re-collapse or restore.
}

/**
 * Dismiss any open canvas overlay without restoring the sidebar snapshot,
 * then return the left-panel patch for the destination center tab.
 */
export function chromePatchForCenterTab(
  tab: CenterTab,
  dismissOverlay: () => void,
  isOverlayOpen: () => boolean,
): { leftPanelOpen?: boolean } {
  markSuppressOverlaySidebarRestore()
  if (isOverlayOpen()) {
    dismissOverlay()
  } else {
    // Consume the suppress flag / clear any stale snapshot.
    suppressRestoreOnce = false
    leftPanelSnapshot = null
  }

  if (shouldForceOpenLeftPanelOnTab(tab)) {
    return { leftPanelOpen: true }
  }
  return {}
}

/** Test helper — reset module state between cases. */
export function resetOverlaySidebarFocusForTests(): void {
  leftPanelSnapshot = null
  suppressRestoreOnce = false
}
