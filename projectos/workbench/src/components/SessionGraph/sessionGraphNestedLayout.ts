import type { SessionGraphStripItem } from '@contracts/index'
import {
  foldNestedRows,
  nestedGapKey,
  resolveNestedRow,
  type NestedIndex,
  type NestedNode,
  type NestedProjection,
  type NestedDirection,
  type NestedRow,
} from './sessionGraphNested'
import { nestedConnectionCost, routeNestedEdge } from './sessionGraphNestedRouting'

export const NESTED_ROW_HEIGHT = 22
export const NESTED_HEADER = 35
export const NESTED_TOP = NESTED_HEADER + 2
export const NESTED_BOTTOM = 6 + 26 + 1
export const NESTED_MIN_WIDTH = 220
export const NESTED_MAX_WIDTH = 640
export const NESTED_MAX_HEIGHT = 1600
export const NESTED_COLUMN_GAP = 72
const NODE_GAP = 24
const PAD = 40

export interface NestedPoint {
  x: number
  y: number
}

export interface NestedCardSettings {
  width?: number
  height?: number
  gaps?: Record<string, number>
  /** Displacement inherited by visible descendants. */
  offset?: NestedPoint
  expanded?: boolean
}

export interface NestedViewport {
  x: number
  y: number
  scale: number
}

export interface NestedViewState {
  cards: Record<string, NestedCardSettings>
  viewport?: NestedViewport
  pages?: Record<string, number>
}

export interface NestedRowLayout {
  row: NestedRow
  /** Top relative to the outer card. */
  top: number
  height: number
}

export interface NestedCardLayout {
  x: number
  y: number
  width: number
  height: number
  minHeight: number
  rows: NestedRowLayout[]
  scrollable: boolean
}

export interface NestedEdge {
  source: string
  target: string
  sourceY: number
  targetY: number
  direction?: NestedDirection
}

export interface NestedLayout {
  cards: Record<string, NestedCardLayout>
  edges: NestedEdge[]
  minX: number
  minY: number
  maxX: number
  maxY: number
  choices?: Record<string, string>
}

export interface NestedLayoutOptions {
  viewportWidth?: number
  viewportHeight?: number
  previous?: NestedLayout | null
  draggingId?: string | null
}

export interface NestedContent {
  items: SessionGraphStripItem[]
  aliases?: Record<string, string>
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function textWidth(text: string): number {
  let width = 0
  for (const char of text) width += char.charCodeAt(0) > 255 ? 12 : 6.5
  return width
}

export function nestedRootHeight(count: number): number {
  return 40 + Math.max(1, count) * 36 + 32
}

interface Packed {
  positions: Record<string, NestedPoint>
  minX: number
  minY: number
  maxX: number
  maxY: number
}

interface Group {
  row: number
  children: NestedNode[]
  top: number
  bottom: number
  target: number
}

function boundsOf(positions: Record<string, NestedPoint>, cards: Record<string, NestedCardLayout>): Packed {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const [id, p] of Object.entries(positions)) {
    const card = cards[id]!
    minX = Math.min(minX, p.x)
    minY = Math.min(minY, p.y)
    maxX = Math.max(maxX, p.x + card.width)
    maxY = Math.max(maxY, p.y + card.height)
  }
  return { positions, minX, minY, maxX, maxY }
}

function shift(packed: Packed, dx: number, dy: number): Record<string, NestedPoint> {
  const result: Record<string, NestedPoint> = {}
  for (const [id, p] of Object.entries(packed.positions)) {
    result[id] = { x: p.x + dx, y: p.y + dy }
  }
  return result
}

