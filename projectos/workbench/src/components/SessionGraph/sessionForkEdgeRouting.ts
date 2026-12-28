import {
  SESSION_FORK_ASIDE_GAP,
  SESSION_FORK_BELOW_GAP,
  SESSION_NODE_CLEARANCE,
  type SessionForkPlacement,
  type SessionNodeBounds,
} from './sessionForkLayout'
import { SESSION_NODE_HEIGHT, SESSION_NODE_WIDTH } from './sessionGraphNodeMetrics'

export interface SessionForkEdgePath {
  path: string
  /** True when the stroke uses the horizontal aside routing. */
  aside: boolean
}

export interface SessionForkEdgeRouteContext {
  /**
   * How many siblings share this edge's continuation role.
   * Aside stays straight only when the parent has a single child.
   * Below stays straight only when the parent has a single below child.
   */
  continuationCount?: number
  /** Paths already committed on the canvas, used to avoid crossings. */
  routedPaths?: readonly string[]
}

export interface SessionForkEdgeRouteRequest {
  sourceId: string
  targetId: string
  source: { x: number; y: number }
  target: { x: number; y: number }
  sourceHeight: number
  targetHeight: number
  placement?: Pick<SessionForkPlacement, 'forkLayout' | 'forkAnchorOffsetY'> | null
  continuationCount?: number
}

interface Point {
  x: number
  y: number
}

const ALIGN_EPSILON = 3
const ENDPOINT_SLACK = 14
const CURVE_SAMPLES = 18
const CORNER_RADIUS = 10
const OVERLAP_LIMIT = 10

function nearlyEqual(a: number, b: number, epsilon = ALIGN_EPSILON): boolean {
  return Math.abs(a - b) <= epsilon
}

function cubicPoint(
  p0: Point,
  p1: Point,
  p2: Point,
  p3: Point,
  t: number,
): Point {
  const u = 1 - t
  return {
    x:
      u * u * u * p0.x +
      3 * u * u * t * p1.x +
      3 * u * t * t * p2.x +
      t * t * t * p3.x,
    y:
      u * u * u * p0.y +
      3 * u * u * t * p1.y +
      3 * u * t * t * p2.y +
      t * t * t * p3.y,
  }
}

function quadraticPoint(p0: Point, p1: Point, p2: Point, t: number): Point {
  const u = 1 - t
  return {
    x: u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x,
    y: u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y,
  }
}

function pushSample(points: Point[], point: Point): void {
  const prev = points[points.length - 1]
  if (prev && nearlyEqual(prev.x, point.x, 0.4) && nearlyEqual(prev.y, point.y, 0.4)) {
    return
  }
  points.push(point)
}

/** Sample an SVG path made of M / L / Q / C commands. */
export function sampleSessionForkEdgePath(path: string): Point[] {
  const tokens = path.match(/[MLQC]|-?\d+(?:\.\d+)?/g) ?? []
  const points: Point[] = []
  let index = 0
  let cursor: Point | null = null

  const readPoint = (): Point => {
    const x = Number(tokens[index++] ?? 0)
    const y = Number(tokens[index++] ?? 0)
    return { x, y }
  }

  while (index < tokens.length) {
    const command = tokens[index++]
    if (command === 'M') {
      cursor = readPoint()
      pushSample(points, cursor)
      continue
    }
    if (!cursor) break
    if (command === 'L') {
      const end = readPoint()
      const dist = Math.hypot(end.x - cursor.x, end.y - cursor.y)
      const steps = Math.max(1, Math.ceil(dist / 8))
      for (let step = 1; step <= steps; step++) {
        const t = step / steps
        pushSample(points, {
          x: cursor.x + (end.x - cursor.x) * t,
          y: cursor.y + (end.y - cursor.y) * t,
        })
      }
      cursor = end
      continue
    }
    if (command === 'Q') {
      const control = readPoint()
      const end = readPoint()
      for (let step = 1; step <= 8; step++) {
        pushSample(points, quadraticPoint(cursor, control, end, step / 8))
      }
      cursor = end
      continue
    }
    if (command === 'C') {
      const c1 = readPoint()
      const c2 = readPoint()
      const end = readPoint()
      const span = Math.hypot(end.x - cursor.x, end.y - cursor.y)
      const steps = Math.max(CURVE_SAMPLES, Math.ceil(span / 8))
      for (let step = 1; step <= steps; step++) {
        pushSample(points, cubicPoint(cursor, c1, c2, end, step / steps))
      }
      cursor = end
    }
  }
  return points
}

