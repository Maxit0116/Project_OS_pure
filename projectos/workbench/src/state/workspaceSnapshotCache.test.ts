import { afterEach, describe, expect, it } from 'vitest'
import { createMockSampleWorkspace } from '../../../client/mock-project-os-api-client.js'
import {
  clearWorkspaceSnapshotCacheForTests,
  MAX_CACHED_WORKSPACE_SNAPSHOTS,
  readWorkspaceSnapshotCache,
  WORKSPACE_SNAPSHOT_CACHE_SCHEMA,
  writeWorkspaceSnapshotCache,
} from './workspaceSnapshotCache'

function memoryStore() {
  const map = new Map<string, string>()
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value)
    },
    removeItem: (key: string) => {
      map.delete(key)
    },
  }
}

afterEach(() => {
  clearWorkspaceSnapshotCacheForTests()
})

describe('workspaceSnapshotCache', () => {
  it('round-trips a schema-versioned snapshot keyed by workspace path', () => {
    const store = memoryStore()
    const workspace = createMockSampleWorkspace()
    const project = {
      ...workspace.project,
      workspaceRoot: '/tmp/atlas-commerce',
    }
    expect(
      writeWorkspaceSnapshotCache(
        project,
        {
          graph: workspace.graph,
          tree: workspace.semanticTree,
          mapContent: workspace.mapContent,
          currentWork: workspace.currentWork,
          projectDescription: workspace.projectDescription,
          directoryEntries: [],
        },
        store,
      ),
    ).toBe(true)

    const entry = readWorkspaceSnapshotCache('/tmp/atlas-commerce/', store)
    expect(entry?.schemaVersion).toBe(WORKSPACE_SNAPSHOT_CACHE_SCHEMA)
    expect(entry?.workspacePath).toBe('/tmp/atlas-commerce')
    expect(entry?.snapshot.graph).toEqual(workspace.graph)
  })

  it('evicts oldest entries beyond the bounded workspace cap', () => {
    const store = memoryStore()
    const workspace = createMockSampleWorkspace()
    for (let i = 0; i < MAX_CACHED_WORKSPACE_SNAPSHOTS + 2; i += 1) {
      writeWorkspaceSnapshotCache(
        {
          ...workspace.project,
          projectId: `proj_${i}`,
          workspaceRoot: `/tmp/ws-${i}`,
        },
        {
          graph: workspace.graph,
          tree: workspace.semanticTree,
          mapContent: workspace.mapContent,
          currentWork: workspace.currentWork,
          projectDescription: workspace.projectDescription,
          directoryEntries: [],
        },
        store,
      )
    }
    expect(readWorkspaceSnapshotCache('/tmp/ws-0', store)).toBeNull()
    expect(readWorkspaceSnapshotCache(`/tmp/ws-${MAX_CACHED_WORKSPACE_SNAPSHOTS + 1}`, store)).not.toBeNull()
  })
})
