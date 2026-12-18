import type { BrowserWindow, Rectangle } from 'electron'

export const DEFAULT_MAIN_WINDOW_WIDTH = 1400
export const DEFAULT_MAIN_WINDOW_HEIGHT = 880
export const MIN_MAIN_WINDOW_WIDTH = 1280
export const MIN_MAIN_WINDOW_HEIGHT = 720
export const NEW_WINDOW_CASCADE_OFFSET = 28

const DEFAULT_WIDTH_WORK_AREA_RATIO = 0.92
const DEFAULT_HEIGHT_WORK_AREA_RATIO = 0.94
const BOUNDS_MATCH_TOLERANCE_PX = 2
const NATIVE_ZOOM_DEDUP_WINDOW_MS = 400

export type MacTitleBarDoubleClickAction = 'maximize' | 'minimize' | 'none'

export interface InitialMainWindowBounds extends Rectangle {
  minWidth: number
  minHeight: number
}

export interface RequestedWindowSize {
  width?: number
  height?: number
}

/**
 * Clamp a window rectangle so it stays strictly inside `workArea`
 * (below the macOS menu bar and above the Dock, or away from side Docks).
 */
export function clampBoundsToWorkArea(bounds: Rectangle, workArea: Rectangle): Rectangle {
  const width = Math.max(1, Math.min(Math.round(bounds.width), Math.round(workArea.width)))
  const height = Math.max(1, Math.min(Math.round(bounds.height), Math.round(workArea.height)))
  const maxX = workArea.x + workArea.width - width
  const maxY = workArea.y + workArea.height - height
  const x = Math.min(Math.max(Math.round(bounds.x), Math.round(workArea.x)), Math.round(maxX))
  const y = Math.min(Math.max(Math.round(bounds.y), Math.round(workArea.y)), Math.round(maxY))
  return { x, y, width, height }
}

/**
 * Compute initial centered bounds and safe minimum sizes for the main window
 * inside the active display's `workArea`.
 */
export function resolveInitialMainWindowBounds(
  workArea: Rectangle,
  requested: RequestedWindowSize = {},
): InitialMainWindowBounds {
  const safeWorkWidth = Math.max(1, Math.round(workArea.width))
  const safeWorkHeight = Math.max(1, Math.round(workArea.height))
  const minWidth = Math.min(MIN_MAIN_WINDOW_WIDTH, safeWorkWidth)
  const minHeight = Math.min(MIN_MAIN_WINDOW_HEIGHT, safeWorkHeight)

  const defaultWidth = Math.max(
    minWidth,
    Math.min(
      DEFAULT_MAIN_WINDOW_WIDTH,
      Math.round(safeWorkWidth * DEFAULT_WIDTH_WORK_AREA_RATIO),
      safeWorkWidth,
    ),
  )
  const defaultHeight = Math.max(
    minHeight,
    Math.min(
      DEFAULT_MAIN_WINDOW_HEIGHT,
      Math.round(safeWorkHeight * DEFAULT_HEIGHT_WORK_AREA_RATIO),
      safeWorkHeight,
    ),
  )

  const width =
    typeof requested.width === 'number' &&
    Number.isFinite(requested.width) &&
    requested.width >= minWidth
      ? Math.min(Math.round(requested.width), safeWorkWidth)
      : defaultWidth

  const height =
    typeof requested.height === 'number' &&
    Number.isFinite(requested.height) &&
    requested.height >= minHeight
      ? Math.min(Math.round(requested.height), safeWorkHeight)
      : defaultHeight

  const x = Math.round(workArea.x) + Math.round((safeWorkWidth - width) / 2)
  const y = Math.round(workArea.y) + Math.round((safeWorkHeight - height) / 2)

  return { x, y, width, height, minWidth, minHeight }
}

export function resolveCascadedWindowBounds(
  sourceBounds: Rectangle,
  targetSize: { width: number; height: number },
  workArea: Rectangle,
  offset = NEW_WINDOW_CASCADE_OFFSET,
): Rectangle {
  return clampBoundsToWorkArea(
    {
      x: sourceBounds.x + offset,
      y: sourceBounds.y + offset,
      width: targetSize.width,
      height: targetSize.height,
    },
    workArea,
  )
}

export function boundsMatch(
  a: Rectangle,
  b: Rectangle,
  tolerance = BOUNDS_MATCH_TOLERANCE_PX,
): boolean {
  return (
    Math.abs(a.x - b.x) <= tolerance &&
    Math.abs(a.y - b.y) <= tolerance &&
    Math.abs(a.width - b.width) <= tolerance &&
    Math.abs(a.height - b.height) <= tolerance
  )
}

/**
 * Map macOS `AppleActionOnDoubleClick` user default into a concrete action.
 * macOS Sequoia/Tahoe may report `Fill` alongside `Maximize`.
 */
export function resolveMacTitleBarDoubleClickAction(
  userDefault: unknown,
): MacTitleBarDoubleClickAction {
  if (userDefault === 'None') return 'none'
  if (userDefault === 'Minimize') return 'minimize'
  return 'maximize'
}

export interface MainWindowBoundsController {
  handleTitleBarDoubleClick: () => void
  dispose: () => void
}

export interface MainWindowBoundsDeps {
  isMac: boolean
  getWorkAreaForBounds: (bounds: Rectangle) => Rectangle
  getMacDoubleClickAction: () => unknown
  subscribeDisplayMetricsChanged: (listener: () => void) => () => void
  now?: () => number
}

const controllers = new WeakMap<BrowserWindow, MainWindowBoundsController>()

