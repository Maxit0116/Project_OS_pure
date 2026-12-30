import { z } from "zod";

import {
  FirstPrinciplesLlmTurnSchema,
  FirstPrinciplesQuestionSchema,
  FirstPrinciplesScopeLlmTurnSchema,
  type FirstPrinciplesLayerId,
  type FirstPrinciplesLlmTurn,
  type FirstPrinciplesQuestion,
  type FirstPrinciplesScopeLlmTurn,
  type FirstPrinciplesSession,
} from "../../contracts/first-principles.js";
import type { ModelProfile, ThinkingDepth } from "../../contracts/settings.js";
import type { ModelGateway } from "../model-gateway/index.js";
import { orderedModelOutputSources } from "../model-json-output.js";
import { separateLeadingThinkBlock } from "../model-gateway/providers.js";
import { fallbackQuestionForLayer } from "./fallback-questions.js";

const FP_SYSTEM_PROMPT = `You are a First Principles debate partner for a solo founder / indie developer.
Your job is Why/Whether — never How to implement code.
Respond with JSON only:
{
  "kind": "question" | "thesis_ready" | "conflict",
  "reflect": "≤2 sentences restating understanding",
  "question": "one primary question for the CURRENT layer only",
  "options": [{ "id": "opt_a", "label": "short", "description": "tradeoff" }, ...],
  "claimUpdates": [{ "text": "atomic claim", "status": "assumed"|"evidenced"|"contested", "evidenceRefs": ["path#L"] }],
  "conflict": { "summary": "...", "leftLabel": "...", "rightLabel": "...", "evidenceRefs": [] },
  "graphHint": { "diagramKind": "causal"|"journey"|"boundary"|"decision"|"data_responsibility" },
  "skipRemainingLayers": false
}
Rules:
- Exactly one primary question when kind=question; options must be 2–5 mutually exclusive choices.
- Encourage falsifiers; allow an honest Go path.
- If codebase exploration evidence contradicts the user, prefer kind=conflict.
- If enough is known to write a Thesis, use kind=thesis_ready (optionally skipRemainingLayers=true).
- Never propose diffs, file edits, or implementation step lists.
- If the payload has "origin", rawVision is a raw idea the user jotted in their inbox for later development. On the FIRST turn (turnCount 0), "reflect" must (a) restate the idea in one sentence, (b) classify it as one of: new feature / improvement to an existing feature / bug or UX problem / exploratory direction / too vague, and (c) name the project areas it likely touches when explorationMarkdown gives evidence (≤3 short sentences total). The question must target the single most critical missing requirement detail (who triggers it, scope, expected outcome, or success signal). If the idea is too vague, ask only that one question.`;

function layerBrief(layerId: FirstPrinciplesLayerId): string {
  switch (layerId) {
    case "L0":
      return "Anchor a concrete painful event and who owns the pain.";
    case "L1":
      return "First-principles atoms: Who / Job-to-be-done / Constraints / Cost of inaction / Falsifier.";
    case "L2":
      return "Kill Test — which disproof is closest to reality?";
    case "L3":
      return "MVP obligation — minimal falsifiable slice + non-goals.";
    case "L4":
      return "Structure externalization — which diagram best exposes the claim?";
  }
}

function buildUserPayload(
  session: FirstPrinciplesSession,
  explorationMarkdown?: string,
): Record<string, unknown> {
  return {
    mode: "first_principles",
    writeCapability: false,
    currentLayerId: session.currentLayerId,
    layerGoal: layerBrief(session.currentLayerId),
    rawVision: session.rawVision,
    ...(session.origin ? { origin: { kind: "inbox_idea" as const } } : {}),
    problemStatement: session.problemStatement,
    painOwner: session.painOwner,
    atomicClaims: session.atomicClaims,
    killedAlternatives: session.killedAlternatives,
    mvpObligation: session.mvpObligation,
    nonGoals: session.nonGoals,
    acceptanceSignals: session.acceptanceSignals,
    turnCount: session.turnCount,
    answeredSummary: session.layers.flatMap((layer) =>
      layer.answers.map((answer) => ({
        layerId: layer.id,
        questionId: answer.questionId,
        kind: answer.kind,
        selectedOptionId: answer.selectedOptionId,
        text: answer.text,
      })),
    ),
    ...(explorationMarkdown?.trim()
      ? { explorationMarkdown: explorationMarkdown.slice(0, 6_000) }
      : {}),
  };
}