interface Bounds {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

interface PathChunk extends Bounds {
  from: number
  to: number
}

interface PathGeometry extends Bounds {
  points: Point[]
  chunks: PathChunk[]
  length: number
}

const geometryCache = new Map<string, PathGeometry>()
const GEOMETRY_CACHE_LIMIT = 2048
const CHUNK_SIZE = 16

function boundsOf(points: readonly Point[], from: number, to: number): Bounds {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (let i = from; i <= to; i++) {
    const point = points[i]!
    if (point.x < minX) minX = point.x
    if (point.y < minY) minY = point.y
    if (point.x > maxX) maxX = point.x
    if (point.y > maxY) maxY = point.y
  }
  return { minX, minY, maxX, maxY }
}

function pathGeometry(path: string): PathGeometry {
  const cached = geometryCache.get(path)
  if (cached) return cached
  const points = sampleSessionForkEdgePath(path)
  const chunks: PathChunk[] = []
  let length = 0
  for (let i = 1; i < points.length; i++) {
    length += Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y)
  }
  for (let from = 0; from < points.length - 1; from += CHUNK_SIZE) {
    const to = Math.min(points.length - 1, from + CHUNK_SIZE)
    chunks.push({ ...boundsOf(points, from, to), from, to })
  }
  const geometry = { ...boundsOf(points, 0, points.length - 1), points, chunks, length }
  if (geometryCache.size >= GEOMETRY_CACHE_LIMIT) {
    const oldest = geometryCache.keys().next().value
    if (oldest !== undefined) geometryCache.delete(oldest)
  }
  geometryCache.set(path, geometry)
  return geometry
}

// Axis-aligned overlap detection allows small deviations between segments.
const SEPARATION_MARGIN = 8

function separated(a: Bounds, b: Bounds): boolean {
  return (
    a.maxX + SEPARATION_MARGIN < b.minX ||
    b.maxX + SEPARATION_MARGIN < a.minX ||
    a.maxY + SEPARATION_MARGIN < b.minY ||
    b.maxY + SEPARATION_MARGIN < a.minY
  )
}

function pointInBounds(point: Point, bounds: SessionNodeBounds, pad: number): boolean {
  return (
    point.x > bounds.x - pad &&
    point.x < bounds.x + bounds.width + pad &&
    point.y > bounds.y - pad &&
    point.y < bounds.y + bounds.height + pad
  )
}

function nearPoint(point: Point, target: Point, slack: number): boolean {
  return Math.hypot(point.x - target.x, point.y - target.y) <= slack
}

export function sessionForkPathHitsBounds(
  path: string,
  obstacles: readonly SessionNodeBounds[],
  pad = 3,
): boolean {
  const geometry = pathGeometry(path)
  const points = geometry.points
  if (points.length < 2) return false
  const start = points[0]!
  const end = points[points.length - 1]!
  const relevant = obstacles.filter(
    (obstacle) =>
      geometry.maxX > obstacle.x - pad &&
      geometry.minX < obstacle.x + obstacle.width + pad &&
      geometry.maxY > obstacle.y - pad &&
      geometry.minY < obstacle.y + obstacle.height + pad,
  )
  if (relevant.length === 0) return false
  for (const point of points) {
    if (nearPoint(point, start, 12) || nearPoint(point, end, 12)) continue
    for (const obstacle of relevant) {
      if (pointInBounds(point, obstacle, pad)) return true
    }
  }
  return false
}

function orient(a: Point, b: Point, c: Point): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
}

function onSegment(a: Point, b: Point, c: Point): boolean {
  return (
    Math.min(a.x, b.x) - 0.5 <= c.x &&
    c.x <= Math.max(a.x, b.x) + 0.5 &&
    Math.min(a.y, b.y) - 0.5 <= c.y &&
    c.y <= Math.max(a.y, b.y) + 0.5
  )
}

