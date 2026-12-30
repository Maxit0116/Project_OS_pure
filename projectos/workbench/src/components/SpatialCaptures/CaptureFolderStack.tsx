import {
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import {
  ArrowUpRight,
  ChevronUp,
  Folder,
  FolderOpen,
  MoreHorizontal,
  Images,
} from 'lucide-react'
import type {
  SpatialCaptureFolder,
  SpatialCaptureSessionHead,
} from '@contracts/spatial-capture-session'
import {
  NOTIFICATION_STACK_MOTION_EASE,
  invertStackFlip,
  prefersReducedStackMotion,
  readStackCardRect,
  type StackCardRect,
} from '../../notifications/notificationStackMotion'
import { useI18n } from '../../i18n'
import dndStyles from './CaptureFolderDnD.module.css'
import styles from './CaptureFolderStack.module.css'

export const MAX_INLINE_STACK_MEMBERS = 12
const STACK_MOTION_MS = 280
const STACK_STAGGER_MS = 24
const STACK_MAX_STAGGER_MS = 180
/** Guard against the 2nd click of a fast double-click falling onto newly mounted member 0. */
const EXPAND_CLICK_GUARD_MS = 420

type StackMotion = 'idle' | 'expanding' | 'collapsing'

function flipNodes(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('[data-capture-stack-flip]')]
}

function captureRects(root: HTMLElement): Map<string, StackCardRect> {
  const map = new Map<string, StackCardRect>()
  for (const node of flipNodes(root)) {
    const id = node.dataset.captureStackFlip
    if (!id) continue
    map.set(id, readStackCardRect(node))
  }
  return map
}

function peekFallback(
  first: Map<string, StackCardRect>,
  ids: string[],
): StackCardRect | null {
  for (let i = ids.length - 1; i >= 0; i -= 1) {
    const rect = first.get(ids[i]!)
    if (rect) return rect
  }
  return null
}

function clearFlipStyles(root: HTMLElement) {
  root.style.height = ''
  root.style.transition = ''
  root.style.overflow = ''
  for (const node of flipNodes(root)) {
    node.style.transition = ''
    node.style.transform = ''
    node.style.opacity = ''
    node.style.transformOrigin = ''
    node.style.zIndex = ''
  }
}

function staggerDelayMs(index: number, total: number): number {
  if (total <= 1) return 0
  const step = Math.min(STACK_STAGGER_MS, STACK_MAX_STAGGER_MS / (total - 1))
  return Math.round(index * step)
}

