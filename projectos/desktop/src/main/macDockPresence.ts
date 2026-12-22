import { app, screen } from 'electron'

/**
 * Spatial Pin capture must cover fullscreen Spaces without Electron
 * transforming the process to UIElement (which removes the Dock icon).
 */
export const MAC_OVERLAY_ALL_WORKSPACES_OPTIONS = {
  visibleOnFullScreen: true,
  skipTransformProcessType: true,
} as const

/**
 * Lab rail may follow the user across desktop Spaces, but joining a fullscreen
 * IDE Space makes macOS keep revealing the system Dock.
 */
export const MAC_LAB_RAIL_WORKSPACES_OPTIONS = {
  visibleOnFullScreen: false,
  skipTransformProcessType: true,
} as const

const DOCK_RESTORE_DELAY_MS = 300

let dockPresenceInstalled = false
let dockRestoreTimer: NodeJS.Timeout | undefined
/**
 * Electron 33 exposes setActivationPolicy but not getActivationPolicy.
 * After the first successful restore, treat the process as a regular Dock app
 * so later focus/show ticks do not call dock.show() again.
 */
let dockIconVisible = false

function isDarwin(): boolean {
  return process.platform === 'darwin'
}

function readActivationPolicy(): string | null {
  try {
    const activationApp = app as typeof app & {
      getActivationPolicy?: () => string
    }
    if (typeof activationApp.getActivationPolicy === 'function') {
      return activationApp.getActivationPolicy()
    }
  } catch {
    // Fall through when the runtime cannot report a policy.
  }
  return null
}

/** Restore a regular Foreground app so the Dock icon stays visible. */
export function keepMacDockIconVisible(): void {
  if (!isDarwin()) return
  const policy = readActivationPolicy()
  if (policy === 'regular') {
    dockIconVisible = true
    return
  }
  // Re-asserting a regular policy / dock.show() while already regular makes
  // macOS bounce window focus and slide the system Dock in over fullscreen apps.
  if (policy === null && dockIconVisible) {
    return
  }
  try {
    if (typeof app.setActivationPolicy === 'function') {
      app.setActivationPolicy('regular')
    }
  } catch {
    // Older Electron builds may not expose setActivationPolicy.
  }
  try {
    const shown = app.dock?.show?.()
    if (shown && typeof shown.catch === 'function') {
      void shown.catch(() => {
        // Dock show is best-effort if the process is mid-quit.
      })
    }
  } catch {
    // Dock APIs are unavailable off macOS / in tests without a dock mock.
  }
  dockIconVisible = true
}

/**
 * Overlay all-Spaces presentation can still demote the process on some
 * Electron builds. Force the next restore even when getActivationPolicy
 * is unavailable.
 */
export function markMacDockIconNeedsRestore(): void {
  dockIconVisible = false
}

/**
 * Immediate restore plus a short re-assert. Electron's process-type transform
 * can land after the overlay call returns, especially around display changes.
 */
export function scheduleMacDockIconVisible(): void {
  keepMacDockIconVisible()
  if (!isDarwin()) return
  if (dockRestoreTimer) return
  dockRestoreTimer = setTimeout(() => {
    dockRestoreTimer = undefined
    keepMacDockIconVisible()
  }, DOCK_RESTORE_DELAY_MS)
}

function onDisplayLayoutChanged(): void {
  // Dock hide/show itself emits display-metrics-changed. Forcing another
  // dock.show() here would recreate the focus/Dock restore loop.
  scheduleMacDockIconVisible()
}

/**
 * Keep the Dock icon for the lifetime of the desktop process, including
 * `npm run dev` across display plug/unplug and overlay presentation.
 *
 * Do not restore on every browser-window-focus: dock.show() itself focuses
 * the window, which would schedule another restore and flicker the workbench.
 */
export function installMacDockPresence(): void {
  if (!isDarwin() || dockPresenceInstalled) return
  dockPresenceInstalled = true
  keepMacDockIconVisible()

  if (typeof screen?.on === 'function') {
    screen.on('display-added', onDisplayLayoutChanged)
    screen.on('display-removed', onDisplayLayoutChanged)
    screen.on('display-metrics-changed', onDisplayLayoutChanged)
  }

  app.on('activate', () => {
    markMacDockIconNeedsRestore()
    scheduleMacDockIconVisible()
  })
  app.on('browser-window-created', (_event, win) => {
    win.on('show', () => {
      scheduleMacDockIconVisible()
    })
  })
}
