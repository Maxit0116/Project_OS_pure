import { beforeEach, describe, expect, it, vi } from 'vitest'

const electron = vi.hoisted(() => {
  const handlers = new Map<string, (...args: unknown[]) => void>()
  return {
    handlers,
    setApplicationMenu: vi.fn(),
    buildFromTemplate: vi.fn((template: unknown) => template),
    ipcOn: vi.fn((channel: string, handler: (...args: unknown[]) => void) => {
      handlers.set(channel, handler)
    }),
    appOn: vi.fn(),
    getLocale: vi.fn(() => 'zh-CN'),
    getFocusedWindow: vi.fn(() => null),
    getAllWindows: vi.fn(() => []),
  }
})

vi.mock('electron', () => ({
  app: {
    name: 'Project OS',
    getLocale: electron.getLocale,
    on: electron.appOn,
  },
  BrowserWindow: {
    getFocusedWindow: electron.getFocusedWindow,
    getAllWindows: electron.getAllWindows,
  },
  Menu: {
    setApplicationMenu: electron.setApplicationMenu,
    buildFromTemplate: electron.buildFromTemplate,
  },
  ipcMain: {
    on: electron.ipcOn,
  },
}))

vi.mock('./ipcSenderTrust.js', () => ({
  assertTrustedHostRenderer: vi.fn(),
  isActiveTrustedHostWebContents: vi.fn(() => true),
}))

vi.mock('./workspaceWindowRegistry.js', () => ({
  forgetWorkspaceWindow: vi.fn(),
  rememberWorkspacePath: vi.fn(),
}))

describe('registerAppMenu', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    electron.handlers.clear()
  })

  it('does not rebuild the native menu when the published state is unchanged', async () => {
    const { installAppMenu } = await import('./registerAppMenu.js')
    installAppMenu()
    expect(electron.setApplicationMenu).toHaveBeenCalledTimes(1)

    const setState = electron.handlers.get('menu:setState')
    expect(setState).toBeTypeOf('function')
    const payload = {
      locale: 'zh',
      recentWorkspaces: [],
      workspaceOpen: true,
      hasActiveEditor: false,
      workspacePath: '/tmp/project',
    }
    setState?.({ sender: { id: 7 } }, payload)
    expect(electron.setApplicationMenu).toHaveBeenCalledTimes(2)

    setState?.({ sender: { id: 7 } }, payload)
    setState?.({ sender: { id: 7 } }, { ...payload })
    const focus = electron.appOn.mock.calls.find((call) => call[0] === 'browser-window-focus')?.[1] as
      | (() => void)
      | undefined
    focus?.()
    focus?.()
    expect(electron.setApplicationMenu).toHaveBeenCalledTimes(2)
  })
})
