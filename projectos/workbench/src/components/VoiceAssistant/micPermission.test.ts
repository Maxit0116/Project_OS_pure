import { afterEach, describe, expect, it, vi } from 'vitest'

import { queryMicrophonePermission, requestMicrophonePermission } from './micPermission'

describe('micPermission', () => {
  afterEach(() => {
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
})
