import { useEffect, useRef } from 'react'
import { useMainPromptStore } from '../../state/mainPromptStore'
import {
  isLongPressSpaceEligible,
  surfaceIdFromElement,
} from './mainPromptContext'
import {
  loadMainPromptPreferences,
  subscribeMainPromptPreferences,
} from './mainPromptPreferences'
import {
  createLongPressSpaceState,
  matchesMainPromptShortcut,
  reduceLongPressSpace,
  type LongPressSpaceState,
} from './mainPromptShortcutMachine'
import { rememberMainPromptSurface } from '../../state/mainPromptSurfaceRegistry'
import { usesCommandShortcutGlyph } from '../../appMenu/keyboardShortcutCatalog'

function isMacPlatform(): boolean {
  return usesCommandShortcutGlyph()
}

export function useMainPromptSurfaceTracking(): void {
  useEffect(() => {
    const onActivate = (event: Event) => {
      const surface = surfaceIdFromElement(event.target)
      if (surface) rememberMainPromptSurface(surface)
    }
    window.addEventListener('pointerdown', onActivate, true)
    window.addEventListener('focusin', onActivate, true)
    return () => {
      window.removeEventListener('pointerdown', onActivate, true)
      window.removeEventListener('focusin', onActivate, true)
    }
  }, [])
}

export function useMainPromptShortcut(
  invoke: () => void,
): void {
  const stateRef = useRef<LongPressSpaceState>(createLongPressSpaceState())
  const timerRef = useRef<number | null>(null)
  const prefsRef = useRef(loadMainPromptPreferences())
  const typedRef = useRef(false)

  useEffect(() => {
    return subscribeMainPromptPreferences((prefs) => {
      prefsRef.current = prefs
    })
  }, [])

  useEffect(() => {
    const clearTimer = () => {
      if (timerRef.current != null) {
        window.clearTimeout(timerRef.current)
        timerRef.current = null
      }
    }

    const apply = (transition: ReturnType<typeof reduceLongPressSpace>) => {
      stateRef.current = transition.state
      if (transition.dismissForPan) {
        useMainPromptStore.getState().close()
      }
      if (transition.invoke) invoke()
      return transition
    }

    const onKeyDown = (event: KeyboardEvent) => {
      const prefs = prefsRef.current
      if (
        matchesMainPromptShortcut(event, prefs.shortcut, isMacPlatform())
      ) {
        event.preventDefault()
        event.stopPropagation()
        invoke()
        return
      }

      const composerOpen = useMainPromptStore.getState().open
      if (composerOpen && event.key !== ' ' && event.key !== 'Spacebar') {
        typedRef.current = true
        apply(reduceLongPressSpace(stateRef.current, { type: 'composer-typed' }))
      }

      if (!prefs.longPressEnabled) return

      const eligible = isLongPressSpaceEligible({
        target: event.target,
        composerOpen,
        composing: event.isComposing || event.keyCode === 229,
      })
      const transition = reduceLongPressSpace(
        stateRef.current,
        {
          type: 'keydown',
          key: event.key,
          repeat: event.repeat,
          composing: event.isComposing || event.keyCode === 229,
          meta: event.metaKey,
          ctrl: event.ctrlKey,
          alt: event.altKey,
          shift: event.shiftKey,
          eligible,
          now: performance.now(),
        },
        { holdMs: prefs.holdMs, moveThresholdPx: 8 },
      )
      if (transition.preventDefault) event.preventDefault()
      apply(transition)
      if (transition.state.phase === 'pending' && timerRef.current == null) {
        typedRef.current = false
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null
          const next = reduceLongPressSpace(
            stateRef.current,
            { type: 'tick', now: performance.now() },
            { holdMs: prefsRef.current.holdMs, moveThresholdPx: 8 },
          )
          apply(next)
        }, prefs.holdMs)
      }
      if (transition.state.phase === 'idle') clearTimer()
    }

    const onKeyUp = (event: KeyboardEvent) => {
      const transition = reduceLongPressSpace(stateRef.current, {
        type: 'keyup',
        key: event.key,
      })
      apply(transition)
      if (transition.state.phase === 'idle') clearTimer()
    }

    const onPointerMove = (event: PointerEvent) => {
      const transition = reduceLongPressSpace(
        stateRef.current,
        { type: 'pointermove', x: event.clientX, y: event.clientY },
        { holdMs: prefsRef.current.holdMs, moveThresholdPx: 8 },
      )
      apply(transition)
      if (transition.state.phase === 'idle') clearTimer()
    }

    const onPointerDown = (event: PointerEvent) => {
      if (stateRef.current.phase !== 'invoked' || typedRef.current) return
      const target = event.target
      if (!(target instanceof Element)) return
      if (target.closest('[data-main-prompt]')) return
      if (!target.closest('.react-flow, [data-prompt-surface="spatial-captures"], [data-prompt-surface="spatial"]')) {
        return
      }
      apply(reduceLongPressSpace(stateRef.current, { type: 'pointerdown-canvas' }))
    }

    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('keyup', onKeyUp, true)
    window.addEventListener('pointermove', onPointerMove, true)
    window.addEventListener('pointerdown', onPointerDown, true)

    const disposable = window.projectOS?.window.onMainPromptInvoke?.(() => invoke()) ?? null

    return () => {
      clearTimer()
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('keyup', onKeyUp, true)
      window.removeEventListener('pointermove', onPointerMove, true)
      window.removeEventListener('pointerdown', onPointerDown, true)
      disposable?.dispose()
    }
  }, [invoke])
}
