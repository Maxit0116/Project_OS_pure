/**
 * Agent Semantic Routing — TurnIntent / envelope / decision types.
 * @see docs/features/Chat-Modes-Consolidation-Dev-Plan.md
 */

export type SessionStance = "change" | "deeptalk" | "debug";

/** Per-send intent inside Agent (or specialty / soft-suggest). */
export type TurnIntent =
  | "answer"
  | "plan"
  | "implement"
  | "suggest_deeptalk"
  | "suggest_debug"
  | "specialty_function_map"
  | "specialty_wireframe"
  | "specialty_diagram"
  | "deeptalk"
  | "debug_gate";

export type ExecutionEnvelope =
  | "readonly"
  | "plan_only"
  | "write_scoped"
  | "debug_gate";

export type RoutingConfidence = "high" | "medium" | "low";

export type RoutingDisposition = "auto" | "soft_suggest" | "confirm_card";

/** Composer pin overrides Auto routing. Single definition lives in contracts (same union). */
import type { ComposerPin } from "../../contracts/chat-mode-normalize.js";
export type { ComposerPin };

export type StickyProtocol =
  | "none"
  | "pending_plan"
  | "pending_alignment"
  | "pending_intent"
  | "deeptalk_active"
  | "debug_verifying";

export interface RoutingSignals {
  prompt: string;
  stance: SessionStance;
  pin: ComposerPin;
  sticky: StickyProtocol;
  /** Specialty pre-detect (host may set after looksLike* checks). */
  specialty?:
    | "function_map"
    | "wireframe"
    | "diagram"
    | null;
  hasSelectedNode?: boolean;
  hasSelectedFile?: boolean;
}

export interface RoutingDecision {
  intent: TurnIntent;
  envelope: ExecutionEnvelope;
  confidence: RoutingConfidence;
  disposition: RoutingDisposition;
  reasons: string[];
  /** When disposition is soft_suggest, the primary action still runs this intent. */
  primaryIntent?: TurnIntent;
  suggestedStance?: "deeptalk" | "debug";
}
