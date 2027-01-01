import type { ProjectOSApi } from '@contracts/api'
import { parseUiSampleManifest } from './parseUiSampleManifest'
import { UI_SAMPLE_MANIFEST_RELATIVE_PATH, type UiSampleManifest } from './types'

/**
 * Cheap presence check for the sample-ui-workbench marker file.
 * Missing / unreadable files return null — normal projects stay clean.
 */
export async function detectUiSampleManifest(
  client: Pick<ProjectOSApi, 'getFileContent'>,
  projectId: string,
): Promise<UiSampleManifest | null> {
  try {
    const raw = await client.getFileContent(projectId, UI_SAMPLE_MANIFEST_RELATIVE_PATH)
    const parsed = JSON.parse(raw) as unknown
    return parseUiSampleManifest(parsed)
  } catch {
    return null
  }
}
