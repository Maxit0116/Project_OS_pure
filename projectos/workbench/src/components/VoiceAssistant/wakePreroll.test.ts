import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  armWakePreroll,
  consumeWakePreroll,
  discardWakePreroll,
  hasArmedWakePreroll,
  resetWakePrerollForTests,
  type WakePrerollHandle,
} from './wakePreroll'

function fakeHandle(
  samples: Float32Array | null,
  sampleRate = 16000,
): WakePrerollHandle & { takeSpy: ReturnType<typeof vi.fn>; stopSpy: ReturnType<typeof vi.fn> } {
  const takeSpy = vi.fn(() => (samples ? { samples, sampleRate } : null))
  const stopSpy = vi.fn()
  return { take: takeSpy, stop: stopSpy, takeSpy, stopSpy }
}

describe('wakePreroll handoff', () => {
  afterEach(() => {
    resetWakePrerollForTests()
    vi.useRealTimers()
  })

  it('consume returns the captured PCM and clears the armed handle', () => {
    const samples = new Float32Array([0.1, 0.2, 0.3])
    const handle = fakeHandle(samples, 48000)

    armWakePreroll(handle)
    expect(hasArmedWakePreroll()).toBe(true)

    const drained = consumeWakePreroll()
    expect(drained).toEqual({ samples, sampleRate: 48000 })
    expect(handle.takeSpy).toHaveBeenCalledTimes(1)
    expect(hasArmedWakePreroll()).toBe(false)
  })

  it('consume returns null when nothing is armed', () => {
    expect(consumeWakePreroll()).toBeNull()
  })

  it('discard stops the tap without draining and clears the handle', () => {
    const handle = fakeHandle(new Float32Array([1]))
    armWakePreroll(handle)

    discardWakePreroll()
    expect(handle.stopSpy).toHaveBeenCalledTimes(1)
    expect(handle.takeSpy).not.toHaveBeenCalled()
    expect(hasArmedWakePreroll()).toBe(false)
    expect(consumeWakePreroll()).toBeNull()
  })

  it('arming a second handle stops the first (no leaked tap)', () => {
    const first = fakeHandle(new Float32Array([1]))
    const second = fakeHandle(new Float32Array([2]))

    armWakePreroll(first)
    armWakePreroll(second)

    expect(first.stopSpy).toHaveBeenCalledTimes(1)
    expect(hasArmedWakePreroll()).toBe(true)
    expect(consumeWakePreroll()?.samples).toEqual(new Float32Array([2]))
  })

  it('auto-discards an un-consumed handle after the safety timeout', () => {
    vi.useFakeTimers()
    const handle = fakeHandle(new Float32Array([1]))

    armWakePreroll(handle)
    expect(hasArmedWakePreroll()).toBe(true)

    vi.advanceTimersByTime(15000)
    expect(handle.stopSpy).toHaveBeenCalledTimes(1)
    expect(hasArmedWakePreroll()).toBe(false)
  })

  it('does not fire the safety timeout after a normal consume', () => {
    vi.useFakeTimers()
    const handle = fakeHandle(new Float32Array([1]))

    armWakePreroll(handle)
    consumeWakePreroll()
    vi.advanceTimersByTime(60000)

    // take() ran once (consume); stop() never fired from a stale timer.
    expect(handle.takeSpy).toHaveBeenCalledTimes(1)
    expect(handle.stopSpy).not.toHaveBeenCalled()
  })
})
