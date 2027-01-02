import {
  app,
  BrowserWindow,
  globalShortcut,
  ipcMain,
  screen,
  type Rectangle,
} from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { installTrustedHostRendererAuthority } from './ipcSenderTrust.js'
import {
  forwardMainPromptShortcutFromContents,
  installMainPromptShortcutIpc,
} from './mainPromptShortcutState.js'
import {
  MAC_LAB_RAIL_WORKSPACES_OPTIONS,
  MAC_OVERLAY_ALL_WORKSPACES_OPTIONS,
  markMacDockIconNeedsRestore,
  scheduleMacDockIconVisible,
} from './macDockPresence.js'

let overlayWindow: BrowserWindow | null = null
let overlayEscapeRegistered = false
let overlayLifecycleIpcInstalled = false
/**
 * Bumped on every hide/show so an in-flight "clear then hide" can be cancelled
 * when the user reopens before hide() runs.
 */
let overlaySessionGeneration = 0
/** Product Lab right-edge rail wants the overlay mapped (click-through elsewhere). */
let labDesktopRailDesired = false
/** Spatial Pin capture UI is the foreground overlay session. */
let spatialPinCaptureActive = false
/**
 * Soft-hide used to leave a full-screen opacity-0 window mapped on every Space,
 * including fullscreen IDEs. That extra screen-saver window makes macOS keep
 * revealing the Dock. Order the idle overlay out after the compositor caches a
 * transparent frame.
 */
const IDLE_OVERLAY_RETIRE_MS = 50
let overlayRetireTimer: NodeJS.Timeout | undefined

function overlaySessionIsIdle(): boolean {
  return !spatialPinCaptureActive && !labDesktopRailDesired
}

function cancelIdleOverlayRetire(): void {
  if (!overlayRetireTimer) return
  clearTimeout(overlayRetireTimer)
  overlayRetireTimer = undefined
}

function retireIdleOverlayWindow(win: BrowserWindow, session: number): void {
  cancelIdleOverlayRetire()
  overlayRetireTimer = setTimeout(() => {
    overlayRetireTimer = undefined
    if (win.isDestroyed() || session !== overlaySessionGeneration) return
    if (!overlaySessionIsIdle()) return
    win.setOpacity(0)
    try {
      win.setVisibleOnAllWorkspaces(false)
    } catch {
      // Older Electron builds may not expose this setter.
    }
    try {
      win.setAlwaysOnTop(false)
    } catch {
      // Best-effort: hide() still orders the window out.
    }
    if (win.isVisible()) win.hide()
  }, IDLE_OVERLAY_RETIRE_MS)
}

function sendRailPresent(
  win: BrowserWindow,
  active: boolean,
): void {
  if (win.isDestroyed()) return
  win.webContents.send('lab-desktop:railPresent', {
    active,
    captureActive: active ? spatialPinCaptureActive : false,
  })
}

/** Clear Spatial Pin chrome without arming a new capture session. */
function clearOverlayCaptureChrome(win: BrowserWindow): void {
  if (win.isDestroyed()) return
  win.webContents.send('lab-desktop:captureEnded', { ok: true })
}

function installOverlayLifecycleIpc(): void {
  if (overlayLifecycleIpcInstalled) return
  overlayLifecycleIpcInstalled = true
  // First load: did-finish-load often fires before React mounts, so beginCapture
  // would be missed. Renderer announces mount; we re-emit beginCapture only when
  // Spatial Pin capture is already the intended session.
  ipcMain.on('spatial-pin:overlayMounted', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win || win.isDestroyed() || win !== getOverlayWindow()) return
    if (!spatialPinCaptureActive) {
      // Soft-hidden shell or Lab-rail-only — never arm Exit/dim from remount.
      if (labDesktopRailDesired) {
        clearOverlayCaptureChrome(win)
        sendRailPresent(win, true)
      }
      return
    }
    emitBeginCapture(win)
  })
}

/**
 * Wait until the overlay renderer has applied beginCapture and painted, so we
 * can raise opacity 0→1 without flashing the previous session UI.
 */