function segmentsIntersect(a: Point, b: Point, c: Point, d: Point): boolean {
  const o1 = orient(a, b, c)
  const o2 = orient(a, b, d)
  const o3 = orient(c, d, a)
  const o4 = orient(c, d, b)
  if (o1 === 0 && onSegment(a, b, c)) return true
  if (o2 === 0 && onSegment(a, b, d)) return true
  if (o3 === 0 && onSegment(c, d, a)) return true
  if (o4 === 0 && onSegment(c, d, b)) return true
  return o1 > 0 !== o2 > 0 && o3 > 0 !== o4 > 0
}

function segmentOverlapLength(a: Point, b: Point, c: Point, d: Point): number {
  const axisAligned =
    (nearlyEqual(a.x, b.x, 1.5) && nearlyEqual(c.x, d.x, 1.5) && nearlyEqual(a.x, c.x, 2)) ||
    (nearlyEqual(a.y, b.y, 1.5) && nearlyEqual(c.y, d.y, 1.5) && nearlyEqual(a.y, c.y, 2))
  if (!axisAligned) return 0
  if (nearlyEqual(a.x, b.x, 1.5)) {
    const top = Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y))
    const bottom = Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y))
    return Math.max(0, bottom - top)
  }
  const left = Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x))
  const right = Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x))
  return Math.max(0, right - left)
}

function sharedEndpointSlack(
  hit: Point,
  start: Point,
  end: Point,
  otherStart: Point,
  otherEnd: Point,
): boolean {
  const pairs: Array<[Point, Point]> = [
    [start, otherStart],
    [start, otherEnd],
    [end, otherStart],
    [end, otherEnd],
  ]
  return pairs.some(
    ([left, right]) =>
      nearPoint(left, right, ENDPOINT_SLACK) &&
      (nearPoint(hit, left, ENDPOINT_SLACK) || nearPoint(hit, right, ENDPOINT_SLACK)),
  )
}

function pathConflictScore(
  path: string,
  routedPaths: readonly string[],
  limit = Number.POSITIVE_INFINITY,
): number {
  if (routedPaths.length === 0) return 0
  const geometry = pathGeometry(path)
  const points = geometry.points
  if (points.length < 2) return 0
  const start = points[0]!
  const end = points[points.length - 1]!
  let score = 0

  for (const otherPath of routedPaths) {
    const otherGeometry = pathGeometry(otherPath)
    const other = otherGeometry.points
    if (other.length < 2 || separated(geometry, otherGeometry)) continue
    const otherStart = other[0]!
    const otherEnd = other[other.length - 1]!
    for (const chunk of geometry.chunks) {
      if (separated(chunk, otherGeometry)) continue
      for (const otherChunk of otherGeometry.chunks) {
        if (separated(chunk, otherChunk)) continue
        for (let i = chunk.from; i < chunk.to; i++) {
          const a = points[i]!
          const b = points[i + 1]!
          const minX = Math.min(a.x, b.x) - SEPARATION_MARGIN
          const maxX = Math.max(a.x, b.x) + SEPARATION_MARGIN
          const minY = Math.min(a.y, b.y) - SEPARATION_MARGIN
          const maxY = Math.max(a.y, b.y) + SEPARATION_MARGIN
          if (
            maxX < otherChunk.minX ||
            minX > otherChunk.maxX ||
            maxY < otherChunk.minY ||
            minY > otherChunk.maxY
          ) continue
          for (let j = otherChunk.from; j < otherChunk.to; j++) {
            const c = other[j]!
            const d = other[j + 1]!
            if (
              (c.x > maxX && d.x > maxX) ||
              (c.x < minX && d.x < minX) ||
              (c.y > maxY && d.y > maxY) ||
              (c.y < minY && d.y < minY)
            ) continue
            const overlap = segmentOverlapLength(a, b, c, d)
            if (overlap > OVERLAP_LIMIT) {
              const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
              if (!sharedEndpointSlack(mid, start, end, otherStart, otherEnd)) {
                score += 1000 + overlap
              }
            } else if (segmentsIntersect(a, b, c, d)) {
              const hit = {
                x: (a.x + b.x + c.x + d.x) / 4,
                y: (a.y + b.y + c.y + d.y) / 4,
              }
              if (!sharedEndpointSlack(hit, start, end, otherStart, otherEnd)) {
                score += 5000
              }
            }
            if (score >= limit) return score
          }
        }
      }
    }
  }
  return score
}

