export type LongPressPhase = 'idle' | 'pending' | 'invoked' | 'suppressed'

export interface LongPressSpaceState {
  phase: LongPressPhase
  startedAt: number | null
  originX: number | null
  originY: number | null
}

export interface LongPressSpaceConfig {
  holdMs: number
  moveThresholdPx: number
}

export const DEFAULT_LONG_PRESS_CONFIG: LongPressSpaceConfig = {
  holdMs: 400,
  moveThresholdPx: 8,
}

export function createLongPressSpaceState(): LongPressSpaceState {
  return {
    phase: 'idle',
    startedAt: null,
    originX: null,
    originY: null,
  }
}

export type LongPressEvent =
  | {
      type: 'keydown'
      key: string
      repeat: boolean
      composing: boolean
      meta: boolean
      ctrl: boolean
      alt: boolean
      shift: boolean
      eligible: boolean
      now: number
      x?: number
      y?: number
    }
  | { type: 'keyup'; key: string }
  | { type: 'pointermove'; x: number; y: number }
  | { type: 'pointerdown-canvas' }
  | { type: 'tick'; now: number }
  | { type: 'composer-typed' }
  | { type: 'reset' }

export interface LongPressTransition {
  state: LongPressSpaceState
  invoke: boolean
  preventDefault: boolean
  dismissForPan: boolean
}

function movedBeyond(
  state: LongPressSpaceState,
  x: number,
  y: number,
  threshold: number,
): boolean {
  if (state.originX == null || state.originY == null) return false
  const dx = x - state.originX
  const dy = y - state.originY
  return dx * dx + dy * dy >= threshold * threshold
}

function isPlainSpace(event: Extract<LongPressEvent, { type: 'keydown' }>): boolean {
  return (
    event.key === ' ' ||
    event.key === 'Spacebar'
  ) && !event.meta && !event.ctrl && !event.alt && !event.shift
}

export function reduceLongPressSpace(
  state: LongPressSpaceState,
  event: LongPressEvent,
  config: LongPressSpaceConfig = DEFAULT_LONG_PRESS_CONFIG,
): LongPressTransition {
  if (event.type === 'reset') {
    return {
      state: createLongPressSpaceState(),
      invoke: false,
      preventDefault: false,
      dismissForPan: false,
    }
  }

  if (event.type === 'composer-typed') {
    if (state.phase === 'invoked') {
      return {
        state: { ...state, phase: 'suppressed' },
        invoke: false,
        preventDefault: false,
        dismissForPan: false,
      }
    }
    return { state, invoke: false, preventDefault: false, dismissForPan: false }
  }

  if (event.type === 'keyup' && (event.key === ' ' || event.key === 'Spacebar')) {
    return {
      state: createLongPressSpaceState(),
      invoke: false,
      preventDefault: false,
      dismissForPan: false,
    }
  }

  if (event.type === 'pointermove') {
    if (
      (state.phase === 'pending' || state.phase === 'invoked') &&
      movedBeyond(state, event.x, event.y, config.moveThresholdPx)
    ) {
      if (state.phase === 'invoked') {
        return {
          state: { ...state, phase: 'suppressed' },
          invoke: false,
          preventDefault: false,
          dismissForPan: true,
        }
      }
      return {
        state: createLongPressSpaceState(),
        invoke: false,
        preventDefault: false,
        dismissForPan: false,
      }
    }
    return { state, invoke: false, preventDefault: false, dismissForPan: false }
  }

  if (event.type === 'pointerdown-canvas') {
    if (state.phase === 'invoked') {
      return {
        state: { ...state, phase: 'suppressed' },
        invoke: false,
        preventDefault: false,
        dismissForPan: true,
      }
    }
    if (state.phase === 'pending') {
      return {
        state: createLongPressSpaceState(),
        invoke: false,
        preventDefault: false,
        dismissForPan: false,
      }
    }
    return { state, invoke: false, preventDefault: false, dismissForPan: false }
  }

  if (event.type === 'tick') {
    if (state.phase !== 'pending' || state.startedAt == null) {
      return { state, invoke: false, preventDefault: false, dismissForPan: false }
    }
    if (event.now - state.startedAt >= config.holdMs) {
      return {
        state: { ...state, phase: 'invoked' },
        invoke: true,
        preventDefault: true,
        dismissForPan: false,
      }
    }
    return { state, invoke: false, preventDefault: false, dismissForPan: false }
  }

  if (event.type === 'keydown') {
    if (event.repeat && (state.phase === 'pending' || state.phase === 'invoked' || state.phase === 'suppressed')) {
      return {
        state,
        invoke: false,
        preventDefault: true,
        dismissForPan: false,
      }
    }

    if (!isPlainSpace(event) || event.composing || !event.eligible || event.repeat) {
      if (state.phase === 'pending' && event.key !== ' ' && event.key !== 'Spacebar') {
        return {
          state: createLongPressSpaceState(),
          invoke: false,
          preventDefault: false,
          dismissForPan: false,
        }
      }
      return { state, invoke: false, preventDefault: false, dismissForPan: false }
    }

    if (state.phase === 'idle') {
      return {
        state: {
          phase: 'pending',
          startedAt: event.now,
          originX: event.x ?? null,
          originY: event.y ?? null,
        },
        invoke: false,
        preventDefault: false,
        dismissForPan: false,
      }
    }

    if (state.phase === 'invoked' || state.phase === 'suppressed') {
      return {
        state,
        invoke: false,
        preventDefault: true,
        dismissForPan: false,
      }
    }
  }

  return { state, invoke: false, preventDefault: false, dismissForPan: false }
}

export function matchesMainPromptShortcut(
  event: {
    key: string
    metaKey: boolean
    ctrlKey: boolean
    shiftKey: boolean
    altKey: boolean
    repeat?: boolean
  },
  chord: { key: string; meta?: boolean; ctrl?: boolean; shift: boolean; alt: boolean },
  isMac: boolean,
): boolean {
  if (event.repeat) return false
  if (event.key.toLowerCase() !== chord.key.toLowerCase()) return false
  if (event.shiftKey !== chord.shift || event.altKey !== chord.alt) return false
  const platformDefault = chord.meta !== false && chord.ctrl !== false
  if (platformDefault) {
    if (isMac) return event.metaKey && !event.ctrlKey
    return event.ctrlKey && !event.metaKey
  }
  return event.metaKey === Boolean(chord.meta) && event.ctrlKey === Boolean(chord.ctrl)
}
