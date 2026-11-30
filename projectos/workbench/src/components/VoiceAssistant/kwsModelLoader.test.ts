import { describe, expect, it, vi } from 'vitest'

import { isLocalKwsRuntimeAvailable, loadKwsModelPack } from './kwsModelLoader'

describe('isLocalKwsRuntimeAvailable', () => {
  it('requires Worker and AudioContext', () => {
    expect(isLocalKwsRuntimeAvailable({ Worker: undefined, AudioContext: undefined })).toBe(
      false,
    )
    expect(
      isLocalKwsRuntimeAvailable({
        Worker: class {} as unknown as typeof Worker,
        AudioContext: class {} as unknown as typeof AudioContext,
      }),
    ).toBe(true)
  })
})

describe('loadKwsModelPack', () => {
  it('returns null when assets are missing', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: false }) as Response)
    await expect(loadKwsModelPack({ fetchImpl: fetchImpl as typeof fetch })).resolves.toBeNull()
  })

  it('loads data + metadata when present', async () => {
    const data = new ArrayBuffer(1_500_000)
    const metadata = {
      files: [{ filename: '/encoder.onnx', start: 0, end: 10 }],
      remote_package_size: 10,
    }
    const fetchImpl = vi.fn(async (url: RequestInfo | URL) => {
      const href = String(url)
      if (href.endsWith('preload.data')) {
        return {
          ok: true,
          arrayBuffer: async () => data,
        } as Response
      }
      return {
        ok: true,
        json: async () => metadata,
      } as Response
    })

    const pack = await loadKwsModelPack({ fetchImpl: fetchImpl as typeof fetch })
    expect(pack).not.toBeNull()
    expect(pack?.data.byteLength).toBe(1_500_000)
    expect(pack?.metadata).toEqual(metadata)
  })
})
