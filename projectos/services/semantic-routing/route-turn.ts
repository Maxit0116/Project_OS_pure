import {
  isVisionLike,
  scoreAnswerLikelihood,
  scoreDebugLikelihood,
  scoreImplementLikelihood,
  scorePlanLikelihood,
} from "./heuristics.js";
import type {
  ComposerPin,
  ExecutionEnvelope,
  RoutingDecision,
  RoutingSignals,
  SessionStance,
  TurnIntent,
} from "./types.js";

function envelopeFor(intent: TurnIntent): ExecutionEnvelope {
  switch (intent) {
    case "answer":
    case "suggest_deeptalk":
    case "suggest_debug":
    case "specialty_function_map":
    case "specialty_diagram":
      return "readonly";
    case "plan":
    case "specialty_wireframe":
      return "plan_only";
    case "implement":
      return "write_scoped";
    case "deeptalk":
      return "readonly";
    case "debug_gate":
      return "debug_gate";
    default:
      return "readonly";
  }
}

function decision(
  intent: TurnIntent,
  confidence: RoutingDecision["confidence"],
  disposition: RoutingDecision["disposition"],
  reasons: string[],
  extra: Partial<RoutingDecision> = {},
): RoutingDecision {
  return {
    intent,
    envelope: envelopeFor(intent),
    confidence,
    disposition,
    reasons,
    ...extra,
  };
}

function pinToIntent(pin: ComposerPin): TurnIntent | null {
  if (pin === "answer") return "answer";
  if (pin === "plan") return "plan";
  if (pin === "build") return "implement";
  return null;
}

const SLASH_PIN: Array<{ re: RegExp; pin: ComposerPin }> = [
  { re: /^\/(ask|answer)\b/iu, pin: "answer" },
  { re: /^\/plan\b/iu, pin: "plan" },
  { re: /^\/(build|implement|agent)\b/iu, pin: "build" },
];

export function detectSlashPin(prompt: string): ComposerPin | null {
  const trimmed = prompt.trim();
  for (const item of SLASH_PIN) {
    if (item.re.test(trimmed)) return item.pin;
  }
  return null;
}

/**
 * Route a composer turn. Pure function — no I/O.
 * Pipeline: sticky → pin/slash → specialty → stance → heuristics → disposition → safety.
 */
