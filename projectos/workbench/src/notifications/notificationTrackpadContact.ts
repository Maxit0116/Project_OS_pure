/**
 * NSEventPhase bits from AppKit. Used to keep a notification swipe in
 * operating state while two fingers stay on the trackpad.
 */

export const NS_EVENT_PHASE_NONE = 0
export const NS_EVENT_PHASE_BEGAN = 1 << 0
export const NS_EVENT_PHASE_STATIONARY = 1 << 1
export const NS_EVENT_PHASE_CHANGED = 1 << 2
export const NS_EVENT_PHASE_ENDED = 1 << 3
export const NS_EVENT_PHASE_CANCELLED = 1 << 4
export const NS_EVENT_PHASE_MAY_BEGIN = 1 << 5

export type TrackpadContactPayload = {
  phase: number
  momentumPhase: number
  scrollingDeltaX: number
  scrollingDeltaY: number
}

export function isTrackpadContactActive(phase: number): boolean {
  return (phase & (NS_EVENT_PHASE_BEGAN | NS_EVENT_PHASE_STATIONARY | NS_EVENT_PHASE_CHANGED)) !== 0
}

export function isTrackpadContactEnded(phase: number): boolean {
  return (phase & (NS_EVENT_PHASE_ENDED | NS_EVENT_PHASE_CANCELLED)) !== 0
}

export function isTrackpadMomentum(payload: Pick<TrackpadContactPayload, 'phase' | 'momentumPhase'>): boolean {
  return payload.phase === NS_EVENT_PHASE_NONE && payload.momentumPhase !== NS_EVENT_PHASE_NONE
}
