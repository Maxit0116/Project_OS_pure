import { defineConfig } from '@playwright/test'

/**
 * Electron E2E config for Project OS desktop.
 *
 * Requires a built Electron binary path in PROJECTOS_ELECTRON_APP.
 * Specs skip automatically when that env var is unset so typecheck / dry
 * discovery stays green without a Mac package.
 *
 * See README.md for build + run commands.
 */
export default defineConfig({
  testDir: './specs',
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  timeout: 120_000,
  expect: { timeout: 30_000 },
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  outputDir: 'test-results',
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
})