function useCaptureStackMotion({
  expanded,
  canExpand,
  rootRef,
}: {
  expanded: boolean
  canExpand: boolean
  rootRef: RefObject<HTMLElement | null>
}) {
  const targetExpanded = canExpand && expanded
  const [layoutExpanded, setLayoutExpanded] = useState(targetExpanded)
  const [motion, setMotion] = useState<StackMotion>('idle')
  const firstRects = useRef<Map<string, StackCardRect>>(new Map())
  const fromHeight = useRef(0)
  const itemIds = useRef<string[]>([])
  const playToken = useRef(0)
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useLayoutEffect(() => {
    if (!canExpand) {
      if (settleTimer.current) clearTimeout(settleTimer.current)
      if (rootRef.current) clearFlipStyles(rootRef.current)
      setLayoutExpanded(false)
      setMotion('idle')
      return
    }
    if (targetExpanded === layoutExpanded) return
    if (prefersReducedStackMotion() || !rootRef.current) {
      setLayoutExpanded(targetExpanded)
      setMotion('idle')
      return
    }
    firstRects.current = captureRects(rootRef.current)
    fromHeight.current = rootRef.current.getBoundingClientRect().height
    itemIds.current = [...firstRects.current.keys()]
    setMotion(targetExpanded ? 'expanding' : 'collapsing')
    setLayoutExpanded(targetExpanded)
  }, [canExpand, layoutExpanded, rootRef, targetExpanded])

  useLayoutEffect(() => {
    if (motion === 'idle') return
    const root = rootRef.current
    if (!root) {
      setMotion('idle')
      return
    }

    const token = playToken.current + 1
    playToken.current = token
    if (settleTimer.current) clearTimeout(settleTimer.current)

    const nodes = flipNodes(root)
    const lastRects = captureRects(root)
    const fallback = peekFallback(firstRects.current, itemIds.current)
    const toHeight = root.scrollHeight

    root.style.overflow = 'visible'
    root.style.transition = 'none'
    root.style.height = `${fromHeight.current}px`

    nodes.forEach((node, index) => {
      const id = node.dataset.captureStackFlip
      if (!id) return
      const last = lastRects.get(id)
      if (!last) return
      const first = firstRects.current.get(id) ?? fallback ?? last
      const invert = invertStackFlip(first, last)
      node.style.transformOrigin = '0 0'
      node.style.transition = 'none'
      node.style.transform = invert.transform
      node.style.opacity = String(invert.opacity)
      node.style.zIndex = String(Math.max(1, 20 - index))
    })

    const play = () => {
      if (playToken.current !== token) return
      root.style.transition = `height ${STACK_MOTION_MS}ms ${NOTIFICATION_STACK_MOTION_EASE}`
      root.style.height = `${toHeight}px`
      nodes.forEach((node, index) => {
        const delay = staggerDelayMs(index, nodes.length)
        node.style.transition = `transform ${STACK_MOTION_MS}ms ${NOTIFICATION_STACK_MOTION_EASE} ${delay}ms, opacity ${STACK_MOTION_MS}ms ${NOTIFICATION_STACK_MOTION_EASE} ${delay}ms`
        node.style.transform = ''
        node.style.opacity = ''
      })
    }

    const frame = window.requestAnimationFrame(() => {
      window.requestAnimationFrame(play)
    })

    const totalDelay =
      nodes.length > 1 ? staggerDelayMs(nodes.length - 1, nodes.length) : 0
    settleTimer.current = setTimeout(() => {
      if (playToken.current !== token) return
      clearFlipStyles(root)
      setMotion('idle')
    }, STACK_MOTION_MS + totalDelay + 40)

    return () => {
      window.cancelAnimationFrame(frame)
      if (settleTimer.current) {
        clearTimeout(settleTimer.current)
        settleTimer.current = null
      }
    }
  }, [layoutExpanded, motion, rootRef])

  return {
    layoutExpanded: canExpand && layoutExpanded,
    motion,
    animating: motion !== 'idle',
  }
}

interface Props {
  folder: SpatialCaptureFolder
  members: SpatialCaptureSessionHead[]
  thumbs: Record<string, string>
  workingCount: number
  updatedLabel: string
  expanded: boolean
  hasOpenDrawer: boolean
  dropActive: boolean
  lifting: boolean
  onToggleExpand: () => void
  onOpenFolder: () => void
  onRenameFolder: () => void
  onContextMenu: (event: ReactMouseEvent) => void
  onPointerDown: (event: ReactPointerEvent) => void
  onPointerMove: (event: ReactPointerEvent) => void
  onPointerUp: (event: ReactPointerEvent) => void
  consumeClickSuppression: () => boolean
  renderMember: (head: SpatialCaptureSessionHead) => ReactNode
}

