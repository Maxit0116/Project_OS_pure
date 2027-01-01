import { describe, expect, it } from 'vitest'
import {
  isWithinRepoOpenSilentWindow,
  provisionalRepoOpenSilentUntil,
  readyRepoOpenSilentUntil,
  REPO_OPEN_SILENT_WINDOW_MS,
} from './repoOpenSilentWindow'

describe('repoOpenSilentWindow', () => {
  it('uses a 7s ready window', () => {
    expect(REPO_OPEN_SILENT_WINDOW_MS).toBe(7_000)
  })

  it('is active until the ready deadline and inactive afterward', () => {
    const now = 1_000_000
    const until = readyRepoOpenSilentUntil(now)
    expect(until).toBe(now + REPO_OPEN_SILENT_WINDOW_MS)
    expect(isWithinRepoOpenSilentWindow(until, now + 100)).toBe(true)
    expect(isWithinRepoOpenSilentWindow(until, until)).toBe(false)
    expect(isWithinRepoOpenSilentWindow(0, now)).toBe(false)
  })

  it('keeps a provisional hold while open is still in flight', () => {
    const now = 5_000
    expect(provisionalRepoOpenSilentUntil(now)).toBeGreaterThan(now + REPO_OPEN_SILENT_WINDOW_MS)
  })
})
