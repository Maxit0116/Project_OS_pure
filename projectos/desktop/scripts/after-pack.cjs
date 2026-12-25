//@ts-check
const path = require('node:path')
const packCodeGraphRuntime = require('./pack-codegraph-runtime.cjs')
const { pruneAppleSiliconNatives } = require('./prune-apple-silicon-natives.cjs')
const { assertArm64MachO } = require('./assert-arm64-macho.cjs')

/**
 * After electron-builder lays out the .app: copy the Apple silicon CodeGraph
 * runtime, drop unused Intel native leftovers, then fail if any Mach-O still
 * lacks an arm64 slice.
 *
 * @param {import('electron-builder').AfterPackContext} context
 */
exports.default = async function afterPack(context) {
  await packCodeGraphRuntime.default(context)
  if (context.electronPlatformName !== 'darwin') return
  const appName = context.packager.appInfo.productFilename
  const appPath = path.join(context.appOutDir, `${appName}.app`)
  const removed = pruneAppleSiliconNatives(appPath)
  for (const relative of removed) {
    console.log(`[prune-apple-silicon-natives] removed ${relative}`)
  }
  assertArm64MachO(appPath)
}
