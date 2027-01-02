/**
 * Flow 1 — App launch & workspace open
 *
 * Verifies the packaged Electron app starts, shows the welcome surface, and can
 * open a workspace (sample or PROJECTOS_E2E_WORKSPACE).
 */
import { test, expect } from '../fixtures/electron'
import { welcome } from '../helpers/selectors'

test.describe('App launch & workspace open', () => {
  test('launches Electron and shows the welcome screen', async ({ appWindow }) => {
    await expect(appWindow).toHaveTitle(/Project OS/i, { timeout: 60_000 })
    await expect(appWindow.locator(welcome.openSample)).toBeVisible({ timeout: 60_000 })
  })

  test('opens the sample workspace from welcome', async ({ appWindow }) => {
    const sample = appWindow.locator(welcome.openSample)
    await expect(sample).toBeVisible({ timeout: 60_000 })
    await sample.click()

    // After open, welcome open-sample control should leave the first paint;
    // stage / map chrome becomes available. Prefer INITIAL_WORKSPACE when set.
    const workspace = process.env.PROJECTOS_E2E_WORKSPACE?.trim()
    if (workspace) {
      test.info().annotations.push({
        type: 'note',
        description: `PROJECTOS_E2E_WORKSPACE=${workspace} was also set; launch env may auto-open it.`,
      })
    }

    await expect(appWindow.locator(welcome.openSample)).toBeHidden({ timeout: 120_000 })
  })
})
