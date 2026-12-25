//@ts-check
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const MACHO_MAGICS = new Set([
  'feedface',
  'cefaedfe',
  'feedfacf',
  'cffaedfe',
  'cafebabe',
  'bebafeca',
  'cafebabf',
  'bfbafeca',
])

/**
 * Fail the macOS package if any Mach-O file has no arm64 slice.
 * macOS 26.4+ warns when an Apple silicon app still contains Intel-only code.
 *
 * @param {string} appPath
 */
function assertArm64MachO(appPath) {
  const offenders = []
  walk(appPath, (filePath) => {
    if (!isMachO(filePath)) return
    const archs = machoArchs(filePath)
    if (!archs.includes('arm64') && !archs.includes('arm64e')) {
      offenders.push(`${archs.join(' ') || 'unknown'}  ${path.relative(appPath, filePath)}`)
    }
  })
  if (offenders.length > 0) {
    throw new Error(
      `[assert-arm64-macho] ${appPath} contains Mach-O files without arm64:\n${offenders.join('\n')}`,
    )
  }
  console.log(`[assert-arm64-macho] ${appPath} has no Intel-only Mach-O files`)
}

/**
 * @param {string} root
 * @param {(filePath: string) => void} visit
 */
function walk(root, visit) {
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const next = path.join(root, entry.name)
    if (entry.isSymbolicLink()) continue
    if (entry.isDirectory()) walk(next, visit)
    else if (entry.isFile()) visit(next)
  }
}

/** @param {string} filePath */
function isMachO(filePath) {
  let fd
  try {
    fd = fs.openSync(filePath, 'r')
    const buf = Buffer.alloc(4)
    const read = fs.readSync(fd, buf, 0, 4, 0)
    if (read < 4) return false
    return MACHO_MAGICS.has(buf.toString('hex'))
  } catch {
    return false
  } finally {
    if (fd !== undefined) fs.closeSync(fd)
  }
}

/** @param {string} filePath */
function machoArchs(filePath) {
  try {
    return execFileSync('lipo', ['-archs', filePath], { encoding: 'utf8' }).trim().split(/\s+/).filter(Boolean)
  } catch {
    return []
  }
}

module.exports = { assertArm64MachO }

if (require.main === module) {
  const appPath = process.argv[2]
  if (!appPath) {
    console.error('usage: node scripts/assert-arm64-macho.cjs <App.app>')
    process.exit(1)
  }
  assertArm64MachO(path.resolve(appPath))
}
