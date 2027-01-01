import {
  SAMPLE_UI_WORKBENCH_ID,
  type UiSampleManifest,
} from './types'

export function parseUiSampleManifest(raw: unknown): UiSampleManifest | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const value = raw as Record<string, unknown>
  if (value.version !== 1) return null
  if (value.id !== SAMPLE_UI_WORKBENCH_ID) return null
  if (typeof value.name !== 'string' || value.name.trim().length === 0) return null
  if (typeof value.hydrateAllModules !== 'boolean') return null
  return {
    version: 1,
    id: SAMPLE_UI_WORKBENCH_ID,
    name: value.name.trim(),
    hydrateAllModules: value.hydrateAllModules,
  }
}
