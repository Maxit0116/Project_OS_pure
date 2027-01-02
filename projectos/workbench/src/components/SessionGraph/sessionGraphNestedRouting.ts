import type { NestedDirection } from './sessionGraphNested'
import type { NestedCardLayout, NestedEdge, NestedPoint } from './sessionGraphNestedLayout'

export type NestedRouteKind = 'straight' | 'curve' | 'detour'

export interface NestedRoute {
  path: string
  kind: NestedRouteKind
  points: NestedPoint[]
  hits: number
}

type Rect = Pick<NestedCardLayout, 'x' | 'y' | 'width' | 'height'>

function cubic(a: NestedPoint, b: NestedPoint, c: NestedPoint, d: NestedPoint): NestedPoint[] {
  const points: NestedPoint[] = []
  for (let i = 0; i <= 16; i++) {
    const t = i / 16
    const u = 1 - t
    points.push({
      x: u ** 3 * a.x + 3 * u ** 2 * t * b.x + 3 * u * t ** 2 * c.x + t ** 3 * d.x,
      y: u ** 3 * a.y + 3 * u ** 2 * t * b.y + 3 * u * t ** 2 * c.y + t ** 3 * d.y,
    })
  }
  return points
}

function segmentHits(a: NestedPoint, b: NestedPoint, r: Rect): boolean {
  // Liang–Barsky clipping against the interior of the card.
  let t0 = 0
  let t1 = 1
  const dx = b.x - a.x
  const dy = b.y - a.y
  const checks = [
    [-dx, a.x - (r.x + 1)],
    [dx, r.x + r.width - 1 - a.x],
    [-dy, a.y - (r.y + 1)],
    [dy, r.y + r.height - 1 - a.y],
  ] as const
  for (const [p, q] of checks) {
    if (Math.abs(p) < 1e-9) {
      if (q < 0) return false
    } else {
      const t = q / p
      if (p < 0) {
        if (t > t1) return false
        if (t > t0) t0 = t
      } else {
        if (t < t0) return false
        if (t < t1) t1 = t
      }
    }
  }
  return t1 - t0 > 1e-6
}

export function nestedRouteHits(points: readonly NestedPoint[], obstacles: readonly Rect[]): number {
  let hits = 0
  for (const obstacle of obstacles) {
    for (let i = 1; i < points.length; i++) {
      if (segmentHits(points[i - 1]!, points[i]!, obstacle)) {
        hits++
        break
      }
    }
  }
  return hits
}

function rounded(points: NestedPoint[]): string {
  if (points.length < 2) return ''
  let path = `M ${points[0]!.x} ${points[0]!.y}`
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1]!
    const p = points[i]!
    const next = points[i + 1]!
    const before = Math.hypot(p.x - prev.x, p.y - prev.y)
    const after = Math.hypot(next.x - p.x, next.y - p.y)
    const radius = Math.min(10, before / 2, after / 2)
    if (radius < 0.1) {
      path += ` L ${p.x} ${p.y}`
      continue
    }
    const a = {
      x: p.x + ((prev.x - p.x) / before) * radius,
      y: p.y + ((prev.y - p.y) / before) * radius,
    }
    const b = {
      x: p.x + ((next.x - p.x) / after) * radius,
      y: p.y + ((next.y - p.y) / after) * radius,
    }
    path += ` L ${a.x} ${a.y} Q ${p.x} ${p.y} ${b.x} ${b.y}`
  }
  const last = points[points.length - 1]!
  return `${path} L ${last.x} ${last.y}`
}

export function nestedConnectionCost(
  direction: NestedDirection,
  a: NestedPoint,
  b: NestedPoint,
): number {
  const main = direction === 'below' ? b.y - a.y : b.x - a.x
  const offset = direction === 'below' ? b.x - a.x : b.y - a.y
  if (Math.abs(offset) <= 4 && main >= 0) return 0
  const ratio = Math.abs(offset) / Math.max(24, Math.abs(main))
  return 0.08 + 1.4 * Math.min(ratio, 4) ** 2
}

