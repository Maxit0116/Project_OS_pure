import type { C4Diagram } from './types'

const STORAGE_KEY = 'projectos:function-map:elk-layout-cache:v1'
const MAX_ENTRIES = 20

type CacheEntry = {
  hash: string
  diagram: C4Diagram
  touchedAt: number
}

const memoryLru = new Map<string, CacheEntry>()

function stableSort<T>(items: T[], key: (item: T) => string): T[] {
  return [...items].sort((a, b) => key(a).localeCompare(key(b)))
}

/** Deterministic layout input hash (ignores ephemeral render flags and output bounds). */
export function hashElkLayoutStructure(diagram: C4Diagram): string {
  const nodes = stableSort(diagram.nodes, (node) => node.id).map((node) => ({
    id: node.id,
    w: node.width,
    h: node.height,
    label: node.label,
    elementType: node.elementType ?? '',
    level: node.level ?? '',
    x: Math.round(node.position.x),
    y: Math.round(node.position.y),
  }))
  const edges = stableSort(diagram.edges, (edge) => edge.id).map((edge) => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
    relation: edge.relation,
    label: edge.label ?? '',
    technology: edge.technology ?? '',
  }))
  const boundaries = stableSort(diagram.boundaries, (boundary) => boundary.id).map(
    (boundary) => ({
      id: boundary.id,
      label: boundary.label,
      x: Math.round(boundary.position.x),
      y: Math.round(boundary.position.y),
      w: boundary.width,
      h: boundary.height,
    }),
  )
  const payload = JSON.stringify({
    level: diagram.level,
    nodes,
    edges,
    boundaries,
  })
  return fnv1a(payload)
}

function fnv1a(input: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(36)
}

function touchMemory(hash: string, entry: CacheEntry) {
  memoryLru.delete(hash)
  memoryLru.set(hash, { ...entry, touchedAt: Date.now() })
  while (memoryLru.size > MAX_ENTRIES) {
    const oldest = [...memoryLru.entries()].sort((a, b) => a[1].touchedAt - b[1].touchedAt)[0]
    if (!oldest) break
    memoryLru.delete(oldest[0])
  }
}

function readStorage(): CacheEntry[] {
  if (typeof localStorage === 'undefined') return []
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as { entries?: CacheEntry[] }
    return Array.isArray(parsed.entries) ? parsed.entries : []
  } catch {
    return []
  }
}

function writeStorage(entries: CacheEntry[]) {
  if (typeof localStorage === 'undefined') return
  try {
    const trimmed = [...entries]
      .sort((a, b) => b.touchedAt - a.touchedAt)
      .slice(0, MAX_ENTRIES)
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ entries: trimmed }))
  } catch {
    // Quota or private mode — memory cache still helps.
  }
}

function hydrateMemoryFromStorage(hash: string): CacheEntry | null {
  const entries = readStorage()
  const hit = entries.find((entry) => entry.hash === hash)
  if (!hit) return null
  touchMemory(hash, hit)
  return memoryLru.get(hash) ?? null
}

/** Overlay cached layout geometry onto the current diagram instance. */
export function mergeCachedElkLayout(base: C4Diagram, cached: C4Diagram): C4Diagram {
  const positionById = new Map(
    cached.nodes.map((node) => [node.id, { ...node.position }]),
  )
  const nodes = base.nodes.map((node) => {
    const position = positionById.get(node.id)
    return position ? { ...node, position } : node
  })
  return {
    ...base,
    nodes,
    boundaries: cached.boundaries.map((boundary) => ({ ...boundary })),
    bounds: { ...cached.bounds },
  }
}

export function peekElkLayoutCache(diagram: C4Diagram): C4Diagram | null {
  const hash = hashElkLayoutStructure(diagram)
  const memoryHit = memoryLru.get(hash)
  if (memoryHit) {
    touchMemory(hash, memoryHit)
    return mergeCachedElkLayout(diagram, memoryHit.diagram)
  }
  const storageHit = hydrateMemoryFromStorage(hash)
  if (storageHit) {
    return mergeCachedElkLayout(diagram, storageHit.diagram)
  }
  return null
}

export function storeElkLayoutCache(diagram: C4Diagram, laidOut: C4Diagram): void {
  const hash = hashElkLayoutStructure(diagram)
  const entry: CacheEntry = {
    hash,
    diagram: structuredClone(laidOut),
    touchedAt: Date.now(),
  }
  touchMemory(hash, entry)

  const entries = readStorage().filter((item) => item.hash !== hash)
  entries.push(entry)
  writeStorage(entries)
}

/** Test helper — clears in-memory and persisted ELK layout cache. */
export function clearElkLayoutCacheForTests(): void {
  memoryLru.clear()
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem(STORAGE_KEY)
    } catch {
      /* ignore */
    }
  }
}