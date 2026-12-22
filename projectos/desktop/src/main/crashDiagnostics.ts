/**
 * Local crash reporting + diagnostic bundle export.
 * Crash dumps stay on disk by default (`uploadToServer: false`).
 */

import {
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { createGzip } from 'node:zlib'
import { pipeline } from 'node:stream/promises'

export type CrashReporterPort = {
  start(options: {
    productName: string
    companyName: string
    submitURL: string
    uploadToServer: boolean
    compress?: boolean
    ignoreSystemCrashHandler?: boolean
  }): void
}

export type CrashDiagnosticsPaths = {
  crashDumpsDir: string
  logsDir: string
  exportDir: string
}

export type DiagnosticExportResult = {
  ok: boolean
  bundlePath?: string
  crashDumpCount: number
  logFileCount: number
  error?: string
  sanitized: boolean
}

const SECRET_PATTERNS: RegExp[] = [
  /\b(api[_-]?key|token|secret|password|authorization|bearer)\s*[:=]\s*["']?[^\s"'\\]+/gi,
  /\b(sk-[a-zA-Z0-9]{16,})\b/g,
  /\b(ghp_[a-zA-Z0-9]{20,})\b/g,
  /\b(github_pat_[a-zA-Z0-9_]{20,})\b/g,
  /\b(xox[baprs]-[a-zA-Z0-9-]{10,})\b/g,
  /\b(eyJ[a-zA-Z0-9_-]{20,}\.[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,})\b/g,
]

/** Strip tokens / secrets from diagnostic log text before export. */
export function sanitizeDiagnosticText(input: string): string {
  let out = input
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, '[REDACTED]')
  }
  return out
}

export function startLocalCrashReporter(
  crashReporter: CrashReporterPort,
  options?: { productName?: string; companyName?: string },
): void {
  crashReporter.start({
    productName: options?.productName ?? 'Project OS',
    companyName: options?.companyName ?? 'Project OS',
    submitURL: '',
    uploadToServer: false,
    compress: true,
    ignoreSystemCrashHandler: false,
  })
}

function listFilesRecursive(root: string, maxFiles = 200): string[] {
  if (!existsSync(root)) return []
  const out: string[] = []
  const stack = [root]
  while (stack.length > 0 && out.length < maxFiles) {
    const dir = stack.pop()!
    let entries: string[]
    try {
      entries = readdirSync(dir)
    } catch {
      continue
    }
    for (const name of entries) {
      if (out.length >= maxFiles) break
      const full = join(dir, name)
      let stat
      try {
        stat = statSync(full)
      } catch {
        continue
      }
      if (stat.isDirectory()) {
        stack.push(full)
      } else if (stat.isFile()) {
        out.push(full)
      }
    }
  }
  return out
}

function isProbablyTextLog(path: string): boolean {
  return /\.(log|txt|json|jsonl)$/i.test(path)
}

/**
 * Collect recent crash dumps + sanitized app logs into an export folder
 * (and optionally a .json manifest). Does not upload anywhere.
 */
export async function exportDiagnosticBundle(input: {
  paths: CrashDiagnosticsPaths
  now?: () => Date
  maxLogBytes?: number
}): Promise<DiagnosticExportResult> {
  const now = input.now ?? (() => new Date())
  const maxLogBytes = input.maxLogBytes ?? 512_000
  try {
    mkdirSync(input.paths.exportDir, { recursive: true })
    const stamp = now().toISOString().replaceAll(':', '').replaceAll('.', '-')
    const bundleDir = join(input.paths.exportDir, `diagnostics-${stamp}`)
    mkdirSync(bundleDir, { recursive: true })

    const crashFiles = listFilesRecursive(input.paths.crashDumpsDir)
    const crashOutDir = join(bundleDir, 'crashDumps')
    if (crashFiles.length > 0) {
      mkdirSync(crashOutDir, { recursive: true })
    }
    for (const file of crashFiles) {
      const relative = file.slice(input.paths.crashDumpsDir.length).replace(/^[/\\]/, '')
      const dest = join(crashOutDir, relative || 'dump.bin')
      mkdirSync(join(dest, '..'), { recursive: true })
      try {
        writeFileSync(dest, readFileSync(file))
      } catch {
        // Skip unreadable dumps.
      }
    }

    const logFiles = listFilesRecursive(input.paths.logsDir).filter(isProbablyTextLog)
    const logsOutDir = join(bundleDir, 'logs')
    if (logFiles.length > 0) {
      mkdirSync(logsOutDir, { recursive: true })
    }
    let copiedLogs = 0
    for (const file of logFiles) {
      try {
        const raw = readFileSync(file, 'utf8').slice(0, maxLogBytes)
        const sanitized = sanitizeDiagnosticText(raw)
        const base = file.split(/[/\\]/).pop() ?? `log-${copiedLogs}.txt`
        writeFileSync(join(logsOutDir, base), sanitized, 'utf8')
        copiedLogs += 1
      } catch {
        // Skip unreadable logs.
      }
    }

    const manifest = {
      exportedAt: now().toISOString(),
      uploadToServer: false,
      crashDumpCount: crashFiles.length,
      logFileCount: copiedLogs,
      sanitized: true,
      note: 'Local diagnostic export only. Secrets redacted. Not uploaded.',
    }
    writeFileSync(
      join(bundleDir, 'manifest.json'),
      `${JSON.stringify(manifest, null, 2)}\n`,
      'utf8',
    )

    const archivePath = `${bundleDir}.json.gz`
    // Compact JSON summary archive for easy share; dump/log files remain in bundleDir.
    const summaryPath = join(bundleDir, 'manifest.json')
    await gzipFile(summaryPath, archivePath)

    return {
      ok: true,
      bundlePath: bundleDir,
      crashDumpCount: crashFiles.length,
      logFileCount: copiedLogs,
      sanitized: true,
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return {
      ok: false,
      crashDumpCount: 0,
      logFileCount: 0,
      sanitized: true,
      error: message.slice(0, 2_048),
    }
  }
}

async function gzipFile(source: string, dest: string): Promise<void> {
  const gzip = createGzip()
  const sourceStream = createReadStream(source)
  const destStream = createWriteStream(dest)
  await pipeline(sourceStream, gzip, destStream)
}
