import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  acquireHeldMicStream,
  getHeldMicStream,
  hasLiveHeldMicStream,
  listHeldMicStreamOwners,
  releaseHeldMicStream,
  resetHeldMicStreamForTests,
} from './heldMicStream'

function fakeLiveStream(): MediaStream {
  const track = { readyState: 'live', stop: vi.fn() } as unknown as MediaStreamTrack
  return {
    getAudioTracks: () => [track],
    getTracks: () => [track],
  } as unknown as MediaStream
}

describe('heldMicStream', () => {
  afterEach(() => {
    resetHeldMicStreamForTests()
  })

  it('reuses a live stream for a second owner without calling getUserMedia again', async () => {
    const stream = fakeLiveStream()
    const getUserMedia = vi.fn(async () => stream)

    const first = await acquireHeldMicStream('always-on', { getUserMediaFn: getUserMedia })
    expect(first).toBe(stream)
    expect(getUserMedia).toHaveBeenCalledTimes(1)
    expect(hasLiveHeldMicStream()).toBe(true)

    const second = await acquireHeldMicStream('dictation', { getUserMediaFn: getUserMedia })
    expect(second).toBe(stream)
    expect(getUserMedia).toHaveBeenCalledTimes(1)
    expect(listHeldMicStreamOwners().sort()).toEqual(['always-on', 'dictation'])
  })

  it('keeps the stream alive when one owner releases while another remains', async () => {
    const stream = fakeLiveStream()
    const getUserMedia = vi.fn(async () => stream)
    await acquireHeldMicStream('always-on', { getUserMediaFn: getUserMedia })
    await acquireHeldMicStream('dictation', { getUserMediaFn: getUserMedia })

    releaseHeldMicStream('dictation')
    expect(getHeldMicStream()).toBe(stream)
    expect(listHeldMicStreamOwners()).toEqual(['always-on'])

    releaseHeldMicStream('always-on')
    expect(getHeldMicStream()).toBeNull()
    expect(hasLiveHeldMicStream()).toBe(false)
  })

  it('stops tracks when a shortcut-only dictation session releases the last owner', async () => {
    const stream = fakeLiveStream()
    const getUserMedia = vi.fn(async () => stream)
    await acquireHeldMicStream('dictation', { getUserMediaFn: getUserMedia })
    expect(listHeldMicStreamOwners()).toEqual(['dictation'])

    releaseHeldMicStream('dictation')
    expect(stream.getTracks()[0]?.stop).toHaveBeenCalled()
    expect(getHeldMicStream()).toBeNull()
    expect(hasLiveHeldMicStream()).toBe(false)
    expect(listHeldMicStreamOwners()).toEqual([])
  })
})
