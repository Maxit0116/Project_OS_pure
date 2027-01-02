/**
 * Coordinates left-sidebar collapse/restore with center canvas overlays.
 *
 * Entering any GraphOverlayFrame surface (browser, diagram, agent-flow,
 * marketplace, settings, …) snapshots `leftPanelOpen` and collapses the rail.
 * Leaving to `none` restores the snapshot — unless a center-tab switch asked
 * to suppress restore (tab policy then owns the sidebar).
 *
 * Center-tab policy (see `centerTabHasLeftSidebar`):
 * - Preference `leftPanelOpen` is preserved across tab switches.
 * - Visibility is derived: `effectiveLeftPanelOpen = leftPanelOpen && hasSidebar`.
 * - chromePatchForCenterTab only dismisses overlays; it never mutates leftPanelOpen.
 *
 * Sessions docks WorkingSessionRail into the left sidebar (not the canvas).
 * Loops docks LoopGraphRail into the left sidebar the same way.
 * Organization docks a thin Org roster rail (Organization v2).
 */

import type { CenterTab } from './centerTabs'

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
 * Sessions / Loops / Organization render when that center tab is current.
 * Floating overlays no longer cover these tabs (unified CenterTab system);
 * `overlay` is retained for call-site compatibility.
 */
export function graphTabVisibility(
  centerTab: CenterTab,
  _overlay: CanvasOverlayKind,
): {
  sessionGraphOpen: boolean
  loopGraphOpen: boolean
  organizationOpen: boolean
} {
  return {
    sessionGraphOpen: centerTab === 'sessions',
    loopGraphOpen: centerTab === 'loops',
    organizationOpen: centerTab === 'organization',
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

/**
 * @deprecated Force-open on tab switch was removed. Prefer
 * `centerTabHasLeftSidebar` + derived `effectiveLeftPanelOpen`.
 */
export function shouldForceOpenLeftPanelOnTab(_tab: CenterTab): boolean {
  return false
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
 * Dismiss any open canvas overlay without restoring the sidebar snapshot.
 * Left-panel preference is intentionally not patched — visibility is derived
 * from `centerTabHasLeftSidebar(tab)` at render time.
 */
export function chromePatchForCenterTab(
  _tab: CenterTab,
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

  return {}
}

/** Test helper — reset module state between cases. */
export function resetOverlaySidebarFocusForTests(): void {
  leftPanelSnapshot = null
  suppressRestoreOnce = false
}
