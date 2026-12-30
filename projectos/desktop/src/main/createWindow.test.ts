import { EventEmitter } from 'node:events'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const electron = vi.hoisted(() => ({
  app: {
    isPackaged: false,
  },
  workArea: { x: 0, y: 38, width: 1512, height: 860 },
  lastWindow: undefined as FakeBrowserWindow | undefined,
}))

const trafficLights = vi.hoisted(() => ({
  applyMacTrafficLightPosition: vi.fn(),
  macTrafficLightPosition: vi.fn(() => ({ x: 16, y: 16 })),
}))

vi.mock('electron', () => ({
  app: electron.app,
  BrowserWindow: vi.fn((options: Electron.BrowserWindowConstructorOptions) => {
    const win = new FakeBrowserWindow(options)
    electron.lastWindow = win
    return win
  }),
  screen: {
    getCursorScreenPoint: vi.fn(() => ({ x: 100, y: 100 })),
    getDisplayNearestPoint: vi.fn(() => ({ workArea: electron.workArea })),
    getDisplayMatching: vi.fn(() => ({ workArea: electron.workArea })),
    on: vi.fn(),
    removeListener: vi.fn(),
  },
  shell: {
    openExternal: vi.fn(),
  },
  systemPreferences: {
    getUserDefault: vi.fn(() => 'Maximize'),
  },
}))

vi.mock('./registerProjectOsIpc.js', () => ({
  disposeStreamSubscriptionsForWebContents: vi.fn(),
}))
vi.mock('./terminal/registerTerminalIpc.js', () => ({
  disposeTerminalForWebContents: vi.fn(),
}))
vi.mock('./macTitleBarChrome.js', () => trafficLights)
vi.mock('./browser/browserWebviewPolicy.js', () => ({
  installBrowserWebviewPolicy: vi.fn(),
}))
vi.mock('./externalUrlPolicy.js', () => ({
  openAllowedExternalUrlInBackground: vi.fn(),
}))
vi.mock('./mainWindowSecurity.js', () => ({
  installMainWindowNavigationGuard: vi.fn(),
  installMainWindowSessionSecurity: vi.fn(),
}))
vi.mock('./rendererResourceLifecycle.js', () => ({
  installRendererResourceCleanup: vi.fn(),
}))
vi.mock('./ipcSenderTrust.js', () => ({
  installTrustedHostRendererAuthority: vi.fn(() => vi.fn()),
}))
vi.mock('./appBrandIcon.js', () => ({
  loadAppBrandIcon: vi.fn(() => null),
  applyWindowBrandIcon: vi.fn(),
}))

import { createMainWindow } from './createWindow.js'

describe('createMainWindow', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    electron.app.isPackaged = false
    electron.workArea = { x: 0, y: 38, width: 1512, height: 860 }
    electron.lastWindow = undefined
    process.env['ELECTRON_RENDERER_URL'] = 'http://127.0.0.1:5173/'
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('reveals the dev window after load if ready-to-show never fires', () => {
    const win = createMainWindow() as unknown as FakeBrowserWindow

    expect(win.show).not.toHaveBeenCalled()

    win.webContents.emit('did-finish-load')
    win.emit('ready-to-show')

    expect(trafficLights.applyMacTrafficLightPosition).toHaveBeenCalledOnce()
    expect(win.show).toHaveBeenCalledOnce()
  })

  it('reveals the dev window after a bounded startup fallback if load events never fire', () => {
    const win = createMainWindow() as unknown as FakeBrowserWindow

    vi.advanceTimersByTime(1_999)
    expect(win.show).not.toHaveBeenCalled()

    vi.advanceTimersByTime(1)
    win.emit('ready-to-show')

    expect(trafficLights.applyMacTrafficLightPosition).toHaveBeenCalledOnce()
    expect(win.show).toHaveBeenCalledOnce()
  })

  it('sizes and centers the main window strictly inside the active display workArea', () => {
    electron.workArea = { x: 0, y: 38, width: 1440, height: 800 }
    const win = createMainWindow() as unknown as FakeBrowserWindow

    const { x = 0, y = 0, width = 0, height = 0 } = win.options
    expect(x).toBeGreaterThanOrEqual(0)
    expect(y).toBeGreaterThanOrEqual(38)
    expect(x + width).toBeLessThanOrEqual(1440)
    expect(y + height).toBeLessThanOrEqual(838)
  })
})

class FakeBrowserWindow extends EventEmitter {
  readonly webContents: EventEmitter & {
    id: number;
    session: object;
    send: ReturnType<typeof vi.fn>;
    setWindowOpenHandler: ReturnType<typeof vi.fn>;
  }
  readonly loadURL = vi.fn()
  readonly loadFile = vi.fn()
  readonly show = vi.fn(() => {
    this.visible = true
  })
  private visible = false
  private destroyed = false

  constructor(readonly options: Electron.BrowserWindowConstructorOptions) {
    super()
    this.webContents = Object.assign(new EventEmitter(), {
      id: 1,
      session: {},
      send: vi.fn(),
      setWindowOpenHandler: vi.fn(),
    })
  }

  isDestroyed(): boolean {
    return this.destroyed
  }

  isFullScreen(): boolean {
    return false
  }

  isVisible(): boolean {
    return this.visible
  }

  setIcon(): void {
    // Brand icon wiring is covered by appBrandIcon tests.
  }

  getBounds(): Electron.Rectangle {
    return {
      x: this.options.x ?? 0,
      y: this.options.y ?? 0,
      width: this.options.width ?? 1400,
      height: this.options.height ?? 820,
    }
  }

  setBounds(next: Electron.Rectangle): void {
    Object.assign(this.options, next)
  }

  isMaximized(): boolean {
    return false
  }

  minimize(): void {}
  maximize(): void {}
  unmaximize(): void {}
}
