import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => {
  const displays = [
    {
      id: 1,
      bounds: { x: 0, y: 0, width: 1440, height: 900 },
      workArea: { x: 0, y: 25, width: 1440, height: 820 },
    },
    {
      id: 2,
      bounds: { x: 1440, y: -100, width: 1920, height: 1080 },
      workArea: { x: 1440, y: -75, width: 1920, height: 1000 },
    },
  ]
  return {
    app: { isPackaged: true },
    screen: {
      getAllDisplays: () => displays,
      on: vi.fn(),
      removeListener: vi.fn(),
    },
    BrowserWindow: vi.fn(),
  }
})

describe('virtualScreenBounds', () => {
  it('unions all display bounds into one virtual desktop rect', async () => {
    const { virtualScreenBounds } = await import('./createOverlayWindow.js')
    expect(virtualScreenBounds()).toEqual({
      x: 0,
      y: -100,
      width: 1440 + 1920,
      height: 1080,
    })
  })
})

describe('labRailDesktopBounds', () => {
  it('pins the Lab rail overlay to a stable right-edge strip inset from the display frame', async () => {
    const {
      labRailDesktopBounds,
      LAB_RAIL_OVERLAY_WIDTH,
      LAB_RAIL_TOP_INSET_PX,
      LAB_RAIL_BOTTOM_INSET_PX,
    } = await import('./createOverlayWindow.js')
    expect(labRailDesktopBounds()).toEqual({
      x: 1440 + 1920 - LAB_RAIL_OVERLAY_WIDTH,
      y: -100 + LAB_RAIL_TOP_INSET_PX,
      width: LAB_RAIL_OVERLAY_WIDTH,
      height: 1080 - LAB_RAIL_TOP_INSET_PX - LAB_RAIL_BOTTOM_INSET_PX,
    })
  })

  it('does not follow live workArea, so Dock show/hide cannot resize the rail', async () => {
    const {
      labRailBoundsForDisplays,
      LAB_RAIL_OVERLAY_WIDTH,
      LAB_RAIL_TOP_INSET_PX,
      LAB_RAIL_BOTTOM_INSET_PX,
    } = await import('./createOverlayWindow.js')
    const windowed = labRailBoundsForDisplays([
      {
        bounds: { x: 0, y: 0, width: 1470, height: 956 },
        workArea: { x: 0, y: 33, width: 1470, height: 862 },
      },
    ])
    const fullscreen = labRailBoundsForDisplays([
      {
        bounds: { x: 0, y: 0, width: 1470, height: 956 },
        workArea: { x: 0, y: 0, width: 1470, height: 956 },
      },
    ])
    const expected = {
      x: 1470 - LAB_RAIL_OVERLAY_WIDTH,
      y: LAB_RAIL_TOP_INSET_PX,
      width: LAB_RAIL_OVERLAY_WIDTH,
      height: 956 - LAB_RAIL_TOP_INSET_PX - LAB_RAIL_BOTTOM_INSET_PX,
    }
    expect(windowed).toEqual(expected)
    expect(fullscreen).toEqual(expected)
  })

  it('keeps the Lab rail off the menu-bar and Dock bands', async () => {
    const {
      labRailBoundsForDisplays,
      LAB_RAIL_TOP_INSET_PX,
      LAB_RAIL_BOTTOM_INSET_PX,
    } = await import('./createOverlayWindow.js')
    const bounds = labRailBoundsForDisplays([
      {
        bounds: { x: 0, y: 0, width: 1470, height: 956 },
        workArea: { x: 0, y: 0, width: 1470, height: 956 },
      },
    ])
    expect(bounds.y).toBeGreaterThanOrEqual(LAB_RAIL_TOP_INSET_PX)
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(
      956 - LAB_RAIL_BOTTOM_INSET_PX,
    )
    expect(LAB_RAIL_BOTTOM_INSET_PX).toBeGreaterThanOrEqual(61)
  })
})

describe('overlay Dock presence', () => {
  it('never asks Electron to transform the process type for all-Spaces overlay windows', () => {
    const source = readFileSync(join(__dirname, 'createOverlayWindow.ts'), 'utf8')
    expect(source).toContain('MAC_OVERLAY_ALL_WORKSPACES_OPTIONS')
    expect(source).toContain('MAC_LAB_RAIL_WORKSPACES_OPTIONS')
    expect(source).not.toMatch(
      /setVisibleOnAllWorkspaces\(\s*true,\s*\{\s*visibleOnFullScreen:\s*true\s*\}\s*\)/,
    )
    expect(source).toContain('scheduleMacDockIconVisible')
  })

  it('does not keep an idle overlay mapped over fullscreen Spaces', () => {
    const source = readFileSync(join(__dirname, 'createOverlayWindow.ts'), 'utf8')
    expect(source).toContain('retireIdleOverlayWindow')
    expect(source).toContain('IDLE_OVERLAY_RETIRE_MS')
    expect(source).toContain('labRailDesktopBounds')
    expect(source).toContain("labRailOnly ? 'floating' : 'screen-saver'")
    expect(source).toContain('LAB_RAIL_BOTTOM_INSET_PX')
    expect(source).toContain('MAC_LAB_RAIL_WORKSPACES_OPTIONS')
    expect(source).toContain('setFocusable(!labRailOnly)')
    expect(source).toContain('win.setFocusable(spatialPinCaptureActive)')
    expect(source).not.toMatch(/Stay mapped at opacity 0/)
  })
})
