import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { settleWithTimeout } from './githubGraphReload'

describe('settleWithTimeout', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('resolves with the promise value when it settles in time', async () => {
    const pending = settleWithTimeout(
      Promise.resolve({ ok: true }),
      1_000,
      { ok: false },
    )
    await expect(pending).resolves.toEqual({ ok: true })
  })

  it('falls back when the promise hangs past the deadline', async () => {
    const pending = settleWithTimeout(
      new Promise<{ ok: boolean }>(() => {
        /* never settles */
      }),
      1_000,
      { ok: false },
    )
    const expectation = expect(pending).resolves.toEqual({ ok: false })
    await vi.advanceTimersByTimeAsync(1_000)
    await expectation
  })

  it('falls back when the promise rejects', async () => {
    const rejected = Promise.reject(new Error('network'))
    // Attach early so Vitest does not treat this as an unhandled rejection.
    void rejected.catch(() => undefined)
    const pending = settleWithTimeout(rejected, 1_000, { ok: false })
    await expect(pending).resolves.toEqual({ ok: false })
  })
})