export function handleMainWindowTitleBarDoubleClick(win: BrowserWindow | null | undefined): void {
  if (!win || win.isDestroyed()) return
  controllers.get(win)?.handleTitleBarDoubleClick()
}

/**
 * Keep the main window aligned with the display's `workArea` (menu bar / Dock):
 * - Snaps native `maximize` (including macOS `performZoom:` on `titleBarStyle: 'hidden'`)
 *   to the exact `workArea` so the bottom edge never dips under the Dock.
 * - Handles renderer titlebar double-click (respecting `AppleActionOnDoubleClick`)
 *   while deduplicating against a native macOS zoom that just fired.
 * - Re-clamps or re-snaps when display metrics (Dock / resolution) change.
 */
export function installMainWindowBoundsBehavior(
  win: BrowserWindow,
  initialNormalBounds: Rectangle,
  deps: MainWindowBoundsDeps,
): MainWindowBoundsController {
  const now = deps.now ?? (() => Date.now())
  let previousNormalBounds: Rectangle = { ...initialNormalBounds }
  let filledWorkArea: Rectangle | null = null
  let isApplyingBounds = false
  let lastNativeZoomAt = -Infinity

  const applyBounds = (next: Rectangle, animate: boolean): void => {
    if (win.isDestroyed()) return
    isApplyingBounds = true
    try {
      win.setBounds(next, animate)
    } finally {
      isApplyingBounds = false
    }
  }

  const recordNormalBoundsIfApplicable = (): void => {
    if (isApplyingBounds || win.isDestroyed() || win.isFullScreen()) return
    const current = win.getBounds()
    const workArea = deps.getWorkAreaForBounds(current)
    if (boundsMatch(current, workArea)) {
      filledWorkArea = { ...workArea }
      return
    }
    filledWorkArea = null
    previousNormalBounds = { ...current }
  }

  const onMaximize = (): void => {
    lastNativeZoomAt = now()
    if (!deps.isMac || win.isDestroyed() || win.isFullScreen() || isApplyingBounds) return
    const current = win.getBounds()
    const workArea = deps.getWorkAreaForBounds(current)
    filledWorkArea = { ...workArea }
    if (!boundsMatch(current, workArea)) {
      applyBounds(workArea, false)
    }
  }

  const onUnmaximize = (): void => {
    lastNativeZoomAt = now()
    filledWorkArea = null
    if (!deps.isMac || win.isDestroyed() || win.isFullScreen() || isApplyingBounds) return
    const current = win.getBounds()
    const workArea = deps.getWorkAreaForBounds(current)
    const clamped = clampBoundsToWorkArea(current, workArea)
    if (!boundsMatch(current, clamped)) {
      applyBounds(clamped, false)
      previousNormalBounds = { ...clamped }
    } else {
      previousNormalBounds = { ...current }
    }
  }

  const onMovedOrResized = (): void => {
    recordNormalBoundsIfApplicable()
  }

  const onDisplayMetricsChanged = (): void => {
    if (isApplyingBounds || win.isDestroyed() || win.isFullScreen()) return
    const current = win.getBounds()
    const workArea = deps.getWorkAreaForBounds(current)
    if (filledWorkArea && (boundsMatch(current, filledWorkArea) || win.isMaximized())) {
      filledWorkArea = { ...workArea }
      if (!boundsMatch(current, workArea)) {
        applyBounds(workArea, false)
      }
      return
    }
    const clamped = clampBoundsToWorkArea(current, workArea)
    if (!boundsMatch(current, clamped)) {
      applyBounds(clamped, false)
      previousNormalBounds = { ...clamped }
    }
  }

  const handleTitleBarDoubleClick = (): void => {
    if (win.isDestroyed() || win.isFullScreen()) return

    if (!deps.isMac) {
      if (win.isMaximized()) {
        win.unmaximize()
      } else {
        win.maximize()
      }
      return
    }

    if (now() - lastNativeZoomAt < NATIVE_ZOOM_DEDUP_WINDOW_MS) {
      return
    }

    const action = resolveMacTitleBarDoubleClickAction(deps.getMacDoubleClickAction())
    if (action === 'none') return
    if (action === 'minimize') {
      win.minimize()
      return
    }

    const current = win.getBounds()
    const workArea = deps.getWorkAreaForBounds(current)
    const isCurrentlyFilled = boundsMatch(current, workArea) || win.isMaximized()

    if (isCurrentlyFilled && !boundsMatch(previousNormalBounds, workArea)) {
      const restored = clampBoundsToWorkArea(previousNormalBounds, workArea)
      filledWorkArea = null
      applyBounds(restored, true)
      return
    }

    previousNormalBounds = { ...current }
    filledWorkArea = { ...workArea }
    applyBounds(workArea, true)
  }

  win.on('maximize', onMaximize)
  win.on('unmaximize', onUnmaximize)
  win.on('moved', onMovedOrResized)
  win.on('resized', onMovedOrResized)
  const unsubscribeDisplay = deps.subscribeDisplayMetricsChanged(onDisplayMetricsChanged)

  const controller: MainWindowBoundsController = {
    handleTitleBarDoubleClick,
    dispose: () => {
      win.removeListener('maximize', onMaximize)
      win.removeListener('unmaximize', onUnmaximize)
      win.removeListener('moved', onMovedOrResized)
      win.removeListener('resized', onMovedOrResized)
      unsubscribeDisplay()
      controllers.delete(win)
    },
  }

  controllers.set(win, controller)
  return controller
}
