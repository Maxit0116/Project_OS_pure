import { z } from "zod";

import type { AgentContextBundle } from "../contracts/local-context.js";
import type {
  ClarifyingQuestion,
  CreatePlanRequest,
  ImplementationPlan,
  ImplementationPlanStep,
  ImplementationPlanTodo,
} from "../contracts/implementation-plan.js";

type ClarifyingAnswer = NonNullable<CreatePlanRequest["clarifyingAnswers"]>[number];
import type { AgentConversationScope } from "../contracts/agent-conversation.js";
import type { ModelProfile, ThinkingDepth } from "../contracts/settings.js";
import { ProjectOSError } from "../errors.js";
import { ModelGateway } from "./model-gateway/index.js";
import {
  orderedModelOutputSources,
  resolveImplementationPlanMaxOutputTokens,
  shouldRetryImplementationPlanForTruncation,
} from "./model-json-output.js";
import { separateLeadingThinkBlock } from "./model-gateway/providers.js";
import { PLAN_DIAGRAM_PROMPT, sanitizeDiagramProposals } from "./diagram-graph/agent-diagram-tool.js";

const PLAN_SYSTEM_PROMPT = `You create implementation plans for a graph-driven IDE.
Respond with JSON only using this shape:
{
  "objective": "string",
  "steps": [
    {
      "id": "step_1",
      "description": "string",
      "affectedFiles": ["string"],
      "acceptanceCriteria": ["string"]
    }
  ],
  "todos": [
    { "id": "todo_1", "content": "string", "status": "pending" }
  ],
  "ambiguities": ["string"],
  "clarifyingQuestions": [
    {
      "id": "q_1",
      "question": "string",
      "options": [
        { "id": "q_1_opt_a", "label": "string", "description": "optional tradeoff note" },
        { "id": "q_1_opt_b", "label": "string" }
      ]
    }
  ],
  "rationale": "string"
}
Remain read-only: never propose a diff, claim that a file was changed, or claim that a command ran.
If the request is clear enough, return an empty clarifyingQuestions array.
If important details are missing, include clarifyingQuestions with 2-4 concrete options per question.
Each option must be a specific, actionable decision tied to the user's request — not generic placeholders.
Option labels should be short; use description for tradeoffs.
When clarifyingAnswers are already provided, treat them as final decisions and return a ready plan with concrete steps and todos.
Only ask new clarifyingQuestions if a genuinely new blocker remains after those answers.
Users may also provide a custom answer in the UI, so options are suggestions rather than an exhaustive list.
List the ambiguity in ambiguities when asking clarifying questions.`;

const ModelPlanPayloadSchema = z.object({
  objective: z.string().trim().min(1),
  steps: z.array(
    z.object({
      id: z.string().trim().min(1),
      description: z.string().trim().min(1),
      affectedFiles: z.array(z.string()),
      acceptanceCriteria: z.array(z.string().trim().min(1)),
    }),
  ),
  todos: z.array(
    z.object({
      id: z.string().trim().min(1),
      content: z.string().trim().min(1),
      status: z.enum(["pending", "done"]).default("pending"),
    }),
  ),
  ambiguities: z.array(z.string()),
  clarifyingQuestions: z
    .array(
      z.object({
        id: z.string().trim().min(1),
        question: z.string().trim().min(1),
        options: z
          .array(
            z.object({
              id: z.string().trim().min(1),
              label: z.string().trim().min(1),
              description: z.string().trim().min(1).optional(),
            }),
          )
          .min(2)
          .max(5)
          .optional(),
        answer: z.string().trim().min(1).optional(),
        selectedOptionId: z.string().trim().min(1).optional(),
      }),
    )
    .optional(),
  rationale: z.string().trim().min(1),
  /** Lenient on purpose: sanitized separately so a bad proposal never fails the plan. */
  diagramProposals: z.unknown().optional(),
});