function waitForOverlayPainted(
  win: BrowserWindow,
  timeoutMs = 1500,
): Promise<void> {
  return new Promise((resolve) => {
    if (win.isDestroyed()) {
      resolve()
      return
    }
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      ipcMain.removeListener('spatial-pin:overlayReady', onReady)
      resolve()
    }
    const onReady = (event: Electron.IpcMainEvent) => {
      if (event.sender !== win.webContents) return
      finish()
    }
    const timer = setTimeout(finish, timeoutMs)
    ipcMain.on('spatial-pin:overlayReady', onReady)
  })
}

function overlayAlwaysOnTopLevel(): 'screen-saver' | 'floating' {
  // screen-saver sits above the menu bar and keeps fullscreen Spaces revealing
  // the Dock. Spatial Pin capture needs that coverage; the Lab rail does not.
  return spatialPinCaptureActive ? 'screen-saver' : 'floating'
}

function overlayWorkspacesOptions():
  | typeof MAC_OVERLAY_ALL_WORKSPACES_OPTIONS
  | typeof MAC_LAB_RAIL_WORKSPACES_OPTIONS {
  return spatialPinCaptureActive
    ? MAC_OVERLAY_ALL_WORKSPACES_OPTIONS
    : MAC_LAB_RAIL_WORKSPACES_OPTIONS
}

function applyOverlayWorkspacePresence(win: BrowserWindow): void {
  win.setVisibleOnAllWorkspaces(true, overlayWorkspacesOptions())
}

function applyOverlayFocusPolicy(win: BrowserWindow): void {
  if (typeof win.setFocusable !== 'function') return
  // Lab rail must never become key: a focusable always-on-top panel steals
  // activation from the workbench, which rebuilds the menu bar and flickers
  // the whole UI. Spatial Pin capture still needs keyboard focus.
  win.setFocusable(spatialPinCaptureActive)
}

function boundsEqual(a: Rectangle, b: Rectangle): boolean {
  return (
    a.x === b.x &&
    a.y === b.y &&
    a.width === b.width &&
    a.height === b.height
  )
}

/**
 * show()/showInactive() on macOS often restores opacity to 1 for a frame and
 * can flash the window-server's last composited surface. Set opacity before and
 * immediately after show. Skip the show path when the overlay is already mapped
 * at the target bounds — re-presenting on every Lab snapshot made the workbench
 * and system chrome flicker.
 */
function presentOverlayWindowAtOpacity(
  win: BrowserWindow,
  opacity: number,
): void {
  if (win.isDestroyed()) return
  cancelIdleOverlayRetire()
  const bounds = overlayPresentationBounds()
  const current = win.getBounds()
  const boundsChanged = !boundsEqual(current, bounds)
  if (boundsChanged) {
    win.setBounds(bounds)
  }
  const alreadyMapped =
    win.isVisible() &&
    !boundsChanged &&
    Math.abs(win.getOpacity() - opacity) < 0.01
  applyOverlayWorkspacePresence(win)
  applyOverlayFocusPolicy(win)
  win.setAlwaysOnTop(true, overlayAlwaysOnTopLevel(), 1)
  if (!alreadyMapped) {
    if (typeof win.moveTop === 'function') {
      win.moveTop()
    }
    win.setOpacity(opacity)
    if (typeof win.showInactive === 'function') {
      win.showInactive()
    } else {
      win.show()
    }
    // Re-assert: showInactive may bump opacity back to 1 on macOS.
    win.setOpacity(opacity)
  } else {
    win.setOpacity(opacity)
  }
  if (spatialPinCaptureActive) {
    registerOverlayEscapeShortcut()
  } else {
    releaseOverlayEscapeShortcut()
  }
}

/**
 * Overlay is presented with showInactive so fullscreen IDEs keep their Space
 * and keyboard focus. Renderer keydown never sees Esc in that case — register
 * Escape as a global shortcut for the lifetime of the visible overlay.
 */
