import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import {
  NOTIFICATION_STACK_MOTION_EASE,
  NOTIFICATION_STACK_MOTION_MS,
  NOTIFICATION_STACK_MOTION_STAGGER_MS,
  invertStackFlip,
  prefersReducedStackMotion,
  readStackCardRect,
  stackMotionDurationMs,
  type StackCardRect,
} from '../notifications/notificationStackMotion'

export type NotificationStackMotion = 'idle' | 'expanding' | 'collapsing'

interface Options {
  expanded: boolean
  itemCount: number
  rootRef: RefObject<HTMLElement | null>
}

function cardNodes(root: HTMLElement) {
  return [...root.querySelectorAll<HTMLElement>('[data-stack-flip]')]
}

function captureCards(root: HTMLElement) {
  const map = new Map<string, StackCardRect>()
  for (const node of cardNodes(root)) {
    const id = node.dataset.stackFlip
    if (!id) continue
    const surface = node.querySelector<HTMLElement>('[data-swipe-surface]') ?? node
    map.set(id, readStackCardRect(surface))
  }
  return map
}

function peekFallback(first: Map<string, StackCardRect>, ids: string[]) {
  for (let i = ids.length - 1; i >= 0; i -= 1) {
    const rect = first.get(ids[i])
    if (rect) return rect
  }
  return null
}

function clearFlipStyles(root: HTMLElement) {
  root.style.height = ''
  root.style.transition = ''
  root.style.overflow = ''
  for (const node of cardNodes(root)) {
    node.style.transition = ''
    node.style.transform = ''
    node.style.opacity = ''
    node.style.transformOrigin = ''
    node.style.zIndex = ''
  }
}

/**
 * FLIP expand/collapse: keep the same cards mounted, invert them onto the
 * stacked pose, then play them into the destination layout.
 */
export function useNotificationStackMotion({ expanded, itemCount, rootRef }: Options) {
  const canStack = itemCount > 1
  const [layoutExpanded, setLayoutExpanded] = useState(expanded || !canStack)
  const [motion, setMotion] = useState<NotificationStackMotion>('idle')
  const firstRects = useRef<Map<string, StackCardRect>>(new Map())
  const fromHeight = useRef(0)
  const itemIds = useRef<string[]>([])
  const playToken = useRef(0)
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const captureNow = () => {
    const root = rootRef.current
    if (!root) return
    firstRects.current = captureCards(root)
    fromHeight.current = root.getBoundingClientRect().height
    itemIds.current = [...firstRects.current.keys()]
  }

  useLayoutEffect(() => {
    if (!canStack) {
      setLayoutExpanded(true)
      setMotion('idle')
      return
    }
    if (expanded === layoutExpanded) return
    if (prefersReducedStackMotion()) {
      setLayoutExpanded(expanded)
      setMotion('idle')
      return
    }
    captureNow()
    setMotion(expanded ? 'expanding' : 'collapsing')
    setLayoutExpanded(expanded)
  }, [canStack, expanded, layoutExpanded])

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

    const nodes = cardNodes(root)
    const lastRects = captureCards(root)
    const fallback = peekFallback(firstRects.current, itemIds.current)
    const toHeight = root.scrollHeight

    root.style.overflow = 'visible'
    root.style.transition = 'none'
    root.style.height = `${fromHeight.current}px`

    nodes.forEach((node, index) => {
      const id = node.dataset.stackFlip
      if (!id) return
      const last = lastRects.get(id)
      if (!last) return
      const first = firstRects.current.get(id) ?? fallback ?? last
      const invert = invertStackFlip(first, last)
      node.style.transformOrigin = '0 0'
      node.style.transition = 'none'
      node.style.transform = invert.transform
      node.style.opacity = String(invert.opacity)
      node.style.zIndex = String(20 - index)
    })

    const play = () => {
      if (playToken.current !== token) return
      root.style.transition = `height ${NOTIFICATION_STACK_MOTION_MS}ms ${NOTIFICATION_STACK_MOTION_EASE}`
      root.style.height = `${toHeight}px`
      nodes.forEach((node, index) => {
        const delay = index * NOTIFICATION_STACK_MOTION_STAGGER_MS
        node.style.transition = `transform ${NOTIFICATION_STACK_MOTION_MS}ms ${NOTIFICATION_STACK_MOTION_EASE} ${delay}ms, opacity ${NOTIFICATION_STACK_MOTION_MS}ms ${NOTIFICATION_STACK_MOTION_EASE} ${delay}ms`
        node.style.transform = 'none'
        node.style.opacity = '1'
      })
    }

    const frame = window.requestAnimationFrame(() => {
      window.requestAnimationFrame(play)
    })

    settleTimer.current = setTimeout(() => {
      if (playToken.current !== token) return
      clearFlipStyles(root)
      setMotion('idle')
    }, stackMotionDurationMs(nodes.length) + 40)

    return () => {
      window.cancelAnimationFrame(frame)
      if (settleTimer.current) {
        clearTimeout(settleTimer.current)
        settleTimer.current = null
      }
    }
  }, [layoutExpanded, motion, rootRef])

  return {
    layoutExpanded: canStack ? layoutExpanded : true,
    motion,
    animating: motion !== 'idle',
  }
}
