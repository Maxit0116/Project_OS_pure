import { ipcMain } from 'electron'
import { assertTrustedHostRenderer } from './ipcSenderTrust.js'
import { isTrackpadContactMonitorAvailable } from './trackpadContactMonitor.js'

export function registerTrackpadContactIpc(): void {
  ipcMain.handle('trackpad:isAvailable', (event) => {
    assertTrustedHostRenderer(event)
    return isTrackpadContactMonitorAvailable()
  })
}
