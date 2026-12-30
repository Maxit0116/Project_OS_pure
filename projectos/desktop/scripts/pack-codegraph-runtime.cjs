//@ts-check
const fs = require('node:fs')
const path = require('node:path')

/**
 * Copy the matching CodeGraph runtime into the packaged app after electron-builder
 * lays out extraResources. Each mac arch build gets only that arch's binary.
 *
 * @param {import('electron-builder').AfterPackContext} context
 */
exports.default = async function packCodeGraphRuntime(context) {
  const archName = archLabel(context.arch)
  const target = `${process.platform}-${archName}`
  const staging = path.join(__dirname, '..', 'codegraph-runtime-staging')
  const sourceCandidates = [
    path.join(staging, `runtime-${target}`),
    path.join(staging, 'runtime'),
  ]
  const source = sourceCandidates.find((candidate) =>
    fs.existsSync(path.join(candidate, 'lib', 'dist', 'index.js')),
  )
  const resources = resourcesDir(context)
  if (!resources) {
    console.warn('[pack-codegraph-runtime] could not resolve packaged resources directory')
    return
  }
  const dest = path.join(resources, 'codegraph-runtime')
  fs.rmSync(dest, { recursive: true, force: true })
  if (!source) {
    console.warn(`[pack-codegraph-runtime] missing ${target} runtime; packaged app will fall back to the legacy index`)
    return
  }
  fs.cpSync(source, dest, { recursive: true })
  const nodeName = process.platform === 'win32' ? 'node.exe' : 'node'
  const nodePath = path.join(dest, nodeName)
  if (fs.existsSync(nodePath)) fs.chmodSync(nodePath, 0o755)
  console.log(`[pack-codegraph-runtime] packed ${target} into ${dest}`)
}

/**
 * @param {number | string} arch
 */
function archLabel(arch) {
  if (arch === 3 || arch === 'arm64') return 'arm64'
  if (arch === 1 || arch === 'x64') return 'x64'
  if (arch === 0 || arch === 'ia32') return 'ia32'
  return String(arch)
}

/**
 * @param {import('electron-builder').AfterPackContext} context
 */
function resourcesDir(context) {
  if (context.electronPlatformName === 'darwin') {
    const appName = context.packager.appInfo.productFilename
    return path.join(context.appOutDir, `${appName}.app`, 'Contents', 'Resources')
  }
  return path.join(context.appOutDir, 'resources')
}