function pathLength(path: string): number {
  return pathGeometry(path).length
}

function straightPath(x1: number, y1: number, x2: number, y2: number): string {
  return `M ${x1} ${y1} L ${x2} ${y2}`
}

function asideCurvePath(x1: number, y1: number, x2: number, y2: number): string {
  const bend = Math.max(28, SESSION_FORK_ASIDE_GAP * 0.55)
  return `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`
}

function belowCurvePath(x1: number, y1: number, x2: number, y2: number): string {
  const mid = (y1 + y2) / 2
  return `M ${x1} ${y1} C ${x1} ${mid}, ${x2} ${mid}, ${x2} ${y2}`
}

function compactPolyline(points: Point[]): Point[] {
  const compact: Point[] = []
  for (const point of points) {
    const prev = compact[compact.length - 1]
    if (prev && nearlyEqual(prev.x, point.x, 0.4) && nearlyEqual(prev.y, point.y, 0.4)) {
      continue
    }
    compact.push(point)
  }
  let changed = true
  while (changed && compact.length >= 3) {
    changed = false
    for (let i = 1; i < compact.length - 1; i++) {
      const prev = compact[i - 1]!
      const curr = compact[i]!
      const next = compact[i + 1]!
      const collinear =
        (nearlyEqual(prev.x, curr.x, 0.8) && nearlyEqual(curr.x, next.x, 0.8)) ||
        (nearlyEqual(prev.y, curr.y, 0.8) && nearlyEqual(curr.y, next.y, 0.8))
      const reverse =
        (nearlyEqual(prev.x, next.x, 0.8) && nearlyEqual(prev.y, next.y, 0.8)) ||
        Math.hypot(next.x - prev.x, next.y - prev.y) < 1
      if (collinear || reverse) {
        compact.splice(i, 1)
        changed = true
        break
      }
    }
  }
  return compact
}

function roundedPolylinePath(points: Point[], radius = CORNER_RADIUS): string {
  const compact = compactPolyline(points)
  if (compact.length === 0) return ''
  if (compact.length === 1) return `M ${compact[0]!.x} ${compact[0]!.y}`
  if (compact.length === 2) {
    return straightPath(compact[0]!.x, compact[0]!.y, compact[1]!.x, compact[1]!.y)
  }

  const parts = [`M ${compact[0]!.x} ${compact[0]!.y}`]
  for (let i = 1; i < compact.length - 1; i++) {
    const prev = compact[i - 1]!
    const curr = compact[i]!
    const next = compact[i + 1]!
    const inLen = Math.hypot(curr.x - prev.x, curr.y - prev.y)
    const outLen = Math.hypot(next.x - curr.x, next.y - curr.y)
    const corner = Math.min(radius, inLen / 2, outLen / 2)
    if (corner < 2 || inLen === 0 || outLen === 0) {
      parts.push(`L ${curr.x} ${curr.y}`)
      continue
    }
    const before = {
      x: curr.x - ((curr.x - prev.x) / inLen) * corner,
      y: curr.y - ((curr.y - prev.y) / inLen) * corner,
    }
    const after = {
      x: curr.x + ((next.x - curr.x) / outLen) * corner,
      y: curr.y + ((next.y - curr.y) / outLen) * corner,
    }
    parts.push(`L ${before.x} ${before.y}`)
    parts.push(`Q ${curr.x} ${curr.y} ${after.x} ${after.y}`)
  }
  const last = compact[compact.length - 1]!
  parts.push(`L ${last.x} ${last.y}`)
  return parts.join(' ')
}

