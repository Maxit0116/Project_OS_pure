import { describe, expect, it } from 'vitest'
import { ATLAS_DISPLAY_NAME, ATLAS_PROJECT_ID, createAtlasCommerceWorkspace } from './fixtures/atlasCommerceWorkspace'
import { sandboxCatalogFixtures } from './fixtures/catalogFixtures'
import { SANDBOX_MODULES } from './fixtures/moduleFixtures'
import { SANDBOX_NOTIFICATION_SCENARIOS } from './fixtures/notificationsFixture'
import { createSandboxProjectOsApi, SandboxProjectOsApi } from './sandboxApi'

describe('SandboxProjectOsApi', () => {
  it('is a zero-backend sandbox client branded Atlas Commerce OS', async () => {
    const api = createSandboxProjectOsApi()
    expect(api).toBeInstanceOf(SandboxProjectOsApi)
    expect(api.sandboxKind).toBe('frontend-ui-sandbox')

    const project = await api.openSampleWorkspace()
    expect(project.projectId).toBe(ATLAS_PROJECT_ID)
    expect(project.displayName).toBe(ATLAS_DISPLAY_NAME)

    const graph = await api.getProjectGraph(project.projectId)
    expect(graph.nodes.length).toBeGreaterThan(5)
    expect(graph.edges.length).toBeGreaterThan(0)

    const git = await api.getWorkspaceGitStatus(project.projectId)
    expect(git.branch).toBe('main')
    expect(git.dirty).toBe(false)
  })

  it('serves populated marketplace catalogs without a network', async () => {
    const api = createSandboxProjectOsApi()
    const project = await api.openSampleWorkspace()
    const agents = await api.listAgentCatalog(project.projectId)
    const skills = await api.listSkillCatalog(project.projectId)
    const mcp = await api.listMcpCatalog(project.projectId)

    expect(agents.document.listings.length).toBeGreaterThan(0)
    expect(skills.document.listings.length).toBeGreaterThan(0)
    expect(mcp.document.listings.length).toBeGreaterThan(0)
    expect(agents.source).toBe('bundled')
    expect(sandboxCatalogFixtures.agents.document.listings.length).toBeGreaterThan(0)
  })
})

describe('sandbox fixtures', () => {
  it('exposes the six unified module surfaces', () => {
    expect(SANDBOX_MODULES).toHaveLength(6)
    expect(SANDBOX_MODULES.map((m) => m.id)).toEqual([
      'workspace-graph',
      'center-panel',
      'agent-chat',
      'notifications-tasks',
      'team-marketplace',
      'settings-states',
    ])
  })

  it('creates an Atlas workspace from the mock sample fixtures', () => {
    const workspace = createAtlasCommerceWorkspace()
    expect(workspace.project.projectId).toBe(ATLAS_PROJECT_ID)
    expect(workspace.project.displayName).toBe(ATLAS_DISPLAY_NAME)
    expect(workspace.graph.nodes.length).toBeGreaterThan(0)
    expect(workspace.settings.projectId).toBe(ATLAS_PROJECT_ID)
  })

  it('lists notification sample scenarios for the sandbox control bar', () => {
    expect(SANDBOX_NOTIFICATION_SCENARIOS).toContain('full_mac_pass')
    expect(SANDBOX_NOTIFICATION_SCENARIOS).toContain('clear')
  })
})