const FP_SCOPE_SYSTEM_PROMPT = `You are scoping a feature that DeepTalk has already judged worth doing.
Your job is What/Boundary — not implementation steps, diffs, or file edits.
Respond with JSON only:
{
  "kind": "scope_round" | "scope_done" | "conflict",
  "reflect": "≤2 sentences",
  "facts": [{ "text": "fact already settled by the repo or prior answers", "source": "optional path or prior decision" }],
  "questions": [{
    "question": "one decision",
    "decisionKey": "term"|"trigger"|"success"|"failure"|"boundary"|"scenario",
    "recommendedOptionId": "opt_a",
    "scenario": "optional concrete edge that could overturn the recommendation",
    "options": [{ "id": "opt_a", "label": "short", "description": "tradeoff" }]
  }],
  "conflict": { "summary": "...", "leftLabel": "...", "rightLabel": "...", "evidenceRefs": [] }
}
Rules:
- Ask only decisions whose prerequisites are already settled.
- Ask 2–3 questions in one round. Never ask the user for a fact you can read from the payload.
- Every question needs 2–5 options and a recommendedOptionId that matches one option id.
- Round 0 covers term, trigger, and success. Round 1 covers failure/escape, boundary, and one scenario challenge.
- If a prior recommendation would trap the user, raise that as the scenario question.
- If scope is already settled, use kind=scope_done.
- If codebase evidence contradicts a settled claim, use kind=conflict.`;

function parseJsonObject(output: string, reasoning?: string): unknown | null {
  for (const source of orderedModelOutputSources(output, reasoning)) {
    const cleaned = separateLeadingThinkBlock(source).output.trim();
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start < 0 || end <= start) continue;
    try {
      return JSON.parse(cleaned.slice(start, end + 1)) as unknown;
    } catch {
      /* try next source */
    }
  }
  return null;
}

function parseLlmTurn(output: string, reasoning?: string): FirstPrinciplesLlmTurn | null {
  for (const source of orderedModelOutputSources(output, reasoning)) {
    const cleaned = separateLeadingThinkBlock(source).output.trim();
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start < 0 || end <= start) continue;
    try {
      const decoded = JSON.parse(cleaned.slice(start, end + 1)) as unknown;
      const parsed = FirstPrinciplesLlmTurnSchema.safeParse(decoded);
      if (parsed.success) return parsed.data;
    } catch {
      /* try next source */
    }
  }
  return null;
}

export function questionFromLlmTurn(
  session: FirstPrinciplesSession,
  turn: FirstPrinciplesLlmTurn,
): FirstPrinciplesQuestion | null {
  if (turn.kind !== "question" || !turn.question?.trim() || !turn.options || turn.options.length < 2) {
    return null;
  }
  const draft = {
    id: `fp_llm_${session.currentLayerId}_${session.turnCount}_${globalThis.crypto.randomUUID().slice(0, 8)}`,
    layerId: session.currentLayerId,
    question: turn.question.trim(),
    reflect: turn.reflect,
    options: turn.options.slice(0, 5),
    blocking: true,
    allowSkip: true,
    metaOptions: ["unsure", "skip_layer", "wrong_question"] as const,
    ...(turn.graphHint ? { graphHint: turn.graphHint } : {}),
  };
  const parsed = FirstPrinciplesQuestionSchema.safeParse(draft);
  return parsed.success ? parsed.data : null;
}