export interface PlanServiceInput {
  projectId: string;
  scope: AgentConversationScope;
  objective: string;
  localContext: AgentContextBundle;
  profile: ModelProfile;
  thinkingDepth: ThinkingDepth;
  clarifyingAnswers?: ClarifyingAnswer[] | undefined;
  existingQuestions?: ClarifyingQuestion[];
  existingPlanId?: string;
  existingCreatedAt?: string;
  supplementalMarkdown?: string;
  images?: Array<{ mimeType: "image/png" | "image/jpeg"; base64: string }>;
  /** When aborted (Stop during plan), gateway settles cancelled. */
  signal?: AbortSignal;
  /** Offer the agent the option to propose a diagram for a ready plan. */
  diagramTool?: boolean;
}

export class PlanService {
  constructor(private readonly gateway: ModelGateway) {}

  async createPlan(input: PlanServiceInput): Promise<ImplementationPlan> {
    if (input.signal?.aborted) {
      throw new ProjectOSError(
        "operation_cancelled",
        "Model request cancelled",
      );
    }

    const hasClarifyingAnswers = (input.clarifyingAnswers?.length ?? 0) > 0;
    const systemPrompt = [
      PLAN_SYSTEM_PROMPT,
      ...(input.diagramTool && !input.images?.length ? [PLAN_DIAGRAM_PROMPT] : []),
      ...(input.supplementalMarkdown?.trim()
        ? [
            "The user explicitly attached additional context. Treat it as authoritative supplemental material.",
            input.supplementalMarkdown,
          ]
        : []),
    ].join("\n");
    const requestInput = {
      mode: "plan" as const,
      writeCapability: false,
      objective: input.objective,
      clarifyingAnswers: input.clarifyingAnswers ?? [],
      existingQuestions: input.existingQuestions ?? [],
      localContext: input.localContext,
    };

    let firstFailure: "response_truncated" | undefined;
    let parsed: z.infer<typeof ModelPlanPayloadSchema> | undefined;
    let lastTruncationFailure = false;
    // Two attempts: initial budget, then one truncation-driven raise only.
    // Parse succeeds first — near-cap stop/missing-reason complete JSON is never discarded.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (input.signal?.aborted) {
        throw new ProjectOSError(
          "operation_cancelled",
          "Model request cancelled",
        );
      }
      const maxOutputTokens = resolveImplementationPlanMaxOutputTokens(
        attempt > 0,
        firstFailure,
        { hasClarifyingAnswers },
      );
      const response = await this.gateway.complete(
        input.profile,
        {
          projectId: input.projectId,
          requestKind: "implementation_plan",
          modelPreference: input.profile.id,
          systemPrompt,
          input: requestInput,
          redactionPolicy: "secrets_and_paths",
          maxOutputTokens,
          thinkingDepth: input.thinkingDepth,
          ...(input.images?.length ? { images: input.images } : {}),
        },
        input.signal ? { signal: input.signal } : undefined,
      );

