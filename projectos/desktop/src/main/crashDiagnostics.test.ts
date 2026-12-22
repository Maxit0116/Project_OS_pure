import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  exportDiagnosticBundle,
  sanitizeDiagnosticText,
  startLocalCrashReporter,
} from './crashDiagnostics.js'

describe('sanitizeDiagnosticText', () => {
  it('redacts API keys, tokens, and JWTs', () => {
    const raw = [
      'api_key=sk-abcdefghijklmnopqrstuvwxyz',
      'Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload.signatureextra',
      'token: ghp_abcdefghijklmnopqrstuv',
      'normal log line',
    ].join('\n')
    const sanitized = sanitizeDiagnosticText(raw)
    expect(sanitized).toContain('[REDACTED]')
    expect(sanitized).toContain('normal log line')
    expect(sanitized).not.toContain('sk-abcdefghijklmnopqrstuvwxyz')
    expect(sanitized).not.toContain('ghp_abcdefghijklmnopqrstuv')
  })
})

describe('startLocalCrashReporter', () => {
  it('starts crashReporter with uploadToServer false', () => {
    const start = vi.fn()
    startLocalCrashReporter({ start })
    expect(start).toHaveBeenCalledWith(
      expect.objectContaining({
        uploadToServer: false,
        submitURL: '',
        productName: 'Project OS',
      }),
    )
  })
})

describe('exportDiagnosticBundle', () => {
  const roots: string[] = []

  afterEach(() => {
    for (const root of roots.splice(0)) {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('exports crash dumps and sanitized logs without uploading', async () => {
    const root = mkdtempSync(join(tmpdir(), 'projectos-diag-'))
    roots.push(root)
    const crashDumpsDir = join(root, 'crashes')
    const logsDir = join(root, 'logs')
    const exportDir = join(root, 'exports')
    mkdirSync(crashDumpsDir, { recursive: true })
    mkdirSync(logsDir, { recursive: true })
    writeFileSync(join(crashDumpsDir, 'dump.dmp'), 'binary-crash')
    writeFileSync(join(logsDir, 'main.log'), 'token: ghp_abcdefghijklmnopqrstuv\nok\n')

    const result = await exportDiagnosticBundle({
      paths: { crashDumpsDir, logsDir, exportDir },
      now: () => new Date('2026-03-22T00:00:00.000Z'),
    })

    expect(result.ok).toBe(true)
    expect(result.sanitized).toBe(true)
    expect(result.crashDumpCount).toBe(1)
    expect(result.logFileCount).toBe(1)
    expect(result.bundlePath).toBeTruthy()
    const exportedLog = readFileSync(join(result.bundlePath!, 'logs', 'main.log'), 'utf8')
    expect(exportedLog).toContain('[REDACTED]')
    expect(exportedLog).not.toContain('ghp_abcdefghijklmnopqrstuv')
    const manifest = JSON.parse(
      readFileSync(join(result.bundlePath!, 'manifest.json'), 'utf8'),
    ) as { uploadToServer: boolean }
    expect(manifest.uploadToServer).toBe(false)
  })
})