export function routeTurn(signals: RoutingSignals): RoutingDecision {
  const prompt = signals.prompt.trim();
  const reasons: string[] = [];

  // 1. Sticky protocol
  if (signals.sticky === "pending_plan") {
    return decision("plan", "high", "auto", ["sticky:pending_plan"]);
  }
  if (signals.sticky === "pending_alignment" || signals.sticky === "pending_intent") {
    return decision("implement", "high", "auto", [`sticky:${signals.sticky}`]);
  }
  if (signals.sticky === "deeptalk_active") {
    return decision("deeptalk", "high", "auto", ["sticky:deeptalk_active"]);
  }
  if (signals.sticky === "debug_verifying") {
    return decision("debug_gate", "high", "auto", ["sticky:debug_verifying"]);
  }

  // 2. User pin / slash
  const slashPin = detectSlashPin(prompt);
  const effectivePin = slashPin ?? signals.pin;
  if (slashPin) reasons.push(`slash:${slashPin}`);
  const pinned = pinToIntent(effectivePin);
  if (pinned) {
    reasons.push(`pin:${effectivePin}`);
    return decision(pinned, "high", "auto", reasons);
  }

  // 3. Specialty
  if (signals.specialty === "function_map") {
    return decision("specialty_function_map", "high", "auto", [
      "specialty:function_map",
    ]);
  }
  if (signals.specialty === "wireframe") {
    return decision("specialty_wireframe", "high", "auto", [
      "specialty:wireframe",
    ]);
  }
  if (signals.specialty === "diagram") {
    return decision("specialty_diagram", "high", "auto", ["specialty:diagram"]);
  }

  // 4. Stance gate
  if (signals.stance === "deeptalk") {
    return decision("deeptalk", "high", "auto", ["stance:deeptalk"]);
  }
  if (signals.stance === "debug") {
    return decision("debug_gate", "high", "auto", ["stance:debug"]);
  }

  // 5. Heuristic scorer (Agent stance + Auto pin)
  const answerScore = scoreAnswerLikelihood(prompt);
  const planScore = scorePlanLikelihood(prompt);
  const implementScore = scoreImplementLikelihood(prompt);
  const debugScore = scoreDebugLikelihood(prompt);
  const vision = isVisionLike(prompt);

  reasons.push(
    `scores:a=${answerScore},p=${planScore},i=${implementScore},d=${debugScore},vision=${vision}`,
  );

  // Soft-suggest Debug when clearly bug/acceptance language and not a clear build
  if (debugScore >= 3 && planScore < 3 && answerScore < 3) {
    return decision("suggest_debug", "medium", "soft_suggest", reasons, {
      primaryIntent: answerScore >= implementScore ? "answer" : "implement",
      envelope: envelopeFor(
        answerScore >= implementScore ? "answer" : "implement",
      ),
      suggestedStance: "debug",
    });
  }

  // Soft-suggest DeepTalk for vague vision — never auto; skip when Q&A is clear
  if (
    vision &&
    answerScore < 3 &&
    planScore < 4 &&
    implementScore < 3 &&
    debugScore < 3 &&
    !/(?:\b(?:fix|add|change|update|rename|delete)\b|修好|改一下|加上|删掉|替换)/iu.test(prompt)
  ) {
    return decision("suggest_deeptalk", "medium", "soft_suggest", reasons, {
      primaryIntent: "answer",
      envelope: envelopeFor("answer"),
      suggestedStance: "deeptalk",
    });
  }

  const ranked: Array<{ intent: TurnIntent; score: number }> = (
    [
      { intent: "answer" as const, score: answerScore },
      { intent: "plan" as const, score: planScore },
      { intent: "implement" as const, score: implementScore },
    ] satisfies Array<{ intent: TurnIntent; score: number }>
  ).sort((a, b) => b.score - a.score);

  const top = ranked[0]!;
  const second = ranked[1]!;
  const gap = top.score - second.score;

  // Clear Q&A
  if (top.intent === "answer" && top.score >= 2 && gap >= 1) {
    return decision("answer", "high", "auto", reasons);
  }

  // Strong plan
  if (top.intent === "plan" && top.score >= 4 && gap >= 2) {
    return decision("plan", "high", "auto", reasons);
  }

  // Strong implement (still goes through write gates in host)
  if (top.intent === "implement" && top.score >= 3 && gap >= 2 && planScore < 4) {
    return decision("implement", "high", "auto", reasons);
  }

  // Ambiguous plan vs implement → confirm card
  if (
    (top.intent === "plan" || top.intent === "implement") &&
    second.intent !== "answer" &&
    Math.abs(planScore - implementScore) <= 2 &&
    Math.max(planScore, implementScore) >= 2
  ) {
    return decision("plan", "medium", "confirm_card", [
      ...reasons,
      "ambiguous:plan_vs_implement",
    ]);
  }

  // Lean answer when weak signals
  if (answerScore >= planScore && answerScore >= implementScore) {
    return decision(
      "answer",
      answerScore >= 2 ? "medium" : "low",
      answerScore >= 2 ? "auto" : "confirm_card",
      reasons,
    );
  }

  if (planScore >= implementScore) {
    return decision(
      "plan",
      planScore >= 3 ? "medium" : "low",
      "confirm_card",
      reasons,
    );
  }

  return decision("implement", "low", "confirm_card", reasons);
}

/** Map legacy chatMode strings into SessionStance for the router. */
export function stanceFromChatMode(
  chatMode: string,
  askSubMode?: string | null,
): SessionStance {
  if (chatMode === "deeptalk" || askSubMode === "first_principles") {
    return "deeptalk";
  }
  if (chatMode === "debug") return "debug";
  return "change";
}
