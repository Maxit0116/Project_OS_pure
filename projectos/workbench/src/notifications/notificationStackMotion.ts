export const NOTIFICATION_STACK_MOTION_MS = 300
export const NOTIFICATION_STACK_MOTION_STAGGER_MS = 28
export const NOTIFICATION_STACK_MOTION_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)'

export interface StackCardRect {
  left: number
  top: number
  width: number
  height: number
  opacity: number
}

export function prefersReducedStackMotion() {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
  )
}

export function readStackCardRect(node: HTMLElement): StackCardRect {
  const rect = node.getBoundingClientRect()
  const opacity = Number.parseFloat(getComputedStyle(node).opacity)
  return {
    left: rect.left,
    top: rect.top,
    width: Math.max(rect.width, 1),
    height: Math.max(rect.height, 1),
    opacity: Number.isFinite(opacity) ? opacity : 1,
  }
}

/** Invert a destination rect back onto the previous visual rect (FLIP, origin 0 0). */
export function invertStackFlip(first: StackCardRect, last: StackCardRect) {
  const dx = first.left - last.left
  const dy = first.top - last.top
  const sx = first.width / last.width
  const sy = first.height / last.height
  const opacity = last.opacity > 0 ? first.opacity / last.opacity : first.opacity
  return {
    transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`,
    opacity,
  }
}

export function stackMotionDurationMs(cardCount: number) {
  const extra = Math.max(0, cardCount - 1) * NOTIFICATION_STACK_MOTION_STAGGER_MS
  return NOTIFICATION_STACK_MOTION_MS + extra
}