      try {
        parsed = parsePlanJson(response.output, response.reasoning);
        lastTruncationFailure = false;
        break;
      } catch (error) {
        const truncSignal = shouldRetryImplementationPlanForTruncation(
          response,
          maxOutputTokens,
        );
        const cutJson = isPlanParseFailureLikelyTruncation(error);
        // Budget retry only for likely cut JSON + trunc signal — never for complete schema-invalid.
        const mayRetry = attempt === 0 && truncSignal && cutJson;
        if (mayRetry) {
          firstFailure = "response_truncated";
          lastTruncationFailure = true;
          // Abort after the failed attempt must not open a second HTTP call.
          if (input.signal?.aborted) {
            throw new ProjectOSError(
              "operation_cancelled",
              "Model request cancelled",
            );
          }
          continue;
        }
        // Two-round truncation exhaustion: readable truncation error (not the inner parse wording).
        if (attempt > 0 && lastTruncationFailure && cutJson) {
          throw new ProjectOSError(
            "plan_generation_failed",
            "The model truncated the implementation plan JSON before it was complete",
            { details: { planParseFailure: "malformed_json", exhaustedTruncationRetries: true } },
          );
        }
        // Schema / non-truncation failures keep their original message.
        throw error;
      }
    }

    if (!parsed) {
      // Safety net if the loop exits without parse or throw (should be unreachable).
      throw new ProjectOSError(
        "plan_generation_failed",
        lastTruncationFailure
          ? "The model truncated the implementation plan JSON before it was complete"
          : "The model returned malformed implementation plan JSON",
        {
          details: {
            planParseFailure: "malformed_json",
            ...(lastTruncationFailure ? { exhaustedTruncationRetries: true } : {}),
          },
        },
      );
    }

    const now = new Date().toISOString();
    const mergedQuestions = mergeClarifyingQuestions(
      normalizeClarifyingQuestions(parsed.clarifyingQuestions ?? []),
      input.clarifyingAnswers ?? [],
      input.existingQuestions ?? [],
    );
    const unanswered = mergedQuestions.filter((question) => !question.answer?.trim());
    const status = unanswered.length > 0 ? "needs_clarification" : "ready";
    const diagramProposals =
      input.diagramTool && status === "ready"
        ? sanitizeDiagramProposals(parsed.diagramProposals)
        : [];

    return {
      version: "0.1.0",
      id: input.existingPlanId ?? `plan_${globalThis.crypto.randomUUID()}`,
      projectId: input.projectId,
      scope: input.scope,
      objective: parsed.objective,
      steps: parsed.steps as ImplementationPlanStep[],
      todos: parsed.todos as ImplementationPlanTodo[],
      ambiguities: parsed.ambiguities,
      ...(mergedQuestions.length > 0 ? { clarifyingQuestions: mergedQuestions } : {}),
      rationale: parsed.rationale,
      ...(diagramProposals.length > 0 ? { diagramProposals } : {}),
      status,
      createdAt: input.existingCreatedAt ?? now,
      updatedAt: now,
    };
  }
}

export function mergeClarifyingQuestions(
  questions: ClarifyingQuestion[],
  answers: ClarifyingAnswer[],
  existing: ClarifyingQuestion[],
): ClarifyingQuestion[] {
  const answerById = new Map(answers.map((item) => [item.questionId, item]));
  const merged = new Map<string, ClarifyingQuestion>();
  for (const question of [...existing, ...questions]) {
    const prior = merged.get(question.id);
    const submitted = answerById.get(question.id);
    merged.set(question.id, {
      ...prior,
      ...question,
      options: question.options ?? prior?.options,
      answer: submitted?.answer ?? question.answer ?? prior?.answer,
      ...(submitted?.selectedOptionId
        ? { selectedOptionId: submitted.selectedOptionId }
        : question.selectedOptionId
          ? { selectedOptionId: question.selectedOptionId }
          : prior?.selectedOptionId
            ? { selectedOptionId: prior.selectedOptionId }
            : {}),
    });
  }
  return [...merged.values()].map((question) => normalizeClarifyingQuestion(question));
}

export const PLAN_CUSTOM_OPTION_ID = "__custom__";

export function normalizeClarifyingQuestions(
  questions: ClarifyingQuestion[],
): ClarifyingQuestion[] {
  return questions.map((question) => normalizeClarifyingQuestion(question));
}

function normalizeClarifyingQuestion(question: ClarifyingQuestion): ClarifyingQuestion {
  if (question.options && question.options.length >= 2) {
    return question;
  }
  return {
    ...question,
    options: [
      {
        id: `${question.id}_recommended`,
        label: "Use the recommended approach for this codebase",
        description: "Follow existing patterns in the selected scope.",
      },
      {
        id: `${question.id}_minimal`,
        label: "Keep the change as small as possible",
        description: "Prefer the smallest viable implementation.",
      },
      {
        id: `${question.id}_comprehensive`,
        label: "Use a more comprehensive solution",
        description: "Allow broader changes if they improve maintainability.",
      },
    ],
  };
}

