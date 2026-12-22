import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Guardrail: Esc / hideOverlay must solidify UI state only — never cancel agent runs.
 * Scans the overlay window module for cancel/stop run call sites.
 */
describe('hideOverlay no-cancel guarantee', () => {
  it('createOverlayWindow hide path does not cancel runs', () => {
    const source = readFileSync(
      join(__dirname, 'createOverlayWindow.ts'),
      'utf8',
    )
    expect(source).toContain('requestHide')
    expect(source).toMatch(/hideOverlayWindow/)
    expect(source).not.toMatch(/cancelRun|stopRun|abortRun/)
  })
})

/**
 * Soft-hide used to emit beginCapture, leaving displayBounds armed. Opening a
 * repo then presentLabDesktopRail raised opacity with Escape released and
 * click-through on — stuck Spatial Pin chrome that Esc/Exit could not dismiss.
 */
describe('lab rail must not resurrect soft-hidden Spatial Pin chrome', () => {
  it('hideOverlay clears chrome instead of re-arming beginCapture', () => {
    const source = readFileSync(
      join(__dirname, 'createOverlayWindow.ts'),
      'utf8',
    )
    const hideFn = source.slice(source.indexOf('export function hideOverlayWindow'))
    const hideBody = hideFn.slice(0, hideFn.indexOf('export function closeOverlayWindow'))
    expect(hideBody).toContain('clearOverlayCaptureChrome')
    expect(hideBody).not.toMatch(/emitBeginCapture\(/)
  })

  it('overlayMounted only re-emits beginCapture while capture is active', () => {
    const source = readFileSync(
      join(__dirname, 'createOverlayWindow.ts'),
      'utf8',
    )
    const mount = source.slice(
      source.indexOf("ipcMain.on('spatial-pin:overlayMounted'"),
    )
    const mountBody = mount.slice(0, mount.indexOf('function waitForOverlayPainted'))
    expect(mountBody).toMatch(/if \(!spatialPinCaptureActive\)/)
    expect(mountBody).toContain('clearOverlayCaptureChrome')
    // Soft-hidden remount must return before emitBeginCapture.
    const inactiveGuard = mountBody.indexOf('if (!spatialPinCaptureActive)')
    const emitIdx = mountBody.lastIndexOf('emitBeginCapture')
    expect(inactiveGuard).toBeGreaterThanOrEqual(0)
    expect(emitIdx).toBeGreaterThan(inactiveGuard)
  })

  it('presentLabDesktopRail clears stale capture chrome when not capturing', () => {
    const source = readFileSync(
      join(__dirname, 'createOverlayWindow.ts'),
      'utf8',
    )
    const present = source.slice(
      source.indexOf('export function presentLabDesktopRail'),
    )
    const presentBody = present.slice(
      0,
      present.indexOf('export function hideLabDesktopRail'),
    )
    expect(presentBody).toContain('clearOverlayCaptureChrome')
    expect(presentBody).toContain('releaseOverlayEscapeShortcut')
    expect(presentBody).toContain('sendRailPresent')
    expect(presentBody).toContain('alreadyDesired')
    expect(source).toContain('captureActive: active ? spatialPinCaptureActive')
  })

  it('idle hide orders the overlay out of fullscreen Spaces', () => {
    const source = readFileSync(
      join(__dirname, 'createOverlayWindow.ts'),
      'utf8',
    )
    const hideFn = source.slice(source.indexOf('export function hideOverlayWindow'))
    const hideBody = hideFn.slice(0, hideFn.indexOf('export function closeOverlayWindow'))
    expect(hideBody).toContain('retireIdleOverlayWindow')
    expect(source).toContain('win.hide()')
    expect(source).toContain('setVisibleOnAllWorkspaces(false)')
    expect(source).toContain('MAC_LAB_RAIL_WORKSPACES_OPTIONS')
    expect(source).toMatch(/if \(overlaySessionIsIdle\(\)\) return/)
  })

  it('setOverlayIgnoreMouseEvents never enables click-through while capture is active', () => {
    const source = readFileSync(
      join(__dirname, 'createOverlayWindow.ts'),
      'utf8',
    )
    const fn = source.slice(
      source.indexOf('export function setOverlayIgnoreMouseEvents'),
    )
    const body = fn.slice(0, fn.indexOf('function emitBeginCapture'))
    const guardIdx = body.indexOf('if (spatialPinCaptureActive)')
    const ignoreTrueIdx = body.indexOf('win.setIgnoreMouseEvents(true')
    expect(guardIdx).toBeGreaterThanOrEqual(0)
    expect(ignoreTrueIdx).toBeGreaterThan(guardIdx)
  })
})
