//@ts-check

const { execFileSync } = require('child_process')
const fs = require('fs')
const path = require('path')

const DESKTOP_ROOT = path.join(__dirname, '..')
const SOURCE = path.join(DESKTOP_ROOT, 'native', 'trackpad_contact.mm')
const BUILD_DIR = path.join(DESKTOP_ROOT, 'native', 'build')
const OUTPUT = path.join(BUILD_DIR, 'trackpad_contact.node')
const OUT_NATIVE_DIR = path.join(DESKTOP_ROOT, 'out', 'native')
const OUT_NATIVE = path.join(OUT_NATIVE_DIR, 'trackpad_contact.node')

function nodeIncludeDir() {
  const candidates = [
    path.join(path.dirname(process.execPath), '..', 'include', 'node'),
    '/opt/homebrew/include/node',
    '/usr/local/include/node',
  ]
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'node_api.h'))) return dir
  }
  throw new Error('node_api.h not found; install Node headers to compile trackpad contact monitor')
}

function main() {
  if (process.platform !== 'darwin') {
    console.log('[compile-trackpad-contact] skipped: macOS only')
    return
  }
  if (!fs.existsSync(SOURCE)) {
    throw new Error(`missing ${SOURCE}`)
  }
  fs.mkdirSync(BUILD_DIR, { recursive: true })
  execFileSync(
    'clang++',
    [
      '-std=c++17',
      '-fobjc-arc',
      '-fPIC',
      '-O2',
      '-shared',
      '-undefined',
      'dynamic_lookup',
      `-I${nodeIncludeDir()}`,
      '-framework',
      'AppKit',
      SOURCE,
      '-o',
      OUTPUT,
    ],
    { stdio: 'inherit' },
  )
  if (fs.existsSync(path.join(DESKTOP_ROOT, 'out'))) {
    fs.mkdirSync(OUT_NATIVE_DIR, { recursive: true })
    fs.copyFileSync(OUTPUT, OUT_NATIVE)
  }
  console.log(`[compile-trackpad-contact] wrote ${path.relative(DESKTOP_ROOT, OUTPUT)}`)
}

main()
