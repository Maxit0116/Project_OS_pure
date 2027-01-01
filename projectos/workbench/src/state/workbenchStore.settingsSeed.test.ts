import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ProjectOSApi, ProjectOSSettings } from '@contracts/index'
import { ProjectOSSettingsSchema } from '@contracts/settings'
import { modelSettingsIntegrityError } from '@contracts/model-profile-settings'
import { seedDeepSeekDevProfile } from '../dev/seedDeepSeekDevProfile'
import { settingsPanelRenderMode } from '../components/Settings/SettingsPanel'

const here = dirname(fileURLToPath(import.meta.url))
const sampleSettings = ProjectOSSettingsSchema.parse(
  JSON.parse(
    readFileSync(
      resolve(here, '../../../../sample-ui-workbench/.projectos/settings.json'),
      'utf8',
    ),
  ) as unknown,
)

describe('sample-ui-workbench settings + DeepSeek seed', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('keeps settings non-null for SettingsPanel when DeepSeek seed runs against sample fixtures', async () => {
    vi.stubEnv('VITE_DEEPSEEK_API_KEY', 'test-deepseek-key')

    let loaded: ProjectOSSettings = sampleSettings
    const client = {
      getSettings: vi.fn(async () => loaded),
      setSecret: vi.fn(async () => undefined),
      updateSettings: vi.fn(async (_id: string, patch: Partial<ProjectOSSettings>) => {
        const next = ProjectOSSettingsSchema.parse({
          ...loaded,
          ...patch,
          execution: patch.execution
            ? { ...loaded.execution, ...patch.execution }
            : loaded.execution,
          updatedAt: new Date().toISOString(),
        })
        const integrity = modelSettingsIntegrityError(next)
        if (integrity) throw new Error(integrity)
        loaded = next
        return next
      }),
    } as unknown as ProjectOSApi

    // Mirror openWorkspace: load first, seed second, never null out on seed failure.
    let settings: ProjectOSSettings | null = await client.getSettings('sample-ui-workbench')
    try {
      const seeded = await seedDeepSeekDevProfile(client, 'sample-ui-workbench')
      if (seeded) settings = seeded
    } catch {
      // keep loaded settings
    }

    expect(settings).not.toBeNull()
    expect(modelSettingsIntegrityError(settings!)).toBeUndefined()
    expect(settingsPanelRenderMode(true, settings)).toBe('ready')
    expect(settings!.modelProfiles.some((p) => p.id === 'atlas-local-demo')).toBe(true)
  })

  it('keeps previously loaded settings when seed updateSettings throws', async () => {
    vi.stubEnv('VITE_DEEPSEEK_API_KEY', 'test-deepseek-key')
    const client = {
      getSettings: vi.fn(async () => sampleSettings),
      setSecret: vi.fn(async () => undefined),
      updateSettings: vi.fn(async () => {
        throw new Error('invalid_settings')
      }),
    } as unknown as ProjectOSApi

    let settings: ProjectOSSettings | null = await client.getSettings('sample-ui-workbench')
    try {
      const seeded = await seedDeepSeekDevProfile(client, 'sample-ui-workbench')
      if (seeded) settings = seeded
    } catch {
      // openWorkspace catch around seed must preserve loaded settings
    }

    expect(settings).toEqual(sampleSettings)
    expect(settingsPanelRenderMode(true, settings)).toBe('ready')
  })
})
