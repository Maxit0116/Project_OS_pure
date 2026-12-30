import { BrowserWindow, app, ipcMain } from 'electron'

import {
  DesktopAutoUpdater,
  detectUnsignedOrAdhoc,
  type AutoUpdateSnapshot,
  type AutoUpdaterPort,
} from './autoUpdater.js'
import { assertTrustedHostRenderer } from './ipcSenderTrust.js'

let service: DesktopAutoUpdater | null = null

function createElectronUpdaterPort(): AutoUpdaterPort | null {
  try {
    // Dynamic import keeps unpackaged/dev from hard-failing if the module is absent.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('electron-updater') as {
      autoUpdater?: AutoUpdaterPort
    }
    return mod.autoUpdater ?? null
  } catch {
    return null
  }
}

function broadcastStatus(status: AutoUpdateSnapshot): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed()) continue
    win.webContents.send('autoUpdate:status', status)
  }
}

export function getAutoUpdaterService(): DesktopAutoUpdater {
  if (!service) {
    service = new DesktopAutoUpdater({
      isPackaged: app.isPackaged,
      getVersion: () => app.getVersion(),
      unsignedOrAdhoc: detectUnsignedOrAdhoc(),
      env: process.env,
      createUpdater: createElectronUpdaterPort,
      onStatus: broadcastStatus,
    })
  }
  return service
}

export function registerAutoUpdaterIpc(): void {
  const updater = getAutoUpdaterService()
  updater.start()

  ipcMain.handle('autoUpdate:getStatus', (event) => {
    assertTrustedHostRenderer(event)
    return getAutoUpdaterService().getStatus()
  })

  ipcMain.handle('autoUpdate:check', async (event) => {
    assertTrustedHostRenderer(event)
    return getAutoUpdaterService().checkForUpdates()
  })

  ipcMain.handle('autoUpdate:download', async (event) => {
    assertTrustedHostRenderer(event)
    return getAutoUpdaterService().downloadUpdate()
  })

  ipcMain.handle('autoUpdate:quitAndInstall', (event) => {
    assertTrustedHostRenderer(event)
    return getAutoUpdaterService().quitAndInstall()
  })
}
