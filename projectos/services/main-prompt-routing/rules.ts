import {
  looksLikeDiagramRequest,
  looksLikeFunctionMapRequest,
} from "../../contracts/diagram-graph.js";
import { looksLikeWireframePackRequest } from "../../contracts/ui-wireframe-pack.js";
import type {
  MainPromptRouteRequest,
  PromptTargetId,
  SurfaceRouteAlternative,
  SurfaceRouteDecision,
} from "../../contracts/main-prompt.js";

const NAVIGATE_PREFIX =
  /^(?:(?:打开|去|前往|跳到|切换到)\s*|(?:open|go to|goto|show)\s+)/iu;

const TARGET_ALIASES: Array<{ target: PromptTargetId; pattern: RegExp; label: string }> = [
  { target: "reminder", pattern: /(reminder(\s+graph)?|提醒( graph|图谱|图)?)/iu, label: "Reminder Graph" },
  { target: "diagram", pattern: /(diagram(\s+graph)?|图表|画图)/iu, label: "Diagram Graph" },
  { target: "wireframe", pattern: /(wireframe|线稿|线框图)/iu, label: "Wireframe" },
  { target: "organization_v2", pattern: /(organization(\s*v2)?|组织(舱|视图|作战)?|名册|roster)/iu, label: "Organization" },
  { target: "loops", pattern: /(loops?|loop graph|工作流)/iu, label: "Loops" },
  { target: "github", pattern: /(github|git\s*hub)/iu, label: "GitHub" },
  { target: "settings", pattern: /(settings|设置)/iu, label: "Settings" },
  { target: "function-map", pattern: /(function\s*map|功能地图|c4)/iu, label: "Function Map" },
  { target: "session-graph", pattern: /(session(\s+graph)?|会话)/iu, label: "Sessions" },
  { target: "browser", pattern: /(browser|浏览器)/iu, label: "Browser" },
  { target: "marketplace", pattern: /(marketplace|扩展市场|市场)/iu, label: "Marketplace" },
  { target: "spatial", pattern: /(spatial|截图|空间截图)/iu, label: "Spatial Captures" },
  { target: "code", pattern: /(code|代码|编辑器)/iu, label: "Code" },
  { target: "terminal", pattern: /(terminal|终端)/iu, label: "Terminal" },
  { target: "chat", pattern: /(chat|对话|聊天)/iu, label: "Chat" },
];

export function looksLikeReminderFeatureDiagram(text: string): boolean {
  return (
    /(提醒功能|reminder feature)/iu.test(text) &&
    /(流程图|示意图|架构图|时序图|diagram|flowchart)/iu.test(text)
  );
}

export function looksLikeReminderIntent(text: string): boolean {
  if (looksLikeReminderFeatureDiagram(text)) return false;
  return /(提醒我|remind me|reminder|明天下午|明天早上|明天上午|后天|闹钟|到期提醒)/iu.test(
    text,
  );
}

export function looksLikeLoopIntent(text: string): boolean {
  return /(定时每天|每天早上|每天晚上|loop|工作流|每天检查)/iu.test(text);
}

export function looksLikeGithubIntent(text: string): boolean {
  return /(谁改过|commit|pull request|\bpr\b|分支历史|提交历史)/iu.test(text);
}

export function looksLikeCodeChangeIntent(text: string): boolean {
  return /(修复这些错误|改这个文件|修改这个文件|fix these errors|change this file)/iu.test(
    text,
  );
}

export function looksLikeSettingsIntent(text: string): boolean {
  return /(设置在哪|哪项设置|where is .*setting|open settings)/iu.test(text);
}

