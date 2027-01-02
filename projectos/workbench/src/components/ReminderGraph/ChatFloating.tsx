import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import styles from './ChatFloating.module.css'

interface LayerProps {
  x: number
  y: number
  label: string
  role?: 'menu' | 'group'
  /** Anchor point is the popover's bottom edge instead of its top edge. */
  above?: boolean
  onClose: () => void
  children: ReactNode
}

const VIEWPORT_MARGIN = 8

/**
 * Fixed-position popover anchored at a point. Clamps to the viewport, closes on outside
 * press / Escape / scroll / resize, and supports arrow-key navigation between its buttons.
 */
export default function ChatFloating({
  x,
  y,
  label,
  role = 'menu',
  above = false,
  onClose,
  children,
}: LayerProps) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ left: x, top: y })

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const { width, height } = el.getBoundingClientRect()
    const left = Math.max(
      VIEWPORT_MARGIN,
      Math.min(x, window.innerWidth - width - VIEWPORT_MARGIN),
    )
    const top = above
      ? Math.max(VIEWPORT_MARGIN, y - height)
      : y + height > window.innerHeight - VIEWPORT_MARGIN
        ? Math.max(VIEWPORT_MARGIN, y - height)
        : y
    setPos({ left, top })
    const first =
      el.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)') ??
      el.querySelector<HTMLElement>('button:not(:disabled)')
    first?.focus({ preventScroll: true })
  }, [x, y, above])

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) onClose()
    }
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onClose()
      }
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKey, true)
    window.addEventListener('resize', onClose)
    window.addEventListener('scroll', onClose, true)
    window.addEventListener('blur', onClose)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKey, true)
      window.removeEventListener('resize', onClose)
      window.removeEventListener('scroll', onClose, true)
      window.removeEventListener('blur', onClose)
    }
  }, [onClose])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return
    const items = Array.from(ref.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])
    if (items.length === 0) return
    event.preventDefault()
    const current = items.indexOf(document.activeElement as HTMLElement)
    const forward = event.key === 'ArrowDown' || event.key === 'ArrowRight'
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? items.length - 1
          : (current + (forward ? 1 : -1) + items.length) % items.length
    items[next]?.focus()
  }

  return createPortal(
    <div
      ref={ref}
      className={styles.layer}
      style={{ left: pos.left, top: pos.top }}
      role={role}
      aria-label={label}
      onKeyDown={onKeyDown}
    >
      {children}
    </div>,
    document.body,
  )
}
