import type { ProjectOSApi } from '@contracts/index'
import { createSandboxProjectOsApi } from './sandboxApi'

let singleton: ProjectOSApi | null = null

/**
 * Sandbox-only workbench client factory.
 * Vite remaps `workbenchClient` → this module when `PROJECTOS_SANDBOX=1`.
 */
export function createWorkbenchClient(): ProjectOSApi {
  if (!singleton) {
    singleton = createSandboxProjectOsApi()
  }
  return singleton
}

/** Test helper — reset the singleton between cases. */
export function resetSandboxWorkbenchClient(): void {
  singleton = null
}
