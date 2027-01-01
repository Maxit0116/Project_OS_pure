import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ProjectOSApi, ProjectOSSettings } from '@contracts/index'
import { ProjectOSSettingsSchema } from '@contracts/settings'
import { modelSettingsIntegrityError } from '@contracts/model-profile-settings'
import { DEEPSEEK_DEV_PROFILE_ID, seedDeepSeekDevProfile } from './seedDeepSeekDevProfile'

const here = dirname(fileURLToPath(import.meta.url))
const sampleSettingsPath = resolve(
  here,
  '../../../../sample-ui-workbench/.projectos/settings.json',
)

function sampleSettings(): ProjectOSSettings {
  return ProjectOSSettingsSchema.parse(
    JSON.parse(readFileSync(sampleSettingsPath, 'utf8')) as unknown,
  )
}

describe('seedDeepSeekDevProfile', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('merges DeepSeek into sample-ui-workbench settings without dropping atlas profiles', async () => {
    vi.stubEnv('VITE_DEEPSEEK_API_KEY', 'test-deepseek-key')

    const current = sampleSettings()
    expect(modelSettingsIntegrityError(current)).toBeUndefined()

    let updated: ProjectOSSettings | null = null
    const client = {
      getSettings: vi.fn(async () => current),
      setSecret: vi.fn(async () => undefined),
      updateSettings: vi.fn(async (_projectId: string, patch: Partial<ProjectOSSettings>) => {
        updated = ProjectOSSettingsSchema.parse({
          ...current,
          ...patch,
          execution: patch.execution
            ? { ...current.execution, ...patch.execution }
            : current.execution,
          updatedAt: new Date().toISOString(),
        })
        const integrity = modelSettingsIntegrityError(updated!)
        if (integrity) {
          throw new Error(integrity)
        }
        return updated
      }),
    } as unknown as ProjectOSApi

    const result = await seedDeepSeekDevProfile(client, 'sample-ui-workbench')
    expect(result).not.toBeNull()
    expect(updated).not.toBeNull()
    expect(modelSettingsIntegrityError(updated!)).toBeUndefined()

    const ids = new Set(updated!.modelProfiles.map((profile) => profile.id))
    expect(ids.has(DEEPSEEK_DEV_PROFILE_ID)).toBe(true)
    expect(ids.has('atlas-local-demo')).toBe(true)
    expect(updated!.agentProfiles.map((profile) => profile.id).sort()).toEqual([
      'atlas-debug',
      'atlas-feature',
    ])
    expect(updated!.execution.defaultAgentProfileId).toBe('atlas-feature')
    expect(updated!.execution.defaultModelProfileId).toBe(DEEPSEEK_DEV_PROFILE_ID)
  })

  it('returns null when the DEV API key is absent', async () => {
    vi.stubEnv('VITE_DEEPSEEK_API_KEY', '')
    const client = {
      getSettings: vi.fn(),
      setSecret: vi.fn(),
      updateSettings: vi.fn(),
    } as unknown as ProjectOSApi
    await expect(seedDeepSeekDevProfile(client, 'sample-ui-workbench')).resolves.toBeNull()
    expect(client.getSettings).not.toHaveBeenCalled()
  })
})
