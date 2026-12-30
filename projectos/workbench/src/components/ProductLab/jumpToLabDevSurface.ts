/**
 * Decide how to jump/focus the in-development surface for Product Lab.
 *
 * Honest macOS behavior:
 * - Electron cannot address Spaces by id. Activating a host app (AppleScript /
 *   `open -b`) is the reachable Space switch — the OS moves to that app's Space.
 * - In-process Browser preview has no separate Space; we focus Project OS + Browser.
 * - Never report `switchedSpace: true` unless we actually activated an external app.
 */

export type LabDevSurfaceKind = 'host_app' | 'in_process_browser' | 'none'

export interface LabDevSurfaceTarget {
  kind: LabDevSurfaceKind
  /** macOS application name for `tell application … to activate`. */
  appName?: string
  /** Bundle id when known (preferred activate path). */
  bundleId?: string
  /** Human label for UI / docs. */
  label: string
}

export type LabJumpOutcome =
  | {
      ok: true
      method: 'activate_host_app' | 'focus_in_process_browser'
      switchedSpace: boolean
      target: LabDevSurfaceTarget
      detail: string
    }
  | {
      ok: false
      method: 'none'
      switchedSpace: false
      target: LabDevSurfaceTarget
      detail: string
      reason:
        | 'no_target'
        | 'not_desktop'
        | 'platform_unsupported'
        | 'activation_failed'
        | 'permission_denied'
    }

export interface ResolveLabDevSurfaceInput {
  /** Last known external host (IDE / simulator) from Lab / Spatial Pin. */
  lastHostAppName?: string | null
  lastHostBundleId?: string | null
  /** Web preview available in Project OS Browser. */
  hasWebPreview?: boolean
  previewUrl?: string | null
  /** Launch profile surface hint. */
  surface?: 'web' | 'native' | 'unknown' | null
  /** Capability needs that imply a preferred host. */
  capabilityNeeds?: readonly string[] | null
}

const CAPABILITY_HOST_HINTS: Array<{
  need: string
  appName: string
  bundleId?: string
  label: string
}> = [
  {
    need: 'xcode',
    appName: 'Xcode',
    bundleId: 'com.apple.dt.Xcode',
    label: 'Xcode',
  },
  {
    need: 'ios-simulator',
    appName: 'Simulator',
    bundleId: 'com.apple.iphonesimulator',
    label: 'iOS Simulator',
  },
  {
    need: 'android-studio',
    appName: 'Android Studio',
    bundleId: 'com.google.android.studio',
    label: 'Android Studio',
  },
  {
    need: 'android-emulator',
    appName: 'qemu-system-x86_64',
    label: 'Android Emulator',
  },
]

export function resolveLabDevSurfaceTarget(
  input: ResolveLabDevSurfaceInput,
): LabDevSurfaceTarget {
  const hostName = input.lastHostAppName?.trim()
  if (hostName) {
    return {
      kind: 'host_app',
      appName: hostName,
      ...(input.lastHostBundleId?.trim()
        ? { bundleId: input.lastHostBundleId.trim() }
        : {}),
      label: hostName,
    }
  }

  const needs = input.capabilityNeeds ?? []
  for (const hint of CAPABILITY_HOST_HINTS) {
    if (needs.some((need) => need === hint.need || need.includes(hint.need))) {
      return {
        kind: 'host_app',
        appName: hint.appName,
        ...(hint.bundleId ? { bundleId: hint.bundleId } : {}),
        label: hint.label,
      }
    }
  }

  if (input.surface === 'native') {
    return {
      kind: 'none',
      label: 'native host (unknown)',
    }
  }

  if (input.hasWebPreview || input.previewUrl || input.surface === 'web') {
    return {
      kind: 'in_process_browser',
      label: 'Project OS Browser preview',
    }
  }

  return { kind: 'none', label: 'no in-development surface' }
}

export function buildLabJumpSuccess(input: {
  target: LabDevSurfaceTarget
  activatedExternal: boolean
}): LabJumpOutcome {
  if (input.target.kind === 'host_app' && input.activatedExternal) {
    return {
      ok: true,
      method: 'activate_host_app',
      switchedSpace: true,
      target: input.target,
      detail:
        'Activated the host app so macOS can switch to its Space. Project OS cannot address Spaces by id.',
    }
  }
  if (input.target.kind === 'in_process_browser') {
    return {
      ok: true,
      method: 'focus_in_process_browser',
      switchedSpace: false,
      target: input.target,
      detail:
        'Focused the in-process Browser preview. No separate macOS Space exists for this surface.',
    }
  }
  return {
    ok: false,
    method: 'none',
    switchedSpace: false,
    target: input.target,
    detail: 'Could not complete jump.',
    reason: 'activation_failed',
  }
}

export function buildLabJumpFailure(
  target: LabDevSurfaceTarget,
  reason: Extract<LabJumpOutcome, { ok: false }>['reason'],
  detail: string,
): LabJumpOutcome {
  return {
    ok: false,
    method: 'none',
    switchedSpace: false,
    target,
    detail,
    reason,
  }
}
