import type React from 'react'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  Maximize2,
  Minus,
  Plus,
  RotateCcw,
  Undo2,
  X,
} from 'lucide-react'
import type { ChatSessionHead, SessionGraphModel } from '@contracts/index'
import { useI18n } from '../../i18n'
import SessionGraphNestedEntry from './SessionGraphNestedEntry'
import {
  buildNestedIndex,
  initialNestedRows,
  NESTED_BRANCH_LIMIT,
  NESTED_BRANCH_PAGE,
  nestedAncestors,
  projectNestedGraph,
  type NestedNode,
} from './sessionGraphNested'
import {
  clamp,
  fitNestedViewport,
  layoutNestedGraph,
  NESTED_BOTTOM,
  NESTED_HEADER,
  NESTED_MAX_HEIGHT,
  NESTED_MAX_WIDTH,
  NESTED_MIN_WIDTH,
  type NestedCardLayout,
  type NestedCardSettings,
  type NestedContent,
  type NestedViewState,
  type NestedViewport,
} from './sessionGraphNestedLayout'
import {
  loadNestedState,
  nestedViewKey,
  saveNestedState,
  type NestedSavedState,
} from './sessionGraphNestedStorage'
import { sessionMatchesGraphQuery } from './sessionGraphCardMeta'
import { readSessionGraphDropTarget, type SessionDropTarget } from './useSessionGraphDrag'
import overlayStyles from './SessionGraphOverlay.module.css'
import styles from './SessionGraphNested.module.css'

export interface NestedLocateRequest {
  sessionId: string
  nonce: number
}

export interface NestedSessionRender {
  node: NestedNode
  card: NestedCardLayout
  onPointerDown: (event: ReactPointerEvent) => void
  onContent: (sessionId: string, content: NestedContent) => void
  onScroll: (sessionId: string, scrollTop: number) => void
  onEnter: () => void
  onExpand: () => void
  onGapPointerDown: (
    event: ReactPointerEvent,
    sessionId: string,
    gapKey: string,
    currentGap: number,
  ) => void
  onGapReset: (sessionId: string, gapKey: string) => void
  onGapKeyboard: (sessionId: string, gapKey: string, gap: number) => void
  onContextMenu: (event: React.MouseEvent<HTMLElement>) => void
  dimmed: boolean
  dragging: boolean
  shouldSuppressClick: () => boolean
}

interface Props {
  model: SessionGraphModel
  heads: ChatSessionHead[]
  storageKey: string | null
  open: boolean
  filterQuery: string
  onClearFilter: () => void
  dropActive: boolean
  locateRequest: NestedLocateRequest | null
  onBlankCanvas: () => void
  onOpenChat: (sessionId: string) => void
  onHistory: (sessionId: string) => void
  onBranch: (sessionId: string) => void
  onSemanticDrop: (
    sessionId: string,
    target: SessionDropTarget,
    railDropIndex: number | null,
  ) => void
  onSemanticDrag: (drag: { sessionId: string; title: string; x: number; y: number; target: SessionDropTarget | null } | null) => void
  renderSession: (props: NestedSessionRender) => ReactNode
  navigationRef?: React.MutableRefObject<((sessionId: string) => void) | null>
  createdBranch?: { parentId: string; childId: string; nonce: number } | null
}

