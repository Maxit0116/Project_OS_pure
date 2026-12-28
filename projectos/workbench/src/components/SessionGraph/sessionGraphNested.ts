import type {
  ChatSessionStatus,
  SessionGraphModel,
  SessionGraphNode,
  SessionGraphStripItem,
} from '@contracts/index'

export const NESTED_BRANCH_LIMIT = 6
export const NESTED_BRANCH_PAGE = 5
export type NestedDirection = 'below' | 'aside'

export function nestedDirection(node: Pick<SessionGraphNode, 'forkLayout'>): NestedDirection {
  return node.forkLayout === 'aside' ? 'aside' : 'below'
}

export function nestedPageKey(parentId: string, direction: NestedDirection): string {
  return direction === 'below' ? `${parentId}:below` : parentId
}

export function nestedPageSize(direction: NestedDirection): number {
  return direction === 'below' ? 3 : NESTED_BRANCH_PAGE
}

export function nestedPageLimit(direction: NestedDirection): number {
  return direction === 'below' ? 4 : NESTED_BRANCH_LIMIT
}

export interface NestedAggregate {
  count: number
  status: ChatSessionStatus
  errors: number
  pending: number
  running: number
}

export interface NestedIndex {
  byId: Map<string, SessionGraphNode>
  children: Map<string, SessionGraphNode[]>
  parent: Map<string, string | null>
  roots: string[]
  aggregates: Map<string, NestedAggregate>
}

const STATUS_PRIORITY: Record<ChatSessionStatus, number> = {
  idle: 0,
  running: 1,
  error: 2,
  awaiting_review: 3,
}

export function buildNestedIndex(model: SessionGraphModel): NestedIndex {
  const byId = new Map(model.nodes.map((node) => [node.id, node]))
  const parent = new Map<string, string | null>()
  const children = new Map<string, SessionGraphNode[]>()
  for (const node of model.nodes) {
    const p =
      node.parentId && node.parentId !== node.id && byId.has(node.parentId)
        ? node.parentId
        : null
    parent.set(node.id, p)
  }

  // Break malformed cycles so every session remains reachable.
  const done = new Set<string>()
  for (const node of model.nodes) {
    const path = new Set<string>()
    let cursor: string | null = node.id
    while (cursor !== null && !done.has(cursor)) {
      if (path.has(cursor)) {
        parent.set(cursor, null)
        break
      }
      path.add(cursor)
      cursor = parent.get(cursor) ?? null
    }
    for (const id of path) done.add(id)
  }

  const roots: string[] = []
  for (const node of model.nodes) {
    const p = parent.get(node.id) ?? null
    if (p === null) {
      roots.push(node.id)
    } else {
      const list = children.get(p)
      if (list) list.push(node)
      else children.set(p, [node])
    }
  }

  const aggregates = new Map<string, NestedAggregate>()
  const order: string[] = []
  const stack = [...roots]
  while (stack.length) {
    const id = stack.pop()!
    order.push(id)
    for (const child of children.get(id) ?? []) stack.push(child.id)
  }
  for (let i = order.length - 1; i >= 0; i--) {
    const id = order[i]!
    const node = byId.get(id)!
    const agg: NestedAggregate = {
      count: 1,
      status: node.status,
      errors: node.status === 'error' ? 1 : 0,
      pending: node.status === 'awaiting_review' ? 1 : 0,
      running: node.status === 'running' ? 1 : 0,
    }
    for (const child of children.get(id) ?? []) {
      const c = aggregates.get(child.id)!
      agg.count += c.count
      agg.errors += c.errors
      agg.pending += c.pending
      agg.running += c.running
      if (STATUS_PRIORITY[c.status] > STATUS_PRIORITY[agg.status]) agg.status = c.status
    }
    aggregates.set(id, agg)
  }

  return { byId, children, parent, roots, aggregates }
}

export function nestedAncestors(index: NestedIndex, id: string): string[] {
  const path: string[] = []
  let cursor: string | null = index.byId.has(id) ? id : null
  while (cursor !== null) {
    path.push(cursor)
    cursor = index.parent.get(cursor) ?? null
  }
  return path.reverse()
}