export function layoutNestedGraph(
  index: NestedIndex,
  projection: NestedProjection,
  view: NestedViewState,
  content: Record<string, NestedContent>,
  overviewWidth = 1200,
  options: NestedLayoutOptions = {},
): NestedLayout {
  const cards: Record<string, NestedCardLayout> = {}
  const rowAnchors: Record<string, number> = {}

  if (!projection.focusId) {
    const roots = projection.nodes
    const widths = roots.map((root) => {
      const manual = view.cards[root.id]?.width
      return manual ? clamp(manual, NESTED_MIN_WIDTH, NESTED_MAX_WIDTH) : 288
    })

    const maxWidth = Math.max(288, ...widths)
    const columns = Math.max(
      1,
      Math.min(roots.length || 1, Math.floor((overviewWidth - PAD * 2 + 24) / (maxWidth + 24)), 4),
    )
    const columnHeights = Array.from({ length: columns }, () => PAD)
    const columnWidths = Array.from({ length: columns }, () => 0)
    roots.forEach((_root, i) => {
      columnWidths[i % columns] = Math.max(columnWidths[i % columns]!, widths[i]!)
    })
    const columnX: number[] = []
    let x = PAD
    for (let c = 0; c < columns; c++) {
      columnX.push(x)
      x += columnWidths[c]! + 24
    }
    // Place each root in the shortest column, preserving reading order initially.
    roots.forEach((root, i) => {
      let c = 0
      for (let k = 1; k < columns; k++) {
        if (columnHeights[k]! < columnHeights[c]!) c = k
      }
      const count = root.preview?.length ?? 0
      const minHeight = nestedRootHeight(count)
      const settings = view.cards[root.id]
      const height = settings?.height
        ? clamp(settings.height, minHeight, Math.max(minHeight, NESTED_MAX_HEIGHT))
        : minHeight
      const rows: NestedRowLayout[] = (root.preview ?? []).map((item, r) => ({
        row: { id: item.id, item },
        top: 40 + r * ((height - 72) / Math.max(1, count)),
        height: (height - 72) / Math.max(1, count),
      }))
      cards[root.id] = {
        x: columnX[c]!,
        y: columnHeights[c]!,
        width: widths[i]!,
        height,
        minHeight,
        rows,
        scrollable: false,
      }
      columnHeights[c] = columnHeights[c]! + height + 24
    })
    return finishLayout(projection, view, cards, rowAnchors, {}, options.draggingId)
  }
  const widths: Record<string, number> = {}
  const rowsById: Record<string, NestedRow[]> = {}
  for (const node of projection.nodes) {
    const source = index.byId.get(node.sessionId)!
    const settings = view.cards[node.id]
    if (node.kind === 'summary' || node.kind === 'more') {
      const title = source.responsibility?.trim() || source.title
      widths[node.id] = clamp(Math.ceil(textWidth(title) + 76), 180, 260)
      rowsById[node.id] = []
      continue
    }
    const items = content[node.id]?.items ?? source.previewStrip
    const branchIds = new Set<string>()
    for (const child of projection.children.get(node.id) ?? []) {
      if (child.direction !== 'below' && child.forkMessageId) {
        branchIds.add(child.forkMessageId)
        const alias = content[node.id]?.aliases?.[child.forkMessageId]
        if (alias) branchIds.add(alias)
      }
    }
    rowsById[node.id] = foldNestedRows(items, branchIds, settings?.expanded)
    const base = node.level === 1 ? 320 : 272
    const max = node.level === 1 ? 400 : 340
    const lengths = items.map((item) => textWidth(item.title)).sort((a, b) => a - b)
    const typical = lengths.length ? lengths[Math.floor((lengths.length - 1) * 0.75)]! : 0
    const branchBonus = Math.min(32, (projection.children.get(node.id)?.length ?? 0) * 8)
    const auto = clamp(Math.ceil((typical + 88) / 8) * 8 + branchBonus, base, max)
    widths[node.id] = settings?.width
      ? clamp(settings.width, NESTED_MIN_WIDTH, NESTED_MAX_WIDTH)
      : auto
  }

  const targetAnchors: Record<string, number> = {}
  const choices: Record<string, string> = {}
  const viewportWidth = options.viewportWidth ?? 1200
  const viewportHeight = options.viewportHeight ?? 800

  const areaCost = (p: Packed) => {
    const w = Math.max(1, p.maxX - p.minX)
    const h = Math.max(1, p.maxY - p.minY)
    const scale = Math.min(1, (viewportWidth - 64) / w, (viewportHeight - 64) / h)
    return Math.max(0, 1 - scale)
  }

  const choose = <T extends { key: string; score: number }>(id: string, candidates: T[]): T => {
    let best = candidates[0]!
    for (const candidate of candidates.slice(1)) {
      if (candidate.score < best.score - 1e-6) best = candidate
    }
    const previousKey = options.previous?.choices?.[id]
    const previous = previousKey ? candidates.find((c) => c.key === previousKey) : undefined
    if (previous && previous !== best) {
      const threshold = Math.max(0.015, Math.abs(previous.score) * 0.05)
      if (previous.score - best.score <= threshold) best = previous
    }
    choices[id] = best.key
    return best
  }

  const build = (node: NestedNode): Packed => {
    const width = widths[node.id]!
    if (node.kind === 'summary' || node.kind === 'more') {
      cards[node.id] = {
        x: 0, y: 0, width, height: 36, minHeight: 36, rows: [], scrollable: false,
      }
      return boundsOf({ [node.id]: { x: 0, y: 0 } }, cards)
    }

    const settings = view.cards[node.id] ?? {}
    const rows = rowsById[node.id] ?? []
    const children = projection.children.get(node.id) ?? []
    const packedChildren = new Map<string, Packed>()
    for (const child of children) packedChildren.set(child.id, build(child))
    const right = children.filter((child) => child.direction !== 'below')
    const below = children.filter((child) => child.direction === 'below')

    const groupsByRow = new Map<number, Group>()
    for (const child of right) {
      const row = resolveNestedRow(rows, child, content[node.id]?.aliases)
      let group = groupsByRow.get(row)
      if (!group) {
        group = { row, children: [], top: 0, bottom: 0, target: 0 }
        groupsByRow.set(row, group)
      }
      group.children.push(child)
    }
    const groups = [...groupsByRow.values()].sort((a, b) => a.row - b.row)

    // Pack right-hand subtrees, aligning their root cards into a readable column.
    const baseRight: Record<string, NestedPoint> = {}
    let leftExtension = 0
    for (const child of right) {
      const p = packedChildren.get(child.id)!
      leftExtension = Math.max(leftExtension, p.positions[child.id]!.x - p.minX)
    }
    let cursor = 0
    for (const group of groups) {
      group.top = cursor
      for (const child of group.children) {
        const p = packedChildren.get(child.id)!
        const root = p.positions[child.id]!
        Object.assign(baseRight, shift(p, -root.x - leftExtension, cursor - p.minY))
        cursor += p.maxY - p.minY + NODE_GAP
      }
      group.bottom = cursor - NODE_GAP
      const first = group.children[0]!
      const last = group.children[group.children.length - 1]!
      group.target = (
        baseRight[first.id]!.y + cards[first.id]!.height / 2 +
        baseRight[last.id]!.y + cards[last.id]!.height / 2
      ) / 2
    }

    const count = rows.length
    const manual = rows.slice(0, -1).map((row, i) => {
      const value = settings.gaps?.[nestedGapKey(row.id, rows[i + 1]!.id)]
      return typeof value === 'number' && Number.isFinite(value)
        ? clamp(value, 0, NESTED_MAX_HEIGHT)
        : undefined
    })
    const compactHeight =
      NESTED_TOP + Math.max(1, count) * NESTED_ROW_HEIGHT + NESTED_BOTTOM
    const expansionLimit = Math.min(120, compactHeight * 0.35)

    const automaticGaps = (ratio: number): number[] => {
      const gaps = manual.map(() => 0)
      for (let g = 1; g < groups.length; g++) {
        const before = groups[g - 1]!
        const after = groups[g]!
        if (before.row < 0 || after.row <= before.row) continue
        let natural = (after.row - before.row) * NESTED_ROW_HEIGHT
        const flexible: number[] = []
        for (let k = before.row; k < after.row; k++) {
          natural += manual[k] ?? 0
          if (manual[k] === undefined) flexible.push(k)
        }
        const extra = Math.max(0, after.target - before.target - natural) * ratio
        if (flexible.length) {
          for (const k of flexible) gaps[k] = Math.min(44, extra / flexible.length)
        }
      }
      const total = gaps.reduce((a, b) => a + b, 0)
      if (total > expansionLimit && total > 0) {
        for (let k = 0; k < gaps.length; k++) gaps[k] = gaps[k]! * expansionLimit / total
      }
      return gaps
    }

    const makeCard = (gaps: number[]): NestedCardLayout => {
      let topPadding = 0
      const contentHeight = () =>
        compactHeight + topPadding + gaps.reduce((sum, gap) => sum + gap, 0)
      const minHeight = compactHeight + manual.reduce<number>((sum, gap) => sum + (gap ?? 0), 0)
      let height = contentHeight()
      const targetHeight = settings.height !== undefined
        ? clamp(settings.height, minHeight, Math.max(minHeight, NESTED_MAX_HEIGHT))
        : height
      if (Math.abs(targetHeight - height) > 0.01) {
        const flexible = gaps.map((_, i) => i).filter((i) => manual[i] === undefined)
        if (count <= 1 || flexible.length === 0) {
          topPadding = Math.max(0, (targetHeight - contentHeight()) / 2)
        } else if (targetHeight > height) {
          const extra = targetHeight - height
          const weights = flexible.map((i) => 24 + gaps[i]!)
          const total = weights.reduce((a, b) => a + b, 0)
          flexible.forEach((i, j) => {
            gaps[i] = gaps[i]! + extra * weights[j]! / total
          })
        } else {
          const flexibleTotal = flexible.reduce((sum, i) => sum + gaps[i]!, 0)
          const remove = Math.min(height - targetHeight, flexibleTotal)
          if (flexibleTotal > 0) {
            for (const i of flexible) gaps[i] = gaps[i]! * (1 - remove / flexibleTotal)
          }
        }
        height = targetHeight
      }
      const scrollable = height > NESTED_MAX_HEIGHT && contentHeight() > NESTED_MAX_HEIGHT
      if (scrollable) height = NESTED_MAX_HEIGHT
      let y = NESTED_TOP + topPadding
      const rowLayouts = rows.map((row, i) => {
        const result = { row, top: y, height: NESTED_ROW_HEIGHT }
        y += NESTED_ROW_HEIGHT + (gaps[i] ?? 0)
        return result
      })
      return {
        x: 0, y: 0, width, height,
        minHeight: Math.min(minHeight, NESTED_MAX_HEIGHT),
        rows: rowLayouts, scrollable,
      }
    }

    interface Candidate {
      key: string
      score: number
      card: NestedCardLayout
      positions: Record<string, NestedPoint>
      sources: Record<string, number>
      targets: Record<string, number>
    }

    const candidates: Candidate[] = []
    const ratios = right.length ? [0, 0.25, 0.5, 0.75, 1] : [0]
    const distances = right.length ? [NESTED_COLUMN_GAP, 96] : [NESTED_COLUMN_GAP]
    const seen = new Set<string>()

    const evaluate = (ratio: number, distance: number, extraGap?: { index: number; amount: number }) => {
      const base = automaticGaps(ratio)
      if (extraGap && manual[extraGap.index] === undefined) {
        const total = base.reduce((a, b) => a + b, 0)
        const allowed = Math.max(0, Math.min(
          44 - base[extraGap.index]!,
          expansionLimit - total,
          extraGap.amount,
        ))
        base[extraGap.index] = base[extraGap.index]! + allowed
      }
      const gaps = base.map((gap, i) => manual[i] ?? gap)
      const signature = `${distance}|${gaps.map((g) => g.toFixed(2)).join(',')}`
      if (seen.has(signature)) return
      seen.add(signature)
      const card = makeCard([...gaps])
      const sources: Record<string, number> = {}
      for (const group of groups) {
        const anchor = group.row < 0
          ? NESTED_HEADER / 2
          : card.rows[group.row]!.top + NESTED_ROW_HEIGHT / 2
        for (const child of group.children) sources[child.id] = anchor
      }

      const offsets = new Set<number>([0])
      if (right.length) {
        let sum = 0
        for (const child of right) {
          const desired = sources[child.id]! - (baseRight[child.id]!.y + cards[child.id]!.height / 2)
          offsets.add(desired)
          sum += desired
        }
        offsets.add(sum / right.length)
      }

      let bestOffset = 0
      let bestConnection = Infinity
      for (const offset of offsets) {
        let cost = 0
        for (const child of right) {
          const p = baseRight[child.id]!
          const c = cards[child.id]!
          const sourceY = sources[child.id]!
          const center = p.y + offset + c.height / 2
          const targetY = Math.abs(sourceY - center) <= 16 ? sourceY : center
          cost += nestedConnectionCost(
            'aside',
            { x: width, y: sourceY },
            { x: width + distance + leftExtension, y: targetY },
          )
        }
        cost /= Math.max(1, right.length)
        if (cost < bestConnection - 1e-6) {
          bestConnection = cost
          bestOffset = offset
        }
      }

      // Use remaining space between groups to straighten individual connections.
      const positions: Record<string, NestedPoint> = { [node.id]: { x: 0, y: 0 } }
      for (const [id, p] of Object.entries(baseRight)) {
        positions[id] = { x: p.x + width + distance + leftExtension, y: p.y + bestOffset }
      }
      for (let g = 0; g < groups.length; g++) {
        const group = groups[g]!
        const ids = group.children.flatMap((child) => Object.keys(packedChildren.get(child.id)!.positions))
        const groupBounds = () => {
          let top = Infinity, bottom = -Infinity
          for (const id of ids) {
            top = Math.min(top, positions[id]!.y)
            bottom = Math.max(bottom, positions[id]!.y + cards[id]!.height)
          }
          return { top, bottom }
        }
        const costAt = (delta: number) => {
          let cost = 0
          for (const child of group.children) {
            const c = cards[child.id]!
            const center = positions[child.id]!.y + delta + c.height / 2
            const sourceY = sources[child.id]!
            cost += nestedConnectionCost(
              'aside',
              { x: width, y: sourceY },
              { x: positions[child.id]!.x, y: Math.abs(sourceY - center) <= 16 ? sourceY : center },
            )
          }
          return cost
        }
        const current = groupBounds()
        let lower = -Infinity
        let upper = Infinity
        const neighborBounds = (other: Group) => {
          let top = Infinity, bottom = -Infinity
          for (const child of other.children) {
            for (const id of Object.keys(packedChildren.get(child.id)!.positions)) {
              top = Math.min(top, positions[id]!.y)
              bottom = Math.max(bottom, positions[id]!.y + cards[id]!.height)
            }
          }
          return { top, bottom }
        }
        if (g > 0) lower = neighborBounds(groups[g - 1]!).bottom + NODE_GAP - current.top
        if (g < groups.length - 1) upper = neighborBounds(groups[g + 1]!).top - NODE_GAP - current.bottom
        let deltaBest = 0
        let costBest = costAt(0)
        for (const child of group.children) {
          const delta = sources[child.id]! - (positions[child.id]!.y + cards[child.id]!.height / 2)
          const limited = clamp(delta, Math.min(0, lower), Math.max(0, upper))
          const cost = costAt(limited) + Math.abs(limited) / 4000
          if (cost < costBest - 1e-6) {
            costBest = cost
            deltaBest = limited
          }
        }
        if (deltaBest) for (const id of ids) positions[id]!.y += deltaBest
      }

      const targets: Record<string, number> = {}
      let connection = 0
      for (const child of right) {
        const c = cards[child.id]!
        const center = c.height / 2
        const desired = sources[child.id]! - positions[child.id]!.y
        const target = Math.abs(desired - center) <= 16 ? desired : center
        targets[child.id] = target
        connection += nestedConnectionCost(
          'aside',
          { x: width, y: sources[child.id]! },
          { x: positions[child.id]!.x, y: positions[child.id]!.y + target },
        )
      }
      connection /= Math.max(1, right.length)
      const automaticExtra = gaps.reduce<number>(
        (sum, gap, i) => sum + (manual[i] === undefined ? gap : 0), 0,
      )
      const e = automaticExtra / 100
      const spacing = settings.height !== undefined ? 0 : 0.5 * e + 0.8 * e * e
      const packed = boundsOf(positions, { ...cards, [node.id]: card })
      let movement = 0
      if (options.previous) {
        const oldParent = options.previous.cards[node.id]
        let compared = 0
        if (oldParent) {
          for (const child of right) {
            const old = options.previous.cards[child.id]
            if (!old) continue
            movement += Math.abs(
              (positions[child.id]!.y - positions[node.id]!.y) - (old.y - oldParent.y),
            )
            compared++
          }
        }
        if (compared) movement = Math.min(1, movement / compared / 300)
      }
      candidates.push({
        key: `${ratio}:${distance}:${extraGap ? `${extraGap.index}+${extraGap.amount}` : ''}`,
        score: spacing + connection + 0.8 * areaCost(packed) + 0.5 * movement,
        card, positions, sources, targets,
      })
    }

    for (const ratio of ratios) {
      for (const distance of distances) evaluate(ratio, distance)
    }

    // Try a small local adjustment around the best candidate.
    const initialBest = [...candidates].sort((a, b) => a.score - b.score)[0]!
    const initialRatio = Number(initialBest.key.split(':')[0])
    const initialDistance = Number(initialBest.key.split(':')[1])
    if (settings.height === undefined) {
      for (let g = 1; g < groups.length; g++) {
        const before = groups[g - 1]!
        const after = groups[g]!
        for (let k = Math.max(0, before.row); k < after.row; k++) {
          if (manual[k] === undefined) {
            evaluate(initialRatio, initialDistance, { index: k, amount: 8 })
            break
          }
        }
      }
    }

    const selected = choose(node.id, candidates)
    cards[node.id] = selected.card
    Object.assign(rowAnchors, selected.sources)
    Object.assign(targetAnchors, selected.targets)
    const upper = boundsOf(selected.positions, cards)
    if (below.length === 0) return upper

    // Core stages and modules grow downward as a centered tree.
    const lowerPositions: Record<string, NestedPoint> = {}
    let x = 0
    for (const child of below) {
      const p = packedChildren.get(child.id)!
      const root = p.positions[child.id]!
      Object.assign(lowerPositions, shift(p, x - p.minX, -root.y))
      x += p.maxX - p.minX + 40
    }
    const first = below[0]!
    const last = below[below.length - 1]!
    const firstCenter = lowerPositions[first.id]!.x + cards[first.id]!.width / 2
    const lastCenter = lowerPositions[last.id]!.x + cards[last.id]!.width / 2
    const centerShift = width / 2 - (firstCenter + lastCenter) / 2
    for (const p of Object.values(lowerPositions)) p.x += centerShift

    interface TreeCandidate {
      key: string
      score: number
      packed: Packed
    }
    const treeCandidates: TreeCandidate[] = []
    const patterns: Array<{ key: string; offsets: number[] }> = [
      { key: 'aligned', offsets: below.map(() => 0) },
    ]
    if (below.length > 1) {
      const middle = (below.length - 1) / 2
      patterns.push({
        key: 'outer',
        offsets: below.map((_, i) => Math.round(16 * Math.abs(i - middle) / middle)),
      })
      patterns.push({
        key: 'inner',
        offsets: below.map((_, i) => Math.round(16 * (1 - Math.abs(i - middle) / middle))),
      })
    }

    for (const pattern of patterns) {
      const lower: Record<string, NestedPoint> = {}
      below.forEach((child, i) => {
        for (const id of Object.keys(packedChildren.get(child.id)!.positions)) {
          const p = lowerPositions[id]!
          lower[id] = { x: p.x, y: p.y + pattern.offsets[i]! }
        }
      })

      // Find the closest position below the parent that keeps the whole row clear.
      let y = selected.card.height + 64
      for (let pass = 0; pass < 100; pass++) {
        let push = 0
        for (const [lowerId, lp] of Object.entries(lower)) {
          const lc = cards[lowerId]!
          for (const [upperId, up] of Object.entries(upper.positions)) {
            const uc = cards[upperId]!
            const horizontal =
              lp.x < up.x + uc.width + NODE_GAP &&
              lp.x + lc.width + NODE_GAP > up.x
            if (!horizontal) continue
            const required = up.y + uc.height + 64
            if (lp.y + y < required - 0.01) push = Math.max(push, required - (lp.y + y))
          }
        }
        if (push <= 0.01) break
        y += push
      }
      const positions = { ...upper.positions }
      for (const [id, p] of Object.entries(lower)) positions[id] = { x: p.x, y: p.y + y }
      const packed = boundsOf(positions, cards)

      let connection = 0
      let hits = 0
      const localCards: Record<string, NestedCardLayout> = {}
      for (const [id, p] of Object.entries(positions)) {
        localCards[id] = { ...cards[id]!, x: p.x, y: p.y }
      }
      for (const child of below) {
        const a = { x: width / 2, y: selected.card.height }
        const b = { x: positions[child.id]!.x + cards[child.id]!.width / 2, y: positions[child.id]!.y }
        // Downward branches naturally spread sideways; normalize their cost separately.
        const ratio = Math.abs(b.x - a.x) / Math.max(64, b.y - a.y)
        connection += ratio < 0.05 ? 0 : 0.08 + 0.04 * ratio * ratio
        const route = routeNestedEdge(
          { source: node.id, target: child.id, sourceY: selected.card.height, targetY: 0, direction: 'below' },
          localCards,
        )
        if (route) hits += route.hits + (route.kind === 'detour' ? 0.25 : 0)
      }
      connection /= below.length
      const stagger = Math.max(...pattern.offsets) - Math.min(...pattern.offsets)
      // Prefer a shared row unless staggering substantially improves the layout.
      const tree = stagger > 0 ? 0.5 + stagger / 32 * 0.25 : 0
      treeCandidates.push({
        key: pattern.key,
        score: connection + 0.8 * areaCost(packed) + 2 * hits + 0.6 * tree,
        packed,
      })
    }
    return choose(`${node.id}:below`, treeCandidates).packed
  }

  const focusId = projection.focusId
  const packed = build(projection.byId.get(focusId)!)
  const origin = packed.positions[focusId]!
  for (const [id, p] of Object.entries(packed.positions)) {
    cards[id]!.x = p.x - origin.x
    cards[id]!.y = p.y - origin.y
  }
  const result = finishLayout(projection, view, cards, rowAnchors, targetAnchors, options.draggingId)
  result.choices = choices
  return result
}