function available(request: MainPromptRouteRequest): PromptTargetId[] {
  return request.availableTargets?.length
    ? request.availableTargets
    : [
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
}

function stay(
  request: MainPromptRouteRequest,
  reason: string,
  confidence: SurfaceRouteDecision["confidence"] = "high",
): SurfaceRouteDecision {
  return {
    target: request.currentTarget,
    action: "stay",
    navigateOnly: false,
    confidence,
    disposition: "auto",
    alternatives: [],
    missing: [],
    carryRefIds: (request.refs ?? []).map((ref) => ref.id),
    reason,
  };
}

function go(
  request: MainPromptRouteRequest,
  target: PromptTargetId,
  action: string,
  reason: string,
  extras: Partial<SurfaceRouteDecision> = {},
): SurfaceRouteDecision {
  return {
    target,
    action,
    navigateOnly: false,
    confidence: "high",
    disposition: "auto",
    alternatives: [],
    missing: [],
    carryRefIds: (request.refs ?? []).map((ref) => ref.id),
    reason,
    ...extras,
  };
}

function choose(
  request: MainPromptRouteRequest,
  alternatives: SurfaceRouteAlternative[],
  reason: string,
): SurfaceRouteDecision {
  return {
    target: alternatives[0]?.target ?? request.currentTarget,
    action: "choose",
    navigateOnly: false,
    confidence: "low",
    disposition: "choose",
    alternatives,
    missing: [],
    carryRefIds: (request.refs ?? []).map((ref) => ref.id),
    reason,
  };
}

function matchNavigate(text: string): PromptTargetId | null {
  const trimmed = text.trim();
  if (!NAVIGATE_PREFIX.test(trimmed)) return null;
  const rest = trimmed.replace(NAVIGATE_PREFIX, "").trim();
  for (const alias of TARGET_ALIASES) {
    if (alias.pattern.test(rest) || alias.pattern.test(trimmed)) return alias.target;
  }
  return null;
}

export function routeMainPromptLocally(
  request: MainPromptRouteRequest,
): SurfaceRouteDecision {
  const text = request.text.trim();
  const targets = available(request);
  const carry = (request.refs ?? []).map((ref) => ref.id);

  if (!text) {
    return stay(request, "empty", "low");
  }

  if (request.lockedTarget && targets.includes(request.lockedTarget)) {
    return go(request, request.lockedTarget, "locked", "user locked the target", {
      carryRefIds: carry,
    });
  }

  const navigateTarget = matchNavigate(text);
  if (navigateTarget && targets.includes(navigateTarget)) {
    return go(request, navigateTarget, "navigate", "pure navigation", {
      navigateOnly: true,
      carryRefIds: carry,
    });
  }

  if (
    request.currentTarget === "diagram" &&
    (looksLikeReminderFeatureDiagram(text) ||
      (looksLikeDiagramRequest(text) && !looksLikeReminderIntent(text)))
  ) {
    return stay(request, "diagram keeps diagram-shaped requests");
  }

  if (looksLikeReminderFeatureDiagram(text) && targets.includes("diagram")) {
    return go(request, "diagram", "generate", "reminder-feature diagram stays in Diagram");
  }

  if (/^提醒$|^reminder$/iu.test(text)) {
    return choose(
      request,
      (
        [
          { target: "reminder", action: "author", label: "Reminder Graph" },
          { target: request.currentTarget, action: "stay", label: "Current surface" },
        ] satisfies SurfaceRouteAlternative[]
      ).filter((item) => targets.includes(item.target)),
      "ambiguous reminder keyword",
    );
  }

  if (looksLikeReminderIntent(text) && targets.includes("reminder")) {
    if (request.currentTarget === "reminder") {
      return stay(request, "already on Reminder");
    }
    return go(request, "reminder", "author", "reminder intent");
  }

  if (looksLikeWireframePackRequest(text) && targets.includes("wireframe")) {
    if (request.currentTarget === "wireframe") return stay(request, "already on Wireframe");
    return go(request, "wireframe", "generate", "wireframe intent");
  }

  if (looksLikeFunctionMapRequest(text) && targets.includes("function-map")) {
    if (request.currentTarget === "function-map") {
      return stay(request, "already on Function Map");
    }
    return go(request, "function-map", "open", "function map intent");
  }

  if (looksLikeDiagramRequest(text) && targets.includes("diagram")) {
    if (request.currentTarget === "diagram") return stay(request, "already on Diagram");
    return go(request, "diagram", "generate", "diagram intent");
  }

  if (looksLikeLoopIntent(text) && targets.includes("loops")) {
    if (request.currentTarget === "loops") return stay(request, "already on Loops");
    return go(request, "loops", "author", "loop intent");
  }

  if (looksLikeGithubIntent(text) && targets.includes("github")) {
    if (request.currentTarget === "github") return stay(request, "already on GitHub");
    return go(request, "github", "inspect", "github intent");
  }

  if (looksLikeCodeChangeIntent(text) && targets.includes("code")) {
    if (request.currentTarget === "code" || request.currentTarget === "chat") {
      return stay(request, "code change stays in the current coding surface");
    }
    return go(request, "code", "change", "code change intent");
  }

  if (looksLikeSettingsIntent(text) && targets.includes("settings")) {
    if (request.currentTarget === "settings") return stay(request, "already on Settings");
    return go(request, "settings", "locate", "settings intent");
  }

  return stay(request, "current surface can explain this request");
}