function resolveUseAside(
  source: { x: number; y: number },
  target: { x: number; y: number },
  sourceHeight: number,
  placement?: Pick<SessionForkPlacement, 'forkLayout' | 'forkAnchorOffsetY'> | null,
): boolean {
  const srcH = Math.max(SESSION_NODE_HEIGHT, sourceHeight)
  const parentRight = source.x + SESSION_NODE_WIDTH
  const parentBottom = source.y + srcH
  const parentCx = source.x + SESSION_NODE_WIDTH / 2
  const childCx = target.x + SESSION_NODE_WIDTH / 2
  const dx = childCx - parentCx
  const clearlyRight = target.x >= parentRight + 8
  const clearlyBelow = target.y >= parentBottom - 8
  const geometryAside =
    target.x >= source.x + SESSION_NODE_WIDTH * 0.55 && dx > SESSION_NODE_WIDTH * 0.25

  let useAside = geometryAside
  if (placement?.forkLayout === 'aside' && clearlyRight) {
    useAside = true
  } else if (placement?.forkLayout === 'below' && clearlyBelow && !clearlyRight) {
    useAside = false
  } else if (placement?.forkLayout === 'aside' && clearlyBelow && !clearlyRight) {
    useAside = false
  }
  return useAside
}

function asidePorts(
  source: { x: number; y: number },
  target: { x: number; y: number },
  sourceHeight: number,
  targetHeight: number,
  placement?: Pick<SessionForkPlacement, 'forkLayout' | 'forkAnchorOffsetY'> | null,
): { x1: number; y1: number; x2: number; y2: number } {
  const srcH = Math.max(SESSION_NODE_HEIGHT, sourceHeight)
  const tgtH = Math.max(SESSION_NODE_HEIGHT, targetHeight)
  const rawAnchor =
    typeof placement?.forkAnchorOffsetY === 'number'
      ? placement.forkAnchorOffsetY
      : srcH / 2
  const anchorY = Math.min(Math.max(8, rawAnchor), Math.max(8, srcH - 8))
  return {
    x1: source.x + SESSION_NODE_WIDTH,
    y1: source.y + anchorY,
    x2: target.x,
    y2: target.y + tgtH / 2,
  }
}

function belowPorts(
  source: { x: number; y: number },
  target: { x: number; y: number },
  sourceHeight: number,
): { x1: number; y1: number; x2: number; y2: number } {
  const srcH = Math.max(SESSION_NODE_HEIGHT, sourceHeight)
  return {
    x1: source.x + SESSION_NODE_WIDTH / 2,
    y1: source.y + srcH,
    x2: target.x + SESSION_NODE_WIDTH / 2,
    y2: target.y,
  }
}

function preferredPath(
  ports: { x1: number; y1: number; x2: number; y2: number },
  aside: boolean,
  continuationCount: number,
): string {
  const aligned = aside
    ? nearlyEqual(ports.y1, ports.y2)
    : nearlyEqual(ports.x1, ports.x2)
  if (continuationCount <= 1 && aligned) {
    return straightPath(ports.x1, ports.y1, ports.x2, ports.y2)
  }
  return aside
    ? asideCurvePath(ports.x1, ports.y1, ports.x2, ports.y2)
    : belowCurvePath(ports.x1, ports.y1, ports.x2, ports.y2)
}

