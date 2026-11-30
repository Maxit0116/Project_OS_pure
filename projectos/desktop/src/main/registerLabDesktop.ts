import { BrowserWindow, ipcMain } from 'electron'
import { activateMacHostApp } from './activateMacHostApp.js'
import {
  getOverlayWindow,
  hideLabDesktopRail,
  presentLabDesktopRail,
  setOverlayIgnoreMouseEvents,
} from './createOverlayWindow.js'
import { assertTrustedHostRenderer } from './ipcSenderTrust.js'

let labDesktopIpcInstalled = false
let latestSnapshot: unknown = null

function broadcastToWorkbench(channel: string, payload: unknown): void {
  const overlay = getOverlayWindow()
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed() || win === overlay) continue
    win.webContents.send(channel, payload)
  }
}

function broadcastToOverlay(channel: string, payload: unknown): void {
  const overlay = getOverlayWindow()
  if (!overlay || overlay.isDestroyed()) return
  overlay.webContents.send(channel, payload)
}

function focusMainWorkbenchWindow(): boolean {
  const overlay = getOverlayWindow()
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed() || win === overlay) continue
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
    return true
  }
  return false
}

export function registerLabDesktop(): void {
  if (labDesktopIpcInstalled) return
  labDesktopIpcInstalled = true

  ipcMain.handle('lab-desktop:presentRail', (event) => {
    assertTrustedHostRenderer(event)
    presentLabDesktopRail()
    return { ok: true }
  })

  ipcMain.handle('lab-desktop:hideRail', (event) => {
    assertTrustedHostRenderer(event)
    hideLabDesktopRail()
    return { ok: true }
  })

  ipcMain.handle(
    'lab-desktop:setIgnoreMouseEvents',
    (event, payload: unknown) => {
      assertTrustedHostRenderer(event)
      const record =
        payload && typeof payload === 'object'
          ? (payload as { ignore?: unknown; forward?: unknown })
          : {}
      const ignore = Boolean(record.ignore)
      setOverlayIgnoreMouseEvents(ignore, {
        forward: record.forward !== false,
      })
      return { ok: true }
    },
  )

  ipcMain.handle('lab-desktop:getSnapshot', (event) => {
    assertTrustedHostRenderer(event)
    return latestSnapshot
  })

  ipcMain.on('lab-desktop:publishSnapshot', (event, payload: unknown) => {
    try {
      assertTrustedHostRenderer(event)
    } catch {
      return
    }
    latestSnapshot = payload
    const sender = BrowserWindow.fromWebContents(event.sender)
    const overlay = getOverlayWindow()
    if (sender && overlay && sender === overlay) {
      broadcastToWorkbench('lab-desktop:snapshot', payload)
      return
    }
    broadcastToOverlay('lab-desktop:snapshot', payload)
  })

  ipcMain.on('lab-desktop:command', (event, payload: unknown) => {
    try {
      assertTrustedHostRenderer(event)
    } catch {
      return
    }
    // Overlay → Workbench command bus (mutations apply in productLabStore).
    broadcastToWorkbench('lab-desktop:command', payload)
  })

  ipcMain.handle('lab-desktop:activateHostApp', async (event, payload: unknown) => {
    assertTrustedHostRenderer(event)
    const record =
      payload && typeof payload === 'object'
        ? (payload as { appName?: unknown; bundleId?: unknown })
        : {}
    return activateMacHostApp({
      appName: typeof record.appName === 'string' ? record.appName : null,
      bundleId: typeof record.bundleId === 'string' ? record.bundleId : null,
    })
  })

  ipcMain.handle('lab-desktop:focusWorkbench', (event) => {
    assertTrustedHostRenderer(event)
    const focused = focusMainWorkbenchWindow()
    return { ok: focused }
  })
}
