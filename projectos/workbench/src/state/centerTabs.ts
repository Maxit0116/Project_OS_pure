/**
 * Unified Center Panel tab model: pinned workspace tabs + dynamic closable tabs.
 */

export type CenterTab =
  | 'function-map'
  | 'code'
  | 'sessions'
  | 'organization'
  | 'loops'
  | 'spatial-captures'
  | 'browser'
  | 'agent-flow'
  | 'diagram-graph'
  | 'github-graph'
  | 'reminder-graph'
  | 'marketplace'
  | 'settings'

/** Always present; not closable via tab chrome or Cmd+W. */
export const PINNED_CENTER_TABS: readonly CenterTab[] = ['function-map', 'code']

/**
 * Lazy-mount on first open, keep mounted (inert) while open but inactive,
 * unmount only when the tab is closed.
 */
export const PERSISTENT_CENTER_TABS: readonly CenterTab[] = [
  'function-map',
  'code',
  'sessions',
  'organization',
  'loops',
  'browser',
  'agent-flow',
]

/** Lightweight views — mount only while the tab is active. */
export const EPHEMERAL_CENTER_TABS: readonly CenterTab[] = [
  'settings',
  'marketplace',
  'reminder-graph',
  'github-graph',
  'diagram-graph',
  'spatial-captures',
]

export const ALL_CENTER_TABS: readonly CenterTab[] = [
  ...PINNED_CENTER_TABS,
  'sessions',
  'organization',
  'loops',
  'spatial-captures',
  'browser',
  'agent-flow',
  'diagram-graph',
  'github-graph',
  'reminder-graph',
  'marketplace',
  'settings',
]

/**
 * Center tabs that own meaningful left-sidebar content.
 * All other tabs must not reserve left-rail space or show left chrome toggles.
 */
export const CENTER_TABS_WITH_LEFT_SIDEBAR: readonly CenterTab[] = [
  'code',
  'function-map',
  'spatial-captures',
  'sessions',
  'organization',
  'loops',
]

export function centerTabHasLeftSidebar(tab: CenterTab): boolean {
  return (CENTER_TABS_WITH_LEFT_SIDEBAR as readonly string[]).includes(tab)
}

/** Preference ∩ availability — never mutates `leftPanelOpen`. */
export function effectiveLeftPanelOpen(leftPanelOpen: boolean, tab: CenterTab): boolean {
  return leftPanelOpen && centerTabHasLeftSidebar(tab)
}

export function isPinnedCenterTab(tab: CenterTab): boolean {
  return tab === 'function-map' || tab === 'code'
}

export function isPersistentCenterTab(tab: CenterTab): boolean {
  return (PERSISTENT_CENTER_TABS as readonly string[]).includes(tab)
}

export function isCenterTab(value: string): value is CenterTab {
  return (ALL_CENTER_TABS as readonly string[]).includes(value)
}

/** Default open set when the workbench boots. */
export function initialOpenCenterTabs(): CenterTab[] {
  return [...PINNED_CENTER_TABS]
}

/**
 * Ensure `tab` appears in the open list. Pinned tabs are never removed;
 * dynamic tabs are appended when missing.
 */
export function ensureTabOpen(openTabs: readonly CenterTab[], tab: CenterTab): CenterTab[] {
  if (openTabs.includes(tab)) return [...openTabs]
  if (isPinnedCenterTab(tab)) {
    // Pinned must stay at the front in pinned order.
    const pinned = PINNED_CENTER_TABS.filter((t) => t === tab || openTabs.includes(t))
    const rest = openTabs.filter((t) => !isPinnedCenterTab(t))
    return [...pinned, ...rest]
  }
  return [...openTabs, tab]
}

/**
 * Remove a closable tab. Pinned tabs are left untouched.
 */
export function removeOpenTab(openTabs: readonly CenterTab[], tab: CenterTab): CenterTab[] {
  if (isPinnedCenterTab(tab)) return [...openTabs]
  return openTabs.filter((t) => t !== tab)
}

/**
 * Push `tab` to the front of history (most recent first), deduped.
 */
export function pushTabHistory(history: readonly CenterTab[], tab: CenterTab): CenterTab[] {
  return [tab, ...history.filter((t) => t !== tab)].slice(0, 24)
}

/**
 * After closing `closed`, pick the next active tab from history among still-open tabs,
 * falling back to the last open tab, then function-map.
 */
export function resolveFallbackTab(
  openTabs: readonly CenterTab[],
  history: readonly CenterTab[],
  closed: CenterTab,
): CenterTab {
  for (const candidate of history) {
    if (candidate !== closed && openTabs.includes(candidate)) return candidate
  }
  if (openTabs.length > 0) return openTabs[openTabs.length - 1]!
  return 'function-map'
}

export function reorderTabs(
  openTabs: readonly CenterTab[],
  fromIndex: number,
  toIndex: number,
): CenterTab[] {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= openTabs.length ||
    toIndex >= openTabs.length ||
    fromIndex === toIndex
  ) {
    return [...openTabs]
  }
  const next = [...openTabs]
  const [moved] = next.splice(fromIndex, 1)
  if (!moved) return [...openTabs]
  next.splice(toIndex, 0, moved)
  return next
}

/** Cycle within currently open tabs (wraps). */
export function cycleOpenTab(
  openTabs: readonly CenterTab[],
  active: CenterTab,
  direction: 1 | -1,
): CenterTab {
  if (openTabs.length === 0) return active
  const index = openTabs.indexOf(active)
  const start = index >= 0 ? index : 0
  const next = (start + direction + openTabs.length) % openTabs.length
  return openTabs[next] ?? active
}

/**
 * Map legacy canvas-overlay ids onto CenterTab values.
 * Returns null for `none` / unknown.
 */
export function centerTabFromCanvasOverlay(overlay: string): CenterTab | null {
  switch (overlay) {
    case 'session':
      return 'sessions'
    case 'loop':
      return 'loops'
    case 'browser':
      return 'browser'
    case 'spatial':
      return 'spatial-captures'
    case 'agent-flow':
      return 'agent-flow'
    case 'github':
      return 'github-graph'
    case 'marketplace':
      return 'marketplace'
    case 'diagram':
    case 'wireframe':
      return 'diagram-graph'
    case 'reminder':
      return 'reminder-graph'
    case 'settings':
      return 'settings'
    default:
      return null
  }
}

/** Prompt-surface id for a center tab (contracts use shorter overlay names). */
export function promptSurfaceForCenterTab(tab: CenterTab): string {
  switch (tab) {
    case 'diagram-graph':
      return 'diagram'
    case 'github-graph':
      return 'github'
    case 'reminder-graph':
      return 'reminder'
    case 'spatial-captures':
      return 'spatial-captures'
    default:
      return tab
  }
}