function asideDetourCandidates(
  ports: { x1: number; y1: number; x2: number; y2: number },
  blockers: readonly SessionNodeBounds[],
): string[] {
  const firstGutter = ports.x1 + SESSION_FORK_ASIDE_GAP / 2
  const lastGutter = Math.max(firstGutter, ports.x2 - SESSION_FORK_ASIDE_GAP / 2)
  const channels = new Set<number>([ports.y1, ports.y2])
  const spanTop = Math.min(ports.y1, ports.y2) - SESSION_NODE_CLEARANCE
  const spanBottom = Math.max(ports.y1, ports.y2) + SESSION_NODE_CLEARANCE
  const spanLeft = Math.min(ports.x1, ports.x2) - SESSION_NODE_WIDTH
  const spanRight = Math.max(ports.x1, ports.x2) + SESSION_NODE_WIDTH
  const relevant = blockers.filter(
    (obstacle) =>
      obstacle.x < spanRight &&
      obstacle.x + obstacle.width > spanLeft &&
      obstacle.y < spanBottom &&
      obstacle.y + obstacle.height > spanTop,
  )
  for (const obstacle of relevant) {
    channels.add(obstacle.y - SESSION_NODE_CLEARANCE / 2)
    channels.add(obstacle.y + obstacle.height + SESSION_NODE_CLEARANCE / 2)
  }
  if (relevant.length > 0) {
    const top = Math.min(...relevant.map((item) => item.y))
    const bottom = Math.max(...relevant.map((item) => item.y + item.height))
    channels.add(top - SESSION_NODE_CLEARANCE)
    channels.add(bottom + SESSION_NODE_CLEARANCE)
  }

  const rails = new Set<number>()
  const addRail = (railX: number) => {
    if (Math.abs(railX - firstGutter) < 8 || Math.abs(railX - lastGutter) < 8) return
    rails.add(railX)
  }
  if (relevant.length > 0) {
    addRail(Math.min(...relevant.map((item) => item.x)) - SESSION_NODE_CLEARANCE / 2)
    addRail(
      Math.max(...relevant.map((item) => item.x + item.width)) +
        SESSION_NODE_CLEARANCE / 2,
    )
  }
  for (const obstacle of relevant) {
    addRail(obstacle.x - SESSION_NODE_CLEARANCE / 2)
    addRail(obstacle.x + obstacle.width + SESSION_NODE_CLEARANCE / 2)
  }

  const paths: string[] = []
  for (const channelY of channels) {
    paths.push(
      roundedPolylinePath([
        { x: ports.x1, y: ports.y1 },
        { x: firstGutter, y: ports.y1 },
        { x: firstGutter, y: channelY },
        { x: lastGutter, y: channelY },
        { x: lastGutter, y: ports.y2 },
        { x: ports.x2, y: ports.y2 },
      ]),
    )
    for (const railX of rails) {
      paths.push(
        roundedPolylinePath([
          { x: ports.x1, y: ports.y1 },
          { x: firstGutter, y: ports.y1 },
          { x: railX, y: ports.y1 },
          { x: railX, y: channelY },
          { x: lastGutter, y: channelY },
          { x: lastGutter, y: ports.y2 },
          { x: ports.x2, y: ports.y2 },
        ]),
      )
      paths.push(
        roundedPolylinePath([
          { x: ports.x1, y: ports.y1 },
          { x: firstGutter, y: ports.y1 },
          { x: firstGutter, y: channelY },
          { x: railX, y: channelY },
          { x: railX, y: ports.y2 },
          { x: lastGutter, y: ports.y2 },
          { x: ports.x2, y: ports.y2 },
        ]),
      )
    }
  }
  return paths
}

function overlapsSpan(
  blocker: SessionNodeBounds,
  spanLeft: number,
  spanRight: number,
): boolean {
  return blocker.x < spanRight && blocker.x + blocker.width > spanLeft
}

function gapBelowPort(
  portY: number,
  fallback: number,
  blockers: readonly SessionNodeBounds[],
  spanLeft: number,
  spanRight: number,
): number {
  const tops = blockers
    .filter(
      (blocker) =>
        overlapsSpan(blocker, spanLeft, spanRight) && blocker.y >= portY - 1,
    )
    .map((blocker) => blocker.y)
  if (tops.length === 0) return fallback
  const nearest = Math.min(...tops)
  if (nearest <= portY + 4) return fallback
  return (portY + nearest) / 2
}

function gapAbovePort(
  portY: number,
  fallback: number,
  blockers: readonly SessionNodeBounds[],
  spanLeft: number,
  spanRight: number,
): number {
  const bottoms = blockers
    .filter(
      (blocker) =>
        overlapsSpan(blocker, spanLeft, spanRight) &&
        blocker.y + blocker.height <= portY + 1,
    )
    .map((blocker) => blocker.y + blocker.height)
  if (bottoms.length === 0) return fallback
  const nearest = Math.max(...bottoms)
  if (nearest >= portY - 4) return fallback
  return (nearest + portY) / 2
}

