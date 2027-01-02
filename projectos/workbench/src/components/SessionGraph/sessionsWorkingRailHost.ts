/**
 * Mount bridge: LeftPanel registers the Sessions sidebar host; SessionGraphOverlay
 * portals WorkingSessionRail into it so drag/drop state stays in the overlay.
 */

type HostListener = (host: HTMLElement | null) => void

let host: HTMLElement | null = null
const listeners = new Set<HostListener>()

export function registerSessionsWorkingRailHost(next: HTMLElement | null): void {
  if (host === next) return
  host = next
  for (const listener of listeners) listener(host)
}

export function getSessionsWorkingRailHost(): HTMLElement | null {
  return host
}

export function subscribeSessionsWorkingRailHost(listener: HostListener): () => void {
  listeners.add(listener)
  listener(host)
  return () => {
    listeners.delete(listener)
  }
}
