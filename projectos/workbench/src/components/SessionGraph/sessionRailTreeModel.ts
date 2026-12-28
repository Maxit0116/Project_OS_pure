import type { ChatSessionHead } from '@contracts/index'
import { buildSessionGraph, listTopicGraphIds } from '@contracts/index'
import { buildNestedIndex, nestedAncestors, type NestedIndex } from './sessionGraphNested'
import type { SessionGraphRailEntry } from './sessionGraphRailLayout'

export const railGraphKey = (graphId: string) => JSON.stringify(['graph', graphId])
export const railSessionKey = (graphId: string, sessionId: string) =>
  JSON.stringify(['session', graphId, sessionId])
export const railFolderKey = (folderId: string) => JSON.stringify(['folder', folderId])
export const railWorkspaceKey = (graphId: string, workspaceId: string) =>
  JSON.stringify(['workspace', graphId, workspaceId])

export function buildRailSessionTrees(heads: ChatSessionHead[]): Map<string, NestedIndex> {
  const trees = new Map<string, NestedIndex>()
  for (const graphId of listTopicGraphIds(heads)) {
    trees.set(graphId, buildNestedIndex(buildSessionGraph(heads, { graphId })))
  }
  return trees
}

export function railTreeRoots(index: NestedIndex, allowed?: ReadonlySet<string>): string[] {
  if (!allowed) return index.roots
  return [...index.byId.keys()].filter((id) => {
    if (!allowed.has(id)) return false
    const parent = index.parent.get(id)
    return !parent || !allowed.has(parent)
  })
}

export function railFolderPath(
  entries: readonly SessionGraphRailEntry[],
  graphId: string,
): string[] | null {
  for (const entry of entries) {
    if (entry.kind === 'graph') {
      if (entry.graphId === graphId) return []
    } else {
      const nested = railFolderPath(entry.children, graphId)
      if (nested) return [entry.id, ...nested]
    }
  }
  return null
}

export function sessionRailTitle(
  session: { title: string; responsibility?: string },
  untitled: string,
): string {
  return session.title.trim() || session.responsibility?.trim() || untitled
}

export function matchesRailQuery(query: string, ...values: Array<string | undefined>): boolean {
  const q = query.trim().toLocaleLowerCase()
  return !q || values.some((value) => value?.toLocaleLowerCase().includes(q))
}

/** Matching sessions plus every ancestor needed to preserve their hierarchy. */
export function searchRailSessions(index: NestedIndex, query: string): Set<string> {
  const visible = new Set<string>()
  for (const node of index.byId.values()) {
    if (matchesRailQuery(query, node.title, node.responsibility)) {
      for (const id of nestedAncestors(index, node.id)) visible.add(id)
    }
  }
  return visible
}

export function loadRailExpansion(key: string | null): Record<string, boolean> {
  if (!key || typeof localStorage === 'undefined') return {}
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(key) ?? '{}')
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return Object.fromEntries(
      Object.entries(parsed).filter((entry): entry is [string, boolean] => typeof entry[1] === 'boolean'),
    )
  } catch {
    return {}
  }
}
