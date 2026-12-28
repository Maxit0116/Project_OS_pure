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
  LocateFixed,
  Plus,
  RotateCcw,
  Undo2,
  X,
  ZoomOut,
  ZoomIn,
  Scan,
} from 'lucide-react'
import type { ChatSessionHead, SessionGraphModel } from '@contracts/index'
import { useI18n } from '../../i18n'
import SessionGraphNestedEntry from './SessionGraphNestedEntry'
import {
  buildNestedIndex,
  initialNestedRows,
  nestedAncestors,
  nestedDirection,
  nestedPageKey,
  nestedPageLimit,
  nestedPageSize,
  projectNestedGraph,
  type NestedDirection,
  type NestedNode,
} from './sessionGraphNested'
import { routeNestedEdge } from './sessionGraphNestedRouting'
import {
  clamp,
  fitNestedViewport,
  layoutNestedGraph,
  NESTED_MAX_HEIGHT,
  NESTED_MAX_WIDTH,
  NESTED_MIN_WIDTH,
  type NestedCardLayout,
  type NestedCardSettings,
  type NestedContent,
  type NestedLayout,
  type NestedViewState,
  type NestedViewport,
} from './sessionGraphNestedLayout'
import {
  hasNestedState,
  loadNestedState,
  nestedViewKey,
  saveNestedState,
  type NestedSavedState,
} from './sessionGraphNestedStorage'
import { sessionMatchesGraphQuery } from './sessionGraphCardMeta'
import { readSessionGraphDropTarget, type SessionDropTarget } from './useSessionGraphDrag'
import overlayStyles from './SessionGraphOverlay.module.css'
import styles from './SessionGraphNested.module.css'

export interface NestedRelation {
  forkLayout: NestedDirection
  forkMessageId?: string
  forkAnchorOffsetY?: number
}

export interface NestedLocateRequest {
  sessionId: string
  nonce: number
}

export interface NestedSidebarNavigation {
  target: string | null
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
  onCreateMenu: (event: React.MouseEvent<HTMLElement>) => void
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
  sidebarNavigation?: NestedSidebarNavigation | null
  onSidebarNavigationHandled?: (nonce: number) => void
  onFocusChange?: (focus: string | null) => void
  onBlankCanvas: () => void
  onOpenChat: (sessionId: string) => void
  onHistory: (sessionId: string) => void
  onBranch: (sessionId: string) => void | Promise<unknown>
  onRefine?: (sessionId: string, messageId: string, anchorY: number) => void | Promise<unknown>
  onChangeRelation?: (sessionId: string, relation: NestedRelation) => Promise<void>
  onSemanticDrop: (
    sessionId: string,
    target: SessionDropTarget,
    railDropIndex: number | null,
  ) => void
  onSemanticDrag: (drag: { sessionId: string; title: string; x: number; y: number; target: SessionDropTarget | null } | null) => void
  renderSession: (props: NestedSessionRender) => ReactNode
  navigationRef?: React.MutableRefObject<((sessionId: string) => void) | null>
  createdBranch?: { parentId: string; childId: string; nonce: number } | null
  initialFocusId?: string | null
  renderSampleGuide?: (focus: string | null, navigate: (target: string | null) => void) => ReactNode
}

