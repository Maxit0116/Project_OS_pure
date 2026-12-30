import { useCallback, useRef, type ReactNode } from 'react'
import styles from './graphOverlayHeader.module.css'

interface Props {
  children: ReactNode
  className?: string
  /** Accessible name for the scroll region (title text). */
  label?: string
}

/**
 * Read-only header title slot. Keeps one row; on hover, if content overflows,
 * smoothly scrolls to reveal the tail, then resets on leave.
 */
export default function GraphOverlayHeaderTitle({
  children,
  className,
  label,
}: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearReset = useCallback(() => {
    if (resetTimerRef.current) {
      clearTimeout(resetTimerRef.current)
      resetTimerRef.current = null
    }
  }, [])

  const onPointerEnter = useCallback(() => {
    clearReset()
    const el = ref.current
    if (!el) return
    const overflow = el.scrollWidth - el.clientWidth
    if (overflow <= 4) return
    el.scrollTo({ left: overflow, behavior: 'smooth' })
  }, [clearReset])

  const onPointerLeave = useCallback(() => {
    clearReset()
    const el = ref.current
    if (!el) return
    resetTimerRef.current = setTimeout(() => {
      resetTimerRef.current = null
      el.scrollTo({ left: 0, behavior: 'smooth' })
    }, 120)
  }, [clearReset])

  return (
    <div
      ref={ref}
      className={`${styles.title}${className ? ` ${className}` : ''}`}
      data-graph-overlay-header-title=""
      aria-label={label}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
    >
      <div className={styles.titleText}>{children}</div>
    </div>
  )
}
