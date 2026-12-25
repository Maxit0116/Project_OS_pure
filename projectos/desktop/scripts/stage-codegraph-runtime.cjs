//@ts-check
const fs = require('node:fs')
const path = require('node:path')

const desktopRoot = path.join(__dirname, '..')
const projectosRoot = path.join(desktopRoot, '..')

/**
 * Copy sidecar scripts, NOTICE, and each available platform CodeGraph bundle
 * into a staging folder that electron-builder can ship as extraResources.
 *
 * @param {string} [arch]
 */
function stageCodeGraphRuntime(arch) {
  const staging = path.join(desktopRoot, 'codegraph-runtime-staging')
  fs.rmSync(staging, { recursive: true, force: true })
  fs.mkdirSync(path.join(staging, 'code-graph'), { recursive: true })
  const sidecarRoot = path.join(projectosRoot, 'services', 'code-graph')
  for (const file of ['sidecar.cjs', 'sync-bridge-worker.cjs']) {
    fs.copyFileSync(path.join(sidecarRoot, file), path.join(staging, 'code-graph', file))
  }
  const notice = path.join(projectosRoot, 'NOTICE-codegraph.md')
  if (fs.existsSync(notice)) {
    fs.copyFileSync(notice, path.join(staging, 'NOTICE-codegraph.md'))
  }

  const arches = arch
    ? [arch]
    : process.platform === 'darwin'
      ? ['arm64']
      : [process.arch]
  let staged = 0
  for (const nextArch of arches) {
    if (stageArch(staging, nextArch)) staged += 1
  }
  if (staged === 0) {
    console.warn('[stage-codegraph-runtime] no platform bundle staged; packaged app will fall back to the legacy index')
  }
  return staging
}

/**
 * @param {string} staging
 * @param {string} arch
 */
function stageArch(staging, arch) {
  const target = `${process.platform}-${arch}`
  const bundleCandidates = [
    path.join(projectosRoot, 'node_modules', '@colbymchenry', `codegraph-${target}`),
    path.join(desktopRoot, 'node_modules', '@colbymchenry', `codegraph-${target}`),
  ]
  const bundle = bundleCandidates.find((candidate) =>
    fs.existsSync(path.join(candidate, 'lib', 'dist', 'index.js')),
  )
  const dest = path.join(staging, `runtime-${target}`)
  fs.mkdirSync(dest, { recursive: true })
  if (!bundle) {
    console.warn(`[stage-codegraph-runtime] missing bundle for ${target}`)
    return false
  }
  fs.cpSync(bundle, dest, { recursive: true })
  if (arch === process.arch) {
    const current = path.join(staging, 'runtime')
    fs.rmSync(current, { recursive: true, force: true })
    fs.cpSync(bundle, current, { recursive: true })
  }
  console.log(`[stage-codegraph-runtime] staged ${target} from ${bundle}`)
  return true
}

if (require.main === module) {
  stageCodeGraphRuntime(process.argv[2])
}

module.exports = { stageCodeGraphRuntime }
