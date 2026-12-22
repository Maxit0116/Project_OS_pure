import { z } from "zod";

/**
 * Specialist Agent — Domain Playbook contracts.
 * See docs/features/Specialist-Agent-Domain-Playbook-Dev-Plan.md.
 *
 * A playbook is structured industry knowledge (what a seasoned practitioner
 * already knows). It is referenced by workforce Instances via
 * `config.playbookIds`; it never replaces the Persona/instructions.
 */

export const LocalizedTextSchema = z
  .object({
    en: z.string().trim().min(1).max(600),
    zh: z.string().trim().min(1).max(600),
  })
  .strict();

export const PlaybookDecisionClassSchema = z.enum([
  "routine",
  "directional",
  "risky",
]);

export const PLAYBOOK_PHASES = [
  "discover",
  "foundation",
  "core",
  "growth",
  "launch",
] as const;
export const PlaybookPhaseSchema = z.enum(PLAYBOOK_PHASES);

export const PlaybookForkOptionSchema = z
  .object({
    id: z.string().trim().min(1).max(64),
    label: LocalizedTextSchema,
    description: LocalizedTextSchema.optional(),
    recommended: z.boolean().optional(),
  })
  .strict();

export const PlaybookForkSchema = z
  .object({
    question: LocalizedTextSchema,
    options: z.array(PlaybookForkOptionSchema).min(2).max(5),
  })
  .strict();

export const PlaybookTopicSchema = z
  .object({
    id: z
      .string()
      .trim()
      .regex(/^[a-z][a-z0-9_]{1,63}$/u, "topic id must be a lowercase slug"),
    phase: PlaybookPhaseSchema,
    priority: z.number().int().min(1).max(5),
    decisionClass: PlaybookDecisionClassSchema,
    title: LocalizedTextSchema,
    /** Boss-language reason this matters. */
    whyItMatters: LocalizedTextSchema,
    /** English practitioner guidance; goes into run context, not onto cards. */
    standardPractice: z.string().trim().min(1).max(1_200),
    commonPitfalls: z.array(LocalizedTextSchema).max(5).default([]),
    defaultChoice: LocalizedTextSchema.optional(),
    fork: PlaybookForkSchema.optional(),
    artifacts: z.array(z.string().trim().min(1).max(120)).max(8).default([]),
    dependsOn: z.array(z.string().trim().min(1).max(64)).max(8).default([]),
    keywords: z.array(z.string().trim().min(1).max(64)).max(32).default([]),
    evidenceHints: z.array(z.string().trim().min(1).max(64)).max(16).default([]),
  })
  .strict();

export const PlaybookSourceSchema = z.enum(["llm_draft", "curated"]);
export const PlaybookReviewStatusSchema = z.enum(["unreviewed", "reviewed"]);

export const DomainPlaybookSchema = z
  .object({
    version: z.literal("0.1.0"),
    id: z
      .string()
      .trim()
      .regex(/^[a-z][a-z0-9_-]{1,63}$/u, "playbook id must be a lowercase slug"),
    domain: z.string().trim().min(1).max(64),
    name: LocalizedTextSchema,
    description: LocalizedTextSchema,
    specialistName: LocalizedTextSchema,
    specialistRoleLabel: z.string().trim().min(1).max(80),
    specialistInstructions: z.string().trim().min(1).max(4_000),
    /** Words that mark a prompt as "starting/shaping this kind of project". */
    domainKeywords: z.array(z.string().trim().min(1).max(64)).min(1).max(48),
    source: PlaybookSourceSchema,
    reviewStatus: PlaybookReviewStatusSchema,
    topics: z.array(PlaybookTopicSchema).min(1).max(64),
  })
  .strict()
  .superRefine((playbook, ctx) => {
    const ids = new Set<string>();
    for (const [index, topic] of playbook.topics.entries()) {
      if (ids.has(topic.id)) {
        ctx.addIssue({
          code: "custom",
          path: ["topics", index, "id"],
          message: `duplicate topic id '${topic.id}'`,
        });
      }
      ids.add(topic.id);
      if (topic.decisionClass === "routine" && !topic.defaultChoice) {
        ctx.addIssue({
          code: "custom",
          path: ["topics", index, "defaultChoice"],
          message: `routine topic '${topic.id}' needs a defaultChoice`,
        });
      }
      if (topic.fork) {
        const recommended = topic.fork.options.filter((o) => o.recommended);
        if (recommended.length > 1) {
          ctx.addIssue({
            code: "custom",
            path: ["topics", index, "fork"],
            message: `topic '${topic.id}' has more than one recommended option`,
          });
        }
        const optionIds = new Set(topic.fork.options.map((o) => o.id));
        if (optionIds.size !== topic.fork.options.length) {
          ctx.addIssue({
            code: "custom",
            path: ["topics", index, "fork"],
            message: `topic '${topic.id}' has duplicate option ids`,
          });
        }
      }
      if (topic.decisionClass === "directional" && !topic.fork && !topic.defaultChoice) {
        ctx.addIssue({
          code: "custom",
          path: ["topics", index],
          message: `directional topic '${topic.id}' needs a fork or defaultChoice`,
        });
      }
    }
    for (const [index, topic] of playbook.topics.entries()) {
      for (const dep of topic.dependsOn) {
        if (!ids.has(dep) || dep === topic.id) {
          ctx.addIssue({
            code: "custom",
            path: ["topics", index, "dependsOn"],
            message: `topic '${topic.id}' depends on unknown/self topic '${dep}'`,
          });
        }
      }
    }
    // Cycle detection (DFS).
    const byId = new Map(playbook.topics.map((t) => [t.id, t]));
    const state = new Map<string, 1 | 2>();
    const visit = (id: string): boolean => {
      if (state.get(id) === 2) return false;
      if (state.get(id) === 1) return true;
      state.set(id, 1);
      for (const dep of byId.get(id)?.dependsOn ?? []) {
        if (byId.has(dep) && visit(dep)) return true;
      }
      state.set(id, 2);
      return false;
    };
    for (const topic of playbook.topics) {
      if (visit(topic.id)) {
        ctx.addIssue({
          code: "custom",
          path: ["topics"],
          message: "dependsOn contains a cycle",
        });
        break;
      }
    }
  });