export function sanitizePlanPayload(decoded: unknown): unknown {
  if (typeof decoded !== "object" || decoded === null) {
    return decoded;
  }
  const record = decoded as Record<string, unknown>;
  if (!Array.isArray(record.clarifyingQuestions)) {
    return decoded;
  }
  return {
    ...record,
    clarifyingQuestions: record.clarifyingQuestions.map((item, index) => {
      if (typeof item !== "object" || item === null) {
        return item;
      }
      const question = item as Record<string, unknown>;
      const rawOptions = Array.isArray(question.options) ? question.options : [];
      const options = rawOptions
        .map((option, optionIndex) => {
          if (typeof option !== "object" || option === null) return null;
          const entry = option as Record<string, unknown>;
          const label = typeof entry.label === "string" ? entry.label.trim() : "";
          if (!label) return null;
          const id =
            typeof entry.id === "string" && entry.id.trim()
              ? entry.id.trim()
              : `${typeof question.id === "string" ? question.id : `q_${index + 1}`}_opt_${optionIndex + 1}`;
          const description =
            typeof entry.description === "string" && entry.description.trim()
              ? entry.description.trim()
              : undefined;
          return description ? { id, label, description } : { id, label };
        })
        .filter((option): option is { id: string; label: string; description?: string } => option !== null)
        .slice(0, 5);
      return {
        ...question,
        id:
          typeof question.id === "string" && question.id.trim()
            ? question.id.trim()
            : `q_${index + 1}`,
        question:
          typeof question.question === "string" && question.question.trim()
            ? question.question.trim()
            : "Clarification needed",
        ...(options.length >= 2 ? { options } : {}),
      };
    }),
  };
}

export type PlanParseFailureKind = "malformed_json" | "invalid_schema";

/** True only for cut/undecodable JSON — not for complete objects that fail the plan schema. */
export function isPlanParseFailureLikelyTruncation(error: unknown): boolean {
  return (
    error instanceof ProjectOSError
    && error.code === "plan_generation_failed"
    && error.details?.planParseFailure === "malformed_json"
  );
}

/** Exported for fixture regression: truncated/malformed plan bodies must fail closed. */
export function parsePlanJson(
  output: string,
  reasoning?: string,
): z.infer<typeof ModelPlanPayloadSchema> {
  let sawDecodedJson = false;
  for (const source of orderedModelOutputSources(output, reasoning)) {
    for (const candidate of extractPlanJsonCandidates(source)) {
      let decoded: unknown;
      try {
        decoded = JSON.parse(candidate);
      } catch {
        continue;
      }
      sawDecodedJson = true;
      const sanitized = sanitizePlanPayload(decoded);
      const parsed = ModelPlanPayloadSchema.safeParse(sanitized);
      if (parsed.success) {
        return parsed.data;
      }
    }
  }

  const planParseFailure: PlanParseFailureKind = sawDecodedJson
    ? "invalid_schema"
    : "malformed_json";
  throw new ProjectOSError(
    "plan_generation_failed",
    planParseFailure === "invalid_schema"
      ? "The model returned an invalid implementation plan"
      : "The model returned malformed implementation plan JSON",
    { details: { planParseFailure } },
  );
}

function extractPlanJsonCandidates(output: string): string[] {
  const content = separateLeadingThinkBlock(output).output;
  const sources = [
    ...Array.from(content.matchAll(/```(?:json)?\s*([\s\S]*?)```/giu)).map(
      (match) => match[1] ?? "",
    ),
    content,
  ];
  const candidates: string[] = [];
  const seen = new Set<string>();
  for (const source of sources) {
    const fencedOrWhole = source.trim();
    if (!fencedOrWhole) continue;
    const start = fencedOrWhole.indexOf("{");
    const end = fencedOrWhole.lastIndexOf("}");
    const slice =
      start >= 0 && end > start
        ? fencedOrWhole.slice(start, end + 1)
        : fencedOrWhole;
    if (slice && !seen.has(slice)) {
      seen.add(slice);
      candidates.push(slice);
    }
  }
  return candidates;
}

export function buildPromptFromPlan(plan: ImplementationPlan): string {
  const stepLines = plan.steps
    .map(
      (step, index) =>
        `${index + 1}. ${step.description}\n   Files: ${step.affectedFiles.join(", ") || "n/a"}\n   Acceptance: ${step.acceptanceCriteria.join("; ")}`,
    )
    .join("\n");
  const todoLines = plan.todos.map((todo) => `- [${todo.status}] ${todo.content}`).join("\n");
  return [
    `Objective: ${plan.objective}`,
    "",
    "Implementation steps:",
    stepLines,
    "",
    "Todos:",
    todoLines,
    "",
    `Rationale: ${plan.rationale}`,
  ].join("\n");
}