function belowDetourCandidates(
  ports: { x1: number; y1: number; x2: number; y2: number },
  source: { x: number; y: number },
  target: { x: number; y: number },
  blockers: readonly SessionNodeBounds[],
): string[] {
  const downward = ports.y2 >= ports.y1
  const gap = Math.abs(ports.y2 - ports.y1)
  const stub = Math.min(SESSION_FORK_BELOW_GAP / 2, Math.max(8, gap / 2))
  const columnLeft = Math.min(source.x, target.x)
  const columnRight = Math.max(
    source.x + SESSION_NODE_WIDTH,
    target.x + SESSION_NODE_WIDTH,
  )
  const exitY = downward
    ? gapBelowPort(ports.y1, ports.y1 + stub, blockers, columnLeft, columnRight)
    : gapAbovePort(ports.y1, ports.y1 - stub, blockers, columnLeft, columnRight)
  const enterY = downward
    ? gapAbovePort(ports.y2, ports.y2 - stub, blockers, columnLeft, columnRight)
    : gapBelowPort(ports.y2, ports.y2 + stub, blockers, columnLeft, columnRight)
  const spanTop = Math.min(ports.y1, ports.y2)
  const spanBottom = Math.max(ports.y1, ports.y2)
  const spanBlockers = blockers.filter(
    (obstacle) =>
      obstacle.y < spanBottom && obstacle.y + obstacle.height > spanTop,
  )

  let leftBound = Math.min(source.x, target.x)
  let rightBound = Math.max(
    source.x + SESSION_NODE_WIDTH,
    target.x + SESSION_NODE_WIDTH,
  )
  for (const obstacle of spanBlockers) {
    leftBound = Math.min(leftBound, obstacle.x)
    rightBound = Math.max(rightBound, obstacle.x + obstacle.width)
  }

  const gutters = new Set<number>([
    leftBound - SESSION_NODE_CLEARANCE / 2,
    rightBound + SESSION_NODE_CLEARANCE / 2,
    leftBound - SESSION_NODE_CLEARANCE,
    rightBound + SESSION_NODE_CLEARANCE,
  ])
  for (const obstacle of spanBlockers) {
    gutters.add(obstacle.x - SESSION_NODE_CLEARANCE / 2)
    gutters.add(obstacle.x + obstacle.width + SESSION_NODE_CLEARANCE / 2)
  }

  const paths: string[] = []
  for (const gutterX of gutters) {
    paths.push(
      roundedPolylinePath([
        { x: ports.x1, y: ports.y1 },
        { x: ports.x1, y: exitY },
        { x: gutterX, y: exitY },
        { x: gutterX, y: enterY },
        { x: ports.x2, y: enterY },
        { x: ports.x2, y: ports.y2 },
      ]),
    )
  }
  return paths
}

function choosePath(
  candidates: string[],
  blockers: readonly SessionNodeBounds[],
  routedPaths: readonly string[],
): string {
  let best = candidates[0] ?? ''
  let bestScore = Number.POSITIVE_INFINITY
  const seen = new Set<string>()
  for (const candidate of candidates) {
    if (!candidate || seen.has(candidate)) continue
    seen.add(candidate)
    const cardHit = sessionForkPathHitsBounds(candidate, blockers) ? 1_000_000 : 0
    const base = cardHit + pathLength(candidate)
    if (base >= bestScore) continue
    const conflict = pathConflictScore(candidate, routedPaths, bestScore - base + 1)
    const score = cardHit + conflict + pathLength(candidate)
    if (score < bestScore) {
      best = candidate
      bestScore = score
    }
  }
  return best
}

function buildEdgeCandidates(
  source: { x: number; y: number },
  target: { x: number; y: number },
  sourceHeight: number,
  targetHeight: number,
  placement: Pick<SessionForkPlacement, 'forkLayout' | 'forkAnchorOffsetY'> | null | undefined,
  continuationCount: number,
  obstacles: readonly SessionNodeBounds[],
): { aside: boolean; candidates: string[]; blockers: readonly SessionNodeBounds[] } {
  const aside = resolveUseAside(source, target, sourceHeight, placement)
  const ports = aside
    ? asidePorts(source, target, sourceHeight, targetHeight, placement)
    : belowPorts(source, target, sourceHeight)
  const blockers = obstacles
  const preferred = preferredPath(ports, aside, continuationCount)
  const candidates = [preferred]
  if (aside) {
    candidates.push(...asideDetourCandidates(ports, blockers))
  } else {
    candidates.push(belowCurvePath(ports.x1, ports.y1, ports.x2, ports.y2))
    candidates.push(...belowDetourCandidates(ports, source, target, blockers))
  }
  return { aside, candidates, blockers }
}

