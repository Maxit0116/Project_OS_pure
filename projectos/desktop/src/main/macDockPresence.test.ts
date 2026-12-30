import { afterEach, describe, expect, it, vi } from 'vitest'

const electron = vi.hoisted(() => ({
  setActivationPolicy: vi.fn(),
  getActivationPolicy: vi.fn(() => 'accessory'),
  dockShow: vi.fn(() => Promise.resolve()),
  screenOn: vi.fn(),
  appOn: vi.fn(),
  platform: 'darwin' as NodeJS.Platform,
}))

vi.mock('electron', () => ({
  app: {
    setActivationPolicy: electron.setActivationPolicy,
    getActivationPolicy: electron.getActivationPolicy,
    dock: { show: electron.dockShow },
    on: electron.appOn,
  },
  screen: {
    on: electron.screenOn,
  },
}))

describe('macDockPresence', () => {
  afterEach(async () => {
    vi.clearAllMocks()
    vi.unstubAllGlobals()
    vi.resetModules()
    electron.platform = 'darwin'
    electron.getActivationPolicy.mockReturnValue('accessory')
    const mocked = await import('electron')
    ;(mocked.app as { getActivationPolicy?: () => string }).getActivationPolicy =
      electron.getActivationPolicy
    Object.defineProperty(process, 'platform', { value: 'darwin' })
  })

  it('skips Electron process-type transform for overlay all-Spaces windows', async () => {
    const { MAC_OVERLAY_ALL_WORKSPACES_OPTIONS } = await import('./macDockPresence.js')
    expect(MAC_OVERLAY_ALL_WORKSPACES_OPTIONS).toEqual({
      visibleOnFullScreen: true,
      skipTransformProcessType: true,
    })
  })

  it('keeps the Lab rail off fullscreen Spaces so the system Dock stays hidden', async () => {
    const { MAC_LAB_RAIL_WORKSPACES_OPTIONS } = await import('./macDockPresence.js')
    expect(MAC_LAB_RAIL_WORKSPACES_OPTIONS).toEqual({
      visibleOnFullScreen: false,
      skipTransformProcessType: true,
    })
  })

  it('restores a regular activation policy and shows the Dock icon', async () => {
    Object.defineProperty(process, 'platform', { value: 'darwin' })
    const { keepMacDockIconVisible } = await import('./macDockPresence.js')
    keepMacDockIconVisible()
    expect(electron.setActivationPolicy).toHaveBeenCalledWith('regular')
    expect(electron.dockShow).toHaveBeenCalledTimes(1)
  })

  it('does not re-show the system Dock when the process is already a regular app', async () => {
    Object.defineProperty(process, 'platform', { value: 'darwin' })
    electron.getActivationPolicy.mockReturnValue('regular')
    const { keepMacDockIconVisible } = await import('./macDockPresence.js')
    keepMacDockIconVisible()
    expect(electron.setActivationPolicy).not.toHaveBeenCalled()
    expect(electron.dockShow).not.toHaveBeenCalled()
  })

  it('does not call dock.show again when Electron cannot report activation policy', async () => {
    Object.defineProperty(process, 'platform', { value: 'darwin' })
    const electronApp = (await import('electron')).app as {
      getActivationPolicy?: () => string
    }
    delete electronApp.getActivationPolicy
    const { keepMacDockIconVisible } = await import('./macDockPresence.js')
    keepMacDockIconVisible()
    keepMacDockIconVisible()
    keepMacDockIconVisible()
    expect(electron.dockShow).toHaveBeenCalledTimes(1)
    expect(electron.setActivationPolicy).toHaveBeenCalledTimes(1)
  })

  it('installs display listeners so a monitor switch reasserts the Dock icon', async () => {
    Object.defineProperty(process, 'platform', { value: 'darwin' })
    const { installMacDockPresence } = await import('./macDockPresence.js')
    installMacDockPresence()
    expect(electron.setActivationPolicy).toHaveBeenCalledWith('regular')
    expect(electron.screenOn).toHaveBeenCalledWith(
      'display-metrics-changed',
      expect.any(Function),
    )
    expect(electron.screenOn).toHaveBeenCalledWith('display-added', expect.any(Function))
    expect(electron.screenOn).toHaveBeenCalledWith('display-removed', expect.any(Function))
    expect(electron.appOn).toHaveBeenCalledWith('activate', expect.any(Function))
    expect(electron.appOn).not.toHaveBeenCalledWith(
      'browser-window-focus',
      expect.any(Function),
    )
  })
})