export function routeNestedEdge(
  edge: NestedEdge,
  cards: Record<string, NestedCardLayout>,
  scrollTop = 0,
): NestedRoute | null {
  const source = cards[edge.source]
  const target = cards[edge.target]
  if (!source || !target) return null
  const direction = edge.direction ?? 'aside'
  let sourceY = edge.sourceY
  if (direction === 'aside' && source.scrollable) {
    sourceY = Math.min(source.height - 41, Math.max(43, sourceY - scrollTop))
  }
  const a = direction === 'below'
    ? { x: source.x + source.width / 2, y: source.y + source.height }
    : { x: source.x + source.width, y: source.y + sourceY }
  const b = direction === 'below'
    ? { x: target.x + target.width / 2, y: target.y }
    : { x: target.x, y: target.y + edge.targetY }

  const obstacles: Rect[] = []
  for (const [id, card] of Object.entries(cards)) {
    if (id !== edge.source && id !== edge.target) obstacles.push(card)
  }
  // Include endpoints only when a manually moved card reverses the connection.
  const reversed = direction === 'below' ? b.y < a.y : b.x < a.x
  if (reversed) obstacles.push(source, target)

  if (direction === 'below' ? Math.abs(a.x - b.x) <= 4 && !reversed : Math.abs(a.y - b.y) <= 4 && !reversed) {
    const points = [a, b]
    const hits = nestedRouteHits(points, obstacles)
    if (hits === 0) {
      // Keep the source anchored to its conversation row; a tiny difference is imperceptible.
      return { path: `M ${a.x} ${a.y} L ${b.x} ${b.y}`, kind: 'straight', points, hits }
    }
  }

  const bend = direction === 'below'
    ? Math.max(28, Math.abs(b.y - a.y) / 2)
    : Math.max(28, Math.abs(b.x - a.x) / 2)
  const c1 = direction === 'below' ? { x: a.x, y: a.y + bend } : { x: a.x + bend, y: a.y }
  const c2 = direction === 'below' ? { x: b.x, y: b.y - bend } : { x: b.x - bend, y: b.y }
  const curve = cubic(a, c1, c2, b)
  const curveHits = nestedRouteHits(curve, obstacles)
  const primary: NestedRoute = {
    path: `M ${a.x} ${a.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${b.x} ${b.y}`,
    kind: 'curve',
    points: curve,
    hits: curveHits,
  }
  if (curveHits === 0) return primary

  const start = direction === 'below' ? { x: a.x, y: a.y + 20 } : { x: a.x + 20, y: a.y }
  const end = direction === 'below' ? { x: b.x, y: b.y - 20 } : { x: b.x - 20, y: b.y }
  const candidates: NestedPoint[][] = []
  const xs = new Set<number>([start.x, end.x, (start.x + end.x) / 2])
  const ys = new Set<number>([start.y, end.y, (start.y + end.y) / 2])
  for (const r of obstacles) {
    xs.add(r.x - 16)
    xs.add(r.x + r.width + 16)
    ys.add(r.y - 16)
    ys.add(r.y + r.height + 16)
  }
  for (const x of xs) candidates.push([a, start, { x, y: start.y }, { x, y: end.y }, end, b])
  for (const y of ys) candidates.push([a, start, { x: start.x, y }, { x: end.x, y }, end, b])

  let best = primary
  let bestCost = primary.hits * 10000 + pathLength(primary.points)
  for (const points of candidates) {
    const hits = nestedRouteHits(points, obstacles)
    const cost = hits * 10000 + pathLength(points) + 40
    if (cost < bestCost) {
      bestCost = cost
      best = { path: rounded(points), kind: 'detour', points, hits }
    }
  }
  return best
}

function pathLength(points: readonly NestedPoint[]): number {
  let length = 0
  for (let i = 1; i < points.length; i++) {
    length += Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y)
  }
  return length
}

function cross(a: NestedPoint, b: NestedPoint, c: NestedPoint): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
}

export function nestedRoutesCross(a: NestedRoute, b: NestedRoute): boolean {
  const bounds = (r: NestedRoute) => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (const p of r.points) {
      minX = Math.min(minX, p.x)
      minY = Math.min(minY, p.y)
      maxX = Math.max(maxX, p.x)
      maxY = Math.max(maxY, p.y)
    }
    return { minX, minY, maxX, maxY }
  }
  const x = bounds(a)
  const y = bounds(b)
  if (x.maxX < y.minX || y.maxX < x.minX || x.maxY < y.minY || y.maxY < x.minY) return false
  for (let i = 1; i < a.points.length; i++) {
    for (let j = 1; j < b.points.length; j++) {
      const p1 = a.points[i - 1]!, p2 = a.points[i]!
      const q1 = b.points[j - 1]!, q2 = b.points[j]!
      if (
        cross(p1, p2, q1) * cross(p1, p2, q2) < 0 &&
        cross(q1, q2, p1) * cross(q1, q2, p2) < 0
      ) return true
    }
  }
  return false
}