/**
 * Build one fork edge against rendered card bounds.
 * Straight only for a clean single continuation; otherwise the original curves.
 */
export function buildSessionForkEdgePath(
  source: { x: number; y: number },
  target: { x: number; y: number },
  sourceHeight: number,
  targetHeight: number,
  placement?: Pick<SessionForkPlacement, 'forkLayout' | 'forkAnchorOffsetY'> | null,
  obstacles: readonly SessionNodeBounds[] = [],
  context: SessionForkEdgeRouteContext = {},
): SessionForkEdgePath {
  const continuationCount = context.continuationCount ?? 1
  const routedPaths = context.routedPaths ?? []
  const { aside, candidates, blockers } = buildEdgeCandidates(
    source,
    target,
    sourceHeight,
    targetHeight,
    placement,
    continuationCount,
    obstacles,
  )
  const preferred = candidates[0]!
  if (
    !sessionForkPathHitsBounds(preferred, blockers) &&
    pathConflictScore(preferred, routedPaths) === 0
  ) {
    return { path: preferred, aside }
  }
  return {
    path: choosePath(candidates, blockers, routedPaths),
    aside,
  }
}

function routePriority(request: SessionForkEdgeRouteRequest, obstacles: readonly SessionNodeBounds[]): number {
  const aside = resolveUseAside(
    request.source,
    request.target,
    request.sourceHeight,
    request.placement,
  )
  const ports = aside
    ? asidePorts(
        request.source,
        request.target,
        request.sourceHeight,
        request.targetHeight,
        request.placement,
      )
    : belowPorts(request.source, request.target, request.sourceHeight)
  const continuationCount = request.continuationCount ?? 1
  const preferred = preferredPath(ports, aside, continuationCount)
  const blockers = obstacles
  const straight =
    continuationCount <= 1 &&
    (aside ? nearlyEqual(ports.y1, ports.y2) : nearlyEqual(ports.x1, ports.x2))
  const blocked = sessionForkPathHitsBounds(preferred, blockers)
  const length = Math.hypot(ports.x2 - ports.x1, ports.y2 - ports.y1)
  return (straight && !blocked ? 0 : blocked ? 2000 : 1000) + length
}

/**
 * Route every session edge together so later strokes can step around cards
 * and already drawn connectors. Longer clear paths beat crossings.
 */
export function routeSessionForkEdges(
  requests: readonly SessionForkEdgeRouteRequest[],
  obstacles: readonly SessionNodeBounds[] = [],
): Array<SessionForkEdgePath & { sourceId: string; targetId: string }> {
  const ordered = [...requests].sort(
    (a, b) =>
      routePriority(a, obstacles) - routePriority(b, obstacles) ||
      a.sourceId.localeCompare(b.sourceId) ||
      a.targetId.localeCompare(b.targetId),
  )
  const routedPaths: string[] = []
  const byKey = new Map<string, SessionForkEdgePath & { sourceId: string; targetId: string }>()

  for (const request of ordered) {
    const edge = buildSessionForkEdgePath(
      request.source,
      request.target,
      request.sourceHeight,
      request.targetHeight,
      request.placement,
      obstacles,
      {
        continuationCount: request.continuationCount ?? 1,
        routedPaths,
      },
    )
    routedPaths.push(edge.path)
    byKey.set(`${request.sourceId}->${request.targetId}`, {
      ...edge,
      sourceId: request.sourceId,
      targetId: request.targetId,
    })
  }

  return requests.flatMap((request) => {
    const edge = byKey.get(`${request.sourceId}->${request.targetId}`)
    return edge ? [edge] : []
  })
}
