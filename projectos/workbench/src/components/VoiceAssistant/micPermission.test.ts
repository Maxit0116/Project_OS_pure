import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  acquireHeldMicStream,
  resetHeldMicStreamForTests,
} from './heldMicStream'
import {
  isMicCaptureBlocked,
  queryMicrophonePermission,
  requestMicrophonePermission,
} from './micPermission'

function fakeLiveStream(): MediaStream {
  const track = { readyState: 'live', stop: vi.fn() } as unknown as MediaStreamTrack
  return {
    getAudioTracks: () => [track],
    getTracks: () => [track],
  } as unknown as MediaStream
}

describe('micPermission', () => {
  afterEach(() => {
    resetHeldMicStreamForTests()
    vi.unstubAllGlobals()
  })

  it('reports unsupported when mediaDevices is missing', async () => {
    vi.stubGlobal('navigator', {})
    expect(await queryMicrophonePermission()).toBe('unsupported')
    expect(await requestMicrophonePermission()).toBe('unsupported')
  })

  it('grants after a successful getUserMedia prompt and stops tracks', async () => {
    const stop = vi.fn()
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: vi.fn(async () => ({
          getTracks: () => [{ stop }],
        })),
      },
    })
    expect(await requestMicrophonePermission()).toBe('granted')
    expect(stop).toHaveBeenCalledOnce()
  })

  it('maps permission denied to denied', async () => {
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: vi.fn(async () => {
          throw new DOMException('denied', 'NotAllowedError')
        }),
      },
    })
    expect(await requestMicrophonePermission()).toBe('denied')
  })

  it('skips the throwaway getUserMedia probe when permission is already granted', async () => {
    const getUserMedia = vi.fn()
    vi.stubGlobal('navigator', {
      mediaDevices: { getUserMedia },
      permissions: {
        query: vi.fn(async () => ({ state: 'granted' })),
      },
    })
    expect(await requestMicrophonePermission()).toBe('granted')
    expect(getUserMedia).not.toHaveBeenCalled()
  })

  it('skips the throwaway probe when a live held stream already proves access', async () => {
    const stream = fakeLiveStream()
    const getUserMedia = vi.fn(async () => stream)
    vi.stubGlobal('navigator', {
      mediaDevices: { getUserMedia },
    })
    await acquireHeldMicStream('always-on', { getUserMediaFn: getUserMedia })
    getUserMedia.mockClear()

    expect(await requestMicrophonePermission()).toBe('granted')
    expect(getUserMedia).not.toHaveBeenCalled()
  })

  it('treats denied and unsupported as blocked capture states', () => {
    expect(isMicCaptureBlocked('denied')).toBe(true)
    expect(isMicCaptureBlocked('unsupported')).toBe(true)
    expect(isMicCaptureBlocked('granted')).toBe(false)
    expect(isMicCaptureBlocked('unknown')).toBe(false)
    expect(isMicCaptureBlocked('prompt')).toBe(false)
  })
})