function overlaps(a: NestedCardLayout, b: NestedCardLayout, gap = 12): boolean {
  return (
    a.x < b.x + b.width + gap &&
    a.x + a.width + gap > b.x &&
    a.y < b.y + b.height + gap &&
    a.y + a.height + gap > b.y
  )
}

function finishLayout(
  projection: NestedProjection,
  view: NestedViewState,
  cards: Record<string, NestedCardLayout>,
  anchors: Record<string, number>,
  targetAnchors: Record<string, number> = {},
  draggingId?: string | null,
): NestedLayout {
  const inherited: Record<string, NestedPoint> = {}
  let hasOffsets = false
  for (const node of projection.nodes) {
    const parentOffset = node.parentId ? inherited[node.parentId] : undefined
    const own = view.cards[node.id]?.offset
    const offset = {
      x: (parentOffset?.x ?? 0) + (own?.x ?? 0),
      y: (parentOffset?.y ?? 0) + (own?.y ?? 0),
    }
    inherited[node.id] = offset
    if (offset.x || offset.y) hasOffsets = true
    cards[node.id]!.x += offset.x
    cards[node.id]!.y += offset.y
  }

  const hasManual = projection.nodes.some((node) => {
    const s = view.cards[node.id]
    return s && (s.width !== undefined || s.height !== undefined || s.gaps !== undefined)
  })

  if ((hasOffsets || hasManual) && !draggingId) {
    const priority = (node: NestedNode) => {
      const own = view.cards[node.id]
      return own?.offset || own?.width !== undefined || own?.height !== undefined ? 1 : 0
    }
    const subtree = (id: string): string[] => {
      const result: string[] = []
      const stack = [id]
      while (stack.length) {
        const current = stack.pop()!
        result.push(current)
        for (const child of projection.children.get(current) ?? []) stack.push(child.id)
      }
      return result
    }

    const separate = (node: NestedNode, obstacles: readonly string[]) => {
      const ids = subtree(node.id)
      for (let pass = 0; pass < 40; pass++) {
        const collisions: Array<{ a: NestedCardLayout; b: NestedCardLayout }> = []
        for (const id of ids) {
          for (const other of obstacles) {
            if (overlaps(cards[id]!, cards[other]!)) {
              collisions.push({ a: cards[id]!, b: cards[other]! })
            }
          }
        }
        if (!collisions.length) break
        let left = 0, right = 0, up = 0, down = 0
        for (const { a, b } of collisions) {
          left = Math.max(left, a.x + a.width + 16 - b.x)
          right = Math.max(right, b.x + b.width + 16 - a.x)
          up = Math.max(up, a.y + a.height + 16 - b.y)
          down = Math.max(down, b.y + b.height + 16 - a.y)
        }
        const candidates = [
          { x: 0, y: down, cost: down },
          { x: right, y: 0, cost: right },
          { x: -left, y: 0, cost: left },
          { x: 0, y: -up, cost: up },
        ]
        const parent = node.parentId ? cards[node.parentId] : undefined
        const own = cards[node.id]!
        for (const candidate of candidates) {
          if (!parent) continue
          if (node.direction === 'below' && own.y + candidate.y < parent.y + parent.height) {
            candidate.cost += 200
          }
          if (node.direction === 'aside' && own.x + candidate.x < parent.x + parent.width) {
            candidate.cost += 200
          }
        }
        candidates.sort((a, b) => a.cost - b.cost)
        const move = candidates[0]!
        for (const id of ids) {
          cards[id]!.x += move.x
          cards[id]!.y += move.y
        }
      }
    }

    const resolveGroups = (groups: NestedNode[]) => {
      const ordered = [...groups].sort((a, b) => priority(b) - priority(a))
      const placed: string[] = []
      for (const group of ordered) {
        separate(group, placed)
        placed.push(...subtree(group.id))
      }
    }

    const parents = projection.nodes
      .filter((node) => (projection.children.get(node.id)?.length ?? 0) > 0)
      .sort((a, b) => b.level - a.level)
    for (const parent of parents) {
      const children = projection.children.get(parent.id) ?? []
      for (const child of children) separate(child, [parent.id])
      resolveGroups(children)
    }
    const roots = projection.nodes.filter((node) => !node.parentId)
    if (roots.length > 1) resolveGroups(roots)
  }

  const edges: NestedEdge[] = []
  for (const node of projection.nodes) {
    if (!node.parentId) continue
    const target = cards[node.id]!
    const direction = node.direction ?? 'aside'
    edges.push({
      source: node.parentId,
      target: node.id,
      sourceY: direction === 'below'
        ? cards[node.parentId]!.height
        : anchors[node.id] ?? NESTED_HEADER / 2,
      targetY: direction === 'below' ? 0 : targetAnchors[node.id] ?? target.height / 2,
      direction,
    })
  }

  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const card of Object.values(cards)) {
    minX = Math.min(minX, card.x)
    minY = Math.min(minY, card.y)
    maxX = Math.max(maxX, card.x + card.width)
    maxY = Math.max(maxY, card.y + card.height)
  }
  if (!Number.isFinite(minX)) minX = minY = maxX = maxY = 0
  return { cards, edges, minX, minY, maxX, maxY }
}

export function fitNestedViewport(
  layout: NestedLayout,
  width: number,
  height: number,
): NestedViewport {
  const w = Math.max(1, layout.maxX - layout.minX)
  const h = Math.max(1, layout.maxY - layout.minY)
  const availableW = Math.max(1, width - 64)
  const availableH = Math.max(1, height - 64)
  const scale = clamp(Math.min(availableW / w, availableH / h, 1), 0.45, 1)
  return {
    scale,
    x: (width - w * scale) / 2 - layout.minX * scale,
    y: h * scale <= availableH
      ? (height - h * scale) / 2 - layout.minY * scale
      : 32 - layout.minY * scale,
  }
}
