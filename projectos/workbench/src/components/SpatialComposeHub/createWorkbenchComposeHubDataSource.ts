import {
  PERSONAL_ASSET_PACK_ID,
  REPO_ASSET_PACK_ID,
  STARTER_ASSET_PACK_SUMMARIES,
  type ProjectOSApi,
  type ProjectOSProject,
} from '@contracts/index'
import { useChatSessionStore } from '../../state/chatSessionStore'
import { useWorkbenchStore } from '../../state/workbenchStore'
import type { ComposeHubDataSource } from './hubActions'

export interface WorkbenchComposeHubDataSourceOptions {
  client: ProjectOSApi | null | undefined
  project: ProjectOSProject | null | undefined
  resolveAssetUrl?: (assetPath: string) => string | undefined
}

/**
 * Workbench-side ComposeHubDataSource shared by Spatial Captures and
 * Chat Composer Stage Dock (same IPC/API surface as Capture canvas).
 */
export function createWorkbenchComposeHubDataSource(
  options: WorkbenchComposeHubDataSourceOptions,
): ComposeHubDataSource {
  const { client, project, resolveAssetUrl } = options
  return {
    listSkills: async () => {
      if (!client || !project) return []
      const result = await client.listSkills(project.projectId)
      return result.skills.map((skill) => ({
        id: skill.id,
        name: skill.name,
        description: skill.description,
      }))
    },
    listAssetPacks: async () => {
      if (client?.listAssetPacks && project) {
        try {
          const packs = await client.listAssetPacks(project.projectId)
          if (packs.length > 0) {
            return packs.map((pack) => {
              const isRepo = pack.id === REPO_ASSET_PACK_ID
              const isPersonal = pack.id === PERSONAL_ASSET_PACK_ID
              const baseName = pack.nameZh || pack.name
              const count = pack.pinnedItemIds.length
              return {
                id: pack.id,
                name:
                  (isRepo || isPersonal) && count > 0
                    ? `${baseName} (${count})`
                    : baseName,
                description: pack.descriptionZh || pack.description,
                itemCount: count,
                isRepo,
              }
            })
          }
        } catch {
          // Fall back to curated starter pack summaries
        }
      }
      return STARTER_ASSET_PACK_SUMMARIES.map((pack) => ({
        id: pack.id,
        name: pack.nameZh || pack.name,
        description: pack.descriptionZh || pack.description,
      }))
    },
    listDirectories: async (relativePath) => {
      if (!client || !project) return []
      const entries = await client.listWorkspaceDirectory(
        project.projectId,
        relativePath,
      )
      return entries
        .filter((entry) => entry.kind === 'directory')
        .map((entry) => ({ name: entry.name, path: entry.path }))
    },
    listMentionFiles: async (query) => {
      if (!client || !project) return []
      const result = await client.getComposerMentions(project.projectId, query)
      return result.files
    },
    pickReferenceFiles: async (options) => {
      if (!window.projectOS?.shell?.pickReferenceFiles) return []
      return window.projectOS.shell.pickReferenceFiles(options)
    },
    listMcpServers: async () => {
      if (!client || !project) return []
      const servers = (await client.listMcpServers(project.projectId)) ?? []
      return servers.map((server) => ({
        id: server.id,
        name: server.name,
        enabled: server.enabled,
        transport: server.transport,
        toolCount: server.toolAllowlist?.length,
      }))
    },
    setMcpServerEnabled: async (serverId, enabled) => {
      if (!client || !project) return null
      const servers = await client.listMcpServers(project.projectId)
      const current = servers.find((server) => server.id === serverId)
      if (!current) return null
      const nextConfig = { ...current, enabled }
      await client.saveMcpServer(project.projectId, { config: nextConfig })
      return {
        id: nextConfig.id,
        name: nextConfig.name,
        enabled: nextConfig.enabled,
        transport: nextConfig.transport,
        toolCount: nextConfig.toolAllowlist?.length,
      }
    },
    openMcpSettings: () => {
      useWorkbenchStore.getState().setSettingsOpen(true)
    },
    openMarketplace: (tab) => {
      if (tab) {
        try {
          sessionStorage.setItem('projectos.marketplace.activeTab', tab)
        } catch {
          /* ignore */
        }
      }
      useChatSessionStore.getState().setMarketplaceOpen(true)
    },
    getGitStatus: async () => {
      if (!client || !project) return { branch: null, dirty: false }
      return client.getWorkspaceGitStatus(project.projectId)
    },
    listGitBranches: async () => {
      if (!client || !project) {
        return { defaultBranch: null, currentBranch: null, branches: [] }
      }
      return client.listWorkspaceGitBranches(project.projectId)
    },
    checkoutBranch: async (branch) => {
      if (!client || !project) {
        return { ok: false, message: 'No project' }
      }
      return client.checkoutWorkspaceBranch(project.projectId, branch)
    },
    createBranch: async (input) => {
      if (!client || !project) {
        return { ok: false, message: 'No project' }
      }
      return client.createWorkspaceBranch(project.projectId, {
        name: input.name,
        ...(input.from ? { from: input.from } : {}),
        checkout: input.checkout !== false,
        push: false,
      })
    },
    pushBranch: async (branch) => {
      if (!client || !project) {
        return { ok: false, message: 'No project' }
      }
      return client.pushWorkspaceBranch(project.projectId, branch)
    },
    pullBranch: async (branch) => {
      if (!client || !project) {
        return { ok: false, message: 'No project' }
      }
      return client.pullWorkspaceBranch(project.projectId, branch)
    },
    fetchGit: async () => {
      if (!client || !project) {
        return { ok: false, message: 'No project' }
      }
      return client.fetchWorkspaceGit(project.projectId)
    },
    listPullRequests: async () => {
      if (!client || !project) {
        return { available: false, pullRequests: [], message: 'No project' }
      }
      const listed = await client.listWorkspacePullRequests(project.projectId)
      return {
        available: listed.available,
        pullRequests: listed.pullRequests.map((pr) => ({
          number: pr.number,
          title: pr.title,
          url: pr.url,
          headRef: pr.headRef,
          baseRef: pr.baseRef,
        })),
        ...(listed.message ? { message: listed.message } : {}),
      }
    },
    createPullRequest: async (input) => {
      if (!client || !project) {
        return { ok: false, message: 'No project' }
      }
      return client.createWorkspacePullRequest(project.projectId, input)
    },
    openGithubGraph: (focus) => {
      const store = useChatSessionStore.getState()
      store.setGithubGraphOpen(true)
      store.requestGithubGraphRefresh({
        branch: focus?.branch ?? null,
        prNumber: focus?.prNumber ?? null,
      })
    },
    openExternalUrl: (url) => {
      void window.projectOS?.shell.openExternal(url)
    },
    getProjectGraph: async () => {
      if (!client || !project) return null
      const graph = await client.getProjectGraph(project.projectId)
      return {
        nodes: graph.nodes,
        edges: graph.edges,
      }
    },
    listRepoCandidates: async () =>
      project
        ? [
            {
              projectId: project.projectId,
              displayName: project.displayName || project.projectId,
            },
          ]
        : [],
    ...(resolveAssetUrl ? { resolveAssetUrl } : {}),
  }
}
