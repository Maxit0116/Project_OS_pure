import { EventEmitter } from 'node:events'
import type { BrowserWindow, Rectangle } from 'electron'
import { describe, expect, it, vi } from 'vitest'

import {
  clampBoundsToWorkArea,
  handleMainWindowTitleBarDoubleClick,
  installMainWindowBoundsBehavior,
  resolveCascadedWindowBounds,
  resolveInitialMainWindowBounds,
  resolveMacTitleBarDoubleClickAction,
} from './mainWindowBounds.js'

class FakeWindow extends EventEmitter {
  bounds: Rectangle
  maximized = false
  fullScreen = false
  destroyed = false
  readonly setBoundsCalls: Array<{ bounds: Rectangle; animate: boolean }> = []
  readonly minimize = vi.fn()
  readonly maximize = vi.fn(() => {
    this.maximized = true
  })
  readonly unmaximize = vi.fn(() => {
    this.maximized = false
  })

  constructor(initial: Rectangle) {
    super()
    this.bounds = { ...initial }
  }

  getBounds(): Rectangle {
    return { ...this.bounds }
  }

  setBounds(next: Rectangle, animate = false): void {
    this.bounds = { ...next }
    this.setBoundsCalls.push({ bounds: { ...next }, animate })
  }

  isMaximized(): boolean {
    return this.maximized
  }

  isFullScreen(): boolean {
    return this.fullScreen
  }

  isDestroyed(): boolean {
    return this.destroyed
  }
}

describe('mainWindowBounds', () => {
  it('fits and centers initial bounds inside a 14-inch MacBook workArea without touching Dock', () => {
    const workArea: Rectangle = { x: 0, y: 38, width: 1512, height: 860 }
    const bounds = resolveInitialMainWindowBounds(workArea)

    expect(bounds.minWidth).toBe(1280)
    expect(bounds.minHeight).toBe(720)
    expect(bounds.height).toBeLessThan(workArea.height)
    expect(bounds.height).toBeGreaterThanOrEqual(720)
    expect(bounds.y).toBeGreaterThan(workArea.y)
    expect(bounds.y + bounds.height).toBeLessThan(workArea.y + workArea.height)
    expect(bounds.x).toBeGreaterThanOrEqual(workArea.x)
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(workArea.x + workArea.width)
  })

  it('caps default height at 880 and width at 1400 on large displays', () => {
    const workArea: Rectangle = { x: 0, y: 25, width: 2560, height: 1380 }
    const bounds = resolveInitialMainWindowBounds(workArea)

    expect(bounds.width).toBe(1400)
    expect(bounds.height).toBe(880)
    expect(bounds.x).toBe(580)
    expect(bounds.y).toBe(275)
  })

  it('clamps minWidth, minHeight, and oversized requested dimensions to workArea', () => {
    const compact: Rectangle = { x: 0, y: 25, width: 1200, height: 680 }
    const bounds = resolveInitialMainWindowBounds(compact, { width: 1600, height: 1000 })

    expect(bounds).toEqual({
      x: 0,
      y: 25,
      width: 1200,
      height: 680,
      minWidth: 1200,
      minHeight: 680,
    })
  })

  it('clamps cascaded secondary windows inside workArea', () => {
    const workArea: Rectangle = { x: 0, y: 38, width: 1440, height: 800 }
    const next = resolveCascadedWindowBounds(
      { x: 100, y: 110, width: 1320, height: 720 },
      { width: 1320, height: 720 },
      workArea,
    )

    expect(next.x + next.width).toBeLessThanOrEqual(workArea.x + workArea.width)
    expect(next.y + next.height).toBeLessThanOrEqual(workArea.y + workArea.height)
    expect(next.y).toBeGreaterThanOrEqual(workArea.y)
  })

  it('maps AppleActionOnDoubleClick values correctly', () => {
    expect(resolveMacTitleBarDoubleClickAction('Maximize')).toBe('maximize')
    expect(resolveMacTitleBarDoubleClickAction('Fill')).toBe('maximize')
    expect(resolveMacTitleBarDoubleClickAction(undefined)).toBe('maximize')
    expect(resolveMacTitleBarDoubleClickAction('Minimize')).toBe('minimize')
    expect(resolveMacTitleBarDoubleClickAction('None')).toBe('none')
  })

  it('clamps arbitrary overflowing bounds into workArea', () => {
    expect(
      clampBoundsToWorkArea(
        { x: -20, y: 20, width: 1600, height: 900 },
        { x: 0, y: 38, width: 1512, height: 860 },
      ),
    ).toEqual({ x: 0, y: 38, width: 1512, height: 860 })
  })
})