function registerOverlayEscapeShortcut(): void {
  if (overlayEscapeRegistered) return
  const ok = globalShortcut.register('Escape', () => {
    const win = getOverlayWindow()
    // Ask the renderer to solidify the capture session, then hide — do not wipe
    // UI or cancel agent runs from main.
    if (win && !win.isDestroyed()) {
      win.webContents.send('spatial-pin:requestHide')
      return
    }
    hideOverlayWindow()
  })
  if (ok) {
    overlayEscapeRegistered = true
  } else {
    console.warn('[spatial-pin] Failed to register global Escape shortcut')
  }
}

export function releaseOverlayEscapeShortcut(): void {
  if (!overlayEscapeRegistered) return
  globalShortcut.unregister('Escape')
  overlayEscapeRegistered = false
}

function overlayDocumentUrl(): string {
  const developmentRendererUrl = !app.isPackaged
    ? process.env['ELECTRON_RENDERER_URL']
    : undefined
  if (developmentRendererUrl) {
    const base = developmentRendererUrl.replace(/\/?$/, '/')
    return new URL('overlay.html', base).toString()
  }
  return pathToFileURL(join(__dirname, '../renderer/overlay.html')).toString()
}

/** Union of all display bounds so the overlay can cover every screen. */
export function virtualScreenBounds(): Rectangle {
  const displays = screen.getAllDisplays()
  if (displays.length === 0) {
    return { x: 0, y: 0, width: 1280, height: 800 }
  }
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const display of displays) {
    const b = display.bounds
    minX = Math.min(minX, b.x)
    minY = Math.min(minY, b.y)
    maxX = Math.max(maxX, b.x + b.width)
    maxY = Math.max(maxY, b.y + b.height)
  }
  return {
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  }
}

/**
 * Lab rail only needs the right-edge strip. A full-display always-on-top window
 * covers the menu bar and Dock edges, so macOS keeps redrawing system chrome
 * and revealing the Dock on fullscreen Spaces. Geometry is derived from the
 * display frame with fixed chrome insets so Dock show/hide cannot resize it.
 */
export const LAB_RAIL_OVERLAY_WIDTH = 380
/**
 * Always inset from the display frame, never from live `workArea`.
 * Dock show/hide changes `workArea` and would resize the overlay in a loop,
 * which flickers the workbench and keeps revealing the Dock.
 * 36px clears the menu bar; 80px clears a typical Dock (~61px) plus its
 * fullscreen reveal strip. The previous 24px fullscreen bottom guard still
 * sat inside the Dock band.
 */
export const LAB_RAIL_TOP_INSET_PX = 36
export const LAB_RAIL_BOTTOM_INSET_PX = 80

export interface OverlayDisplayLike {
  bounds: Rectangle
  workArea?: Rectangle
}

function rightmostDisplay(
  displays: OverlayDisplayLike[],
): OverlayDisplayLike | null {
  if (displays.length === 0) return null
  let host = displays[0]!
  for (const display of displays) {
    const hostRight = host.bounds.x + host.bounds.width
    const right = display.bounds.x + display.bounds.width
    if (right >= hostRight) host = display
  }
  return host
}

/** Pure Lab-rail geometry so tests can cover single- and multi-display layouts. */
export function labRailBoundsForDisplays(
  displays: OverlayDisplayLike[],
): Rectangle {
  const host = rightmostDisplay(displays)
  if (!host) {
    return {
      x: 1280 - LAB_RAIL_OVERLAY_WIDTH,
      y: LAB_RAIL_TOP_INSET_PX,
      width: LAB_RAIL_OVERLAY_WIDTH,
      height: 800 - LAB_RAIL_TOP_INSET_PX - LAB_RAIL_BOTTOM_INSET_PX,
    }
  }
  const bounds = host.bounds
  const top = bounds.y + LAB_RAIL_TOP_INSET_PX
  const bottom = bounds.y + bounds.height - LAB_RAIL_BOTTOM_INSET_PX
  const height = Math.max(1, bottom - top)
  const width = Math.min(LAB_RAIL_OVERLAY_WIDTH, Math.max(1, bounds.width))
  const right = bounds.x + bounds.width
  return {
    x: right - width,
    y: top,
    width,
    height,
  }
}

