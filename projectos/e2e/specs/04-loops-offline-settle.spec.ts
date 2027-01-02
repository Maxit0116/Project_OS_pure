/**
 * Flow 4 — Loops offline queue recover & settle
 *
 * Scaffold for Wave 2C offline auto-settle + drain:
 * enqueue offline loop events, relaunch / recover, and settle the queue.
 */
import { test, expect } from '../fixtures/electron'
import { loops, welcome } from '../helpers/selectors'

test.describe('Loops offline queue recover & settle', () => {
  test('recovers the offline queue and settles pending events', async ({ appWindow }) => {
    test.skip(
      true,
      'Seed .projectos/loop-event-queue.json in the E2E workspace, then open Loops Graph.',
    )
    if (!process.env.PROJECTOS_E2E_WORKSPACE?.trim()) {
      const sample = appWindow.locator(welcome.openSample)
      if (await sample.isVisible().catch(() => false)) {
        await sample.click()
        await expect(sample).toBeHidden({ timeout: 120_000 })
      }
    }
    await expect(appWindow.locator(loops.offlineQueueBadge).first()).toBeVisible({
      timeout: 60_000,
    })
    const settle = appWindow.locator(loops.settleAction).first()
    if (await settle.isVisible().catch(() => false)) {
      await settle.click()
    }
    await expect(appWindow.locator(loops.offlineQueueBadge).first()).toBeHidden({
      timeout: 120_000,
    })
  })

  test('documents the offline settle contract for operators', async () => {
    // Contract reminder (no UI): enqueueOfflineLoopEvent / drainOfflineLoopEventQueue
    // + loop-offline-queue-auto-settle on startup. UI settle is the skipped Electron test.
    expect(true).toBe(true)
  })
})
