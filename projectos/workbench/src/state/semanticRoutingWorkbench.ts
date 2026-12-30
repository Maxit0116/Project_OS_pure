import type { ComposerPin } from '@contracts/index'
import { normalizeChatSessionMode } from '@contracts/index'
import {
  routeTurn,
  type RoutingDecision,
  type RoutingSignals,
  type StickyProtocol,
} from '../../../services/semantic-routing/index'

export type { ComposerPin, RoutingDecision }

export interface WorkbenchRoutingInput {
  prompt: string
  chatMode: string
  askSubMode?: string | null
  composerPin: ComposerPin
  pendingPlanStatus?: string | null
  pendingIntent?: boolean
  pendingAlignment?: boolean
  deeptalkActive?: boolean
  debugVerifying?: boolean
  specialty?: RoutingSignals['specialty']
  hasSelectedNode?: boolean
  hasSelectedFile?: boolean
  /** When user already picked from confirm card */
  confirmChoice?: 'answer' | 'plan' | 'build' | null
}

function stickyFrom(input: WorkbenchRoutingInput): StickyProtocol {
  if (input.deeptalkActive) return 'deeptalk_active'
  if (input.debugVerifying) return 'debug_verifying'
  if (input.pendingPlanStatus === 'needs_clarification') return 'pending_plan'
  if (input.pendingAlignment) return 'pending_alignment'
  if (input.pendingIntent) return 'pending_intent'
  return 'none'
}

export function routeWorkbenchTurn(input: WorkbenchRoutingInput): RoutingDecision {
  if (input.confirmChoice === 'answer') {
    return routeTurn({
      prompt: input.prompt,
      stance: 'change',
      pin: 'answer',
      sticky: 'none',
      specialty: null,
    })
  }
  if (input.confirmChoice === 'plan') {
    return routeTurn({
      prompt: input.prompt,
      stance: 'change',
      pin: 'plan',
      sticky: 'none',
      specialty: null,
    })
  }
  if (input.confirmChoice === 'build') {
    return routeTurn({
      prompt: input.prompt,
      stance: 'change',
      pin: 'build',
      sticky: 'none',
      specialty: null,
    })
  }

  const stance = normalizeChatSessionMode(input.chatMode, input.askSubMode)
  const signals: RoutingSignals = {
    prompt: input.prompt,
    stance,
    pin: input.composerPin,
    sticky: stickyFrom(input),
    specialty: input.specialty ?? null,
    hasSelectedNode: input.hasSelectedNode,
    hasSelectedFile: input.hasSelectedFile,
  }
  return routeTurn(signals)
}

/** Effective protocol for sendPrompt after soft_suggest unwrap. */
export function effectiveProtocolIntent(
  decision: RoutingDecision,
): 'answer' | 'plan' | 'implement' | 'deeptalk' | 'debug_gate' | 'specialty' {
  if (
    decision.intent === 'specialty_function_map' ||
    decision.intent === 'specialty_wireframe' ||
    decision.intent === 'specialty_diagram'
  ) {
    return 'specialty'
  }
  if (decision.intent === 'suggest_deeptalk' || decision.intent === 'suggest_debug') {
    const primary = decision.primaryIntent ?? 'answer'
    if (primary === 'plan') return 'plan'
    if (primary === 'implement') return 'implement'
    return 'answer'
  }
  if (decision.intent === 'answer') return 'answer'
  if (decision.intent === 'plan') return 'plan'
  if (decision.intent === 'implement') return 'implement'
  if (decision.intent === 'deeptalk') return 'deeptalk'
  if (decision.intent === 'debug_gate') return 'debug_gate'
  return 'answer'
}
