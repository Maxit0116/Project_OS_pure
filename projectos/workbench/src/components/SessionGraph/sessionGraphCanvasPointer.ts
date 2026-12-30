/**
 * Blank-canvas click should only create a scratch session when the pointer
 * gesture actually started on empty canvas (pan drag armed). Strip / chrome
 * clicks inside a session card bubble `pointerup` to the canvas without
 * arming that drag — those must not steal Chat into an untitled empty session.
 */
export function shouldActivateBlankCanvasOnPointerUp(options: {
  nodeDragging: boolean
  /** True when canvas `pointerdown` armed a pan/click via `dragRef`. */
  canvasPointerStarted: boolean
  wasPan: boolean
}): boolean {
  if (options.nodeDragging) return false
  if (!options.canvasPointerStarted) return false
  if (options.wasPan) return false
  return true
}