describe('installMainWindowBoundsBehavior', () => {
  it('toggles between exact workArea and previous normal bounds on titlebar double-click', () => {
    const workArea: Rectangle = { x: 0, y: 38, width: 1512, height: 860 }
    const initial: Rectangle = { x: 60, y: 98, width: 1391, height: 740 }
    const win = new FakeWindow(initial)

    const controller = installMainWindowBoundsBehavior(
      win as unknown as BrowserWindow,
      initial,
      {
        isMac: true,
        getWorkAreaForBounds: () => workArea,
        getMacDoubleClickAction: () => 'Maximize',
        subscribeDisplayMetricsChanged: () => () => {},
        now: () => 1_000,
      },
    )

    handleMainWindowTitleBarDoubleClick(win as unknown as BrowserWindow)
    expect(win.bounds).toEqual(workArea)

    handleMainWindowTitleBarDoubleClick(win as unknown as BrowserWindow)
    expect(win.bounds).toEqual(initial)

    controller.dispose()
  })

  it('snaps overflowing native maximize to workArea and deduplicates subsequent double-click IPC', () => {
    const workArea: Rectangle = { x: 0, y: 38, width: 1512, height: 860 }
    const initial: Rectangle = { x: 60, y: 98, width: 1391, height: 740 }
    const win = new FakeWindow(initial)
    let clock = 5_000

    const controller = installMainWindowBoundsBehavior(
      win as unknown as BrowserWindow,
      initial,
      {
        isMac: true,
        getWorkAreaForBounds: () => workArea,
        getMacDoubleClickAction: () => 'Maximize',
        subscribeDisplayMetricsChanged: () => () => {},
        now: () => clock,
      },
    )

    // Simulate macOS native performZoom: dipping under the Dock.
    win.bounds = { x: 0, y: 38, width: 1512, height: 900 }
    win.maximized = true
    win.emit('maximize')

    expect(win.bounds).toEqual(workArea)

    // Renderer dblclick arriving 50ms later must not bounce back.
    clock += 50
    handleMainWindowTitleBarDoubleClick(win as unknown as BrowserWindow)
    expect(win.bounds).toEqual(workArea)

    controller.dispose()
  })

  it('respects Minimize and None macOS double-click preferences', () => {
    const workArea: Rectangle = { x: 0, y: 38, width: 1512, height: 860 }
    const initial: Rectangle = { x: 60, y: 98, width: 1391, height: 740 }
    const win = new FakeWindow(initial)
    let pref = 'Minimize'

    const controller = installMainWindowBoundsBehavior(
      win as unknown as BrowserWindow,
      initial,
      {
        isMac: true,
        getWorkAreaForBounds: () => workArea,
        getMacDoubleClickAction: () => pref,
        subscribeDisplayMetricsChanged: () => () => {},
      },
    )

    handleMainWindowTitleBarDoubleClick(win as unknown as BrowserWindow)
    expect(win.minimize).toHaveBeenCalledOnce()
    expect(win.bounds).toEqual(initial)

    pref = 'None'
    handleMainWindowTitleBarDoubleClick(win as unknown as BrowserWindow)
    expect(win.minimize).toHaveBeenCalledOnce()
    expect(win.bounds).toEqual(initial)

    controller.dispose()
  })

  it('re-snaps a filled window when display metrics shrink (e.g. Dock shown)', () => {
    let workArea: Rectangle = { x: 0, y: 38, width: 1512, height: 944 }
    const initial: Rectangle = { x: 60, y: 98, width: 1391, height: 740 }
    const win = new FakeWindow(initial)
    let onMetricsChanged: (() => void) | undefined

    const controller = installMainWindowBoundsBehavior(
      win as unknown as BrowserWindow,
      initial,
      {
        isMac: true,
        getWorkAreaForBounds: () => workArea,
        getMacDoubleClickAction: () => 'Fill',
        subscribeDisplayMetricsChanged: (listener) => {
          onMetricsChanged = listener
          return () => {
            onMetricsChanged = undefined
          }
        },
      },
    )

    handleMainWindowTitleBarDoubleClick(win as unknown as BrowserWindow)
    expect(win.bounds).toEqual(workArea)

    workArea = { x: 0, y: 38, width: 1512, height: 860 }
    onMetricsChanged?.()
    expect(win.bounds).toEqual(workArea)

    controller.dispose()
    expect(onMetricsChanged).toBeUndefined()
  })
})
