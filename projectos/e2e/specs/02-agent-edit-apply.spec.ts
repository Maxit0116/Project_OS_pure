/**
 * Flow 2 — Agent code edit & apply
 *
 * Scaffold for: open workspace → Agent mode request → review proposed edit → Apply.
 * Fill in model/API fixtures once a deterministic local harness path is wired for E2E.
 */
import { test, expect } from '../fixtures/electron'
import { agent, shell, welcome } from '../helpers/selectors'

test.describe('Agent code edit & apply', () => {
  test.beforeEach(async ({ appWindow }) => {
    if (process.env.PROJECTOS_E2E_WORKSPACE?.trim()) return
    const sample = appWindow.locator(welcome.openSample)
    if (await sample.isVisible().catch(() => false)) {
      await sample.click()
      await expect(sample).toBeHidden({ timeout: 120_000 })
    }
  })

  test('composer is available after workspace open', async ({ appWindow }) => {
    const composer = appWindow.locator(shell.chatComposer).first()
    await expect(composer).toBeVisible({ timeout: 120_000 })
  })

  test('submits an Agent edit and applies the proposed change', async ({ appWindow }) => {
    test.skip(
      true,
      'Needs a deterministic local model stub / recorded fixture — not live paid providers.',
    )
    const composer = appWindow.locator(shell.chatComposer).first()
    await composer.fill('Add a one-line comment to README.md explaining Project OS.')
    await appWindow.locator(agent.sendButton).first().click()

    await expect(appWindow.locator(agent.applyButton).first()).toBeVisible({
      timeout: 180_000,
    })
    await appWindow.locator(agent.applyButton).first().click()
    await expect(appWindow.locator(agent.applyButton).first()).toBeHidden({
      timeout: 60_000,
    })
  })
})
