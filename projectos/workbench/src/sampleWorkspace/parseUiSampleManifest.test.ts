import { describe, expect, it } from 'vitest'
import { parseUiSampleManifest } from './parseUiSampleManifest'
import { SAMPLE_UI_WORKBENCH_ID } from './types'

describe('parseUiSampleManifest', () => {
  it('accepts a valid manifest', () => {
    expect(
      parseUiSampleManifest({
        version: 1,
        id: SAMPLE_UI_WORKBENCH_ID,
        name: 'Atlas Commerce UI Showcase',
        hydrateAllModules: true,
      }),
    ).toEqual({
      version: 1,
      id: SAMPLE_UI_WORKBENCH_ID,
      name: 'Atlas Commerce UI Showcase',
      hydrateAllModules: true,
    })
  })

  it('rejects wrong id / version / missing fields', () => {
    expect(parseUiSampleManifest(null)).toBeNull()
    expect(parseUiSampleManifest({ version: 2, id: SAMPLE_UI_WORKBENCH_ID, name: 'x', hydrateAllModules: true })).toBeNull()
    expect(
      parseUiSampleManifest({
        version: 1,
        id: 'other',
        name: 'x',
        hydrateAllModules: true,
      }),
    ).toBeNull()
    expect(
      parseUiSampleManifest({
        version: 1,
        id: SAMPLE_UI_WORKBENCH_ID,
        name: '',
        hydrateAllModules: true,
      }),
    ).toBeNull()
    expect(
      parseUiSampleManifest({
        version: 1,
        id: SAMPLE_UI_WORKBENCH_ID,
        name: 'Atlas',
      }),
    ).toBeNull()
  })
})