export default function CaptureFolderStack({
  folder,
  members,
  thumbs,
  workingCount,
  updatedLabel,
  expanded,
  hasOpenDrawer,
  dropActive,
  lifting,
  onToggleExpand,
  onOpenFolder,
  onRenameFolder,
  onContextMenu,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  consumeClickSuppression,
  renderMember,
}: Props) {
  const { ts } = useI18n()
  const rootRef = useRef<HTMLDivElement>(null)
  const expandGuardUntilRef = useRef(0)
  const canExpand = members.length > 0
  const { layoutExpanded, motion, animating } = useCaptureStackMotion({
    expanded,
    canExpand,
    rootRef,
  })

  useLayoutEffect(() => {
    if (layoutExpanded) {
      expandGuardUntilRef.current = performance.now() + EXPAND_CLICK_GUARD_MS
    }
  }, [layoutExpanded])

  const handleTrayClickCapture = (event: ReactMouseEvent) => {
    if (animating || performance.now() < expandGuardUntilRef.current) {
      event.preventDefault()
      event.stopPropagation()
    }
  }

  const inlineMembers = members.slice(0, MAX_INLINE_STACK_MEMBERS)
  const hasOverflow = members.length > MAX_INLINE_STACK_MEMBERS
  const peekCount = Math.min(Math.max(0, members.length - 1), 2)
  const versionsLabel = ts('spatialCaptures.versions').replace(
    '{count}',
    String(members.length),
  )

  // ——— Expanded inline tray (full grid row) ———
  if (layoutExpanded) {
    return (
      <section
        className={`${styles.tray} ${dropActive ? dndStyles.dropActiveStrong : ''}`}
        aria-label={folder.name}
        data-capture-drop="folder"
        data-folder-id={folder.id}
      >
        <div className={styles.trayHeader} onContextMenu={onContextMenu}>
          <div className={styles.trayHeaderLeft}>
            <FolderOpen size={16} className={styles.trayIcon} aria-hidden />
            <h3
              className={styles.trayTitle}
              onDoubleClick={onRenameFolder}
            >
              {folder.name}
            </h3>
            <span className={styles.trayCount}>{versionsLabel}</span>
            {workingCount > 0 ? (
              <span className={styles.trayWorking}>
                <span className={styles.statusDot} aria-hidden />
                <span>{ts('spatialCaptures.activityWorking')}</span>
                <span className={styles.workingCount}>{workingCount}</span>
              </span>
            ) : null}
          </div>

          <div className={styles.trayActions}>
            <button
              type="button"
              className={styles.trayBtn}
              onClick={onOpenFolder}
            >
              <span>{ts('spatialCaptures.stackOpenView')}</span>
              <ArrowUpRight size={14} aria-hidden />
            </button>
            <button
              type="button"
              className={styles.collapseBtn}
              aria-expanded="true"
              disabled={animating}
              onClick={onToggleExpand}
            >
              <ChevronUp size={14} aria-hidden />
              <span>{ts('spatialCaptures.stackCollapse')}</span>
            </button>
            <button
              type="button"
              className={styles.iconBtn}
              aria-label={ts('spatialCaptures.moreActions')}
              onClick={onContextMenu}
            >
              <MoreHorizontal size={14} aria-hidden />
            </button>
          </div>
        </div>

        <div
          ref={rootRef}
          className={`${styles.trayGrid} ${hasOpenDrawer ? styles.trayGridOpen : ''} ${animating ? styles.motionActive : ''}`}
          onClickCapture={handleTrayClickCapture}
          onDoubleClickCapture={handleTrayClickCapture}
        >
          {inlineMembers.map((member) => (
            <div
              key={member.id}
              className={styles.trayItem}
              data-capture-stack-flip={member.id}
            >
              {renderMember(member)}
            </div>
          ))}
          {hasOverflow ? (
            <button
              type="button"
              className={styles.overflowCard}
              onClick={onOpenFolder}
            >
              <Images size={20} strokeWidth={1.75} aria-hidden />
              <span className={styles.overflowLabel}>
                {ts('spatialCaptures.stackViewAll').replace(
                  '{count}',
                  String(members.length),
                )}
              </span>
              <ArrowUpRight size={14} aria-hidden />
            </button>
          ) : null}
        </div>
      </section>
    )
  }

  // ——— Collapsed Mac-style forward depth stack ———
  const visiblePlates =
    motion === 'collapsing' ? inlineMembers : inlineMembers.slice(0, 3)
  const frontMember = members[0]

  return (
    <div
      className={`${styles.slot} ${dropActive ? dndStyles.dropActiveStrong : ''} ${lifting ? styles.lifting : ''}`}
      data-peek={peekCount > 0 ? peekCount : undefined}
      data-capture-drop="folder"
      data-folder-id={folder.id}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onContextMenu={onContextMenu}
    >
      <div
        ref={rootRef}
        className={`${styles.stack} ${canExpand ? styles.stackInteractive : ''} ${animating ? styles.motionActive : ''}`}
      >
        {visiblePlates.length === 0 ? (
          <div className={`${styles.plate} ${styles.plateFront}`}>
            <button
              type="button"
              className={styles.coverBtn}
              aria-label={folder.name}
              onClick={() => {
                if (consumeClickSuppression()) return
                onOpenFolder()
              }}
            >
              <span className={styles.emptyCover} aria-hidden>
                <Folder size={28} strokeWidth={1.75} />
              </span>
              <span className={styles.stackBadge}>
                <Images size={12} aria-hidden />
                0
              </span>
            </button>
            <button
              type="button"
              className={styles.cardMoreBtn}
              data-capture-drag-ignore=""
              aria-label={ts('spatialCaptures.moreActions')}
              onClick={onContextMenu}
            >
              <MoreHorizontal size={14} aria-hidden />
            </button>
            <div
              className={styles.meta}
              onClick={() => {
                if (consumeClickSuppression()) return
                onOpenFolder()
              }}
            >
              <div className={styles.cardTitle}>{folder.name}</div>
              <div className={styles.cardSub}>
                <span>{versionsLabel}</span>
                <span>{updatedLabel}</span>
              </div>
            </div>
          </div>
        ) : (
          visiblePlates.map((member, index) => {
            const isFront = index === 0
            const visualIndex = Math.min(index, 2)
            const hiddenExtra = index >= 3
            return (
              <div
                key={member.id}
                data-capture-stack-flip={member.id}
                className={`${styles.plate} ${isFront ? styles.plateFront : styles.plateBehind} ${hiddenExtra ? styles.plateExtra : ''}`}
                style={
                  isFront
                    ? { zIndex: 20 }
                    : {
                        zIndex: Math.max(1, 20 - index),
                        transform: `translateY(calc(${visualIndex} * var(--stack-step, 8px))) scale(${1 - visualIndex * 0.035})`,
                        opacity: hiddenExtra
                          ? 0
                          : Math.max(0.55, 1 - visualIndex * 0.18),
                      }
                }
                aria-hidden={isFront ? undefined : true}
              >
                {isFront && frontMember ? (
                  <>
                    <div className={styles.thumbWrap}>
                      <button
                        type="button"
                        className={styles.coverBtn}
                        aria-label={`${folder.name} — ${ts('spatialCaptures.stackExpand')}`}
                        aria-expanded="false"
                        onClick={() => {
                          if (consumeClickSuppression() || animating) return
                          onToggleExpand()
                        }}
                      >
                        <span
                          className={styles.coverThumb}
                          style={
                            thumbs[frontMember.id]
                              ? { backgroundImage: `url(${thumbs[frontMember.id]})` }
                              : undefined
                          }
                        />
                      </button>

                      {workingCount > 0 ? (
                        <span className={styles.workingBadge}>
                          <span className={styles.statusDot} aria-hidden />
                          <span>{ts('spatialCaptures.activityWorking')}</span>
                          <span className={styles.workingCount}>
                            {workingCount}
                          </span>
                        </span>
                      ) : null}

                      <span className={styles.stackBadge}>
                        <Images size={12} aria-hidden />
                        {members.length}
                      </span>

                      <button
                        type="button"
                        className={styles.cardMoreBtn}
                        data-capture-drag-ignore=""
                        aria-label={ts('spatialCaptures.moreActions')}
                        onClick={onContextMenu}
                      >
                        <MoreHorizontal size={14} aria-hidden />
                      </button>
                    </div>
                    <div
                      className={styles.meta}
                      onClick={() => {
                        if (consumeClickSuppression() || animating) return
                        onToggleExpand()
                      }}
                    >
                      <div className={styles.cardTitle}>{folder.name}</div>
                      <div className={styles.cardSub}>
                        <span>{versionsLabel}</span>
                        <span>{updatedLabel}</span>
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <div
                      className={styles.coverThumb}
                      style={
                        thumbs[member.id]
                          ? { backgroundImage: `url(${thumbs[member.id]})` }
                          : undefined
                      }
                    />
                    <div className={styles.metaPlaceholder} />
                  </>
                )}
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}
