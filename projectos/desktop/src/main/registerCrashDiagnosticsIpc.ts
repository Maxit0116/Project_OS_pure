import { BrowserWindow, app, crashReporter, dialog, ipcMain } from 'electron'
import { join } from 'node:path'

import {
  exportDiagnosticBundle,
  startLocalCrashReporter,
  type DiagnosticExportResult,
} from './crashDiagnostics.js'
import { assertTrustedHostRenderer } from './ipcSenderTrust.js'
import { resolveUserDataPath } from './paths.js'

let crashReporterStarted = false

export function ensureLocalCrashReporterStarted(): void {
  if (crashReporterStarted) return
  crashReporterStarted = true
  try {
    startLocalCrashReporter(crashReporter)
  } catch (error) {
    console.error('[projectos] crashReporter start failed', error)
  }
}

async function runExport(): Promise<DiagnosticExportResult> {
  const userData = resolveUserDataPath()
  return exportDiagnosticBundle({
    paths: {
      crashDumpsDir: app.getPath('crashDumps'),
      logsDir: join(userData, 'logs'),
      exportDir: join(userData, 'diagnostic-exports'),
    },
  })
}

export function registerCrashDiagnosticsIpc(): void {
  ensureLocalCrashReporterStarted()

  ipcMain.handle('diagnostics:exportBundle', async (event) => {
    assertTrustedHostRenderer(event)
    return runExport()
  })

  ipcMain.handle('diagnostics:exportBundleInteractive', async (event) => {
    assertTrustedHostRenderer(event)
    const result = await runExport()
    if (result.ok && result.bundlePath) {
      const win = BrowserWindow.fromWebContents(event.sender)
      const options = {
        type: 'info' as const,
        message: 'Diagnostic bundle exported',
        detail: result.bundlePath,
        buttons: ['OK'],
      }
      if (win && !win.isDestroyed()) {
        await dialog.showMessageBox(win, options)
      } else {
        await dialog.showMessageBox(options)
      }
    }
    return result
  })
}
