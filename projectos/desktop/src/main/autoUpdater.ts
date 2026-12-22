/**
 * electron-updater scaffolding with safe gating for unpackaged / unsigned /
 * CI / test environments. Never throws into the app bootstrap path.
 */

export type AutoUpdateStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'unsupported_unsigned'
  | 'error'

export type AutoUpdateSnapshot = {
  status: AutoUpdateStatus
  enabled: boolean
  currentVersion: string
  availableVersion?: string
  error?: string
  message?: string
  updatedAt: string
}

export type AutoUpdaterGatingInput = {
  isPackaged: boolean
  /** Explicit unsigned / ad-hoc build (Developer ID absent). */
  unsignedOrAdhoc?: boolean
  env?: NodeJS.ProcessEnv
}

export type AutoUpdaterPort = {
  checkForUpdates(): Promise<{ updateInfo?: { version?: string } } | null>
  downloadUpdate(): Promise<unknown>
  quitAndInstall(): void
  on(
    event: string,
    listener: (...args: unknown[]) => void,
  ): void
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
  logger: unknown
}

export type AutoUpdaterHost = {
  isPackaged: boolean
  getVersion(): string
  unsignedOrAdhoc?: boolean
  env?: NodeJS.ProcessEnv
  now?: () => Date
  createUpdater?: () => AutoUpdaterPort | null
  onStatus?: (snapshot: AutoUpdateSnapshot) => void
}

function isTruthy(value: string | undefined): boolean {
  if (!value) return false
  const normalized = value.trim().toLowerCase()
  return normalized === '1' || normalized === 'true' || normalized === 'yes'
}

/**
 * Decide whether auto-update should run. Unpackaged, CI/test, disabled flag,
 * and unsigned/ad-hoc builds are always no-ops.
 */
export function resolveAutoUpdaterGating(input: AutoUpdaterGatingInput): {
  enabled: boolean
  status: AutoUpdateStatus
  reason: string
} {
  const env = input.env ?? process.env
  if (!input.isPackaged) {
    return {
      enabled: false,
      status: 'idle',
      reason: 'App is unpackaged (dev); auto-update is disabled.',
    }
  }
  if (
    isTruthy(env.CI) ||
    isTruthy(env.VITEST) ||
    isTruthy(env.PROJECTOS_DISABLE_AUTO_UPDATE) ||
    env.NODE_ENV === 'test'
  ) {
    return {
      enabled: false,
      status: 'idle',
      reason: 'CI/test or PROJECTOS_DISABLE_AUTO_UPDATE; auto-update is disabled.',
    }
  }
  if (input.unsignedOrAdhoc || isTruthy(env.PROJECTOS_UNSIGNED_BUILD)) {
    return {
      enabled: false,
      status: 'unsupported_unsigned',
      reason:
        'Unsigned or ad-hoc build; auto-update requires a signed release channel.',
    }
  }
  return {
    enabled: true,
    status: 'idle',
    reason: 'Packaged signed build; auto-update is available.',
  }
}

export class DesktopAutoUpdater {
  private readonly host: AutoUpdaterHost
  private readonly now: () => Date
  private snapshot: AutoUpdateSnapshot
  private updater: AutoUpdaterPort | null = null
  private started = false

  constructor(host: AutoUpdaterHost) {
    this.host = host
    this.now = host.now ?? (() => new Date())
    const gating = resolveAutoUpdaterGating({
      isPackaged: host.isPackaged,
      ...(host.unsignedOrAdhoc !== undefined
        ? { unsignedOrAdhoc: host.unsignedOrAdhoc }
        : {}),
      ...(host.env ? { env: host.env } : {}),
    })
    this.snapshot = {
      status: gating.status,
      enabled: gating.enabled,
      currentVersion: host.getVersion(),
      message: gating.reason,
      updatedAt: this.now().toISOString(),
    }
  }

  getStatus(): AutoUpdateSnapshot {
    return { ...this.snapshot }
  }

