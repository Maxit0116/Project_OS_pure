import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Stages the offline sherpa-onnx keyword-spotting pack under Vite `publicDir`
 * so always-on wake spotting does not depend on Hugging Face or a network at
 * listen time.
 *
 * Source of truth is the committed vendor tree under `vendor/kws/…`.
 */

export const KWS_MODEL_DIR_NAME = 'sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01'
export const KWS_PUBLIC_SUBDIR = join('models', 'kws')

const REQUIRED_FILES = ['preload.data', 'preload.js.metadata'] as const

function copyIfChanged(source: string, target: string): void {
  if (existsSync(target) && statSync(target).size === statSync(source).size) return
  copyFileSync(source, target)
}

export function kwsVendorDir(root: string): string {
  return join(root, 'vendor', 'kws', KWS_MODEL_DIR_NAME)
}

export function kwsPublicDir(publicDir: string): string {
  return join(publicDir, KWS_PUBLIC_SUBDIR)
}

export function isKwsPackStaged(dir: string): boolean {
  return REQUIRED_FILES.every((name) => {
    const file = join(dir, name)
    if (!existsSync(file)) return false
    if (name === 'preload.data') return statSync(file).size > 1_000_000
    if (name.endsWith('.metadata')) {
      try {
        const parsed = JSON.parse(readFileSync(file, 'utf8')) as {
          remote_package_size?: number
        }
        return typeof parsed.remote_package_size === 'number' && parsed.remote_package_size > 0
      } catch {
        return false
      }
    }
    return true
  })
}

export function stageKwsModel(
  publicDir: string,
  root: string,
  log: (message: string) => void,
): boolean {
  const vendorDir = kwsVendorDir(root)
  if (!isKwsPackStaged(vendorDir)) {
    log(
      `[offline-kws] vendor pack missing under ${vendorDir}; always-on wake spotting will be unavailable offline.`,
    )
    return false
  }

  const destDir = kwsPublicDir(publicDir)
  mkdirSync(destDir, { recursive: true })
  for (const name of REQUIRED_FILES) {
    copyIfChanged(join(vendorDir, name), join(destDir, name))
  }
  const tokens = join(vendorDir, 'tokens.txt')
  if (existsSync(tokens)) {
    copyIfChanged(tokens, join(destDir, 'tokens.txt'))
  }

  if (!isKwsPackStaged(destDir)) {
    log('[offline-kws] staged pack incomplete.')
    return false
  }
  log(`[offline-kws] ${KWS_MODEL_DIR_NAME} ready under public/models/kws.`)
  return true
}

/**
 * Structural plugin contract (same rationale as offlineSpeechAssets): shared by
 * workbench Vite and electron-vite without coupling their Plugin types.
 */
export interface OfflineKwsAssetsPlugin {
  name: string
  configResolved(config: {
    publicDir: string
    root: string
    logger: { info(message: string): void; warn(message: string): void }
  }): void
}

export function offlineKwsAssets(): OfflineKwsAssetsPlugin {
  return {
    name: 'projectos:offline-kws-assets',
    configResolved({ publicDir, root, logger }) {
      if (!publicDir) return
      const ok = stageKwsModel(publicDir, root, (message) => logger.info(message))
      if (!ok) {
        logger.warn(
          '[offline-kws] wake-word KWS assets not staged; desktop always-on listening will report unavailable.',
        )
      }
    },
  }
}
