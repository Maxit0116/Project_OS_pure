import {
  test as base,
  expect,
  _electron as electron,
  type ElectronApplication,
  type Page,
} from '@playwright/test'
import path from 'node:path'

export type ElectronFixtures = {
  /** Launched Electron application (Project OS desktop). */
  electronApp: ElectronApplication
  /** First BrowserWindow page. */
  appWindow: Page
}

/** Absolute path to the packaged / electron-vite binary. */
export function resolveElectronAppPath(): string | null {
  const raw = process.env.PROJECTOS_ELECTRON_APP?.trim()
  if (!raw) return null
  return path.resolve(raw)
}

/**
 * Skip the current test when no built Electron app is configured.
 * Prefer relying on the electronApp fixture (it skips automatically); use this
 * only for tests that do not request electronApp/appWindow.
 */
export function skipWithoutElectronApp(): void {
  const appPath = resolveElectronAppPath()
  base.skip(
    !appPath,
    'Set PROJECTOS_ELECTRON_APP to a built Project OS Electron binary (see projectos/e2e/README.md).',
  )
}

export const test = base.extend<ElectronFixtures>({
  electronApp: async ({}, use, testInfo) => {
    const executablePath = resolveElectronAppPath()
    if (!executablePath) {
      testInfo.skip(
        true,
        'Set PROJECTOS_ELECTRON_APP to a built Project OS Electron binary (see projectos/e2e/README.md).',
      )
      return
    }

    const workspace = process.env.PROJECTOS_E2E_WORKSPACE?.trim()
    const userDataDir = process.env.PROJECTOS_E2E_USER_DATA_DIR?.trim()

    const app = await electron.launch({
      executablePath,
      args: [],
      env: {
        ...process.env,
        PROJECTOS_E2E: '1',
        ...(workspace ? { PROJECTOS_INITIAL_WORKSPACE: workspace } : {}),
        ...(userDataDir ? { PROJECTOS_E2E_USER_DATA_DIR: userDataDir } : {}),
      },
    })

    await use(app)
    await app.close()
  },

  appWindow: async ({ electronApp }, use) => {
    const window = await electronApp.firstWindow({ timeout: 60_000 })
    await window.waitForLoadState('domcontentloaded')
    await use(window)
  },
})

export { expect }
