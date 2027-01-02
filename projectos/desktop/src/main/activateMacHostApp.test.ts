import { afterEach, describe, expect, it, vi } from 'vitest'

const execFileAsyncMock = vi.fn()

vi.mock('node:util', () => ({
  promisify: () => (...args: unknown[]) => execFileAsyncMock(...args),
}))

vi.mock('node:child_process', () => ({
  execFile: vi.fn(),
}))

describe('activateMacHostApp', () => {
  afterEach(() => {
    execFileAsyncMock.mockReset()
  })

  it('prefers open -b when bundle id is present', async () => {
    const original = process.platform
    Object.defineProperty(process, 'platform', { value: 'darwin' })
    execFileAsyncMock.mockResolvedValue({ stdout: '', stderr: '' })
    const { activateMacHostApp } = await import('./activateMacHostApp.js')
    const result = await activateMacHostApp({
      appName: 'Xcode',
      bundleId: 'com.apple.dt.Xcode',
    })
    expect(result.ok).toBe(true)
    expect(result.method).toBe('open_bundle')
    expect(execFileAsyncMock).toHaveBeenCalledWith(
      'open',
      ['-b', 'com.apple.dt.Xcode'],
      expect.objectContaining({ timeout: 4000 }),
    )
    Object.defineProperty(process, 'platform', { value: original })
  })

  it('returns platform_unsupported off macOS', async () => {
    const original = process.platform
    Object.defineProperty(process, 'platform', { value: 'linux' })
    vi.resetModules()
    const { activateMacHostApp } = await import('./activateMacHostApp.js')
    const result = await activateMacHostApp({ appName: 'Xcode' })
    expect(result).toEqual({ ok: false, error: 'platform_unsupported' })
    Object.defineProperty(process, 'platform', { value: original })
  })
})
