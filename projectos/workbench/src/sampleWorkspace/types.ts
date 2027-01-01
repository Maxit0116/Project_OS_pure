export interface UiSampleManifest {
  version: 1
  id: 'sample-ui-workbench'
  name: string
  hydrateAllModules: boolean
}

export const UI_SAMPLE_MANIFEST_RELATIVE_PATH = '.projectos/ui-sample-manifest.json'
export const SAMPLE_UI_WORKBENCH_ID = 'sample-ui-workbench' as const
