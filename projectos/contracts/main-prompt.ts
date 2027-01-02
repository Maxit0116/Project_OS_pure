export type PromptSurfaceId =
  | "welcome"
  | "loading"
  | "function-map"
  | "code"
  | "spatial-captures"
  | "organization"
  | "loops"
  | "sessions"
  | "diagram"
  | "wireframe"
  | "reminder"
  | "github"
  | "browser"
  | "marketplace"
  | "agent-flow"
  | "spatial"
  | "settings"
  | "chat"
  | "chat-history"
  | "left"
  | "bottom-terminal"
  | "bottom-activity"
  | "bottom-services"
  | "bottom-diagnostics";

export type PromptTargetId =
  | "chat"
  | "function-map"
  | "diagram"
  | "wireframe"
  | "reminder"
  | "loops"
  | "organization_v2"
  | "session-graph"
  | "github"
  | "browser"
  | "spatial"
  | "marketplace"
  | "code"
  | "terminal"
  | "settings"
  | "welcome";

export type PromptCapability =
  | "chat"
  | "node-prompt"
  | "diagram-generate"
  | "wireframe-generate"
  | "reminder-authoring"
  | "loop-authoring"
  | "organization-steer"
  | "marketplace-compose"
  | "fallback-chat";

export const PROMPT_TARGET_IDS: readonly PromptTargetId[] = [
  "chat",
  "function-map",
  "diagram",
  "wireframe",
  "reminder",
  "loops",
  "organization_v2",
  "session-graph",
  "github",
  "browser",
  "spatial",
  "marketplace",
  "code",
  "terminal",
  "settings",
  "welcome",
];

export type SurfaceRouteConfidence = "high" | "medium" | "low";
export type SurfaceRouteDisposition = "auto" | "choose" | "clarify";

export interface SurfaceRouteAlternative {
  target: PromptTargetId;
  action: string;
  label: string;
}

export interface SurfaceRouteDecision {
  target: PromptTargetId;
  action: string;
  navigateOnly: boolean;
  confidence: SurfaceRouteConfidence;
  disposition: SurfaceRouteDisposition;
  alternatives: SurfaceRouteAlternative[];
  missing: string[];
  carryRefIds: string[];
  reason: string;
}

export interface MainPromptRouteRequest {
  text: string;
  currentTarget: PromptTargetId;
  currentSurface: PromptSurfaceId;
  lockedTarget?: PromptTargetId | null;
  availableTargets?: PromptTargetId[];
  refs?: Array<{ id: string; kind: string; label: string }>;
}

export interface MainPromptReturnPoint {
  surfaceId: PromptSurfaceId;
  centerTab: string;
  canvasOverlay: string;
  selectedNodeId: string | null;
  selectedFilePath: string | null;
  diagramId: string | null;
  reminderId: string | null;
  title: string;
}

export interface MainPromptContextRef {
  kind:
    | "node"
    | "file"
    | "selection"
    | "diagram"
    | "reminder"
    | "session"
    | "commit"
    | "capture"
    | "url"
    | "terminal"
    | "other";
  id: string;
  label: string;
  meta?: Record<string, string>;
}

export interface PromptContextSnapshot {
  projectId: string | null;
  surfaceId: PromptSurfaceId;
  capturedAt: string;
  title: string;
  refs: MainPromptContextRef[];
  mode?: Record<string, string>;
  focusRestore: { surfaceId: PromptSurfaceId; selectionText?: string };
}

export interface PromptPresentation {
  surfaceId: PromptSurfaceId;
  targetId: PromptTargetId;
  title: string;
  placeholder: string;
  capability: PromptCapability;
}

export interface MainPromptDraftKeyParts {
  projectId: string | null;
  surfaceId: PromptSurfaceId;
  primaryRefId?: string | null;
}

export function mainPromptDraftKey(parts: MainPromptDraftKeyParts): string {
  const project = parts.projectId?.trim() || "none";
  const ref = parts.primaryRefId?.trim() || "_";
  return `${project}:${parts.surfaceId}:${ref}`;
}

export interface MainPromptShortcutChord {
  key: string;
  meta: boolean;
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
}

export const DEFAULT_MAIN_PROMPT_HOLD_MS = 400;
export const MAIN_PROMPT_HOLD_MS_MIN = 250;
export const MAIN_PROMPT_HOLD_MS_MAX = 800;

export const DEFAULT_MAIN_PROMPT_SHORTCUT: MainPromptShortcutChord = {
  key: "j",
  meta: true,
  ctrl: true,
  shift: false,
  alt: false,
};
