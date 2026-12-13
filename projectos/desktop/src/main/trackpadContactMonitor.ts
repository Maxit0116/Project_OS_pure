import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { app, BrowserWindow } from 'electron'

export type TrackpadContactPayload = {
  phase: number
  momentumPhase: number
  scrollingDeltaX: number
  scrollingDeltaY: number
}

type NativeMonitor = {
  start: (listener: (payload: TrackpadContactPayload) => void) => void
  stop: () => void
}

const require = createRequire(import.meta.url)

let started = false

function candidatePaths(): string[] {
  const here = dirname(fileURLToPath(import.meta.url))
  const resources =
    typeof process.resourcesPath === 'string' ? process.resourcesPath : ''
  return [
    join(process.cwd(), 'native/build/trackpad_contact.node'),
    join(app.getAppPath(), 'native/build/trackpad_contact.node'),
    join(here, '../native/trackpad_contact.node'),
    join(here, '../../native/build/trackpad_contact.node'),
    join(here, '../../../native/build/trackpad_contact.node'),
    resources ? join(resources, 'trackpad_contact.node') : '',
  ].filter(Boolean)
}

function loadNativeMonitor(): NativeMonitor | null {
  if (process.platform !== 'darwin') return null
  for (const candidate of candidatePaths()) {
    if (!existsSync(candidate)) continue
    try {
      return require(candidate) as NativeMonitor
    } catch (error) {
      console.error('[projectos] trackpad contact monitor failed to load', candidate, error)
    }
  }
  return null
}

function broadcast(payload: TrackpadContactPayload): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed()) continue
    win.webContents.send('trackpad:contact', payload)
  }
}

export function startTrackpadContactMonitor(): boolean {
  if (started) return true
  const native = loadNativeMonitor()
  if (!native) {
    console.warn(
      '[projectos] trackpad contact monitor unavailable; swipe settle falls back',
      candidatePaths(),
    )
    return false
  }
  native.start((payload) => {
    broadcast(payload)
  })
  started = true
  return true
}

export function stopTrackpadContactMonitor(): void {
  if (!started) return
  const native = loadNativeMonitor()
  native?.stop()
  started = false
}

export function isTrackpadContactMonitorAvailable(): boolean {
  return started
}