export interface NestedNode {
  id: string
  sessionId: string
  kind: 'root' | 'session' | 'summary' | 'more'
  level: 0 | 1 | 2 | 3
  parentId: string | null
  forkMessageId?: string
  direction?: NestedDirection
  preview?: SessionGraphStripItem[]
}

export interface NestedProjection {
  focusId: string | null
  nodes: NestedNode[]
  byId: Map<string, NestedNode>
  children: Map<string, NestedNode[]>
}

export function moreNodeId(parentId: string, direction: NestedDirection = 'aside'): string {
  return direction === 'below' ? `__nested_more_below__:${parentId}` : `__nested_more__:${parentId}`
}

export function selectRootDecisions(
  node: SessionGraphNode,
  index: NestedIndex,
): SessionGraphStripItem[] {
  const items = node.previewStrip.filter((item) => !item.id.startsWith('note:parent-cite:'))
  const kids = index.children.get(node.id) ?? []
  const impact = (item: SessionGraphStripItem) => {
    if (!item.messageId) return 0
    return kids.reduce(
      (sum, child) =>
        sum + (child.forkMessageId === item.messageId
          ? index.aggregates.get(child.id)?.count ?? 1
          : 0),
      0,
    )
  }
  const unique = (list: SessionGraphStripItem[]) => {
    const seen = new Set<string>()
    return list.filter((item) => {
      const key = item.title.trim()
      if (!key || seen.has(key)) return false
      seen.add(key)
      return true
    })
  }
  const decisions = unique(items.filter((item) => item.kind === 'decision'))
  if (decisions.length > 0) {
    return decisions
      .sort(
        (a, b) =>
          impact(b) - impact(a) ||
          b.ts.localeCompare(a.ts) ||
          a.id.localeCompare(b.id),
      )
      .slice(0, 3)
      .sort((a, b) => a.ts.localeCompare(b.ts))
  }

  const rank: Record<SessionGraphStripItem['kind'], number> = {
    decision: 0,
    question: 1,
    note: 2,
    outcome: 3,
    intent: 4,
  }
  const candidates = unique(items)
  const distinct = candidates.filter(
    (item) =>
      item.title.trim() !== node.title.trim() &&
      !(item.kind === 'note' && item.title.trim() === node.responsibility?.trim() && candidates.length > 1),
  )
  const fallback = (distinct.length > 0 ? distinct : candidates)
    .sort((a, b) => rank[a.kind] - rank[b.kind] || b.ts.localeCompare(a.ts))
    .slice(0, 2)
    .sort((a, b) => a.ts.localeCompare(b.ts))
  if (fallback.length > 0) return fallback
  if (node.responsibility?.trim()) {
    return [{
      id: `fallback:${node.id}`,
      kind: 'note',
      title: node.responsibility.trim(),
      ts: node.lastUpdatedAt,
    }]
  }
  return []
}