type Direction = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'
const DIRECTIONS: Direction[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']
const RESIZE_CURSORS: Record<Direction, string> = {
  n: 'ns-resize',
  s: 'ns-resize',
  e: 'ew-resize',
  w: 'ew-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
  nw: 'nwse-resize',
  se: 'nwse-resize',
}
const EMPTY_VIEW: NestedViewState = { cards: {} }

type UndoEntry =
  | { kind: 'layout'; cards: Record<string, NestedCardSettings> }
  | {
      kind: 'relation'
      id: string
      before: NestedRelation
      after: NestedRelation
      cards: Record<string, NestedCardSettings>
    }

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
  sidebarNavigation = null,
  onSidebarNavigationHandled,
  onFocusChange,
  onBlankCanvas,
  onOpenChat,
  onHistory,
  onBranch,
  onRefine,
  onChangeRelation,
  onSemanticDrop,
  onSemanticDrag,
  renderSession,
  navigationRef,
  createdBranch,
  initialFocusId = null,
  renderSampleGuide,
}: Props) {
  const { ts } = useI18n()
  const n = useCallback(
    (key: string, params?: Record<string, string | number>) =>
      ts(`chat.sessionGraph.nested.${key}`, params),
    [ts],
  )
  const [state, setState] = useState<NestedSavedState>(() => {
    const loaded = loadNestedState(storageKey)
    if (initialFocusId && !hasNestedState(storageKey)) {
      return { ...loaded, history: { entries: [null, initialFocusId], index: 1 } }
    }
    return loaded
  })
  const stateRef = useRef(state)
  const [content, setContent] = useState<Record<string, NestedContent>>({})
  const [scrolls, setScrolls] = useState<Record<string, number>>({})
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [gestureKind, setGestureKind] = useState<Gesture['kind'] | null>(null)
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [moreParent, setMoreParent] = useState<string | null>(null)
  const [moreDirection, setMoreDirection] = useState<NestedDirection>('aside')
  const [branchQuery, setBranchQuery] = useState('')
  const [menu, setMenu] = useState<{
    id: string
    x: number
    y: number
    mode?: 'create' | 'create-refine' | 'change-refine'
  } | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const [connectionDraft, setConnectionDraft] = useState<{
    id: string
    x: number
    y: number
  } | null>(null)
  const connectionCleanup = useRef<(() => void) | null>(null)
  const creatingRef = useRef(false)
  const [highlighted, setHighlighted] = useState<string | null>(null)
  const [undoVersion, setUndoVersion] = useState(0)
  const undoRef = useRef<Record<string, UndoEntry[]>>({})
  const undoBusy = useRef(false)
  const revealRef = useRef<string | null>(null)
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
  const previousLayout = useRef<{ key: string; layout: NestedLayout } | null>(null)
  const layout = useMemo(
    () => layoutNestedGraph(index, projection, view, layoutContent, overviewWidth, {
      viewportWidth: size.width || 1200,
      viewportHeight: size.height || 800,
      previous: previousLayout.current?.key === viewKey ? previousLayout.current.layout : null,
      draggingId,
    }),
    [index, projection, view, layoutContent, overviewWidth, size.width, size.height, viewKey, draggingId],
  )
  const layoutRef = useRef(layout)
  layoutRef.current = layout
  useLayoutEffect(() => {
    previousLayout.current = { key: viewKey, layout }
  }, [layout, viewKey])

  const fitted = useMemo(
    () => fitNestedViewport(layout, size.width || 1200, size.height || 800),
    [layout, size.height, size.width],
  )
  const topology = useMemo(
    () => projection.nodes.map((node) => `${node.id}:${node.parentId ?? ''}:${node.direction ?? ''}`).join('|'),
    [projection],
  )
  const cameraRef = useRef<{ key: string; topology: string; viewport: NestedViewport } | null>(null)
  const retained = cameraRef.current?.key === viewKey && cameraRef.current.topology !== topology
    ? cameraRef.current.viewport
    : undefined
  const [stableCamera, setStableCamera] = useState<{ key: string; viewport: NestedViewport } | null>(null)
  const viewport = view.viewport ??
    (stableCamera?.key === viewKey ? stableCamera.viewport : undefined) ??
    retained ??
    fitted
  const viewportRef = useRef(viewport)
  viewportRef.current = viewport

  useLayoutEffect(() => {
    if (size.width === 0 || size.height === 0) return
    const previous = cameraRef.current
    if (previous && previous.key === viewKey && previous.topology !== topology && !view.viewport) {
      setStableCamera({ key: viewKey, viewport: previous.viewport })
    } else if (previous?.key !== viewKey) {
      setStableCamera(null)
    }
    cameraRef.current = { key: viewKey, topology, viewport }
  }, [size.height, size.width, topology, view.viewport, viewKey, viewport])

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

  const handledSidebarNavigation = useRef<number | null>(null)
  useLayoutEffect(() => {
    if (!sidebarNavigation || handledSidebarNavigation.current === sidebarNavigation.nonce) return
    handledSidebarNavigation.current = sidebarNavigation.nonce
    navigate(sidebarNavigation.target)
    onSidebarNavigationHandled?.(sidebarNavigation.nonce)
  }, [navigate, onSidebarNavigationHandled, sidebarNavigation])

  useLayoutEffect(() => {
    onFocusChange?.(focus)
  }, [focus, onFocusChange])

  const handledBranch = useRef<number | null>(null)
  useEffect(() => {
    if (!createdBranch || handledBranch.current === createdBranch.nonce) return
    const { parentId, childId } = createdBranch
    if (!index.byId.has(childId) || !index.byId.has(parentId)) return
    handledBranch.current = createdBranch.nonce

    const direction = nestedDirection(index.byId.get(childId)!)
    const siblings = (index.children.get(parentId) ?? []).filter(
      (node) => nestedDirection(node) === direction,
    )
    const siblingIndex = siblings.findIndex((node) => node.id === childId)
    const page = siblings.length > nestedPageLimit(direction)
      ? Math.floor(Math.max(0, siblingIndex) / nestedPageSize(direction))
      : 0
    let targetFocus = focus
    const parent = projection.byId.get(parentId)
    if (!parent || parent.kind !== 'session') targetFocus = parentId
    if (targetFocus !== focus) navigate(targetFocus)
    const key = nestedViewKey(targetFocus)
    updateView(key, (v) => ({
      ...v,
      pages: { ...(v.pages ?? {}), [nestedPageKey(parentId, direction)]: page },
    }))
    setHighlighted(childId)
    revealRef.current = childId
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
    undoRef.current[key] = [...stack.slice(-39), { kind: 'layout', cards }]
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

  const undo = useCallback(async () => {
    if (undoBusy.current) return
    const key = viewKeyRef.current
    const stack = undoRef.current[key] ?? []
    const previous = stack[stack.length - 1]
    if (!previous) return
    undoBusy.current = true
    try {
      if (previous.kind === 'relation') {
        if (!onChangeRelation) return
        await onChangeRelation(previous.id, previous.before)
      }
      undoRef.current[key] = (undoRef.current[key] ?? []).filter((entry) => entry !== previous)
      updateView(key, (v) => ({ ...v, cards: previous.cards }))
      setActionError(null)
    } catch {
      setActionError(n('relationFailed'))
    } finally {
      undoBusy.current = false
      setUndoVersion((v) => v + 1)
    }
  }, [n, onChangeRelation, updateView])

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
    setStableCamera(null)
    if (cameraRef.current) cameraRef.current = { ...cameraRef.current, topology }
    updateView(key, (v) => ({ ...v, cards, viewport: undefined }))
  }, [pushUndo, topology, updateView])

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
      let lastPointer: PointerEvent | null = null
      let autoFrame = 0
      let autoTime = 0
      let panX = 0
      let panY = 0
      const initialViewport = gesture.viewport
      const html = document.documentElement
      let cursorLocked = false
      const previousCursor = html.style.getPropertyValue('--nested-gesture-cursor')
      const lockCursor = () => {
        if (cursorLocked) return
        const cursor = kind === 'resize' && gesture.direction
          ? RESIZE_CURSORS[gesture.direction]
          : kind === 'gap'
            ? 'row-resize'
            : kind === 'move' || kind === 'pan'
              ? 'grabbing'
              : ''
        if (!cursor) return
        cursorLocked = true
        html.style.setProperty('--nested-gesture-cursor', cursor)
        html.setAttribute('data-nested-gesture-cursor', '')
      }

      const apply = (move: PointerEvent) => {
        const g = gestureRef.current
        if (!g) return
        const dxScreen = move.clientX - g.startX
        const dyScreen = move.clientY - g.startY
        if (!g.moved && Math.hypot(dxScreen, dyScreen) < (kind === 'pan' ? 6 : 4)) return
        if (!g.moved) {
          g.moved = true
          lockCursor()
          setGestureKind(kind)
          if (kind === 'move') setDraggingId(g.id ?? null)
          setMenu(null)
        }
        const scale = g.viewport.scale || 1
        const dx = (dxScreen - (kind === 'move' ? panX : 0)) / scale
        const dy = (dyScreen - (kind === 'move' ? panY : 0)) / scale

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

      const autoPan = (time: number) => {
        autoFrame = 0
        const g = gestureRef.current
        if (!g || kind !== 'move') return
        const elapsed = autoTime ? Math.min(40, time - autoTime) : 16
        autoTime = time
        const rect = surfaceRef.current?.getBoundingClientRect()
        if (g.moved && lastPointer && rect && !g.target) {
          const margin = 32
          const speed = (position: number, start: number, end: number) => {
            if (position < start + margin) return Math.min(1, (start + margin - position) / margin)
            if (position > end - margin) return -Math.min(1, (position - (end - margin)) / margin)
            return 0
          }
          const vx = speed(lastPointer.clientX, rect.left, rect.right)
          const vy = speed(lastPointer.clientY, rect.top, rect.bottom)
          if (vx || vy) {
            panX += vx * 0.65 * elapsed
            panY += vy * 0.65 * elapsed
            const nextViewport = {
              ...initialViewport,
              x: initialViewport.x + panX,
              y: initialViewport.y + panY,
            }
            viewportRef.current = nextViewport
            updateView(key, (v) => ({ ...v, viewport: nextViewport }))
            apply(lastPointer)
          }
        }
        autoFrame = window.requestAnimationFrame(autoPan)
      }

      const cleanup = () => {
        if (cursorLocked) {
          cursorLocked = false
          html.removeAttribute('data-nested-gesture-cursor')
          if (previousCursor) html.style.setProperty('--nested-gesture-cursor', previousCursor)
          else html.style.removeProperty('--nested-gesture-cursor')
        }
        if (frame) window.cancelAnimationFrame(frame)
        if (autoFrame) window.cancelAnimationFrame(autoFrame)
        frame = 0
        autoFrame = 0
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
          updateView(key, (v) => ({
            ...v,
            cards: g.before.cards,
            ...(cancel && (panX || panY) ? { viewport: g.before.viewport } : {}),
          }))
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
        lastPointer = move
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
      if (kind === 'resize' || kind === 'gap') lockCursor()
      if (kind === 'move') autoFrame = window.requestAnimationFrame(autoPan)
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
    document.querySelector<HTMLButtonElement>('[data-nested-menu] button:not(:disabled)')?.focus({ preventScroll: true })
    const close = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('[data-nested-menu]')) return
      setMenu(null)
    }
    window.addEventListener('pointerdown', close)
    return () => window.removeEventListener('pointerdown', close)
  }, [menu])

  const shouldSuppressClick = useCallback(() => suppressClickRef.current, [])

  const createBranch = async (
    id: string,
    refinement?: { messageId: string; anchorY: number },
  ): Promise<string | null> => {
    if (creatingRef.current) return null
    creatingRef.current = true
    setActionError(null)
    setMenu(null)
    try {
      const result = refinement && onRefine
        ? await onRefine(id, refinement.messageId, refinement.anchorY)
        : await onBranch(id)
      if (result === null) {
        setActionError(n('createFailed'))
        return null
      }
      return typeof result === 'string' ? result : null
    } catch {
      setActionError(n('createFailed'))
      return null
    } finally {
      creatingRef.current = false
    }
  }

  const parentRows = (parentId: string) => {
    const parent = index.byId.get(parentId)
    if (!parent) return []
    const items = content[parentId]?.items ?? parent.previewStrip
    return items.filter((item) => !item.id.startsWith('note:parent-cite:'))
  }

  const changeRelation = async (id: string, relation: NestedRelation) => {
    if (!onChangeRelation || undoBusy.current) return
    const session = index.byId.get(id)
    const parentId = index.parent.get(id)
    if (!session || !parentId) return
    const key = viewKeyRef.current
    const before: NestedRelation = {
      forkLayout: nestedDirection(session),
      forkMessageId: session.forkDisplayMessageId ?? session.forkMessageId ?? '',
      ...(typeof session.forkAnchorOffsetY === 'number'
        ? { forkAnchorOffsetY: session.forkAnchorOffsetY }
        : {}),
    }
    undoBusy.current = true
    setMenu(null)
    setActionError(null)
    try {
      await onChangeRelation(id, relation)
      const current = stateRef.current.views[key] ?? EMPTY_VIEW
      const stack = undoRef.current[key] ?? []
      undoRef.current[key] = [
        ...stack.slice(-39),
        { kind: 'relation', id, before, after: relation, cards: current.cards },
      ]
      const siblings = (index.children.get(parentId) ?? []).filter(
        (child) => child.id !== id && nestedDirection(child) === relation.forkLayout,
      )
      const all = index.children.get(parentId) ?? []
      const ordered = all.filter(
        (child) => child.id === id || siblings.some((sibling) => sibling.id === child.id),
      )
      const position = ordered.findIndex((child) => child.id === id)
      const direction = relation.forkLayout
      const page = ordered.length > nestedPageLimit(direction)
        ? Math.floor(Math.max(0, position) / nestedPageSize(direction))
        : 0
      updateView(key, (v) => {
        const card = { ...(v.cards[id] ?? {}) }
        delete card.offset
        return {
          ...v,
          cards: { ...v.cards, [id]: card },
          pages: { ...(v.pages ?? {}), [nestedPageKey(parentId, direction)]: page },
        }
      })
      setHighlighted(id)
      revealRef.current = id
      setUndoVersion((v) => v + 1)
    } catch {
      setActionError(n('relationFailed'))
    } finally {
      undoBusy.current = false
    }
  }

  const startConnection = (event: ReactPointerEvent, id: string) => {
    if (event.button !== 0) return
    event.stopPropagation()
    connectionCleanup.current?.()
    const startX = event.clientX
    const startY = event.clientY
    const pointerId = event.pointerId
    const startKey = viewKeyRef.current
    let moved = false

    const point = (clientX: number, clientY: number) => {
      const rect = surfaceRef.current?.getBoundingClientRect()
      const v = viewportRef.current
      return {
        x: (clientX - (rect?.left ?? 0) - v.x) / v.scale,
        y: (clientY - (rect?.top ?? 0) - v.y) / v.scale,
      }
    }
    const cleanup = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('keydown', keydown, true)
      setConnectionDraft(null)
      connectionCleanup.current = null
    }
    const suppress = () => {
      suppressClickRef.current = true
      window.setTimeout(() => { suppressClickRef.current = false }, 0)
    }
    const move = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return
      if (!moved && Math.hypot(e.clientX - startX, e.clientY - startY) < 5) return
      moved = true
      setConnectionDraft({ id, ...point(e.clientX, e.clientY) })
    }
    const up = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return
      cleanup()
      if (!moved) return
      suppress()
      const p = point(e.clientX, e.clientY)
      const parent = layoutRef.current.cards[id]
      const element = document.elementFromPoint(e.clientX, e.clientY)
      if (
        !parent ||
        startKey !== viewKeyRef.current ||
        p.y <= parent.y + parent.height + 24 ||
        !element ||
        !surfaceRef.current?.contains(element) ||
        element.closest('[data-session-node], [data-nested-wrapper], [data-nested-panel]')
      ) return
      void createBranch(id)
    }
    const cancel = () => {
      if (moved) suppress()
      cleanup()
    }
    const keydown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      suppress()
      cleanup()
    }
    connectionCleanup.current = cleanup
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('keydown', keydown, true)
  }

  useEffect(() => () => connectionCleanup.current?.(), [])

  useLayoutEffect(() => {
    const id = revealRef.current
    if (!id || !size.width || !size.height) return
    const card = layout.cards[id]
    if (!card) return
    revealRef.current = null
    const v = viewportRef.current
    const margin = 32
    const left = card.x * v.scale + v.x
    const top = card.y * v.scale + v.y
    const right = left + card.width * v.scale
    const bottom = top + card.height * v.scale
    let dx = 0
    let dy = 0
    if (left < margin || card.width * v.scale > size.width - margin * 2) {
      if (left < margin || right > size.width - margin) dx = margin - left
    } else if (right > size.width - margin) {
      dx = size.width - margin - right
    }
    if (top < margin || card.height * v.scale > size.height - margin * 2) {
      if (top < margin || bottom > size.height - margin) dy = margin - top
    } else if (bottom > size.height - margin) {
      dy = size.height - margin - bottom
    }
    if (dx || dy) {
      const next = { ...v, x: v.x + dx, y: v.y + dy }
      viewportRef.current = next
      updateView(viewKey, (current) => ({ ...current, viewport: next }))
    }
  }, [layout, size.height, size.width, updateView, viewKey])

  const fitView = () => {
    setStableCamera(null)
    if (cameraRef.current) cameraRef.current = { key: viewKey, topology, viewport: fitted }
    updateView(viewKey, (v) => ({ ...v, viewport: undefined }))
  }

  const returnToCore = () => {
    const core = focus ? layout.cards[focus] : undefined
    if (!core) {
      fitView()
      return
    }
    const scale = Math.max(viewport.scale, 0.75)
    updateView(viewKey, (v) => ({
      ...v,
      viewport: {
        scale,
        x: size.width / 2 - (core.x + core.width / 2) * scale,
        y: Math.max(32, size.height * 0.2) - core.y * scale,
      },
    }))
  }
  const path = focus ? nestedAncestors(index, focus) : []
  const compactPath = path.length > 4
    ? [path[0]!, null, ...path.slice(-2)]
    : path

  const searchResults = useMemo(() => {
    if (!filterQuery.trim()) return []
    return model.nodes.filter((node) => sessionMatchesGraphQuery(filterQuery, node))
  }, [filterQuery, model.nodes])

  const openMenu = (event: React.MouseEvent<HTMLElement>, id: string, mode?: 'create') => {
    event.preventDefault()
    event.stopPropagation()
    const rect = event.currentTarget.getBoundingClientRect()
    const keyboard = event.clientX === 0 && event.clientY === 0
    const x = keyboard ? rect.left : event.clientX
    const y = keyboard ? rect.bottom : event.clientY
    setMenu({
      id,
      mode,
      x: Math.max(8, Math.min(x, window.innerWidth - 280)),
      y: Math.max(8, Math.min(y, window.innerHeight - 400)),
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
            <ZoomOut size={14} aria-hidden />
          </button>
          <span className={styles.zoom}>{Math.round(viewport.scale * 100)}%</span>
          <button type="button" className={styles.tool} onClick={() => zoomAt(1.15)} title={n('zoomIn')} aria-label={n('zoomIn')}>
            <ZoomIn size={14} aria-hidden />
          </button>
          <button
            type="button"
            className={styles.tool}
            onClick={fitView}
            title={n('fit')}
            aria-label={n('fit')}
          >
            <Scan size={14} aria-hidden />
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
            style={{
              transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.scale})`,
              '--nested-zoom': viewport.scale,
            } as React.CSSProperties}
          >
            <svg className={overlayStyles.edges} aria-hidden>
              {layout.edges.map((edge) => {
                const route = routeNestedEdge(edge, layout.cards, scrolls[edge.source] ?? 0)
                if (!route) return null
                const active = hoveredId !== null && (
                  hoveredId === edge.source ||
                  hoveredId === edge.target ||
                  (index.byId.has(hoveredId) && nestedAncestors(index, hoveredId).includes(edge.target))
                )
                return (
                  <g key={`${edge.source}-${edge.target}`}>
                    <path
                      className={`${styles.edge} ${active ? styles.edgeActive : ''}`}
                      d={route.path}
                      data-nested-edge={`${edge.source}->${edge.target}`}
                      data-direction={edge.direction ?? 'aside'}
                      data-route={route.kind}
                    />
                    <path
                      className={styles.edgeHit}
                      d={route.path}
                      onPointerEnter={() => setHoveredId(edge.target)}
                      onPointerLeave={() => setHoveredId(null)}
                    >
                      <title>{n(edge.direction === 'below' ? 'coreRelation' : 'refineRelation')}</title>
                    </path>
                  </g>
                )
              })}
              {connectionDraft && layout.cards[connectionDraft.id] ? (() => {
                const source = layout.cards[connectionDraft.id]!
                const x = source.x + source.width / 2
                const y = source.y + source.height
                const valid = connectionDraft.y > y + 24
                return (
                  <g className={styles.connectionDraft}>
                    <path
                      className={`${styles.edge} ${styles.edgeActive}`}
                      data-direction="below"
                      d={`M ${x} ${y} C ${x} ${y + 40}, ${connectionDraft.x} ${connectionDraft.y - 40}, ${connectionDraft.x} ${connectionDraft.y}`}
                    />
                    {valid ? (
                      <rect
                        className={styles.draftCard}
                        x={connectionDraft.x - 136}
                        y={connectionDraft.y}
                        width={272}
                        height={90}
                        rx={8}
                      />
                    ) : null}
                  </g>
                )
              })() : null}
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
                    onPointerEnter={() => setHoveredId(node.id)}
                    onPointerLeave={() => setHoveredId(null)}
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
                      onCreateMenu: (event) => openMenu(event, node.id, 'create'),
                      dimmed,
                      dragging: draggingId === node.id,
                      shouldSuppressClick,
                    })}
                    <button
                      type="button"
                      className={`${styles.coreConnector} ${connectionDraft?.id === node.id ? styles.connectorActive : ''}`}
                      data-session-drag-ignore=""
                      data-nested-create-core={node.id}
                      aria-label={`${n('createCore')}: ${session.title}`}
                      title={`${n('createCore')} — ${n('createCoreHint')}`}
                      onPointerDown={(event) => startConnection(event, node.id)}
                      onClick={(event) => {
                        event.stopPropagation()
                        if (!suppressClickRef.current) void createBranch(node.id)
                      }}
                    >
                      <Plus size={14} aria-hidden />
                    </button>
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
                  </div>
                )
              }
              const direction = node.direction ?? 'aside'
              const allChildren = node.kind === 'more'
                ? (index.children.get(node.sessionId) ?? []).filter((child) => nestedDirection(child) === direction)
                : []
              return (
                <SessionGraphNestedEntry
                  key={node.id}
                  node={node}
                  session={session}
                  card={card}
                  aggregate={index.aggregates.get(node.sessionId)!}
                  dimmed={dimmed}
                  highlighted={highlighted === node.id}
                  moreCount={Math.max(0, allChildren.length - nestedPageSize(direction))}
                  onEnter={() => {
                    if (suppressClickRef.current) return
                    if (node.kind === 'more') {
                      setBranchQuery('')
                      setMoreDirection(direction)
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

        {size.width > 0 && Object.keys(layout.cards).length > 0 && !gestureKind &&
        !Object.values(layout.cards).some((card) => {
          const x = card.x * viewport.scale + viewport.x
          const y = card.y * viewport.scale + viewport.y
          return x + card.width * viewport.scale > 0 &&
            y + card.height * viewport.scale > 0 &&
            x < size.width && y < size.height
        }) ? (
          <button type="button" className={styles.returnCore} data-nested-panel="" onClick={returnToCore}>
            <LocateFixed size={14} aria-hidden />
            {n(focus ? 'returnCore' : 'returnOverview')}
          </button>
        ) : null}

        {actionError ? (
          <div className={styles.actionError} role="alert" data-nested-panel="">
            <span>{actionError}</span>
            <button type="button" className={styles.tool} onClick={() => setActionError(null)} aria-label={n('close')}>
              <X size={14} aria-hidden />
            </button>
          </div>
        ) : null}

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
                  <ChevronRight size={14} aria-hidden />
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {moreParent && index.byId.has(moreParent) ? (() => {
          const branches = (index.children.get(moreParent) ?? []).filter(
            (branch) => nestedDirection(branch) === moreDirection,
          )
          const pageKey = nestedPageKey(moreParent, moreDirection)
          const total = Math.max(1, Math.ceil(branches.length / nestedPageSize(moreDirection)))
          const page = Math.min(view.pages?.[pageKey] ?? 0, total - 1)
          const setPage = (next: number) => updateView(viewKey, (v) => ({
            ...v,
            pages: { ...(v.pages ?? {}), [pageKey]: clamp(next, 0, total - 1) },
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
                    <ChevronRight size={14} aria-hidden />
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

      {renderSampleGuide?.(focus, navigate)}

      {menu ? createPortal(
        <div
          className={styles.menu}
          style={{ left: menu.x, top: menu.y }}
          role="menu"
          aria-label={n('actions')}
          data-nested-menu=""
          onKeyDown={(event) => {
            const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
            const current = items.indexOf(document.activeElement as HTMLButtonElement)
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault()
              const delta = event.key === 'ArrowDown' ? 1 : -1
              items[(current + delta + items.length) % items.length]?.focus()
            } else if (event.key === 'Escape') {
              event.preventDefault()
              event.stopPropagation()
              setMenu(null)
              rootRef.current?.focus({ preventScroll: true })
            } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
              event.preventDefault()
              setMenu(null)
              void undo()
            }
          }}
        >
          {menu.mode === 'create-refine' || menu.mode === 'change-refine' ? (() => {
            const changing = menu.mode === 'change-refine'
            const parentId = changing ? index.parent.get(menu.id) : menu.id
            const rows = parentId ? parentRows(parentId) : []
            return (
              <>
                <div className={styles.menuLabel}>{n('chooseRecord')}</div>
                {changing ? <div className={styles.menuHint}>{n('preserveContext')}</div> : null}
                {rows.map((item, i) => {
                  const messageId = item.messageId ?? item.id
                  const parentCard = parentId ? layout.cards[parentId] : undefined
                  const row = parentCard?.rows.find((r) => r.row.id === item.id)
                  const anchorY = row ? row.top + row.height / 2 : 48 + i * 22
                  return (
                    <button
                      type="button"
                      role="menuitem"
                      key={item.id}
                      className={styles.menuRecord}
                      title={item.title}
                      onClick={() => {
                        if (changing) {
                          void changeRelation(menu.id, {
                            forkLayout: 'aside',
                            forkMessageId: messageId,
                            forkAnchorOffsetY: anchorY,
                          })
                        } else {
                          void createBranch(menu.id, { messageId, anchorY })
                        }
                      }}
                    >
                      {item.title}
                    </button>
                  )
                })}
                {changing && rows.length === 0 ? (
                  <button type="button" role="menuitem" onClick={() => void changeRelation(menu.id, { forkLayout: 'aside' })}>
                    {n('changeToRefine')}
                  </button>
                ) : null}
                {!changing && rows.length === 0 ? <div className={styles.menuHint}>{n('noRecords')}</div> : null}
                <button type="button" role="menuitem" onClick={() => setMenu({ ...menu, mode: undefined })}>
                  {n('menuBack')}
                </button>
              </>
            )
          })() : menu.mode === 'create' ? (
            <>
              <div className={styles.menuLabel}>{n('createChild')}</div>
              <button type="button" role="menuitem" onClick={() => void createBranch(menu.id)}>{n('createCore')}</button>
              {onRefine ? (
                <button type="button" role="menuitem" onClick={() => setMenu({ ...menu, mode: 'create-refine' })}>
                  {n('createRefine')}
                </button>
              ) : null}
            </>
          ) : (
          <>
          {menu.id !== focus ? (
            <button type="button" role="menuitem" onClick={() => navigate(menu.id)}>{n('enterShort')}</button>
          ) : null}
          <button type="button" role="menuitem" onClick={() => { onOpenChat(menu.id); setMenu(null) }}>{n('openChat')}</button>
          <button type="button" role="menuitem" onClick={() => { onHistory(menu.id); setMenu(null) }}>{n('history')}</button>
          <button type="button" role="menuitem" title={n('createCoreHint')} onClick={() => void createBranch(menu.id)}>{n('createCore')}</button>
          {onRefine ? (
            <button type="button" role="menuitem" onClick={() => setMenu({ ...menu, mode: 'create-refine' })}>{n('createRefine')}</button>
          ) : null}
          {onChangeRelation && index.parent.get(menu.id) && index.byId.has(menu.id) ? (
            nestedDirection(index.byId.get(menu.id)!) === 'aside' ? (
              <button type="button" role="menuitem" onClick={() => void changeRelation(menu.id, { forkLayout: 'below' })}>
                {n('changeToCore')}
              </button>
            ) : (
              <button type="button" role="menuitem" onClick={() => setMenu({ ...menu, mode: 'change-refine' })}>
                {n('changeToRefine')}
              </button>
            )
          ) : null}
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
          </>
          )}
        </div>,
        document.body,
      ) : null}
    </div>
  )
}
