import { useCallback, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { useI18n } from '../../i18n'
import { useChatSessionStore } from '../../state/chatSessionStore'
import { useMainPromptStore } from '../../state/mainPromptStore'
import { useVoiceAssistantStore } from '../../state/voiceAssistantStore'
import { useWorkbenchStore } from '../../state/workbenchStore'
import {
  overlayPromptSurface,
  rememberMainPromptSurface,
} from '../../state/mainPromptSurfaceRegistry'
import {
  handleTopmostOverlayEscape,
  registerOverlay,
} from '../overlays/overlayStack'
import MainPromptComposer from './MainPromptComposer'
import MainPromptReturnBar from './MainPromptReturnBar'
import { loadMainPromptPreferences, subscribeMainPromptPreferences } from './mainPromptPreferences'
import { consumeMainPromptEscape } from './mainPromptContext'
import {
  useMainPromptShortcut,
  useMainPromptSurfaceTracking,
} from './useMainPromptShortcut'
import type { PromptSurfaceId } from '@contracts/main-prompt'

const overlayToken = Symbol('main-prompt')

function placeholderFor(
  ts: (path: string, params?: Record<string, string | number>) => string,
  surface: PromptSurfaceId,
  title: string,
): string {
  const key = `mainPrompt.placeholders.${surface}`
  const value = ts(key, { title })
  if (value === key) return ts('mainPrompt.placeholders.fallback', { title })
  return value
}

export default function MainPromptHost() {
  const { ts } = useI18n()
  const open = useMainPromptStore((s) => s.open)
  const invokeStore = useMainPromptStore((s) => s.invoke)
  const close = useMainPromptStore((s) => s.close)

  const invoke = useCallback(() => {
    const opened = invokeStore({
      placeholder: (surface, title) => placeholderFor(ts, surface, title),
    })
    if (opened) {
      requestAnimationFrame(() => {
        document.querySelector<HTMLTextAreaElement>('[data-main-prompt] textarea')?.focus()
      })
    }
  }, [invokeStore, ts])

  useMainPromptSurfaceTracking()
  useMainPromptShortcut(invoke)

  useEffect(() => {
    let previous = useChatSessionStore.getState().canvasOverlay
    return useChatSessionStore.subscribe((state) => {
      if (state.canvasOverlay === previous) return
      previous = state.canvasOverlay
      const surface = overlayPromptSurface(state.canvasOverlay)
      if (surface) rememberMainPromptSurface(surface)
    })
  }, [])

  useEffect(() => {
    const onInvoke = () => invoke()
    window.addEventListener('projectos:main-prompt-invoke', onInvoke)
    return () => window.removeEventListener('projectos:main-prompt-invoke', onInvoke)
  }, [invoke])

  useEffect(() => {
    const publish = (prefs = loadMainPromptPreferences()) => {
      window.projectOS?.window.setMainPromptShortcut?.(prefs.shortcut)
    }
    publish()
    return subscribeMainPromptPreferences(publish)
  }, [])

  useEffect(() => {
    let previous = useWorkbenchStore.getState().project?.projectId ?? null
    return useWorkbenchStore.subscribe((state) => {
      const next = state.project?.projectId ?? null
      if (next === previous) return
      previous = next
      useMainPromptStore.getState().cancelRoute()
    })
  }, [])

  useEffect(() => {
    if (!open) return
    return registerOverlay(overlayToken)
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      const voice = useVoiceAssistantStore.getState()
      const voiceActive =
        voice.overlayOpen &&
        (voice.dictationPhase === 'listening' ||
          voice.dictationPhase === 'starting' ||
          voice.dictationPhase === 'unavailable')
      const action = consumeMainPromptEscape({
        composerOpen: true,
        menuOpen: Boolean(document.querySelector('[data-main-prompt] [role="listbox"]')),
        voiceActive,
      })
      // Let the composer cancel dictation / close menus first (D18 ladder).
      if (action !== 'close') return
      const handled = handleTopmostOverlayEscape(event, overlayToken, () => close())
      if (!handled) {
        event.preventDefault()
        close()
      }
      event.stopPropagation()
      event.stopImmediatePropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [close, open])

  // Outside dismiss is owned by the composer's ambient scrim (PR B). Avoid a
  // second capture-phase pointerdown closer that raced radial / voice controls.

  if (typeof document === 'undefined') return null
  return createPortal(
    <>
      <MainPromptComposer />
      <MainPromptReturnBar />
    </>,
    document.body,
  )
}
