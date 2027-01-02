import { lockResizeCursor } from '../../hooks/resizeCursor'
import './textareaEdgeResize.css'

function resizableTarget(target: EventTarget | null): HTMLTextAreaElement | null {
  if (!(target instanceof HTMLTextAreaElement)) return null
  if (!target.hasAttribute('data-textarea-edge-resize')) return null
  if (target.disabled || target.readOnly) return null
  return target
}

function isBottomEdge(textarea: HTMLTextAreaElement, event: PointerEvent): boolean {
  const rect = textarea.getBoundingClientRect()
  const zone = Math.min(7, rect.height / 4)
  return (
    event.clientY >= rect.bottom - zone &&
    event.clientY <= rect.bottom + 1 &&
    event.clientX >= rect.left &&
    event.clientX <= rect.right
  )
}

function dimensions(textarea: HTMLTextAreaElement) {
  const style = getComputedStyle(textarea)
  const rect = textarea.getBoundingClientRect()
  const layoutHeight = textarea.offsetHeight || rect.height
  const scale = layoutHeight > 0 ? rect.height / layoutHeight : 1
  const extra =
    style.boxSizing === 'border-box'
      ? 0
      : (parseFloat(style.paddingTop) || 0) +
        (parseFloat(style.paddingBottom) || 0) +
        (parseFloat(style.borderTopWidth) || 0) +
        (parseFloat(style.borderBottomWidth) || 0)
  const cssHeight = parseFloat(style.height) || layoutHeight - extra
  const min = parseFloat(style.minHeight)
  const max = parseFloat(style.maxHeight)
  const minimum = Number.isFinite(min) ? min : Math.min(40, cssHeight)
  return {
    height: cssHeight,
    scale: scale || 1,
    clamp(value: number) {
      const upper = Number.isFinite(max) ? Math.max(minimum, max) : Number.POSITIVE_INFINITY
      return Math.min(upper, Math.max(minimum, value))
    },
  }
}

export function installTextareaEdgeResize(): () => void {
  let hovered: HTMLTextAreaElement | null = null
  let finishActive: (() => void) | null = null

  const setHovered = (next: HTMLTextAreaElement | null) => {
    if (hovered === next) return
    hovered?.removeAttribute('data-textarea-resize-hover')
    hovered = next
    hovered?.setAttribute('data-textarea-resize-hover', '')
  }

  const onHover = (event: PointerEvent) => {
    if (finishActive) return
    const textarea = resizableTarget(event.target)
    setHovered(textarea && isBottomEdge(textarea, event) ? textarea : null)
  }

  const onDown = (event: PointerEvent) => {
    if (event.button !== 0 || !event.isPrimary) return
    const textarea = resizableTarget(event.target)
    if (!textarea || !isBottomEdge(textarea, event)) return

    event.preventDefault()
    event.stopImmediatePropagation()
    finishActive?.()

    const size = dimensions(textarea)
    const startY = event.clientY
    const originalHeight = textarea.style.height
    const originalPriority = textarea.style.getPropertyPriority('height')
    const pointerId = event.pointerId
    const unlock = lockResizeCursor('ns-resize')

    const restore = () => {
      if (originalHeight) textarea.style.setProperty('height', originalHeight, originalPriority)
      else textarea.style.removeProperty('height')
    }

    const onMove = (move: PointerEvent) => {
      if (move.pointerId !== pointerId) return
      move.preventDefault()
      move.stopPropagation()
      textarea.style.height = `${size.clamp(size.height + (move.clientY - startY) / size.scale)}px`
    }

    const onEnd = (end: PointerEvent) => {
      if (end.pointerId !== pointerId) return
      if (end.type === 'pointercancel') restore()
      finish()
    }

    const onKey = (key: KeyboardEvent) => {
      if (key.key !== 'Escape') return
      key.preventDefault()
      key.stopImmediatePropagation()
      restore()
      finish()
    }

    const preventMouse = (mouse: MouseEvent) => {
      mouse.preventDefault()
      mouse.stopImmediatePropagation()
    }

    const finish = () => {
      unlock()
      window.removeEventListener('pointermove', onMove, true)
      window.removeEventListener('pointerup', onEnd, true)
      window.removeEventListener('pointercancel', onEnd, true)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('mousedown', preventMouse, true)
      window.removeEventListener('blur', finish)
      finishActive = null
      setHovered(null)
    }

    finishActive = finish
    window.addEventListener('pointermove', onMove, true)
    window.addEventListener('pointerup', onEnd, true)
    window.addEventListener('pointercancel', onEnd, true)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('mousedown', preventMouse, true)
    window.addEventListener('blur', finish)
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
    const textarea = resizableTarget(event.target)
    if (!textarea) return
    event.preventDefault()
    event.stopPropagation()
    const size = dimensions(textarea)
    const delta = event.key === 'ArrowDown' ? 16 : -16
    textarea.style.height = `${size.clamp(size.height + delta)}px`
  }

  const onLeave = () => {
    if (!finishActive) setHovered(null)
  }

  window.addEventListener('pointermove', onHover, true)
  window.addEventListener('pointerdown', onDown, true)
  window.addEventListener('keydown', onKeyDown)
  document.documentElement.addEventListener('pointerleave', onLeave)

  return () => {
    finishActive?.()
    setHovered(null)
    window.removeEventListener('pointermove', onHover, true)
    window.removeEventListener('pointerdown', onDown, true)
    window.removeEventListener('keydown', onKeyDown)
    document.documentElement.removeEventListener('pointerleave', onLeave)
  }
}
