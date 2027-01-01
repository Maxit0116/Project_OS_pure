import type { ProjectOSProject } from '@contracts/project'

/**
 * Runtime flag set by openWorkspace after an internal marker read.
 * Workbench must not call getFileContent for `.projectos/ui-sample-manifest.json`
 * (protected path → always file_not_found).
 */
export function isUiSampleWorkspaceProject(
  project: Pick<ProjectOSProject, 'uiSampleWorkspace'> | null | undefined,
): boolean {
  return project?.uiSampleWorkspace === true
}
