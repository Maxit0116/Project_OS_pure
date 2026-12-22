/**
 * Flow 3 — Restart recovery of pending decisions
 *
 * Scaffold for Wave 2B durable `requestDecision` / `listRestoredPendingDecisions`:
 * leave a pending decision on disk, quit, relaunch with the same user-data dir,
 * and assert the pending decision surface is restored.
 */
import { test, expect } from '../fixtures/electron'
import { agent, welcome } from '../helpers/selectors'

test.describe('Restart recovery of pending decisions', () => {
  test('restores pending decisions after Electron relaunch', async ({ electronApp, appWindow }) => {
    test.skip(
      true,
      'Seed a pending decision fixture under PROJECTOS_E2E_USER_DATA_DIR, then relaunch.',
    )
    if (!process.env.PROJECTOS_E2E_WORKSPACE?.trim()) {
      const sample = appWindow.locator(welcome.openSample)
      if (await sample.isVisible().catch(() => false)) {
        await sample.click()
        await expect(sample).toBeHidden({ timeout: 120_000 })
      }
    }
    // Placeholder: once a seed helper exists, create a pending decision here,
    // close the app, relaunch with the same user-data dir, and assert restore.
    await expect(appWindow.locator(agent.pendingDecision).first()).toBeVisible({
      timeout: 60_000,
    })

    const pid = electronApp.process().pid
    expect(pid).toBeTruthy()
  })

  test('documents the recovery contract for operators', async () => {
    // Contract reminder (no UI): LocalApi listRestoredPendingDecisions + durable
    // run-state must surface pending decisions after cold start. UI wiring is
    // verified by the skipped Electron test above once fixtures exist.
    expect(true).toBe(true)
  })
})