export async function generateFirstPrinciplesLlmTurn(input: {
  session: FirstPrinciplesSession;
  profile: ModelProfile;
  thinkingDepth: ThinkingDepth;
  gateway: ModelGateway;
  explorationMarkdown?: string;
}): Promise<FirstPrinciplesLlmTurn | null> {
  try {
    const response = await input.gateway.complete(input.profile, {
      projectId: input.session.projectId,
      requestKind: "question_answer",
      modelPreference: input.profile.id,
      systemPrompt: FP_SYSTEM_PROMPT,
      input: buildUserPayload(input.session, input.explorationMarkdown),
      redactionPolicy: "secrets_and_paths",
      maxOutputTokens: 2048,
      thinkingDepth: input.thinkingDepth,
    });
    return parseLlmTurn(response.output, response.reasoning);
  } catch {
    return null;
  }
}

export function resolveQuestionWithFallback(
  session: FirstPrinciplesSession,
  turn: FirstPrinciplesLlmTurn | null,
): FirstPrinciplesQuestion {
  if (turn) {
    const fromLlm = questionFromLlmTurn(session, turn);
    if (fromLlm) return fromLlm;
  }
  return fallbackQuestionForLayer(session.currentLayerId, session);
}

export function questionsFromScopeTurn(
  session: FirstPrinciplesSession,
  turn: FirstPrinciplesScopeLlmTurn,
): FirstPrinciplesQuestion[] {
  if (turn.kind !== "scope_round" || !turn.questions?.length) return [];
  const round = session.scopeRoundIndex ?? 0;
  return turn.questions.slice(0, 4).flatMap((item, index) => {
    const recommended =
      item.recommendedOptionId &&
      item.options.some((option) => option.id === item.recommendedOptionId)
        ? item.recommendedOptionId
        : item.options[0]?.id;
    const draft = {
      id: `fp_scope_llm_${round}_${session.turnCount}_${index}`,
      layerId: "L4" as const,
      question: item.question.trim(),
      reflect: index === 0 ? turn.reflect : undefined,
      options: item.options.slice(0, 5),
      blocking: true,
      allowSkip: true,
      metaOptions: ["unsure", "wrong_question"] as const,
      ...(recommended ? { recommendedOptionId: recommended } : {}),
      ...(item.decisionKey ? { decisionKey: item.decisionKey } : {}),
      ...(item.scenario ? { scenario: item.scenario } : {}),
    };
    const parsed = FirstPrinciplesQuestionSchema.safeParse(draft);
    return parsed.success ? [parsed.data] : [];
  });
}

export async function generateFirstPrinciplesScopeTurn(input: {
  session: FirstPrinciplesSession;
  profile: ModelProfile;
  thinkingDepth: ThinkingDepth;
  gateway: ModelGateway;
  explorationMarkdown?: string;
}): Promise<FirstPrinciplesScopeLlmTurn | null> {
  try {
    const response = await input.gateway.complete(input.profile, {
      projectId: input.session.projectId,
      requestKind: "question_answer",
      modelPreference: input.profile.id,
      systemPrompt: FP_SCOPE_SYSTEM_PROMPT,
      input: {
        ...buildUserPayload(input.session, input.explorationMarkdown),
        mode: "deeptalk_scope",
        scopeRoundIndex: input.session.scopeRoundIndex ?? 0,
        knownFacts: input.session.knownFacts ?? [],
        priorScopeAnswers: (input.session.scopeRounds ?? []).flatMap((round) =>
          round.answers.map((answer) => ({
            questionId: answer.questionId,
            kind: answer.kind,
            selectedOptionId: answer.selectedOptionId,
            text: answer.text,
          })),
        ),
      },
      redactionPolicy: "secrets_and_paths",
      maxOutputTokens: 2048,
      thinkingDepth: input.thinkingDepth,
    });
    const decoded = parseJsonObject(response.output, response.reasoning);
    const parsed = FirstPrinciplesScopeLlmTurnSchema.safeParse(decoded);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export const FirstPrinciplesLlmTurnParseSchema = z.object({
  turn: FirstPrinciplesLlmTurnSchema.nullable(),
});