  /** Wire electron-updater listeners when gating allows; otherwise no-op. */
  start(): AutoUpdateSnapshot {
    if (this.started) return this.getStatus()
    this.started = true
    if (!this.snapshot.enabled) {
      return this.publish(this.snapshot)
    }
    try {
      const updater = this.host.createUpdater?.() ?? null
      if (!updater) {
        return this.publish({
          ...this.snapshot,
          status: 'error',
          error: 'electron-updater is unavailable',
          message: 'Auto-updater could not be created.',
          updatedAt: this.now().toISOString(),
        })
      }
      this.updater = updater
      updater.autoDownload = false
      updater.autoInstallOnAppQuit = true
      updater.logger = null
      updater.on('checking-for-update', () => {
        this.publish({
          ...this.getStatus(),
          status: 'checking',
          message: 'Checking for updates…',
          updatedAt: this.now().toISOString(),
        })
      })
      updater.on('update-available', (info) => {
        const version =
          info && typeof info === 'object' && 'version' in info
            ? String((info as { version?: unknown }).version ?? '')
            : ''
        const next: AutoUpdateSnapshot = {
          ...this.getStatus(),
          status: 'available',
          message: version ? `Update ${version} is available.` : 'Update available.',
          updatedAt: this.now().toISOString(),
        }
        if (version) next.availableVersion = version
        this.publish(next)
      })
      updater.on('update-not-available', () => {
        const next: AutoUpdateSnapshot = {
          ...this.getStatus(),
          status: 'idle',
          message: 'No updates available.',
          updatedAt: this.now().toISOString(),
        }
        delete next.availableVersion
        this.publish(next)
      })
      updater.on('download-progress', () => {
        this.publish({
          ...this.getStatus(),
          status: 'downloading',
          message: 'Downloading update…',
          updatedAt: this.now().toISOString(),
        })
      })
      updater.on('update-downloaded', (info) => {
        const version =
          info && typeof info === 'object' && 'version' in info
            ? String((info as { version?: unknown }).version ?? '')
            : this.snapshot.availableVersion
        const next: AutoUpdateSnapshot = {
          ...this.getStatus(),
          status: 'downloaded',
          message: 'Update downloaded. Restart to install.',
          updatedAt: this.now().toISOString(),
        }
        if (version) next.availableVersion = version
        this.publish(next)
      })
      updater.on('error', (error) => {
        const message = error instanceof Error ? error.message : String(error)
        this.publish({
          ...this.getStatus(),
          status: 'error',
          error: message.slice(0, 2_048),
          message: `Update check failed: ${message.slice(0, 240)}`,
          updatedAt: this.now().toISOString(),
        })
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return this.publish({
        ...this.snapshot,
        status: 'error',
        enabled: false,
        error: message.slice(0, 2_048),
        message: 'Auto-updater failed to start.',
        updatedAt: this.now().toISOString(),
      })
    }
    return this.getStatus()
  }

  async checkForUpdates(): Promise<AutoUpdateSnapshot> {
    this.start()
    if (!this.snapshot.enabled || !this.updater) {
      return this.getStatus()
    }
    try {
      const checking: AutoUpdateSnapshot = {
        ...this.getStatus(),
        status: 'checking',
        message: 'Checking for updates…',
        updatedAt: this.now().toISOString(),
      }
      delete checking.error
      this.publish(checking)
      const result = await this.updater.checkForUpdates()
      const version = result?.updateInfo?.version
      if (version) {
        return this.publish({
          ...this.getStatus(),
          status: 'available',
          availableVersion: version,
          message: `Update ${version} is available.`,
          updatedAt: this.now().toISOString(),
        })
      }
      return this.getStatus()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return this.publish({
        ...this.getStatus(),
        status: 'error',
        error: message.slice(0, 2_048),
        message: `Update check failed: ${message.slice(0, 240)}`,
        updatedAt: this.now().toISOString(),
      })
    }
  }

  async downloadUpdate(): Promise<AutoUpdateSnapshot> {
    this.start()
    if (!this.snapshot.enabled || !this.updater) {
      return this.getStatus()
    }
    if (this.snapshot.status !== 'available' && this.snapshot.status !== 'downloading') {
      return this.getStatus()
    }
    try {
      this.publish({
        ...this.getStatus(),
        status: 'downloading',
        message: 'Downloading update…',
        updatedAt: this.now().toISOString(),
      })
      await this.updater.downloadUpdate()
      return this.getStatus()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return this.publish({
        ...this.getStatus(),
        status: 'error',
        error: message.slice(0, 2_048),
        message: `Download failed: ${message.slice(0, 240)}`,
        updatedAt: this.now().toISOString(),
      })
    }
  }

  quitAndInstall(): boolean {
    if (!this.snapshot.enabled || !this.updater || this.snapshot.status !== 'downloaded') {
      return false
    }
    try {
      this.updater.quitAndInstall()
      return true
    } catch {
      return false
    }
  }

  private publish(next: AutoUpdateSnapshot): AutoUpdateSnapshot {
    this.snapshot = next
    try {
      this.host.onStatus?.(next)
    } catch {
      // Status observers must not break updater flow.
    }
    return this.getStatus()
  }
}

/** Detect unsigned / ad-hoc mac builds via env or explicit host flag. */
export function detectUnsignedOrAdhoc(env: NodeJS.ProcessEnv = process.env): boolean {
  return isTruthy(env.PROJECTOS_UNSIGNED_BUILD)
}
