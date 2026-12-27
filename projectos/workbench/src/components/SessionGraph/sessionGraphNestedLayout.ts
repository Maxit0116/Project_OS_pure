import type { SessionGraphStripItem } from '@contracts/index'
import {
  foldNestedRows,
  nestedGapKey,
  resolveNestedRow,
  type NestedIndex,
  type NestedNode,
  type NestedProjection,
  type NestedRow,
} from './sessionGraphNested'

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
}

export interface NestedLayout {
  cards: Record<string, NestedCardLayout>
  edges: NestedEdge[]
  minX: number
  minY: number
  maxX: number
  maxY: number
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
    return finishLayout(projection, view, cards, rowAnchors)
  }

  // Consistent columns make the three levels easy to scan.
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
      if (child.forkMessageId) {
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

  const columnWidth = [0, 0, 0, 0]
  for (const node of projection.nodes) {
    columnWidth[node.level] = Math.max(columnWidth[node.level]!, widths[node.id]!)
  }
  const columnX = [0, PAD, 0, 0]
  columnX[2] = columnX[1]! + columnWidth[1]! + NESTED_COLUMN_GAP
  columnX[3] = columnX[2]! + columnWidth[2]! + NESTED_COLUMN_GAP

  const build = (node: NestedNode): Packed => {
    const width = widths[node.id]!
    if (node.kind === 'summary' || node.kind === 'more') {
      cards[node.id] = {
        x: 0,
        y: 0,
        width,
        height: 36,
        minHeight: 36,
        rows: [],
        scrollable: false,
      }
      return boundsOf({ [node.id]: { x: columnX[node.level]!, y: 0 } }, cards)
    }

    const settings = view.cards[node.id] ?? {}
    const rows = rowsById[node.id] ?? []
    const children = projection.children.get(node.id) ?? []
    const packedChildren = new Map<string, Packed>()
    const groupsByRow = new Map<number, Group>()

    for (const child of children) {
      packedChildren.set(child.id, build(child))
      const row = resolveNestedRow(rows, child, content[node.id]?.aliases)
      let group = groupsByRow.get(row)
      if (!group) {
        group = { row, children: [], top: 0, bottom: 0, target: 0 }
        groupsByRow.set(row, group)
      }
      group.children.push(child)
    }
    const groups = [...groupsByRow.values()].sort((a, b) => a.row - b.row)
    const childPositions: Record<string, NestedPoint> = {}
    let cursor = 0
    for (const group of groups) {
      group.top = cursor
      for (const child of group.children) {
        const packed = packedChildren.get(child.id)!
        Object.assign(childPositions, shift(packed, 0, cursor - packed.minY))
        cursor += packed.maxY - packed.minY + NODE_GAP
      }
      group.bottom = cursor - NODE_GAP
      cursor += 8
      const first = group.children[0]!
      const last = group.children[group.children.length - 1]!
      const firstCenter = childPositions[first.id]!.y + cards[first.id]!.height / 2
      const lastCenter = childPositions[last.id]!.y + cards[last.id]!.height / 2
      group.target = (firstCenter + lastCenter) / 2
    }

    const count = rows.length
    const gapKeys = rows.slice(0, -1).map((row, i) => nestedGapKey(row.id, rows[i + 1]!.id))
    const manualGap = gapKeys.map((key) => {
      const value = settings.gaps?.[key]
      return typeof value === 'number' && Number.isFinite(value)
        ? clamp(value, 0, NESTED_MAX_HEIGHT)
        : undefined
    })
    const gaps = manualGap.map((value) => value ?? 0)
    let topPadding = 0

    const center = (i: number): number => {
      if (i < 0) return NESTED_HEADER / 2
      let y = NESTED_TOP + topPadding + NESTED_ROW_HEIGHT / 2
      for (let k = 0; k < i; k++) y += NESTED_ROW_HEIGHT + gaps[k]!
      return y
    }

    const hasManualGaps = manualGap.some((value) => value !== undefined)
    const initialGroups = groups.map((group) => ({
      top: group.top, bottom: group.bottom, target: group.target,
    }))
    const initialChildren = Object.fromEntries(
      Object.entries(childPositions).map(([id, point]) => [id, { ...point }]),
    )

    let cardY = 0
    const align = (manual: Array<number | undefined>, baseline?: number[]) => {
      for (let i = 0; i < gaps.length; i++) {
        gaps[i] = manual[i] ?? baseline?.[i] ?? 0
      }
      topPadding = 0
      cardY = 0
      if (groups.length > 0) {
        const first = groups[0]!
        cardY = first.target - center(first.row)
      }
      let previousRow = -1
      for (let g = 0; g < groups.length; g++) {
        const group = groups[g]!
        const current = cardY + center(group.row)
        const delta = group.target - current
        if (delta > 0 && group.row >= 0 && !baseline) {
          if (group.row === 0) {
            topPadding += delta
          } else {
            const candidates: number[] = []
            for (let k = Math.max(0, previousRow); k < group.row; k++) {
              if (manual[k] === undefined) candidates.push(k)
            }
            if (candidates.length > 0) {
              for (const k of candidates) gaps[k] = gaps[k]! + delta / candidates.length
            }
          }
        }
        const aligned = cardY + center(group.row)
        const remaining = aligned - group.target
        if (remaining > 0.01) {
          for (let next = g; next < groups.length; next++) {
            const following = groups[next]!
            following.top += remaining
            following.bottom += remaining
            following.target += remaining
            for (const child of following.children) {
              const packed = packedChildren.get(child.id)!
              for (const id of Object.keys(packed.positions)) {
                childPositions[id] = {
                  x: childPositions[id]!.x,
                  y: childPositions[id]!.y + remaining,
                }
              }
            }
          }
        }
        previousRow = group.row
      }
    }

    if (hasManualGaps) {
      align(manualGap.map(() => undefined))
      const baseline = [...gaps]
      groups.forEach((group, i) => Object.assign(group, initialGroups[i]))
      for (const [id, point] of Object.entries(initialChildren)) {
        childPositions[id] = { ...point }
      }
      // Preserve other intervals so dragging one interval moves the rows below it.
      align(manualGap, baseline)
    } else {
      align(manualGap)
    }

    const contentHeight = () =>
      NESTED_TOP +
      topPadding +
      Math.max(1, count) * NESTED_ROW_HEIGHT +
      gaps.reduce((sum, gap) => sum + gap, 0) +
      NESTED_BOTTOM

    const minHeight =
      NESTED_TOP +
      Math.max(1, count) * NESTED_ROW_HEIGHT +
      manualGap.reduce<number>((sum, gap) => sum + (gap ?? 0), 0) +
      NESTED_BOTTOM

    let height = contentHeight()
    const targetHeight =
      settings.height !== undefined
        ? clamp(settings.height, minHeight, Math.max(minHeight, NESTED_MAX_HEIGHT))
        : height

    if (Math.abs(targetHeight - height) > 0.01) {
      if (count <= 1) {
        topPadding = Math.max(0, (targetHeight - (contentHeight() - topPadding)) / 2)
      } else {
        const flexible = gaps
          .map((_, i) => i)
          .filter((i) => manualGap[i] === undefined)
        if (targetHeight > height) {
          const extra = targetHeight - height
          if (flexible.length > 0) {
            // Preserve relative spacing while giving every interval some room.
            const weights = flexible.map((i) => 24 + gaps[i]!)
            const total = weights.reduce((a, b) => a + b, 0)
            flexible.forEach((i, j) => {
              gaps[i] = gaps[i]! + (extra * weights[j]!) / total
            })
          } else {
            topPadding += extra / 2
          }
        } else {
          let excess = height - targetHeight
          const flexibleTotal = flexible.reduce((sum, i) => sum + gaps[i]!, 0)
          const remove = Math.min(excess, flexibleTotal)
          if (flexibleTotal > 0) {
            for (const i of flexible) gaps[i] = gaps[i]! * (1 - remove / flexibleTotal)
          }
          excess -= remove
          if (excess > 0) topPadding = Math.max(0, topPadding - excess)
        }
      }
      height = targetHeight
    }

    // A very long expanded transcript scrolls instead of creating an unbounded card.
    const scrollable = height > Math.max(NESTED_MAX_HEIGHT, 0) && contentHeight() > NESTED_MAX_HEIGHT
    if (scrollable) height = NESTED_MAX_HEIGHT

    let y = NESTED_TOP + topPadding
    const rowLayouts: NestedRowLayout[] = rows.map((row, i) => {
      const result = { row, top: y, height: NESTED_ROW_HEIGHT }
      y += NESTED_ROW_HEIGHT + (gaps[i] ?? 0)
      return result
    })

    for (const group of groups) {
      const anchor =
        group.row < 0
          ? NESTED_HEADER / 2
          : rowLayouts[group.row]!.top + NESTED_ROW_HEIGHT / 2
      for (const child of group.children) rowAnchors[child.id] = anchor
    }

    cards[node.id] = {
      x: 0,
      y: 0,
      width,
      height,
      minHeight: Math.min(minHeight, NESTED_MAX_HEIGHT),
      rows: rowLayouts,
      scrollable,
    }
    return boundsOf(
      { [node.id]: { x: columnX[node.level]!, y: cardY }, ...childPositions },
      cards,
    )
  }

  const packed = build(projection.byId.get(projection.focusId)!)
  for (const [id, p] of Object.entries(packed.positions)) {
    cards[id]!.x = p.x
    cards[id]!.y = p.y - packed.minY + PAD
  }
  return finishLayout(projection, view, cards, rowAnchors)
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

  if (hasOffsets || hasManual) {
    // Keep manually positioned branches fixed and move other branches out of the way.
    const priority = (node: NestedNode) => {
      const own = view.cards[node.id]
      return own?.offset || own?.width !== undefined || own?.height !== undefined ? 1 : 0
    }
    const roots = projection.nodes.filter((node) => !node.parentId)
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

    // Resolve collisions between sibling branches, from the deepest level upward.
    const parents = projection.nodes
      .filter((node) => (projection.children.get(node.id)?.length ?? 0) > 0)
      .sort((a, b) => b.level - a.level)

    const resolveGroups = (groups: NestedNode[]) => {
      const ordered = [...groups].sort((a, b) => priority(b) - priority(a))
      const placed: string[] = []
      for (const group of ordered) {
        const ids = subtree(group.id)
        for (let pass = 0; pass < 40; pass++) {
          let push = 0
          for (const id of ids) {
            for (const other of placed) {
              if (overlaps(cards[id]!, cards[other]!)) {
                push = Math.max(
                  push,
                  cards[other]!.y + cards[other]!.height + 16 - cards[id]!.y,
                )
              }
            }
          }
          if (push <= 0) break
          for (const id of ids) cards[id]!.y += push
        }
        placed.push(...ids)
      }
    }

    for (const parent of parents) {
      const children = projection.children.get(parent.id) ?? []
      // Move a child branch away from its own parent if the user dragged it there.
      for (const child of children) {
        const ids = subtree(child.id)
        for (let pass = 0; pass < 20; pass++) {
          let push = 0
          for (const id of ids) {
            if (overlaps(cards[id]!, cards[parent.id]!)) {
              push = Math.max(
                push,
                cards[parent.id]!.y + cards[parent.id]!.height + 16 - cards[id]!.y,
              )
            }
          }
          if (!push) break
          for (const id of ids) cards[id]!.y += push
        }
      }
      resolveGroups(children)
    }
    if (roots.length > 1) resolveGroups(roots)
  }

  const edges: NestedEdge[] = []
  for (const node of projection.nodes) {
    if (!node.parentId) continue
    const target = cards[node.id]!
    edges.push({
      source: node.parentId,
      target: node.id,
      sourceY: anchors[node.id] ?? NESTED_HEADER / 2,
      targetY: target.height / 2,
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
  if (!Number.isFinite(minX)) {
    minX = minY = maxX = maxY = 0
  }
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
    x: w * scale <= availableW
      ? (width - w * scale) / 2 - layout.minX * scale
      : 32 - layout.minX * scale,
    y: h * scale <= availableH
      ? (height - h * scale) / 2 - layout.minY * scale
      : 32 - layout.minY * scale,
  }
}
