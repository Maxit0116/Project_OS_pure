import {
  createMockSampleWorkspace,
  MockProjectOSApiClient,
  type MockProjectOSApiClientOptions,
} from '@client/mock-project-os-api-client'
import type { AgentCatalogView } from '@contracts/agent-marketplace'
import type { McpCatalogView } from '@contracts/mcp-catalog'
import type { RulesCatalogView } from '@contracts/rules-marketplace'
import type { SkillCatalogView } from '@contracts/skill-marketplace'
import type { StencilCatalogView } from '@contracts/stencil-marketplace'
import type { WorkflowCatalogView } from '@contracts/workflow-marketplace'
import type { WorkspaceGitStatus } from '@contracts/workspace-git'
import {
  ATLAS_PROJECT_ID,
  createAtlasCommerceWorkspace,
  type AtlasCommerceWorkspace,
} from './fixtures/atlasCommerceWorkspace'
import { sandboxCatalogFixtures } from './fixtures/catalogFixtures'

export interface SandboxProjectOsApiOptions extends MockProjectOSApiClientOptions {
  /** Override the Atlas workspace fixture. */
  workspace?: AtlasCommerceWorkspace
}

/**
 * Zero-backend Project OS API for the Frontend UI Sandbox.
 * Extends the browser Mock client with Atlas Commerce fixtures and populated
 * marketplace catalogs — no Electron IPC, no live LLM, no backend server.
 */
export class SandboxProjectOsApi extends MockProjectOSApiClient {
  readonly sandboxKind = 'frontend-ui-sandbox' as const

  constructor(options: SandboxProjectOsApiOptions = {}) {
    super({
      ...options,
      workspace: options.workspace ?? createAtlasCommerceWorkspace(),
    })
  }

  override async openSampleWorkspace() {
    return this.openWorkspace(`mock://${ATLAS_PROJECT_ID}`)
  }

  override async getWorkspaceGitStatus(_projectId: string): Promise<WorkspaceGitStatus> {
    return {
      branch: 'main',
      dirty: false,
      ahead: 0,
      behind: 0,
    }
  }

  override async listAgentCatalog(projectId: string): Promise<AgentCatalogView> {
    this.requireLoadedWorkspace(projectId)
    return sandboxCatalogFixtures.agents
  }

  override async listSkillCatalog(projectId: string): Promise<SkillCatalogView> {
    this.requireLoadedWorkspace(projectId)
    return sandboxCatalogFixtures.skills
  }

  override async listMcpCatalog(projectId: string): Promise<McpCatalogView> {
    this.requireLoadedWorkspace(projectId)
    return sandboxCatalogFixtures.mcp
  }

  override async listRulesCatalog(projectId: string): Promise<RulesCatalogView> {
    this.requireLoadedWorkspace(projectId)
    return sandboxCatalogFixtures.rules
  }

  override async listWorkflowCatalog(projectId: string): Promise<WorkflowCatalogView> {
    this.requireLoadedWorkspace(projectId)
    return sandboxCatalogFixtures.workflows
  }

  override async listStencilCatalog(projectId: string): Promise<StencilCatalogView> {
    this.requireLoadedWorkspace(projectId)
    return sandboxCatalogFixtures.stencils
  }
}

export function createSandboxProjectOsApi(
  options: SandboxProjectOsApiOptions = {},
): SandboxProjectOsApi {
  return new SandboxProjectOsApi(options)
}

/** Exposed for tests that need the base mock workspace shape. */
export { createMockSampleWorkspace }
