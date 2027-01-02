import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import {
  isKwsPackStaged,
  kwsPublicDir,
  kwsVendorDir,
  stageKwsModel,
} from './offlineKwsAssets'

describe('offlineKwsAssets', () => {
  const dirs: string[] = []

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('stages the vendored preload pack into public/models/kws', () => {
    const root = mkdtempSync(join(tmpdir(), 'kws-vendor-'))
    const publicDir = mkdtempSync(join(tmpdir(), 'kws-public-'))
    dirs.push(root, publicDir)

    const vendor = kwsVendorDir(root)
    mkdirSync(vendor, { recursive: true })
    writeFileSync(join(vendor, 'preload.data'), Buffer.alloc(1_500_000, 1))
    writeFileSync(
      join(vendor, 'preload.js.metadata'),
      JSON.stringify({
        files: [{ filename: '/encoder.onnx', start: 0, end: 10 }],
        remote_package_size: 10,
      }),
    )

    expect(isKwsPackStaged(vendor)).toBe(true)
    const logs: string[] = []
    expect(stageKwsModel(publicDir, root, (m) => logs.push(m))).toBe(true)
    const staged = kwsPublicDir(publicDir)
    expect(isKwsPackStaged(staged)).toBe(true)
    expect(readFileSync(join(staged, 'preload.data')).byteLength).toBe(1_500_000)
    expect(logs.some((line) => line.includes('ready'))).toBe(true)
  })
})
