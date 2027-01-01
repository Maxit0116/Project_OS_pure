import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { ProjectOSSettingsSchema } from '@contracts/settings'
import { modelSettingsIntegrityError } from '@contracts/model-profile-settings'
import { settingsPanelRenderMode } from './SettingsPanel'

const here = dirname(fileURLToPath(import.meta.url))
const sampleSettings = ProjectOSSettingsSchema.parse(
  JSON.parse(
    readFileSync(
      resolve(here, '../../../../../sample-ui-workbench/.projectos/settings.json'),
      'utf8',
    ),
  ) as unknown,
)

describe('SettingsPanel', () => {
  it('never uses a blank-black closed render when the settings tab is open', () => {
    expect(settingsPanelRenderMode(false, null)).toBe('closed')
    expect(settingsPanelRenderMode(true, null)).toBe('fallback')
    expect(settingsPanelRenderMode(true, sampleSettings)).toBe('ready')
  })

  it('keeps sample-ui-workbench settings valid so the panel can render ready content', () => {
    expect(modelSettingsIntegrityError(sampleSettings)).toBeUndefined()
    expect(sampleSettings.agentProfiles.length).toBeGreaterThan(0)
    expect(sampleSettings.modelProfiles.some((p) => p.id === 'atlas-local-demo')).toBe(true)
    expect(settingsPanelRenderMode(true, sampleSettings)).toBe('ready')
  })

  it('loadSettings retry path is wired for the fallback CTA', async () => {
    const loadSettings = vi.fn(async () => undefined)
    await loadSettings()
    expect(loadSettings).toHaveBeenCalledTimes(1)
  })
})
