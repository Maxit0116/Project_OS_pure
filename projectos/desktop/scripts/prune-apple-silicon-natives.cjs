//@ts-check
const fs = require('node:fs')
const path = require('node:path')

/**
 * Drop native leftovers that are not needed on Apple silicon.
 * node-pty ships darwin-x64 prebuilds beside darwin-arm64; macOS flags the
 * unused Intel files even when the app never loads them.
 *
 * @param {string} appPath
 */
function pruneAppleSiliconNatives(appPath) {
  const unpacked = path.join(appPath, 'Contents', 'Resources', 'app.asar.unpacked', 'node_modules', 'node-pty', 'prebuilds')
  if (!fs.existsSync(unpacked)) return []
  const removed = []
  for (const name of fs.readdirSync(unpacked)) {
    if (name === 'darwin-arm64') continue
    const target = path.join(unpacked, name)
    fs.rmSync(target, { recursive: true, force: true })
    removed.push(path.relative(appPath, target))
  }
  return removed
}

module.exports = { pruneAppleSiliconNatives }