/* ----------------------------- Persistent state ---------------------------- */

export const SpecialistAutonomySchema = z.enum([
  "suggest_only",
  "standard",
  "hands_off",
]);

export const DecisionKindSchema = z.enum([
  "adopted",
  "customized",
  "not_needed",
  "deferred",
]);

export const DecisionMakerSchema = z.enum(["user", "agent_default"]);

export const DecisionRecordSchema = z
  .object({
    topicId: z.string().min(1).max(64),
    kind: DecisionKindSchema,
    choice: z.string().trim().max(600).optional(),
    optionId: z.string().min(1).max(64).optional(),
    decidedBy: DecisionMakerSchema,
    /** For agent_default: has the user seen/acknowledged it? */
    acknowledged: z.boolean(),
    reversible: z.boolean(),
    note: z.string().trim().max(2_000).optional(),
    createdAt: z.string().min(1),
  })
  .strict();

export const SpecialistPlaybookStateSchema = z
  .object({
    decisions: z.record(z.string(), DecisionRecordSchema).default({}),
    ignoreCounts: z.record(z.string(), z.number().int().min(0)).default({}),
    /** The owner (or a practitioner they trust) signed this playbook off for this project. */
    review: z.object({ reviewedAt: z.string().min(1) }).strict().optional(),
  })
  .strict();

export const SpecialistStateFileSchema = z
  .object({
    version: z.literal("0.1.0"),
    settings: z.object({ autonomy: SpecialistAutonomySchema }).strict(),
    playbooks: z.record(z.string(), SpecialistPlaybookStateSchema).default({}),
  })
  .strict();

export const DEFAULT_SPECIALIST_AUTONOMY = "standard" as const;

/* ------------------------------ Derived views ------------------------------ */

export const TopicStatusSchema = z.enum([
  "decided",
  "defaulted",
  "covered",
  "deferred",
  "not_needed",
  "blocked",
  "snoozed",
  "gap",
]);

export const TopicCoverageSchema = z
  .object({
    topicId: z.string(),
    title: z.string(),
    phase: PlaybookPhaseSchema,
    decisionClass: PlaybookDecisionClassSchema,
    status: TopicStatusSchema,
    evidencePaths: z.array(z.string()).max(3).default([]),
    decision: DecisionRecordSchema.optional(),
  })
  .strict();

export const SpecialistProposalKindSchema = z.enum([
  "gap",
  "default_fill",
  "fork",
  "risk",
]);

export const SpecialistProposalOptionSchema = z
  .object({
    id: z.string(),
    label: z.string(),
    description: z.string().optional(),
    recommended: z.boolean().optional(),
  })
  .strict();

export const SpecialistProposalSchema = z
  .object({
    id: z.string(),
    playbookId: z.string(),
    topicId: z.string(),
    kind: SpecialistProposalKindSchema,
    decisionClass: PlaybookDecisionClassSchema,
    title: z.string(),
    /** Boss-language reason. */
    why: z.string(),
    question: z.string().optional(),
    /** Default text used by default_fill / gap. */
    recommendation: z.string().optional(),
    options: z.array(SpecialistProposalOptionSchema).max(5).optional(),
    pitfalls: z.array(z.string()).max(5).optional(),
    blocking: z.boolean(),
    reversible: z.boolean(),
  })
  .strict();

export const PlaybookSummarySchema = z
  .object({
    id: z.string(),
    domain: z.string(),
    name: z.string(),
    description: z.string(),
    specialistName: z.string(),
    specialistRoleLabel: z.string(),
    topicCount: z.number().int().nonnegative(),
    source: PlaybookSourceSchema,
    reviewStatus: PlaybookReviewStatusSchema,
    /** Set when `reviewStatus` is `reviewed` because the user marked it so. */
    reviewedAt: z.string().optional(),
  })
  .strict();

export const SpecialistCoverageCountsSchema = z
  .object({
    total: z.number().int().nonnegative(),
    resolved: z.number().int().nonnegative(),
    gap: z.number().int().nonnegative(),
    resolvedPercent: z.number().min(0).max(100),
  })
  .strict();