type Direction = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'
const DIRECTIONS: Direction[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']
const EMPTY_VIEW: NestedViewState = { cards: {} }

interface Gesture {
  kind: 'pan' | 'move' | 'resize' | 'gap'
  pointerId: number
  startX: number
  startY: number
  moved: boolean
  viewKey: string
  before: NestedViewState
  viewport: NestedViewport
  id?: string
  card?: NestedCardLayout
  direction?: Direction
  gapKey?: string
  gap?: number
  target?: SessionDropTarget | null
  railDropIndex?: number | null
}

function contentEqual(a: NestedContent | undefined, b: NestedContent): boolean {
  if (!a || a.items.length !== b.items.length) return false
  for (let i = 0; i < a.items.length; i++) {
    const x = a.items[i]!
    const y = b.items[i]!
    if (
      x.id !== y.id ||
      x.title !== y.title ||
      x.messageId !== y.messageId ||
      x.kind !== y.kind ||
      x.ts !== y.ts ||
      x.chatMode !== y.chatMode
    ) return false
  }
  const aa = a.aliases ?? {}
  const bb = b.aliases ?? {}
  const keys = Object.keys(aa)
  return keys.length === Object.keys(bb).length && keys.every((key) => aa[key] === bb[key])
}

function isEditable(target: EventTarget | null): boolean {
  return target instanceof HTMLElement &&
    Boolean(target.closest('input, textarea, select, [contenteditable="true"]'))
}

export default function SessionGraphNestedCanvas({
  model,
  heads,
  storageKey,
  open,
  filterQuery,
  onClearFilter,
  dropActive,
  locateRequest,
  onBlankCanvas,
  onOpenChat,
  onHistory,
  onBranch,
  onSemanticDrop,
  onSemanticDrag,
  renderSession,
  navigationRef,
  createdBranch,
}: Props) {
  const { ts } = useI18n()
  const n = useCallback(
    (key: string, params?: Record<string, string | number>) =>
      ts(`chat.sessionGraph.nested.${key}`, params),
    [ts],
  )
  const [state, setState] = useState<NestedSavedState>(() => loadNestedState(storageKey))
  const stateRef = useRef(state)
  const [content, setContent] = useState<Record<string, NestedContent>>({})
  const [scrolls, setScrolls] = useState<Record<string, number>>({})
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [gestureKind, setGestureKind] = useState<Gesture['kind'] | null>(null)
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [moreParent, setMoreParent] = useState<string | null>(null)
  const [branchQuery, setBranchQuery] = useState('')
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null)
  const [highlighted, setHighlighted] = useState<string | null>(null)
  const [undoVersion, setUndoVersion] = useState(0)
  const undoRef = useRef<Record<string, Array<Record<string, NestedCardSettings>>>>({})
  const surfaceRef = useRef<HTMLDivElement | null>(null)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const gestureRef = useRef<Gesture | null>(null)
  const cleanupRef = useRef<(() => void) | null>(null)
  const suppressClickRef = useRef(false)
  const savedScrolls = useRef<Record<string, Record<string, number>>>({})

  const commit = useCallback((next: NestedSavedState) => {
    stateRef.current = next
    setState(next)
  }, [])

  const updateView = useCallback(
    (key: string, update: (view: NestedViewState) => NestedViewState) => {
      const current = stateRef.current
      const previous = current.views[key] ?? EMPTY_VIEW
      const next = update(previous)
      if (next === previous) return
      commit({ ...current, views: { ...current.views, [key]: next } })
    },
    [commit],
  )

  const index = useMemo(() => buildNestedIndex(model), [model])
  const previousIndex = useRef(index)
  const rawFocus = state.history.entries[state.history.index] ?? null
  let focus: string | null = rawFocus
  if (focus && !index.byId.has(focus)) {
    const oldPath = nestedAncestors(previousIndex.current, focus)
    focus = [...oldPath].reverse().find((id) => index.byId.has(id)) ?? null
  }
  const viewKey = nestedViewKey(focus)
  const view = state.views[viewKey] ?? EMPTY_VIEW
  const viewKeyRef = useRef(viewKey)
  viewKeyRef.current = viewKey

  useEffect(() => {
    previousIndex.current = index
    if (rawFocus !== focus) {
      const current = stateRef.current
      const entries = [...current.history.entries]
      entries[current.history.index] = focus
      commit({ ...current, history: { ...current.history, entries } })
    }
  }, [commit, focus, index, rawFocus])

  const projection = useMemo(
    () => projectNestedGraph(index, focus, view.pages),
    [index, focus, view.pages],
  )
  const headMap = useMemo(() => new Map(heads.map((head) => [head.id, head])), [heads])

  const layoutContent = useMemo(() => {
    const result: Record<string, NestedContent> = {}
    for (const node of projection.nodes) {
      if (node.kind !== 'session') continue
      const source = index.byId.get(node.id)!
      if (content[node.id]) {
        result[node.id] = content[node.id]!
      } else {
        const parentId = index.parent.get(node.id)
        result[node.id] = {
          items: initialNestedRows(
            source,
            parentId ? index.byId.get(parentId)?.title : undefined,
            headMap.get(node.id)?.createdAt,
          ),
        }
      }
    }
    return result
  }, [content, headMap, index, projection])

  const overviewWidth = size.width > 0 ? Math.max(360, Math.min(size.width, 1400)) : 1200
  const layout = useMemo(
    () => layoutNestedGraph(index, projection, view, layoutContent, overviewWidth),
    [index, projection, view, layoutContent, overviewWidth],
  )
  const layoutRef = useRef(layout)
  layoutRef.current = layout

  const fitted = useMemo(
    () => fitNestedViewport(layout, size.width || 1200, size.height || 800),
    [layout, size.height, size.width],
  )
  const viewport = view.viewport ?? fitted
  const viewportRef = useRef(viewport)
  viewportRef.current = viewport

  useLayoutEffect(() => {
    const el = surfaceRef.current
    if (!el) return undefined
    const measure = () => {
      const rect = el.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) {
        setSize((prev) =>
          prev.width === rect.width && prev.height === rect.height
            ? prev
            : { width: rect.width, height: rect.height },
        )
      }
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // Persist after gestures; avoid writing storage for every pointer movement.
  useEffect(() => {
    if (gestureKind) return undefined
    const timer = window.setTimeout(() => saveNestedState(storageKey, stateRef.current), 200)
    return () => window.clearTimeout(timer)
  }, [gestureKind, state, storageKey])

  useEffect(() => () => {
    cleanupRef.current?.()
    saveNestedState(storageKey, stateRef.current)
  }, [storageKey])

  const captureScroll = useCallback(() => {
    const key = viewKeyRef.current
    const values: Record<string, number> = { ...(savedScrolls.current[key] ?? {}) }
    surfaceRef.current?.querySelectorAll<HTMLElement>('[data-nested-strip]').forEach((el) => {
      const id = el.dataset.nestedStrip
      if (id) values[id] = el.scrollTop
    })
    savedScrolls.current[key] = values
  }, [])

  const rememberCamera = useCallback(() => {
    captureScroll()
    const key = viewKeyRef.current
    // Keep automatic cameras automatic so returning still fits newly loaded content.
    if (stateRef.current.views[key]?.viewport) {
      updateView(key, (current) => ({ ...current, viewport: viewportRef.current }))
    }
  }, [captureScroll, updateView])

  const navigate = useCallback(
    (target: string | null) => {
      if (target !== null && !index.byId.has(target)) return
      const current = stateRef.current
      const currentFocus = current.history.entries[current.history.index] ?? null
      setMoreParent(null)
      setMenu(null)
      if (currentFocus === target) return
      rememberCamera()
      const latest = stateRef.current
      const entries = [...latest.history.entries.slice(0, latest.history.index + 1), target].slice(-60)
      setHighlighted(null)
      commit({ ...latest, history: { entries, index: entries.length - 1 } })
    },
    [commit, index, rememberCamera],
  )

  useEffect(() => {
    if (!navigationRef) return undefined
    navigationRef.current = navigate
    return () => {
      navigationRef.current = null
    }
  }, [navigate, navigationRef])

  const travel = useCallback(
    (delta: number) => {
      const current = stateRef.current
      let nextIndex = current.history.index + delta
      while (nextIndex >= 0 && nextIndex < current.history.entries.length) {
        const target = current.history.entries[nextIndex] ?? null
        if (target === null || index.byId.has(target)) break
        nextIndex += delta
      }
      if (nextIndex < 0 || nextIndex >= current.history.entries.length) return
      rememberCamera()
      const from = current.history.entries[current.history.index] ?? null
      const latest = stateRef.current
      setMoreParent(null)
      setMenu(null)
      setHighlighted(from)
      commit({ ...latest, history: { ...latest.history, index: nextIndex } })
    },
    [commit, index, rememberCamera],
  )

  useEffect(() => {
    if (!locateRequest) return
    navigate(locateRequest.sessionId)
    // Only explicit locate requests should navigate.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locateRequest])

  const handledBranch = useRef<number | null>(null)
  useEffect(() => {
    if (!createdBranch || handledBranch.current === createdBranch.nonce) return
    const { parentId, childId } = createdBranch
    if (!index.byId.has(childId) || !index.byId.has(parentId)) return
    handledBranch.current = createdBranch.nonce

    const siblings = index.children.get(parentId) ?? []
    const siblingIndex = siblings.findIndex((node) => node.id === childId)
    const page = siblings.length > NESTED_BRANCH_LIMIT
      ? Math.floor(Math.max(0, siblingIndex) / NESTED_BRANCH_PAGE)
      : 0
    let targetFocus = focus
    const parent = projection.byId.get(parentId)
    if (!parent || parent.kind !== 'session') targetFocus = parentId
    if (targetFocus !== focus) navigate(targetFocus)
    const key = nestedViewKey(targetFocus)
    updateView(key, (v) => ({ ...v, pages: { ...(v.pages ?? {}), [parentId]: page } }))
    setHighlighted(childId)
  }, [createdBranch, focus, index, navigate, projection, updateView])

  useLayoutEffect(() => {
    const saved = savedScrolls.current[viewKey] ?? {}
    surfaceRef.current?.querySelectorAll<HTMLElement>('[data-nested-strip]').forEach((el) => {
      const id = el.dataset.nestedStrip
      if (id) el.scrollTop = saved[id] ?? 0
    })
    setScrolls(saved)
  }, [viewKey])

  useEffect(() => {
    if (!highlighted) return undefined
    const timer = window.setTimeout(() => setHighlighted(null), 1600)
    return () => window.clearTimeout(timer)
  }, [highlighted])

  const onContent = useCallback((id: string, next: NestedContent) => {
    setContent((current) => contentEqual(current[id], next) ? current : { ...current, [id]: next })
  }, [])

  const onScroll = useCallback((id: string, top: number) => {
    const key = viewKeyRef.current
    savedScrolls.current[key] = { ...(savedScrolls.current[key] ?? {}), [id]: top }
    setScrolls((current) => current[id] === top ? current : { ...current, [id]: top })
  }, [])

  const pushUndo = useCallback((key: string, cards: Record<string, NestedCardSettings>) => {
    const stack = undoRef.current[key] ?? []
    undoRef.current[key] = [...stack.slice(-39), cards]
    setUndoVersion((v) => v + 1)
  }, [])

  const changeCard = useCallback(
    (id: string, update: (card: NestedCardSettings) => NestedCardSettings, recordUndo = true) => {
      const key = viewKeyRef.current
      const current = stateRef.current.views[key] ?? EMPTY_VIEW
      if (recordUndo) pushUndo(key, current.cards)
      updateView(key, (v) => ({
        ...v,
        cards: { ...v.cards, [id]: update(v.cards[id] ?? {}) },
      }))
    },
    [pushUndo, updateView],
  )

  const undo = useCallback(() => {
    const key = viewKeyRef.current
    const stack = undoRef.current[key] ?? []
    const previous = stack[stack.length - 1]
    if (!previous) return
    undoRef.current[key] = stack.slice(0, -1)
    updateView(key, (v) => ({ ...v, cards: previous }))
    setUndoVersion((v) => v + 1)
  }, [updateView])

  const resetCard = useCallback((id: string) => {
    changeCard(id, (card) => card.expanded ? { expanded: true } : {})
  }, [changeCard])

  const resetView = useCallback(() => {
    const key = viewKeyRef.current
    const current = stateRef.current.views[key] ?? EMPTY_VIEW
    pushUndo(key, current.cards)
    const cards: Record<string, NestedCardSettings> = {}
    for (const [id, card] of Object.entries(current.cards)) {
      if (card.expanded) cards[id] = { expanded: true }
    }
    updateView(key, (v) => ({ ...v, cards, viewport: undefined }))
  }, [pushUndo, updateView])

  const callbacks = useRef({ onSemanticDrop, onSemanticDrag, onBlankCanvas })
  callbacks.current = { onSemanticDrop, onSemanticDrag, onBlankCanvas }

  const startGesture = useCallback(
    (
      event: ReactPointerEvent,
      kind: Gesture['kind'],
      extra: Partial<Gesture> = {},
    ) => {
      if (event.button !== 0 || gestureRef.current) return
      const key = viewKeyRef.current
      const gesture: Gesture = {
        kind,
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        moved: false,
        viewKey: key,
        before: stateRef.current.views[key] ?? EMPTY_VIEW,
        viewport: viewportRef.current,
        ...extra,
      }
      gestureRef.current = gesture
      suppressClickRef.current = false
      let frame = 0
      let pending: PointerEvent | null = null

      const apply = (move: PointerEvent) => {
        const g = gestureRef.current
        if (!g) return
        const dxScreen = move.clientX - g.startX
        const dyScreen = move.clientY - g.startY
        if (!g.moved && Math.hypot(dxScreen, dyScreen) < (kind === 'pan' ? 6 : 4)) return
        if (!g.moved) {
          g.moved = true
          setGestureKind(kind)
          if (kind === 'move') setDraggingId(g.id ?? null)
          setMenu(null)
        }
        const scale = g.viewport.scale || 1
        const dx = dxScreen / scale
        const dy = dyScreen / scale

        if (kind === 'pan') {
          updateView(key, (v) => ({
            ...v,
            viewport: { ...g.viewport, x: g.viewport.x + dxScreen, y: g.viewport.y + dyScreen },
          }))
          return
        }
        if (!g.id) return
        const id = g.id
        const original = g.before.cards[id] ?? {}
        const offset = original.offset ?? { x: 0, y: 0 }
        let next: NestedCardSettings = { ...original }

        if (kind === 'move') {
          next.offset = { x: offset.x + dx, y: offset.y + dy }
          const el = document.elementFromPoint(move.clientX, move.clientY)
          const target = readSessionGraphDropTarget(el)
          const overRail = Boolean(el?.closest('[data-working-session-rail]'))
          g.target = target && target.kind !== 'canvas'
            ? target
            : overRail
              ? { kind: 'rail' }
              : null
          const railEntry = el?.closest<HTMLElement>('[data-rail-entry-index]')
          const railIndex = railEntry ? Number(railEntry.dataset.railEntryIndex) : NaN
          g.railDropIndex = Number.isFinite(railIndex) ? railIndex : null
          if (g.target) {
            const title = modelRef.current.nodes.find((node) => node.id === id)?.title ?? ''
            callbacks.current.onSemanticDrag({
              sessionId: id,
              title,
              x: move.clientX,
              y: move.clientY,
              target: g.target,
            })
          } else {
            callbacks.current.onSemanticDrag(null)
          }
        } else if (kind === 'resize' && g.card && g.direction) {
          const d = g.direction
          if (d.includes('e') || d.includes('w')) {
            const desired = g.card.width + (d.includes('w') ? -dx : dx)
            next.width = Math.round(clamp(desired, NESTED_MIN_WIDTH, NESTED_MAX_WIDTH))
            if (d.includes('w')) {
              next.offset = { x: offset.x + g.card.width - next.width, y: offset.y }
            }
          }
          if (d.includes('n') || d.includes('s')) {
            const desired = g.card.height + (d.includes('n') ? -dy : dy)
            next.height = Math.round(clamp(
              desired,
              g.card.minHeight,
              Math.max(g.card.minHeight, NESTED_MAX_HEIGHT),
            ))
            if (d.includes('n')) {
              next.offset = {
                x: next.offset?.x ?? offset.x,
                y: offset.y + g.card.height - next.height,
              }
            }
          }
        } else if (kind === 'gap' && g.gapKey) {
          const gap = Math.round(clamp((g.gap ?? 0) + dy, 0, NESTED_MAX_HEIGHT))
          next.gaps = { ...(original.gaps ?? {}), [g.gapKey]: gap }
          if (original.height !== undefined) {
            next.height = Math.max(
              0,
              original.height + gap - (g.gap ?? 0),
            )
          }
        }
        updateView(key, (v) => ({ ...v, cards: { ...v.cards, [id]: next } }))
      }

      const cleanup = () => {
        if (frame) window.cancelAnimationFrame(frame)
        frame = 0
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', onUp)
        window.removeEventListener('pointercancel', onCancel)
        window.removeEventListener('keydown', onKey, true)
        cleanupRef.current = null
      }
      const end = (cancel: boolean) => {
        const g = gestureRef.current
        if (!g) return
        if (!cancel && pending) apply(pending)
        pending = null
        cleanup()
        gestureRef.current = null
        setGestureKind(null)
        setDraggingId(null)
        callbacks.current.onSemanticDrag(null)
        if (!g.moved) {
          if (!cancel && g.kind === 'pan') callbacks.current.onBlankCanvas()
          return
        }
        suppressClickRef.current = true
        window.setTimeout(() => {
          suppressClickRef.current = false
        }, 0)
        if (g.kind === 'pan') {
          if (cancel) updateView(key, (v) => ({ ...v, viewport: g.before.viewport }))
          return
        }
        if (cancel || (g.kind === 'move' && g.target)) {
          updateView(key, (v) => ({ ...v, cards: g.before.cards }))
          if (!cancel && g.id && g.target) {
            callbacks.current.onSemanticDrop(g.id, g.target, g.railDropIndex ?? null)
          }
          return
        }
        pushUndo(key, g.before.cards)
      }
      const onMove = (move: PointerEvent) => {
        if (move.pointerId !== gesture.pointerId) return
        pending = move
        if (!frame) {
          frame = window.requestAnimationFrame(() => {
            frame = 0
            const latest = pending
            pending = null
            if (latest) apply(latest)
          })
        }
      }
      const onUp = (up: PointerEvent) => {
        if (up.pointerId !== gesture.pointerId) return
        end(false)
      }
      const onCancel = (cancel: PointerEvent) => {
        if (cancel.pointerId === gesture.pointerId) end(true)
      }
      const onKey = (keyEvent: KeyboardEvent) => {
        if (keyEvent.key === 'Escape') {
          keyEvent.preventDefault()
          keyEvent.stopPropagation()
          end(true)
        }
      }
      cleanupRef.current = () => {
        cleanup()
        gestureRef.current = null
      }
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onUp)
      window.addEventListener('pointercancel', onCancel)
      window.addEventListener('keydown', onKey, true)
    },
    [pushUndo, updateView],
  )

  const modelRef = useRef(model)
  modelRef.current = model

  const startMove = useCallback(
    (event: ReactPointerEvent, id: string) => {
      if (event.button !== 0) return
      if ((event.target as HTMLElement).closest('[data-session-drag-ignore]')) return
      event.stopPropagation()
      startGesture(event, 'move', { id })
    },
    [startGesture],
  )

  const onGapPointerDown = useCallback(
    (event: ReactPointerEvent, id: string, gapKey: string, gap: number) => {
      event.stopPropagation()
      event.preventDefault()
      startGesture(event, 'gap', { id, gapKey, gap })
    },
    [startGesture],
  )
  const onGapReset = useCallback((id: string, gapKey: string) => {
    changeCard(id, (card) => {
      const gaps = { ...(card.gaps ?? {}) }
      delete gaps[gapKey]
      const next: NestedCardSettings = { ...card, gaps }
      if (Object.keys(gaps).length === 0) delete next.gaps
      return next
    })
  }, [changeCard])

  const setGap = useCallback((id: string, gapKey: string, gap: number) => {
    const card = layoutRef.current.cards[id]
    let oldGap = 0
    if (card) {
      for (let i = 1; i < card.rows.length; i++) {
        const before = card.rows[i - 1]!
        const after = card.rows[i]!
        if (`${before.row.id}|${after.row.id}` === gapKey) {
          oldGap = after.top - before.top - before.height
        }
      }
    }
    changeCard(id, (settings) => ({
      ...settings,
      gaps: { ...(settings.gaps ?? {}), [gapKey]: gap },
      ...(settings.height !== undefined
        ? { height: Math.max(card?.minHeight ?? 0, settings.height + gap - oldGap) }
        : {}),
    }))
  }, [changeCard])

  const zoomAt = useCallback((factor: number, clientX?: number, clientY?: number) => {
    const rect = surfaceRef.current?.getBoundingClientRect()
    const current = viewportRef.current
    const px = clientX !== undefined && rect ? clientX - rect.left : (rect?.width ?? 0) / 2
    const py = clientY !== undefined && rect ? clientY - rect.top : (rect?.height ?? 0) / 2
    const scale = clamp(current.scale * factor, 0.25, 1.8)
    const ratio = scale / current.scale
    const next = {
      scale,
      x: px - (px - current.x) * ratio,
      y: py - (py - current.y) * ratio,
    }
    viewportRef.current = next
    updateView(viewKeyRef.current, (v) => ({ ...v, viewport: next }))
  }, [updateView])

  useEffect(() => {
    const el = surfaceRef.current
    if (!el) return undefined
    const onWheel = (event: WheelEvent) => {
      const target = event.target as HTMLElement
      if (target.closest('[data-nested-panel]')) return
      const strip = target.closest<HTMLElement>('[data-nested-strip]')
      if (strip && strip.scrollHeight > strip.clientHeight + 1 && !event.ctrlKey && !event.metaKey) {
        return
      }
      event.preventDefault()
      zoomAt(event.deltaY > 0 ? 0.92 : 1.08, event.clientX, event.clientY)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [zoomAt])

  useEffect(() => {
    if (!open) return undefined
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenu(null)
        setMoreParent(null)
        return
      }
      if (isEditable(event.target)) return
      const active = document.activeElement
      if (!rootRef.current || !(active instanceof Node) || !rootRef.current.contains(active)) return
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === 'z') {
        event.preventDefault()
        undo()
      } else if (event.altKey && event.key === 'ArrowLeft') {
        event.preventDefault()
        travel(-1)
      } else if (event.altKey && event.key === 'ArrowRight') {
        event.preventDefault()
        travel(1)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, travel, undo])

  useEffect(() => {
    if (!menu) return undefined
    const close = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('[data-nested-menu]')) return
      setMenu(null)
    }
    window.addEventListener('pointerdown', close)
    return () => window.removeEventListener('pointerdown', close)
  }, [menu])

  const shouldSuppressClick = useCallback(() => suppressClickRef.current, [])
  const path = focus ? nestedAncestors(index, focus) : []
  const compactPath = path.length > 4
    ? [path[0]!, null, ...path.slice(-2)]
    : path

  const searchResults = useMemo(() => {
    if (!filterQuery.trim()) return []
    return model.nodes.filter((node) => sessionMatchesGraphQuery(filterQuery, node))
  }, [filterQuery, model.nodes])

  const openMenu = (event: React.MouseEvent<HTMLElement>, id: string) => {
    event.preventDefault()
    event.stopPropagation()
    setMenu({
      id,
      x: Math.max(8, Math.min(event.clientX, window.innerWidth - 220)),
      y: Math.max(8, Math.min(event.clientY, window.innerHeight - 280)),
    })
  }

  const isVisible = (card: NestedCardLayout, id: string) => {
    if (size.width === 0 || draggingId === id || gestureKind === 'resize') return true
    const margin = 240
    const left = card.x * viewport.scale + viewport.x
    const top = card.y * viewport.scale + viewport.y
    return (
      left + card.width * viewport.scale >= -margin &&
      top + card.height * viewport.scale >= -margin &&
      left <= size.width + margin &&
      top <= size.height + margin
    )
  }

  const resizeByKeyboard = (id: string, direction: Direction, event: React.KeyboardEvent) => {
    const card = layoutRef.current.cards[id]
    if (!card) return
    const step = event.shiftKey ? 32 : 8
    let dx = 0
    let dy = 0
    if (event.key === 'ArrowLeft') dx = -step
    else if (event.key === 'ArrowRight') dx = step
    else if (event.key === 'ArrowUp') dy = -step
    else if (event.key === 'ArrowDown') dy = step
    else return
    event.preventDefault()
    event.stopPropagation()
    changeCard(id, (settings) => {
      const next = { ...settings }
      const offset = { ...(settings.offset ?? { x: 0, y: 0 }) }
      if (dx && (direction.includes('e') || direction.includes('w'))) {
        next.width = clamp(card.width + (direction.includes('w') ? -dx : dx), NESTED_MIN_WIDTH, NESTED_MAX_WIDTH)
        if (direction.includes('w')) offset.x += card.width - next.width
      }
      if (dy && (direction.includes('n') || direction.includes('s'))) {
        next.height = clamp(card.height + (direction.includes('n') ? -dy : dy), card.minHeight, Math.max(card.minHeight, NESTED_MAX_HEIGHT))
        if (direction.includes('n')) offset.y += card.height - next.height
      }
      if (offset.x || offset.y || settings.offset) next.offset = offset
      return next
    })
  }

  void undoVersion
  const canUndo = (undoRef.current[viewKey]?.length ?? 0) > 0
  const hasManual = Object.values(view.cards).some(
    (card) => card.width !== undefined || card.height !== undefined || card.offset || card.gaps,
  )

  return (
    <div className={styles.container} ref={rootRef} tabIndex={-1} data-nested-graph="">
      <div className={styles.toolbar}>
        <button
          type="button"
          className={styles.tool}
          disabled={state.history.index <= 0}
          onClick={() => travel(-1)}
          aria-label={n('back')}
          title={n('back')}
        >
          <ArrowLeft size={14} aria-hidden />
        </button>
        <button
          type="button"
          className={styles.tool}
          disabled={state.history.index >= state.history.entries.length - 1}
          onClick={() => travel(1)}
          aria-label={n('forward')}
          title={n('forward')}
        >
          <ArrowRight size={14} aria-hidden />
        </button>
        <nav className={styles.crumbs} aria-label={n('breadcrumb')}>
          <button
            type="button"
            className={styles.crumb}
            aria-current={!focus ? 'page' : undefined}
            onClick={() => navigate(null)}
          >
            {n('overview')}
          </button>
          {compactPath.map((id, i) => (
            <span className={styles.crumbPart} key={id ?? `ellipsis-${i}`}>
              <ChevronRight size={12} aria-hidden />
              {id ? (
                <button
                  type="button"
                  className={styles.crumb}
                  aria-current={id === focus ? 'page' : undefined}
                  title={index.byId.get(id)?.title}
                  onClick={() => navigate(id)}
                >
                  {index.byId.get(id)?.title || ts('chat.history.untitled')}
                </button>
              ) : (
                <span className={styles.ellipsis}>…</span>
              )}
            </span>
          ))}
        </nav>
        <div className={styles.tools}>
          {hasManual ? <span className={styles.manualLabel}>{n('manual')}</span> : null}
          <button type="button" className={styles.tool} disabled={!canUndo} onClick={undo} title={n('undo')} aria-label={n('undo')}>
            <Undo2 size={14} aria-hidden />
          </button>
          <button type="button" className={styles.tool} disabled={!hasManual} onClick={resetView} title={n('resetView')} aria-label={n('resetView')}>
            <RotateCcw size={14} aria-hidden />
          </button>
          <button type="button" className={styles.tool} onClick={() => zoomAt(1 / 1.15)} title={n('zoomOut')} aria-label={n('zoomOut')}>
            <Minus size={14} aria-hidden />
          </button>
          <span className={styles.zoom}>{Math.round(viewport.scale * 100)}%</span>
          <button type="button" className={styles.tool} onClick={() => zoomAt(1.15)} title={n('zoomIn')} aria-label={n('zoomIn')}>
            <Plus size={14} aria-hidden />
          </button>
          <button
            type="button"
            className={styles.tool}
            onClick={() => updateView(viewKey, (v) => ({ ...v, viewport: undefined }))}
            title={n('fit')}
            aria-label={n('fit')}
          >
            <Maximize2 size={14} aria-hidden />
          </button>
        </div>
      </div>

      <div
        ref={surfaceRef}
        className={`${overlayStyles.canvas} ${styles.surface} ${gestureKind === 'pan' || gestureKind === 'move' ? overlayStyles.canvasDragging : ''} ${dropActive ? overlayStyles.canvasDropTarget : ''}`}
        data-session-graph-drop="canvas"
        onPointerDown={(event) => {
          if (event.button !== 0) return
          const target = event.target as HTMLElement
          if (target.closest('[data-session-node], [data-nested-panel], [data-nested-wrapper]')) return
          rootRef.current?.focus({ preventScroll: true })
          startGesture(event, 'pan')
        }}
        onClickCapture={(event) => {
          if (suppressClickRef.current) {
            event.preventDefault()
            event.stopPropagation()
          }
        }}
      >
        {model.nodes.length === 0 ? (
          <p className={overlayStyles.empty}>{ts('chat.sessionGraph.empty')}</p>
        ) : (
          <div
            className={overlayStyles.world}
            style={{ transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.scale})` }}
          >
            <svg className={overlayStyles.edges} aria-hidden>
              {layout.edges.map((edge) => {
                const source = layout.cards[edge.source]
                const target = layout.cards[edge.target]
                if (!source || !target) return null
                let sourceY = edge.sourceY
                if (source.scrollable) {
                  sourceY -= scrolls[edge.source] ?? 0
                  sourceY = clamp(sourceY, NESTED_HEADER + 8, source.height - NESTED_BOTTOM - 8)
                }
                const x1 = source.x + source.width
                const y1 = source.y + sourceY
                const x2 = target.x
                const y2 = target.y + edge.targetY
                const bend = Math.max(32, Math.abs(x2 - x1) / 2)
                return (
                  <path
                    key={`${edge.source}-${edge.target}`}
                    className={styles.edge}
                    d={`M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`}
                    data-nested-edge={`${edge.source}->${edge.target}`}
                  />
                )
              })}
            </svg>
            {projection.nodes.map((node) => {
              const card = layout.cards[node.id]
              const session = index.byId.get(node.sessionId)
              if (!card || !session || !isVisible(card, node.id)) return null
              const dimmed = Boolean(filterQuery.trim()) && !sessionMatchesGraphQuery(filterQuery, session)
              if (node.kind === 'session') {
                return (
                  <div
                    key={node.id}
                    className={`${styles.wrapper} ${draggingId === node.id ? styles.dragging : ''} ${highlighted === node.id ? styles.wrapperHighlighted : ''}`}
                    style={{ left: card.x, top: card.y, width: card.width, height: card.height }}
                    data-nested-wrapper=""
                    data-nested-level={node.level}
                  >
                    {renderSession({
                      node,
                      card,
                      onPointerDown: (event) => startMove(event, node.id),
                      onContent,
                      onScroll,
                      onEnter: () => navigate(node.id),
                      onExpand: () => changeCard(node.id, (settings) => ({ ...settings, expanded: true })),
                      onGapPointerDown,
                      onGapReset,
                      onGapKeyboard: setGap,
                      onContextMenu: (event) => openMenu(event, node.id),
                      dimmed,
                      dragging: draggingId === node.id,
                      shouldSuppressClick,
                    })}
                    {DIRECTIONS.map((direction) => (
                      <div
                        key={direction}
                        className={styles.resize}
                        data-direction={direction}
                        data-session-drag-ignore=""
                        role="separator"
                        aria-label={`${n('resize')}: ${session.title}`}
                        aria-orientation={direction === 'n' || direction === 's' ? 'horizontal' : 'vertical'}
                        tabIndex={direction === 'se' ? 0 : -1}
                        onPointerDown={(event) => {
                          event.preventDefault()
                          event.stopPropagation()
                          startGesture(event, 'resize', { id: node.id, card, direction })
                        }}
                        onDoubleClick={(event) => {
                          event.stopPropagation()
                          changeCard(node.id, (settings) => {
                            const next = { ...settings }
                            if (direction.includes('e') || direction.includes('w')) delete next.width
                            if (direction.includes('n') || direction.includes('s')) delete next.height
                            return next
                          })
                        }}
                        onKeyDown={(event) => resizeByKeyboard(node.id, direction, event)}
                      />
                    ))}
                    {gestureKind === 'resize' && gestureRef.current?.id === node.id ? (
                      <span className={styles.sizeLabel}>
                        {Math.round(card.width)} × {Math.round(card.height)}
                      </span>
                    ) : null}
                  </div>
                )
              }
              const allChildren = node.kind === 'more' ? index.children.get(node.sessionId) ?? [] : []
              return (
                <SessionGraphNestedEntry
                  key={node.id}
                  node={node}
                  session={session}
                  card={card}
                  aggregate={index.aggregates.get(node.sessionId)!}
                  dimmed={dimmed}
                  highlighted={highlighted === node.id}
                  moreCount={Math.max(0, allChildren.length - NESTED_BRANCH_PAGE)}
                  onEnter={() => {
                    if (suppressClickRef.current) return
                    if (node.kind === 'more') {
                      setBranchQuery('')
                      setMoreParent(node.sessionId)
                    } else {
                      navigate(node.sessionId)
                    }
                  }}
                  onPointerDown={(event) => {
                    if (node.kind !== 'more') startMove(event, node.id)
                    else event.stopPropagation()
                  }}
                  onContextMenu={node.kind === 'more' ? undefined : (event) => openMenu(event, node.id)}
                />
              )
            })}
          </div>
        )}

        {filterQuery.trim() ? (
          <div className={styles.searchPanel} data-nested-panel="">
            <div className={styles.panelHead}>
              <span>{n('searchResults')}</span>
              <button type="button" className={styles.tool} onClick={onClearFilter} aria-label={n('close')}>
                <X size={14} aria-hidden />
              </button>
            </div>
            <div className={styles.panelList}>
              {searchResults.length === 0 ? <p className={styles.panelEmpty}>{n('noResults')}</p> : null}
              {searchResults.slice(0, 50).map((session) => (
                <button
                  type="button"
                  key={session.id}
                  className={styles.panelItem}
                  onClick={() => {
                    navigate(session.id)
                    onClearFilter()
                  }}
                >
                  <span>{session.title || ts('chat.history.untitled')}</span>
                  <ChevronRight size={13} aria-hidden />
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {moreParent && index.byId.has(moreParent) ? (() => {
          const branches = index.children.get(moreParent) ?? []
          const total = Math.max(1, Math.ceil(branches.length / NESTED_BRANCH_PAGE))
          const page = Math.min(view.pages?.[moreParent] ?? 0, total - 1)
          const setPage = (next: number) => updateView(viewKey, (v) => ({
            ...v,
            pages: { ...(v.pages ?? {}), [moreParent]: clamp(next, 0, total - 1) },
          }))
          return (
            <div className={styles.branchPanel} data-nested-panel="" role="dialog" aria-label={n('moreTitle', { title: index.byId.get(moreParent)!.title })}>
              <div className={styles.panelHead}>
                <span>{n('moreTitle', { title: index.byId.get(moreParent)!.title })}</span>
                <button type="button" className={styles.tool} onClick={() => setMoreParent(null)} aria-label={n('close')}>
                  <X size={14} aria-hidden />
                </button>
              </div>
              <input
                className={styles.branchSearch}
                type="search"
                value={branchQuery}
                onChange={(event) => setBranchQuery(event.target.value)}
                placeholder={n('searchBranches')}
                aria-label={n('searchBranches')}
              />
              <div className={styles.panelList}>
                {branches.filter((branch) => sessionMatchesGraphQuery(branchQuery, branch)).map((branch) => (
                  <button type="button" key={branch.id} className={styles.panelItem} onClick={() => navigate(branch.id)}>
                    <span>{branch.responsibility || branch.title || ts('chat.history.untitled')}</span>
                    <ChevronRight size={13} aria-hidden />
                  </button>
                ))}
              </div>
              <div className={styles.pagination}>
                <button type="button" className={styles.tool} disabled={page <= 0} onClick={() => setPage(page - 1)} aria-label={n('previousPage')}>
                  <ArrowLeft size={14} aria-hidden />
                </button>
                <span>{n('page', { page: page + 1, total })}</span>
                <button type="button" className={styles.tool} disabled={page >= total - 1} onClick={() => setPage(page + 1)} aria-label={n('nextPage')}>
                  <ArrowRight size={14} aria-hidden />
                </button>
              </div>
            </div>
          )
        })() : null}
      </div>

      {menu ? createPortal(
        <div className={styles.menu} style={{ left: menu.x, top: menu.y }} role="menu" aria-label={n('actions')} data-nested-menu="">
          {menu.id !== focus ? (
            <button type="button" role="menuitem" onClick={() => navigate(menu.id)}>{n('enterShort')}</button>
          ) : null}
          <button type="button" role="menuitem" onClick={() => { onOpenChat(menu.id); setMenu(null) }}>{n('openChat')}</button>
          <button type="button" role="menuitem" onClick={() => { onHistory(menu.id); setMenu(null) }}>{n('history')}</button>
          <button type="button" role="menuitem" onClick={() => { onBranch(menu.id); setMenu(null) }}>{n('branch')}</button>
          {index.parent.get(menu.id) ? (
            <button type="button" role="menuitem" onClick={() => navigate(index.parent.get(menu.id) ?? null)}>{n('parentGraph')}</button>
          ) : null}
          {view.cards[menu.id]?.expanded ? (
            <button type="button" role="menuitem" onClick={() => {
              changeCard(menu.id, (card) => ({ ...card, expanded: false }))
              setMenu(null)
            }}>{n('collapse')}</button>
          ) : null}
          <button type="button" role="menuitem" onClick={() => { resetCard(menu.id); setMenu(null) }}>{n('resetCard')}</button>
        </div>,
        document.body,
      ) : null}
    </div>
  )
}
