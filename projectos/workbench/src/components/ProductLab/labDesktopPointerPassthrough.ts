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

/**
 * Resolve whether a client point lands on a Lab interactive surface.
 * Uses elementFromPoint so CSS pointer-events:none regions stay passthrough.
 */
export function isLabDesktopHitPoint(
  clientX: number,
  clientY: number,
  doc: Document = document,
): boolean {
  const top = doc.elementFromPoint(clientX, clientY)
  if (!top) return false
  return Boolean(top.closest(`[${LAB_DESKTOP_HIT_ATTR}="true"]`))
}