export const SpecialistStateSchema = z
  .object({
    playbook: PlaybookSummarySchema,
    autonomy: SpecialistAutonomySchema,
    topics: z.array(TopicCoverageSchema),
    counts: SpecialistCoverageCountsSchema,
    nextUp: z.array(SpecialistProposalSchema).max(3),
    agentDefaults: z.array(TopicCoverageSchema),
    /** Persona seed for "Create specialist" (localized). */
    specialistDraft: z
      .object({
        displayName: z.string(),
        roleLabel: z.string(),
        instructions: z.string(),
        playbookIds: z.array(z.string()),
      })
      .strict(),
  })
  .strict();

/* --------------------------------- API ------------------------------------ */

export const SpecialistLanguageSchema = z.enum(["en", "zh"]);

export const ListDomainPlaybooksRequestSchema = z
  .object({
    projectId: z.string().min(1),
    language: SpecialistLanguageSchema.optional(),
  })
  .strict();

export const ListDomainPlaybooksResultSchema = z
  .object({ playbooks: z.array(PlaybookSummarySchema) })
  .strict();

export const GetSpecialistStateRequestSchema = z
  .object({
    projectId: z.string().min(1),
    playbookId: z.string().min(1).max(64),
    language: SpecialistLanguageSchema.optional(),
  })
  .strict();

export const SpecialistResolutionSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("adopt"),
      optionId: z.string().min(1).max(64).optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("custom"),
      text: z.string().trim().min(1).max(600),
    })
    .strict(),
  z.object({ kind: z.literal("defer") }).strict(),
  z.object({ kind: z.literal("not_needed") }).strict(),
  z.object({ kind: z.literal("acknowledge") }).strict(),
  z.object({ kind: z.literal("reopen") }).strict(),
]);

export const ResolveSpecialistProposalRequestSchema = z
  .object({
    projectId: z.string().min(1),
    playbookId: z.string().min(1).max(64),
    topicId: z.string().min(1).max(64),
    resolution: SpecialistResolutionSchema,
    language: SpecialistLanguageSchema.optional(),
  })
  .strict();

export const UpdateSpecialistSettingsRequestSchema = z
  .object({
    projectId: z.string().min(1),
    autonomy: SpecialistAutonomySchema.optional(),
    /** Human review flow: mark (or un-mark) a bundled playbook as reviewed. */
    review: z
      .object({
        playbookId: z.string().min(1).max(64),
        reviewed: z.boolean(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine((value) => value.autonomy !== undefined || value.review !== undefined, {
    message: "provide autonomy and/or review",
  });

export const UpdateSpecialistSettingsResultSchema = z
  .object({ autonomy: SpecialistAutonomySchema })
  .strict();

export type LocalizedText = z.infer<typeof LocalizedTextSchema>;
export type PlaybookDecisionClass = z.infer<typeof PlaybookDecisionClassSchema>;
export type PlaybookPhase = z.infer<typeof PlaybookPhaseSchema>;
export type PlaybookFork = z.infer<typeof PlaybookForkSchema>;
export type PlaybookTopic = z.infer<typeof PlaybookTopicSchema>;
export type DomainPlaybook = z.infer<typeof DomainPlaybookSchema>;
export type SpecialistAutonomy = z.infer<typeof SpecialistAutonomySchema>;
export type DecisionKind = z.infer<typeof DecisionKindSchema>;
export type DecisionRecord = z.infer<typeof DecisionRecordSchema>;
export type SpecialistPlaybookState = z.infer<typeof SpecialistPlaybookStateSchema>;
export type SpecialistStateFile = z.infer<typeof SpecialistStateFileSchema>;
export type TopicStatus = z.infer<typeof TopicStatusSchema>;
export type TopicCoverage = z.infer<typeof TopicCoverageSchema>;
export type SpecialistProposalKind = z.infer<typeof SpecialistProposalKindSchema>;
export type SpecialistProposal = z.infer<typeof SpecialistProposalSchema>;
export type PlaybookSummary = z.infer<typeof PlaybookSummarySchema>;
export type SpecialistState = z.infer<typeof SpecialistStateSchema>;
export type SpecialistLanguage = z.infer<typeof SpecialistLanguageSchema>;
export type SpecialistResolution = z.infer<typeof SpecialistResolutionSchema>;
export type ListDomainPlaybooksRequest = z.infer<typeof ListDomainPlaybooksRequestSchema>;
export type ListDomainPlaybooksResult = z.infer<typeof ListDomainPlaybooksResultSchema>;
export type GetSpecialistStateRequest = z.infer<typeof GetSpecialistStateRequestSchema>;
export type ResolveSpecialistProposalRequest = z.infer<
  typeof ResolveSpecialistProposalRequestSchema
>;
export type UpdateSpecialistSettingsRequest = z.infer<
  typeof UpdateSpecialistSettingsRequestSchema
>;
export type UpdateSpecialistSettingsResult = z.infer<
  typeof UpdateSpecialistSettingsResultSchema
>;