export function labRailDesktopBounds(): Rectangle {
  return labRailBoundsForDisplays(screen.getAllDisplays())
}

function overlayPresentationBounds(): Rectangle {
  if (!spatialPinCaptureActive && labDesktopRailDesired) {
    return labRailDesktopBounds()
  }
  return virtualScreenBounds()
}

export function getOverlayWindow(): BrowserWindow | null {
  if (overlayWindow && !overlayWindow.isDestroyed()) return overlayWindow
  return null
}

export function isLabDesktopRailDesired(): boolean {
  return labDesktopRailDesired
}

export function isSpatialPinCaptureActive(): boolean {
  return spatialPinCaptureActive
}

/**
 * Keep the overlay above fullscreen apps / other Spaces without activating
 * Project OS (activating would switch Spaces away from Xcode/Studio).
 */
export function presentOverlayWindow(win: BrowserWindow): void {
  presentOverlayWindowAtOpacity(win, win.isDestroyed() ? 1 : win.getOpacity())
}

/**
 * Lab desktop rail: keep the overlay mapped above all Spaces with click-through
 * so only the right-edge hot zone / panel receive input (renderer toggles ignore).
 */
function ensureOverlayWindowShell(): BrowserWindow {
  const existing = getOverlayWindow()
  if (existing) return existing
  return createOrShowOverlayWindow({ labRailOnly: true })
}

export function presentLabDesktopRail(): BrowserWindow {
  const alreadyDesired = labDesktopRailDesired
  labDesktopRailDesired = true
  cancelIdleOverlayRetire()
  const win = ensureOverlayWindowShell()
  if (win.isDestroyed()) return win
  win.setContentProtection(true)
  if (!spatialPinCaptureActive) {
    const wasVisible = win.isVisible()
    // Click-through until the Lab edge/panel asks for hits.
    setOverlayIgnoreMouseEvents(true, { forward: true })
    // Soft-hide used to leave beginCapture chrome armed (displayBounds set).
    // Raising opacity here without clearing that chrome showed a stuck Spatial
    // Pin UI with Escape released and mouse events ignored — Exit/Esc dead.
    if (!alreadyDesired || !wasVisible) {
      clearOverlayCaptureChrome(win)
    }
    presentOverlayWindowAtOpacity(win, 1)
    // Lab-rail-only: do not register Escape-as-hide (Spatial Pin owns that).
    releaseOverlayEscapeShortcut()
    if (!alreadyDesired || !wasVisible) {
      sendRailPresent(win, true)
    }
  } else {
    sendRailPresent(win, true)
  }
  return win
}

export function hideLabDesktopRail(): void {
  labDesktopRailDesired = false
  const win = getOverlayWindow()
  if (!win || win.isDestroyed()) return
  sendRailPresent(win, false)
  if (spatialPinCaptureActive) return
  // No Lab rail and no capture → soft-hide like spatial pin dismiss.
  hideOverlayWindow()
}

export function setOverlayIgnoreMouseEvents(
  ignore: boolean,
  options?: { forward?: boolean },
): void {
  const win = getOverlayWindow()
  if (!win || win.isDestroyed()) return
  if (typeof win.setIgnoreMouseEvents !== 'function') return
  if (ignore) {
    // Spatial Pin capture owns the full overlay surface; never allow Lab rail
    // hit-testing to turn it click-through while capture is active.
    if (spatialPinCaptureActive) {
      win.setIgnoreMouseEvents(false)
      return
    }
    win.setIgnoreMouseEvents(true, {
      forward: options?.forward !== false,
    })
    return
  }
  win.setIgnoreMouseEvents(false)
}

function emitBeginCapture(win: BrowserWindow): void {
  if (win.isDestroyed()) return
  const bounds = win.getBounds()
  win.webContents.send('spatial-pin:beginCapture', {
    // Window-local: selection uses client coords; main maps via getBounds().
    displayBounds: { x: 0, y: 0, width: bounds.width, height: bounds.height },
  })
}

