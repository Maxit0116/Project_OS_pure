/**
 * Mount bridge: LeftPanel registers the Organization sidebar host; LoopGraphOverlay
 * portals LoopGraphRail into it so rail state stays in the overlay.
 */

type HostListener = (host: HTMLElement | null) => void

let host: HTMLElement | null = null
const listeners = new Set<HostListener>()

export function registerOrganizationLoopRailHost(next: HTMLElement | null): void {
  if (host === next) return
  host = next
  for (const listener of listeners) listener(host)
}

export function getOrganizationLoopRailHost(): HTMLElement | null {
  return host
}

export function subscribeOrganizationLoopRailHost(listener: HostListener): () => void {
  listeners.add(listener)
  listener(host)
  return () => {
    listeners.delete(listener)
  }
}
