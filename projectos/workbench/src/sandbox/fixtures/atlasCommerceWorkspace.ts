import {
  createMockSampleWorkspace,
} from '@client/mock-project-os-api-client'

export const ATLAS_PROJECT_ID = 'atlas-commerce-os'
export const ATLAS_DISPLAY_NAME = 'Atlas Commerce OS'

export type AtlasCommerceWorkspace = ReturnType<typeof createMockSampleWorkspace>

/**
 * Unified sandbox workspace fixture: reuses the reviewed sample-graph fixtures
 * and brands them as Atlas Commerce OS for UI/UX iteration.
 */
export function createAtlasCommerceWorkspace(): AtlasCommerceWorkspace {
  const base = createMockSampleWorkspace()
  const now = base.graph.analyzedAt

  return {
    ...base,
    workspaceRoot: `mock://${ATLAS_PROJECT_ID}`,
    projectOSRoot: `mock://${ATLAS_PROJECT_ID}/.projectos`,
    project: {
      ...base.project,
      projectId: ATLAS_PROJECT_ID,
      displayName: ATLAS_DISPLAY_NAME,
      updatedAt: now,
      presentationMode: true,
    },
    projectDescription: {
      ...base.projectDescription,
      projectId: ATLAS_PROJECT_ID,
      conciseDescription:
        'Atlas Commerce OS is a multi-tenant commerce control plane — catalog, checkout, payments, and ops — represented by its functional graph.',
      source: 'derived',
      updatedAt: now,
    },
    settings: {
      ...base.settings,
      projectId: ATLAS_PROJECT_ID,
    },
  }
}
