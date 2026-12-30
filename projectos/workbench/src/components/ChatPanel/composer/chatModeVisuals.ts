import type { LucideIcon } from 'lucide-react'
import { Bug, MessageSquareText, SquarePen } from 'lucide-react'
import type { CanonicalChatMode } from '@contracts/index'

export type ChatMode = CanonicalChatMode

export interface ChatModeVisual {
  icon: LucideIcon
  /**
   * CSS module class for the *selected* mode chip (and nav markers).
   * Dropdown rows stay uncolored — Cursor-style.
   */
  toneClass: 'modeAsk' | 'modePlan' | 'modeAgent' | 'modeDebug' | 'modeDeepTalk'
}

export const CHAT_MODE_VISUALS: Record<ChatMode, ChatModeVisual> = {
  /** Agent — Answer/Plan/Implement via semantic routing. */
  change: { icon: SquarePen, toneClass: 'modeAgent' },
  deeptalk: { icon: MessageSquareText, toneClass: 'modeDeepTalk' },
  debug: { icon: Bug, toneClass: 'modeDebug' },
}

/** Modes shown in the picker dropdown (Consolidation: Agent / DeepTalk / Debug). */
export const CHAT_MODES: ChatMode[] = ['change', 'deeptalk', 'debug']

/**
 * Shift+Tab cycle — Agent → DeepTalk → Debug.
 */
export const CYCLE_CHAT_MODES: ChatMode[] = ['change', 'deeptalk', 'debug']

export function cycleChatMode(current: string): ChatMode {
  const index = CYCLE_CHAT_MODES.indexOf(current as ChatMode)
  if (index < 0) {
    return CYCLE_CHAT_MODES[0] ?? 'change'
  }
  return CYCLE_CHAT_MODES[(index + 1) % CYCLE_CHAT_MODES.length] ?? 'change'
}

/** Map a persisted / message chatMode string to a tone class for markers. */
export function toneClassForChatMode(
  mode: string | undefined | null,
): ChatModeVisual['toneClass'] | null {
  if (!mode) return null
  if (mode === 'ask' || mode === 'anchored' || mode === 'team_memory') return 'modeAsk'
  if (mode === 'plan') return 'modePlan'
  if (mode === 'deeptalk' || mode === 'first_principles') return 'modeDeepTalk'
  if (mode === 'change') return 'modeAgent'
  if (mode === 'debug') return 'modeDebug'
  return null
}

/** CSS module class keys from `chatModeTone.module.css` (card option + CTA tint). */
export type ChatModeToneClass =
  | 'modeAsk'
  | 'modePlan'
  | 'modeAgent'
  | 'modeDebug'
  | 'modeDeepTalk'

export function modeToneClassForChatMode(
  mode: string | undefined | null,
): ChatModeToneClass {
  return toneClassForChatMode(mode) ?? 'modeAgent'
}
