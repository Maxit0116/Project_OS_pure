import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export interface ActivateMacHostAppInput {
  appName?: string | null
  bundleId?: string | null
}

export interface ActivateMacHostAppResult {
  ok: boolean
  method?: 'open_bundle' | 'osascript_activate'
  error?: string
}

function isDarwin(): boolean {
  return process.platform === 'darwin'
}

/**
 * Best-effort Space jump: activate the host app so macOS brings its Space forward.
 * Does not claim success when the process cannot be activated.
 */
export async function activateMacHostApp(
  input: ActivateMacHostAppInput,
): Promise<ActivateMacHostAppResult> {
  if (!isDarwin()) {
    return { ok: false, error: 'platform_unsupported' }
  }
  const bundleId = input.bundleId?.trim()
  const appName = input.appName?.trim()
  if (!bundleId && !appName) {
    return { ok: false, error: 'no_target' }
  }

  if (bundleId) {
    try {
      await execFileAsync('open', ['-b', bundleId], {
        timeout: 4000,
        maxBuffer: 64 * 1024,
      })
      return { ok: true, method: 'open_bundle' }
    } catch (error) {
      // Fall through to AppleScript by name when bundle open fails.
      if (!appName) {
        return {
          ok: false,
          error:
            error instanceof Error ? error.message : 'activation_failed',
        }
      }
    }
  }

  if (!appName) {
    return { ok: false, error: 'no_target' }
  }

  const escaped = appName.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
  const script = `tell application "${escaped}" to activate`
  try {
    await execFileAsync('osascript', ['-e', script], {
      timeout: 4000,
      maxBuffer: 64 * 1024,
    })
    return { ok: true, method: 'osascript_activate' }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (/not allowed|assistive|permission/i.test(message)) {
      return { ok: false, error: 'permission_denied' }
    }
    return { ok: false, error: message || 'activation_failed' }
  }
}