export function createOrShowOverlayWindow(_opts?: {
  displayId?: number
  /** When true, create the shell without starting Spatial Pin capture. */
  labRailOnly?: boolean
}): BrowserWindow {
  installOverlayLifecycleIpc()
  const labRailOnly = Boolean(_opts?.labRailOnly)
  const bounds = labRailOnly ? labRailDesktopBounds() : virtualScreenBounds()
  const existing = getOverlayWindow()

  if (existing) {
    installMainPromptShortcutIpc()
    forwardMainPromptShortcutFromContents(existing, existing.webContents)
    if (labRailOnly) {
      return existing
    }
    spatialPinCaptureActive = true
    // Cancel any in-flight Esc dismiss so we do not race a late hide().
    const session = ++overlaySessionGeneration
    existing.setContentProtection(true)
    if (typeof existing.setIgnoreMouseEvents === 'function') {
      existing.setIgnoreMouseEvents(false)
    }
    existing.setOpacity(0)
    // Arm ready waiter before beginCapture to avoid missing a fast reply.
    const painted = waitForOverlayPainted(existing)
    emitBeginCapture(existing)
    void painted.then(() => {
      if (existing.isDestroyed() || session !== overlaySessionGeneration) return
      // Prefer opacity raise over hide→show: showInactive flashes the last
      // window-server surface (previous arrows) even when the DOM was cleared
      // while the window was hidden.
      if (!existing.isVisible()) {
        presentOverlayWindowAtOpacity(existing, 0)
      } else {
        existing.setBounds(virtualScreenBounds())
        applyOverlayWorkspacePresence(existing)
        applyOverlayFocusPolicy(existing)
        existing.setAlwaysOnTop(true, overlayAlwaysOnTopLevel(), 1)
        if (typeof existing.moveTop === 'function') {
          existing.moveTop()
        }
        existing.setOpacity(0)
        registerOverlayEscapeShortcut()
      }
      existing.setOpacity(1)
      markMacDockIconNeedsRestore()
      scheduleMacDockIconVisible()
      if (labDesktopRailDesired) {
        sendRailPresent(existing, true)
      }
    })
    return existing
  }

  const allowedDocumentUrl = overlayDocumentUrl()
  const win = new BrowserWindow({
    ...bounds,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    alwaysOnTop: true,
    // Allow the window to span the virtual desktop across monitors.
    enableLargerThanScreen: true,
    backgroundColor: '#00000000',
    // macOS panel participates better with fullscreen Spaces.
    ...(process.platform === 'darwin' ? { type: 'panel' as const } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  })

  overlayWindow = win
  installMainPromptShortcutIpc()
  forwardMainPromptShortcutFromContents(win, win.webContents)
  win.setOpacity(0)
  win.setVisibleOnAllWorkspaces(
    true,
    labRailOnly
      ? MAC_LAB_RAIL_WORKSPACES_OPTIONS
      : MAC_OVERLAY_ALL_WORKSPACES_OPTIONS,
  )
  win.setAlwaysOnTop(true, labRailOnly ? 'floating' : 'screen-saver', 1)
  if (typeof win.setFocusable === 'function') {
    win.setFocusable(!labRailOnly)
  }
  markMacDockIconNeedsRestore()
  scheduleMacDockIconVisible()
  // Keep overlay visible to the user while excluding it from screen captures,
  // so we do not have to hide()/show() (which causes a visible flicker).
  win.setContentProtection(true)

  const disposeAuthority = installTrustedHostRendererAuthority(
    win.webContents,
    allowedDocumentUrl,
  )

  win.on('closed', () => {
    disposeAuthority()
    if (overlayWindow === win) overlayWindow = null
  })

  // Keep coverage correct when displays are plugged/unplugged while open.
  const onDisplayChange = () => {
    const current = getOverlayWindow()
    if (!current || current !== win || current.isDestroyed()) return
    if (!current.isVisible()) return
    // Idle overlay must stay off fullscreen Spaces; re-presenting it here
    // puts the screen-saver window back over Grok Build / other IDEs.
    if (overlaySessionIsIdle()) return
    const next = overlayPresentationBounds()
    const currentBounds = current.getBounds()
    if (boundsEqual(currentBounds, next) && current.isVisible()) {
      return
    }
    presentOverlayWindow(current)
  }
  screen.on('display-added', onDisplayChange)
  screen.on('display-removed', onDisplayChange)
  screen.on('display-metrics-changed', onDisplayChange)
  win.on('closed', () => {
    screen.removeListener('display-added', onDisplayChange)
    screen.removeListener('display-removed', onDisplayChange)
    screen.removeListener('display-metrics-changed', onDisplayChange)
  })

  const reveal = () => {
    if (win.isDestroyed()) return
    const session = ++overlaySessionGeneration
    win.setOpacity(0)
    if (labRailOnly) {
      // Shell for Lab rail — no Spatial Pin beginCapture flash.
      presentOverlayWindowAtOpacity(win, 0)
      if (typeof win.setIgnoreMouseEvents === 'function') {
        win.setIgnoreMouseEvents(true, { forward: true })
      }
      win.setOpacity(1)
      releaseOverlayEscapeShortcut()
      if (labDesktopRailDesired) {
        clearOverlayCaptureChrome(win)
        sendRailPresent(win, true)
      }
      return
    }
    spatialPinCaptureActive = true
    if (typeof win.setIgnoreMouseEvents === 'function') {
      win.setIgnoreMouseEvents(false)
    }
    // Stay hidden until React mounts, applies beginCapture, and paints — then
    // present at opacity 1 so the first visible frame is a clean capture UI.
    const painted = waitForOverlayPainted(win)
    emitBeginCapture(win)
    void painted.then(() => {
      if (win.isDestroyed() || session !== overlaySessionGeneration) return
      presentOverlayWindowAtOpacity(win, 0)
      win.setOpacity(1)
      if (labDesktopRailDesired) {
        sendRailPresent(win, true)
      }
    })
  }

  win.webContents.once('did-finish-load', reveal)

  if (!app.isPackaged && process.env['ELECTRON_RENDERER_URL']) {
    void win.loadURL(allowedDocumentUrl)
  } else {
    void win.loadFile(join(__dirname, '../renderer/overlay.html'))
  }

  return win
}

export function hideOverlayWindow(): void {
  spatialPinCaptureActive = false
  releaseOverlayEscapeShortcut()
  const win = getOverlayWindow()
  if (!win || win.isDestroyed()) return
  ++overlaySessionGeneration
  if (labDesktopRailDesired) {
    // Capture ended but Lab rail stays — click-through shell, no capture chrome.
    if (typeof win.setIgnoreMouseEvents === 'function') {
      win.setIgnoreMouseEvents(true, { forward: true })
    }
    win.setOpacity(1)
    presentOverlayWindow(win)
    // presentOverlayWindow registers Escape; Lab rail must not keep it.
    releaseOverlayEscapeShortcut()
    clearOverlayCaptureChrome(win)
    sendRailPresent(win, true)
    return
  }
  // Clear chrome and drop opacity first so WindowServer caches a transparent
  // frame, then order the idle overlay out. Leaving a full-screen opacity-0
  // window mapped on every Space — including fullscreen IDEs — makes macOS
  // keep revealing the Dock from the bottom edge.
  // Do NOT emit beginCapture here — that left displayBounds armed so a later
  // Lab rail present showed stuck Spatial Pin Exit/dim with Esc unregistered.
  win.setOpacity(0)
  if (typeof win.setIgnoreMouseEvents === 'function') {
    win.setIgnoreMouseEvents(true, { forward: true })
  }
  clearOverlayCaptureChrome(win)
  retireIdleOverlayWindow(win, overlaySessionGeneration)
}

export function closeOverlayWindow(): void {
  spatialPinCaptureActive = false
  labDesktopRailDesired = false
  cancelIdleOverlayRetire()
  releaseOverlayEscapeShortcut()
  const win = getOverlayWindow()
  if (!win) return
  win.close()
  overlayWindow = null
}
