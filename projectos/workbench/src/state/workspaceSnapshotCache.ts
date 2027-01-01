import type {
  CurrentWorkState,
  MapContentDocument,
  ProjectDescription,
  ProjectGraph,
  ProjectOSProject,
  SemanticTree,
  WorkspaceDirectoryEntry,
  WorkspaceOpenSnapshot,
} from '@contracts/index'

export const WORKSPACE_SNAPSHOT_CACHE_SCHEMA = 1
export const WORKSPACE_SNAPSHOT_CACHE_KEY = 'projectos_workspace_snapshot_swr_v1'
/** Soft cap on distinct workspace paths retained. */
export const MAX_CACHED_WORKSPACE_SNAPSHOTS = 6
/** Refuse to persist a single entry larger than this JSON byte estimate. */
export const MAX_CACHED_SNAPSHOT_JSON_BYTES = 1_250_000
/** Soft budget for the entire cache blob. */
export const MAX_CACHED_SNAPSHOT_STORE_BYTES = 2_500_000

export interface WorkspaceSnapshotCacheEntry {
  schemaVersion: number
  workspacePath: string
  cachedAt: number
  project: ProjectOSProject
  snapshot: {
    graph: ProjectGraph
    tree: SemanticTree
    mapContent: MapContentDocument
    currentWork: CurrentWorkState
    projectDescription: ProjectDescription
    directoryEntries: WorkspaceDirectoryEntry[] | null
  }
}

interface KeyValueStore {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem?(key: string): void
}

function browserStore(): KeyValueStore | null {
  try {
    if (typeof localStorage === 'undefined') return null
    return localStorage
  } catch {
    return null
  }
}

export function normalizeWorkspaceCachePath(path: string): string {
  const trimmed = path.trim().replace(/[/\\]+$/, '')
  if (!trimmed || trimmed === '.') return ''
  return trimmed
}

function estimateJsonBytes(value: unknown): number {
  try {
    return JSON.stringify(value).length
  } catch {
    return Number.POSITIVE_INFINITY
  }
}

function isProject(value: unknown): value is ProjectOSProject {
  if (!value || typeof value !== 'object') return false
  const project = value as Partial<ProjectOSProject>
  return (
    typeof project.projectId === 'string' &&
    typeof project.workspaceRoot === 'string' &&
    typeof project.displayName === 'string'
  )
}

function isCacheEntry(value: unknown): value is WorkspaceSnapshotCacheEntry {
  if (!value || typeof value !== 'object') return false
  const entry = value as Partial<WorkspaceSnapshotCacheEntry>
  if (entry.schemaVersion !== WORKSPACE_SNAPSHOT_CACHE_SCHEMA) return false
  if (typeof entry.workspacePath !== 'string' || typeof entry.cachedAt !== 'number') return false
  if (!isProject(entry.project) || !entry.snapshot || typeof entry.snapshot !== 'object') {
    return false
  }
  const snap = entry.snapshot
  return (
    !!snap.graph &&
    !!snap.tree &&
    !!snap.mapContent &&
    !!snap.currentWork &&
    !!snap.projectDescription &&
    'directoryEntries' in snap
  )
}

function readAllEntries(store: KeyValueStore | null): WorkspaceSnapshotCacheEntry[] {
  if (!store) return []
  try {
    const raw = store.getItem(WORKSPACE_SNAPSHOT_CACHE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter(isCacheEntry)
  } catch {
    return []
  }
}

function writeAllEntries(
  entries: WorkspaceSnapshotCacheEntry[],
  store: KeyValueStore | null,
): boolean {
  if (!store) return false
  let next = [...entries]
    .sort((a, b) => b.cachedAt - a.cachedAt)
    .slice(0, MAX_CACHED_WORKSPACE_SNAPSHOTS)
  while (next.length > 0 && estimateJsonBytes(next) > MAX_CACHED_SNAPSHOT_STORE_BYTES) {
    next = next.slice(0, -1)
  }
  try {
    store.setItem(WORKSPACE_SNAPSHOT_CACHE_KEY, JSON.stringify(next))
    return true
  } catch {
    // Quota / private mode — drop oldest and retry once, then give up.
    if (next.length <= 1) {
      try {
        store.removeItem?.(WORKSPACE_SNAPSHOT_CACHE_KEY)
      } catch {
        /* ignore */
      }
      return false
    }
    try {
      store.setItem(WORKSPACE_SNAPSHOT_CACHE_KEY, JSON.stringify(next.slice(0, -1)))
      return true
    } catch {
      return false
    }
  }
}

export function readWorkspaceSnapshotCache(
  workspacePath: string,
  store: KeyValueStore | null = browserStore(),
): WorkspaceSnapshotCacheEntry | null {
  const path = normalizeWorkspaceCachePath(workspacePath)
  if (!path) return null
  const entry = readAllEntries(store).find(
    (item) => normalizeWorkspaceCachePath(item.workspacePath) === path,
  )
  return entry ?? null
}

export function writeWorkspaceSnapshotCache(
  project: ProjectOSProject,
  snapshot: {
    graph: ProjectGraph
    tree: SemanticTree
    mapContent: MapContentDocument
    currentWork: CurrentWorkState
    projectDescription: ProjectDescription
    directoryEntries: WorkspaceDirectoryEntry[] | null
  },
  store: KeyValueStore | null = browserStore(),
): boolean {
  const path = normalizeWorkspaceCachePath(project.workspaceRoot)
  if (!path || !store) return false
  const entry: WorkspaceSnapshotCacheEntry = {
    schemaVersion: WORKSPACE_SNAPSHOT_CACHE_SCHEMA,
    workspacePath: path,
    cachedAt: Date.now(),
    project,
    snapshot,
  }
  if (estimateJsonBytes(entry) > MAX_CACHED_SNAPSHOT_JSON_BYTES) {
    return false
  }
  const rest = readAllEntries(store).filter(
    (item) => normalizeWorkspaceCachePath(item.workspacePath) !== path,
  )
  return writeAllEntries([entry, ...rest], store)
}

export function clearWorkspaceSnapshotCacheForTests(
  store: KeyValueStore | null = browserStore(),
): void {
  if (!store) return
  try {
    store.removeItem?.(WORKSPACE_SNAPSHOT_CACHE_KEY)
    if (!store.removeItem) store.setItem(WORKSPACE_SNAPSHOT_CACHE_KEY, '[]')
  } catch {
    /* ignore */
  }
}

/** Convert a cache entry into the live hydrate shape. */
export function cacheEntryToOpenSnapshot(
  entry: WorkspaceSnapshotCacheEntry,
): WorkspaceOpenSnapshot {
  return {
    graph: entry.snapshot.graph,
    semanticTree: entry.snapshot.tree,
    mapContent: entry.snapshot.mapContent,
    currentWork: entry.snapshot.currentWork,
    projectDescription: entry.snapshot.projectDescription,
    directoryEntries: entry.snapshot.directoryEntries,
  }
}
