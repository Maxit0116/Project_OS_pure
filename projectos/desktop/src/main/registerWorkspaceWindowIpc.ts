import { BrowserWindow, ipcMain, screen } from 'electron'
import { assertTrustedHostRenderer } from './ipcSenderTrust.js'
import { createMainWindow } from './createWindow.js'
import { NEW_WINDOW_CASCADE_OFFSET, resolveCascadedWindowBounds } from './mainWindowBounds.js'
import {
  canonicalWorkspacePath,
  findWindowIdForWorkspace,
  initialWorkspacePath,
} from './workspaceWindowRegistry.js'

export function registerWorkspaceWindowIpc(): void {
  ipcMain.handle('window:initialWorkspace', (event) => {
    assertTrustedHostRenderer(event)
    return initialWorkspacePath(event.sender.id)
  })

  ipcMain.handle('window:openWorkspaceInNewWindow', (event, input: unknown) => {
    assertTrustedHostRenderer(event)
    if (typeof input !== 'string') return
    const path = canonicalWorkspacePath(input)
    if (!path) return

    const windows = BrowserWindow.getAllWindows().flatMap((win) => {
      if (win.isDestroyed()) return []
      return [{ id: win.webContents.id, destroyed: false, win }]
    })
    const existingId = findWindowIdForWorkspace(path, windows)
    if (existingId !== null) {
      const existing = windows.find((item) => item.id === existingId)?.win
      existing?.show()
      existing?.focus()
      return
    }

    const created = createMainWindow(path)
    const source = BrowserWindow.fromWebContents(event.sender)
    if (source && !source.isDestroyed()) {
      const sourceBounds = source.getBounds()
      const createdBounds = created.getBounds()
      if (typeof screen?.getDisplayMatching === 'function') {
        const workArea = screen.getDisplayMatching(sourceBounds).workArea
        created.setBounds(
          resolveCascadedWindowBounds(
            sourceBounds,
            { width: createdBounds.width, height: createdBounds.height },
            workArea,
            NEW_WINDOW_CASCADE_OFFSET,
          ),
        )
      } else {
        created.setPosition(
          sourceBounds.x + NEW_WINDOW_CASCADE_OFFSET,
          sourceBounds.y + NEW_WINDOW_CASCADE_OFFSET,
        )
      }
    }
  })
}
