import { describe, expect, it, vi } from 'vitest'

import {
  DesktopAutoUpdater,
  resolveAutoUpdaterGating,
  type AutoUpdaterPort,
} from './autoUpdater.js'

function createFakeUpdater(
  overrides?: Partial<AutoUpdaterPort> & {
    checkResult?: { updateInfo?: { version?: string } } | null
  },
): AutoUpdaterPort & { listeners: Map<string, Array<(...args: unknown[]) => void>> } {
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>()
  return {
    listeners,
    autoDownload: true,
    autoInstallOnAppQuit: false,
    logger: null,
    on(event, listener) {
      const list = listeners.get(event) ?? []
      list.push(listener)
      listeners.set(event, list)
    },
    async checkForUpdates() {
      return overrides?.checkResult ?? { updateInfo: { version: '0.2.0' } }
    },
    async downloadUpdate() {
      return undefined
    },
    quitAndInstall() {},
    ...overrides,
  }
}

describe('resolveAutoUpdaterGating', () => {
  it('disables when unpackaged', () => {
    const result = resolveAutoUpdaterGating({ isPackaged: false })
    expect(result.enabled).toBe(false)
    expect(result.status).toBe('idle')
  })

  it('disables in CI / test environments', () => {
    expect(
      resolveAutoUpdaterGating({
        isPackaged: true,
        env: { CI: '1' },
      }).enabled,
    ).toBe(false)
    expect(
      resolveAutoUpdaterGating({
        isPackaged: true,
        env: { VITEST: 'true' },
      }).enabled,
    ).toBe(false)
    expect(
      resolveAutoUpdaterGating({
        isPackaged: true,
        env: { PROJECTOS_DISABLE_AUTO_UPDATE: '1' },
      }).enabled,
    ).toBe(false)
  })

  it('returns unsupported_unsigned for ad-hoc builds', () => {
    const result = resolveAutoUpdaterGating({
      isPackaged: true,
      unsignedOrAdhoc: true,
      env: {},
    })
    expect(result.enabled).toBe(false)
    expect(result.status).toBe('unsupported_unsigned')
  })

  it('enables for packaged signed builds', () => {
    const result = resolveAutoUpdaterGating({
      isPackaged: true,
      unsignedOrAdhoc: false,
      env: {},
    })
    expect(result.enabled).toBe(true)
    expect(result.status).toBe('idle')
  })
})

describe('DesktopAutoUpdater', () => {
  it('no-ops checkForUpdates when unpackaged', async () => {
    const createUpdater = vi.fn(() => createFakeUpdater())
    const updater = new DesktopAutoUpdater({
      isPackaged: false,
      getVersion: () => '0.1.0',
      env: {},
      createUpdater,
      now: () => new Date('2026-03-22T00:00:00.000Z'),
    })

    const status = await updater.checkForUpdates()
    expect(status.enabled).toBe(false)
    expect(status.status).toBe('idle')
    expect(createUpdater).not.toHaveBeenCalled()
  })

  it('exposes unsupported_unsigned without creating updater', async () => {
    const createUpdater = vi.fn(() => createFakeUpdater())
    const updater = new DesktopAutoUpdater({
      isPackaged: true,
      unsignedOrAdhoc: true,
      getVersion: () => '0.1.0',
      env: {},
      createUpdater,
    })

    const status = await updater.checkForUpdates()
    expect(status.status).toBe('unsupported_unsigned')
    expect(status.enabled).toBe(false)
    expect(createUpdater).not.toHaveBeenCalled()
  })

  it('runs a manual check when enabled', async () => {
    const fake = createFakeUpdater({
      checkResult: { updateInfo: { version: '0.3.0' } },
    })
    const updater = new DesktopAutoUpdater({
      isPackaged: true,
      getVersion: () => '0.1.0',
      env: {},
      createUpdater: () => fake,
      now: () => new Date('2026-03-22T00:00:00.000Z'),
    })

    const status = await updater.checkForUpdates()
    expect(status.enabled).toBe(true)
    expect(status.status).toBe('available')
    expect(status.availableVersion).toBe('0.3.0')
    expect(fake.autoDownload).toBe(false)
  })
})
