/**
 * Electron overlay hit-testing for the Lab desktop rail.
 *
 * The overlay window starts with setIgnoreMouseEvents(true, { forward: true })
 * so desktop apps stay clickable. The renderer still receives forwarded moves
 * and must flip ignore off only while the cursor is over the edge hot zone or
 * the open drawer — otherwise the panel looks open but clicks pass through.
 */

export const LAB_DESKTOP_HIT_ATTR = 'data-lab-desktop-hit'

/** Whether the overlay should receive mouse events (ignore = false). */
export function shouldCaptureLabDesktopPointer(overInteractive: boolean): boolean {
  return overInteractive
}

function pointInRect(
  clientX: number,
  clientY: number,
  rect: { left: number; right: number; top: number; bottom: number },
): boolean {
  return (
    clientX >= rect.left &&
    clientX <= rect.right &&
    clientY >= rect.top &&
    clientY <= rect.bottom
  )
}

/**
 * Resolve whether a client point lands on a Lab interactive surface.
 * Prefer elementFromPoint (respects CSS pointer-events:none), then fall back
 * to geometry of hit-marked nodes — Electron forwarded moves can miss the
 * transformed drawer via elementFromPoint alone.
 */
export function isLabDesktopHitPoint(
  clientX: number,
  clientY: number,
  doc: Document = document,
): boolean {
  const top = doc.elementFromPoint(clientX, clientY)
  if (top?.closest(`[${LAB_DESKTOP_HIT_ATTR}="true"]`)) return true

  const view = doc.defaultView
  const nodes = doc.querySelectorAll(`[${LAB_DESKTOP_HIT_ATTR}="true"]`)
  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i] as {
      getBoundingClientRect?: () => {
        left: number
        right: number
        top: number
        bottom: number
      }
    }
    if (typeof node.getBoundingClientRect !== 'function') continue
    if (view) {
      const pointerEvents = view.getComputedStyle(node as Element).pointerEvents
      if (pointerEvents === 'none') continue
    }
    if (pointInRect(clientX, clientY, node.getBoundingClientRect())) {
      return true
    }
  }
  return false
}