export function projectNestedGraph(
  index: NestedIndex,
  focusId: string | null,
  pages: Record<string, number> = {},
): NestedProjection {
  const nodes: NestedNode[] = []
  const children = new Map<string, NestedNode[]>()
  const focus = focusId && index.byId.has(focusId) ? focusId : null

  if (!focus) {
    for (const id of index.roots) {
      const node = index.byId.get(id)!
      nodes.push({
        id,
        sessionId: id,
        kind: 'root',
        level: 0,
        parentId: null,
        preview: selectRootDecisions(node, index),
      })
    }
  } else {
    const root: NestedNode = {
      id: focus,
      sessionId: focus,
      kind: 'session',
      level: 1,
      parentId: null,
    }
    nodes.push(root)
    const queue = [root]
    for (let q = 0; q < queue.length; q++) {
      const current = queue[q]!
      if (current.level >= 3 || current.kind === 'more') continue
      const allChildren = index.children.get(current.sessionId) ?? []
      const level = (current.level + 1) as 2 | 3
      const list: NestedNode[] = []
      for (const direction of ['below', 'aside'] as const) {
        const all = allChildren.filter((child) => nestedDirection(child) === direction)
        const size = nestedPageSize(direction)
        const paged = all.length > nestedPageLimit(direction)
        const pageCount = Math.max(1, Math.ceil(all.length / size))
        const page = Math.min(
          Math.max(0, pages[nestedPageKey(current.sessionId, direction)] ?? 0),
          pageCount - 1,
        )
        const visible = paged ? all.slice(page * size, (page + 1) * size) : all
        for (const child of visible) {
          list.push({
            id: child.id,
            sessionId: child.id,
            kind: level === 3 ? 'summary' : 'session',
            level,
            parentId: current.id,
            direction,
            ...(child.forkDisplayMessageId !== undefined
              ? (child.forkDisplayMessageId ? { forkMessageId: child.forkDisplayMessageId } : {})
              : child.forkMessageId ? { forkMessageId: child.forkMessageId } : {}),
          })
        }
        if (paged) {
          list.push({
            id: moreNodeId(current.id, direction),
            sessionId: current.id,
            kind: 'more',
            level,
            parentId: current.id,
            direction,
          })
        }
      }
      children.set(current.id, list)
      nodes.push(...list)
      queue.push(...list)
    }
  }
  return {
    focusId: focus,
    nodes,
    byId: new Map(nodes.map((node) => [node.id, node])),
    children,
  }
}

export interface NestedRow {
  id: string
  item?: SessionGraphStripItem
  folded?: SessionGraphStripItem[]
}

export function nestedGapKey(before: string, after: string): string {
  return `${before}|${after}`
}

export function initialNestedRows(
  node: SessionGraphNode,
  parentTitle?: string,
  createdAt?: string,
): SessionGraphStripItem[] {
  const own = [...node.previewStrip]
    .filter((item) => !item.id.startsWith('note:parent-cite:'))
    .sort((a, b) => a.ts.localeCompare(b.ts))
  if (!node.parentId || !parentTitle?.trim()) return own
  return [
    {
      id: `note:parent-cite:${node.id}`,
      kind: 'note',
      title: parentTitle.trim(),
      ts: createdAt ?? node.lastUpdatedAt,
    },
    ...own,
  ]
}

/** Keep branch sources visible while folding long runs of ordinary turns. */
export function foldNestedRows(
  items: readonly SessionGraphStripItem[],
  branchIds: ReadonlySet<string>,
  expanded = false,
): NestedRow[] {
  if (expanded || items.length <= 10) {
    return items.map((item) => ({ id: item.id, item }))
  }
  const keep = new Set<number>()
  items.forEach((item, i) => {
    if (branchIds.has(item.id) || (item.messageId && branchIds.has(item.messageId))) {
      keep.add(i)
    }
  })
  for (let i = items.length - 1; i >= 0 && keep.size < 10; i--) keep.add(i)

  const rows: NestedRow[] = []
  let hidden: SessionGraphStripItem[] = []
  const flush = () => {
    if (hidden.length === 1) {
      rows.push({ id: hidden[0]!.id, item: hidden[0]! })
    } else if (hidden.length > 1) {
      rows.push({ id: `fold:${hidden[0]!.id}`, folded: hidden })
    }
    hidden = []
  }
  items.forEach((item, i) => {
    if (keep.has(i)) {
      flush()
      rows.push({ id: item.id, item })
    } else {
      hidden.push(item)
    }
  })
  flush()
  return rows
}

export function resolveNestedRow(
  rows: readonly NestedRow[],
  child: Pick<NestedNode, 'kind' | 'forkMessageId'>,
  aliases?: Record<string, string>,
): number {
  if (child.kind === 'more') return rows.length > 0 ? rows.length - 1 : -1
  const fork = child.forkMessageId
  if (!fork) return -1
  const target = aliases?.[fork] ?? fork
  const found = rows.findIndex(
    (row) =>
      row.item?.messageId === target ||
      row.item?.id === target ||
      row.folded?.some((item) => item.messageId === target || item.id === target),
  )
  if (found >= 0) return found
  return rows.length > 0 ? rows.length - 1 : -1
}
