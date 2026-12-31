/**
 * Next-Gen Bot — Core Domain Contracts (M1 Track 1).
 *
 * See docs/features/Next-Gen-Bot-Evolution-Spec.md.
 *
 * These Zod schemas are the shared vocabulary for parallel tracks
 * (ExperienceStore / ProactiveAdvisoryEngine / VerifiedTrackRecord).
 * They deliberately avoid coding-only hardcoding: non-coding reference
 * archetypes must validate without DiffVerifier requirements.
 *
 * Never hardcode or log real API keys / secrets in this module.
 */
import { z } from "zod";

// ---------------------------------------------------------------------------
// Shared primitives
// ---------------------------------------------------------------------------

export const IsoTimestampSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .refine((value) => !Number.isNaN(Date.parse(value)), {
    message: "must be an ISO-8601 timestamp",
  });

export const LocalizedTextSchema = z
  .object({
    en: z.string().trim().min(1).max(600),
    zh: z.string().trim().min(1).max(600),
  })
  .strict();

export const SemverLikeSchema = z
  .string()
  .trim()
  .regex(
    /^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?$/u,
    "version must be semver-like (e.g. 1.0.0)",
  );

export const SlugIdSchema = z
  .string()
  .trim()
  .regex(/^[a-z][a-z0-9_-]{1,79}$/u, "id must be a lowercase slug");

// ---------------------------------------------------------------------------
// Domain kinds, archetypes, objective verifiers
// ---------------------------------------------------------------------------

/** Launch vertical + future-compatible domain kinds. */
export const DOMAIN_KINDS = [
  "software_engineering",
  "game_design",
  "ecommerce_operations",
  "product_growth",
  "general_domain",
] as const;
export const DomainKindSchema = z.enum(DOMAIN_KINDS);
export type DomainKind = z.infer<typeof DomainKindSchema>;

/**
 * Objective verifier kinds. Coding launch uses hard verifiers;
 * non-coding archetypes use soft/metric/human gates so abstractions
 * never assume DiffVerifier is the only success condition.
 */
export const OBJECTIVE_VERIFIER_KINDS = [
  // Hard coding verifiers (launch vertical)
  "compile",
  "unit_test",
  "diff_verifier",
  // Shared / soft objective signals
  "ci_passed",
  "user_accepted",
  "zero_rollback",
  // Non-coding / soft verifiers (reference archetypes)
  "checklist_coverage",
  "human_review",
  "metric_gate",
  "playtest_metric",
  "experiment_result",
] as const;
export const ObjectiveVerifierKindSchema = z.enum(OBJECTIVE_VERIFIER_KINDS);
export type ObjectiveVerifierKind = z.infer<typeof ObjectiveVerifierKindSchema>;

export const CODING_HARD_VERIFIERS: ReadonlyArray<ObjectiveVerifierKind> = [
  "compile",
  "unit_test",
  "diff_verifier",
];

/**
 * Reference-only non-coding archetypes (NG-D1 / NG-D7).
 * Used as design-compatibility checks — not heavy runtime verticals in M1.
 */
export const REFERENCE_ARCHETYPE_IDS = [
  "game_designer",
  "ecommerce_operations",
  "product_growth",
] as const;
export const ReferenceArchetypeIdSchema = z.enum(REFERENCE_ARCHETYPE_IDS);
export type ReferenceArchetypeId = z.infer<typeof ReferenceArchetypeIdSchema>;

export const REFERENCE_ARCHETYPES: ReadonlyArray<{
  id: ReferenceArchetypeId;
  domainKind: DomainKind;
  name: { en: string; zh: string };
  /** Soft verifiers — deliberately NOT DiffVerifier-only. */
  suggestedVerifierKinds: ReadonlyArray<ObjectiveVerifierKind>;
}> = [
  {
    id: "game_designer",
    domainKind: "game_design",
    name: { en: "Game Designer", zh: "游戏策划" },
    suggestedVerifierKinds: [
      "checklist_coverage",
      "human_review",
      "playtest_metric",
    ],
  },
  {
    id: "ecommerce_operations",
    domainKind: "ecommerce_operations",
    name: { en: "E-Commerce Operations", zh: "电商运营" },
    suggestedVerifierKinds: [
      "checklist_coverage",
      "metric_gate",
      "human_review",
    ],
  },
  {
    id: "product_growth",
    domainKind: "product_growth",
    name: { en: "Product Growth", zh: "产品增长" },
    suggestedVerifierKinds: [
      "metric_gate",
      "experiment_result",
      "human_review",
    ],
  },
];
// ---------------------------------------------------------------------------
// PrivacyContributionPolicy
// ---------------------------------------------------------------------------

export const PrivacyContributionPolicySchema = z
  .object({
    /** 100% local private by default (NG-D4). */
    allowCrossUserExport: z.boolean().default(false),
    /**
     * Exporting abstract experience for curated Blueprint / marketplace
     * contribution requires an explicit user opt-in confirmation.
     */
    requireExplicitOptIn: z.boolean().default(true),
    /** Must run redactForExperience before audit / export. */
    requireAutomatedRedaction: z.boolean().default(true),
    /** Must pass auditExperiencePrivacy before any cross-user contribution. */
    requirePrivacyAuditGate: z.boolean().default(true),
    notes: z.string().trim().max(1_000).optional(),
  })
  .strict();

export type PrivacyContributionPolicy = z.infer<
  typeof PrivacyContributionPolicySchema
>;

export const DEFAULT_PRIVACY_CONTRIBUTION_POLICY: PrivacyContributionPolicy =
  PrivacyContributionPolicySchema.parse({});

// ---------------------------------------------------------------------------
// OverlayResolutionPolicy
// ---------------------------------------------------------------------------

export const ExperienceOverlayLayerSchema = z.enum([
  "blueprint",
  "team",
  "private",
]);
export type ExperienceOverlayLayer = z.infer<typeof ExperienceOverlayLayerSchema>;

/**
 * Non-destructive overlay upgrade policy (NG-D2a).
 * Upgrading blueprintLayer MUST preserve team/private units & suppressions.
 */
export const OverlayResolutionPolicySchema = z
  .object({
    /** High → low precedence when resolving a unit id. */
    precedence: z
      .array(ExperienceOverlayLayerSchema)
      .min(1)
      .max(3)
      .default(["private", "team", "blueprint"]),
    /** Blueprint upgrades never wipe private/team state. */
    preservePrivateOnBlueprintUpgrade: z.boolean().default(true),
    preserveTeamOnBlueprintUpgrade: z.boolean().default(true),
    preserveSuppressionsOnBlueprintUpgrade: z.boolean().default(true),
    /**
     * When true, private suppressions hide matching blueprint/team unit ids.
     */
    honorPrivateSuppressions: z.boolean().default(true),
  })
  .strict();

export type OverlayResolutionPolicy = z.infer<
  typeof OverlayResolutionPolicySchema
>;

export const DEFAULT_OVERLAY_RESOLUTION_POLICY: OverlayResolutionPolicy =
  OverlayResolutionPolicySchema.parse({});

// ---------------------------------------------------------------------------
// ProjectRigorProfile
// ---------------------------------------------------------------------------

export const PROJECT_RIGOR_LEVELS = ["prototype", "mvp", "production"] as const;
export const ProjectRigorLevelSchema = z.enum(PROJECT_RIGOR_LEVELS);
export type ProjectRigorLevel = z.infer<typeof ProjectRigorLevelSchema>;

export const ProjectRigorProfileSchema = z
  .object({
    level: ProjectRigorLevelSchema.default("mvp"),
    /** Free-form stage label used by dismissal suppression (e.g. mvp, production). */
    projectStage: z.string().trim().min(1).max(64).default("mvp"),
    /** Optional human-readable milestone name. */
    milestoneLabel: LocalizedTextSchema.optional(),
    updatedAt: IsoTimestampSchema.optional(),
  })
  .strict();

export type ProjectRigorProfile = z.infer<typeof ProjectRigorProfileSchema>;

export const DEFAULT_PROJECT_RIGOR_PROFILE: ProjectRigorProfile =
  ProjectRigorProfileSchema.parse({});

// ---------------------------------------------------------------------------
// Advisory inflection / evidence / decision
// ---------------------------------------------------------------------------

export const ADVISORY_INFLECTION_POINTS = [
  "project_kickoff",
  "stage_transition",
  "high_risk_structural_diff",
  "post_rollback_stuck",
  "milestone_audit",
] as const;
export const AdvisoryInflectionPointSchema = z.enum(ADVISORY_INFLECTION_POINTS);
export type AdvisoryInflectionPoint = z.infer<
  typeof AdvisoryInflectionPointSchema
>;

export const ADVISORY_SEVERITIES = [
  "irreversible_high_risk",
  "recommended",
  "nice_to_have",
] as const;
export const AdvisorySeveritySchema = z.enum(ADVISORY_SEVERITIES);
export type AdvisorySeverity = z.infer<typeof AdvisorySeveritySchema>;

export const ADVISORY_PRESENTATION_CHANNELS = [
  "interrupt_card",
  "drawer_badge",
  "silent_coverage_log",
] as const;
export const AdvisoryPresentationChannelSchema = z.enum(
  ADVISORY_PRESENTATION_CHANNELS,
);
export type AdvisoryPresentationChannel = z.infer<
  typeof AdvisoryPresentationChannelSchema
>;

export const AdvisoryGroundingSourceSchema = z.enum([
  "domain_playbook",
  "experience_unit",
]);

export const AdvisoryGroundingSchema = z
  .object({
    source: AdvisoryGroundingSourceSchema,
    refId: z.string().trim().min(1).max(160),
    verifiedRunCount: z.number().int().min(0).optional(),
    summary: z.string().trim().min(1).max(600),
  })
  .strict();

export const AdvisoryOptionIdSchema = z.enum([
  "adopt_now",
  "defer_to_milestone",
  "dismiss_with_reason",
  "custom",
]);

export const AdvisoryConcreteOptionSchema = z
  .object({
    id: AdvisoryOptionIdSchema,
    label: LocalizedTextSchema,
    effort: z.enum(["trivial", "small", "medium", "large"]).default("small"),
    description: LocalizedTextSchema.optional(),
  })
  .strict();

/**
 * Mandatory 4-part Evidence Card (NG-D6).
 * Rejects empty / vague observedInProject via min length.
 */
export const AdvisoryEvidenceCardSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    ruleId: z.string().trim().min(1).max(120),
    inflectionPoint: AdvisoryInflectionPointSchema,
    severity: AdvisorySeveritySchema,
    presentation: AdvisoryPresentationChannelSchema,
    minRigor: ProjectRigorLevelSchema.default("prototype"),
    confidence: z.number().min(0).max(1).default(0.5),
    title: LocalizedTextSchema,
    /** (1) Concrete project observation — never empty generic advice. */
    observedInProject: z.string().trim().min(12).max(1_200),
    /** (2) Explicit provenance. */
    groundedIn: AdvisoryGroundingSchema,
    /** (3) When / how inaction hurts later. */
    costOfInaction: z.string().trim().min(12).max(1_200),
    /** (4) 2–3 actionable choices. */
    concreteOptions: z.array(AdvisoryConcreteOptionSchema).min(2).max(3),
    createdAt: IsoTimestampSchema,
  })
  .strict();

export type AdvisoryEvidenceCard = z.infer<typeof AdvisoryEvidenceCardSchema>;

export const ADVISORY_DECISION_KINDS = [
  "accepted",
  "deferred",
  "dismissed",
] as const;
export const AdvisoryDecisionKindSchema = z.enum(ADVISORY_DECISION_KINDS);

/**
 * Dismissal → Decision Ledger suppression record.
 * Same projectStage dismiss permanently suppresses until stage advances.
 */
export const AdvisoryDecisionSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    ruleId: z.string().trim().min(1).max(120),
    cardId: z.string().trim().min(1).max(120).optional(),
    decision: AdvisoryDecisionKindSchema,
    projectStage: z.string().trim().min(1).max(64),
    reason: z.string().trim().max(600).optional(),
    decidedBy: z.literal("human_developer").default("human_developer"),
    decidedAt: IsoTimestampSchema,
  })
  .strict();

export type AdvisoryDecision = z.infer<typeof AdvisoryDecisionSchema>;

// ---------------------------------------------------------------------------
// MarketplaceListingMetadata (reserved monetization / licensing)
// ---------------------------------------------------------------------------

export const MarketplaceTrustTierSchema = z.enum(["curated", "community"]);

export const MarketplacePricingModelSchema = z.enum([
  "free",
  "one_time",
  "subscription",
  "usage",
  "unspecified",
]);

export const MarketplaceLicenseModelSchema = z.enum([
  "free_community",
  "official_curated",
  "creator_proprietary",
  "experience_pack_private",
  "unspecified",
]);

/**
 * Reserved creator monetization & private experience-pack licensing fields.
 * Launch = free community + official curation; pricing is schema-only (NG-D5).
 */
export const MarketplaceListingMetadataSchema = z
  .object({
    listingId: SlugIdSchema,
    trustTier: MarketplaceTrustTierSchema.default("community"),
    displayName: LocalizedTextSchema,
    tagline: LocalizedTextSchema.optional(),
    /** Reserved: creator pricing model (not enforced in M1). */
    pricingModel: MarketplacePricingModelSchema.default("free"),
    /** Reserved: integer cents; ignored when pricingModel is free. */
    priceCents: z.number().int().min(0).max(100_000_000).optional(),
    currency: z
      .string()
      .trim()
      .regex(/^[A-Z]{3}$/u, "currency must be ISO-4217")
      .optional(),
    /** Reserved: creator revenue share in basis points (0–10000). */
    revenueShareBps: z.number().int().min(0).max(10_000).optional(),
    licenseModel: MarketplaceLicenseModelSchema.default("free_community"),
    /**
     * Reserved: whether private experience packs can be licensed separately
     * from the specialist persona package.
     */
    experiencePackLicensing: z
      .object({
        enabled: z.boolean().default(false),
        licenseModel: MarketplaceLicenseModelSchema.optional(),
        priceCents: z.number().int().min(0).max(100_000_000).optional(),
        currency: z
          .string()
          .trim()
          .regex(/^[A-Z]{3}$/u)
          .optional(),
        notes: z.string().trim().max(600).optional(),
      })
      .strict()
      .optional(),
    homepage: z.string().url().max(2_048).optional(),
  })
  .strict();

export type MarketplaceListingMetadata = z.infer<
  typeof MarketplaceListingMetadataSchema
>;

// ---------------------------------------------------------------------------
// DeliveryReceipt + AgentTrackRecord (Phase 1 verifiable resume)
// ---------------------------------------------------------------------------

export const DeliveryObjectiveSignalsSchema = z
  .object({
    ciPassed: z.boolean().optional(),
    testsPassed: z.boolean().optional(),
    verifierPassed: z.boolean().optional(),
    userAccepted: z.boolean().optional(),
    zeroRollback: z.boolean().optional(),
  })
  .strict()
  .refine(
    (signals) => Object.values(signals).some((value) => value !== undefined),
    { message: "at least one objective signal is required" },
  );

export const DeliveryReceiptSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    agentId: z.string().trim().min(1).max(120),
    projectFingerprint: z.string().trim().min(1).max(128),
    userFingerprint: z.string().trim().min(1).max(128),
    /** True when run is local sandbox / self-test (anti-gaming separation). */
    sandboxSelfTest: z.boolean().default(false),
    domainTags: z.array(z.string().trim().min(1).max(64)).max(24).default([]),
    stackTags: z.array(z.string().trim().min(1).max(64)).max(24).default([]),
    problemCategory: z.string().trim().min(1).max(120),
    approachSummary: z.string().trim().min(1).max(600),
    objectiveSignals: DeliveryObjectiveSignalsSchema,
    verifierKinds: z.array(ObjectiveVerifierKindSchema).max(12).default([]),
    tokensUsed: z.number().int().min(0).optional(),
    deliveredAt: IsoTimestampSchema,
    /**
     * Integrity signature over a canonical objective payload
     * (HMAC-SHA256 hex / SHA-256 hex). Key material never lives in this schema.
     */
    signature: z
      .string()
      .trim()
      .regex(/^[a-f0-9]{64}$/iu, "signature must be 64 hex chars"),
    signatureAlg: z.enum(["hmac-sha256", "sha256"]).default("hmac-sha256"),
  })
  .strict();

export type DeliveryReceipt = z.infer<typeof DeliveryReceiptSchema>;

export const OfficialBenchmarkBadgeSchema = z
  .object({
    suiteId: z.string().trim().min(1).max(120),
    badgeId: z.string().trim().min(1).max(120),
    label: LocalizedTextSchema,
    scoredAt: IsoTimestampSchema.optional(),
    score: z.number().min(0).max(1).optional(),
  })
  .strict();

export const RedactedCaseCardSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    problemCategory: z.string().trim().min(1).max(120),
    domainTags: z.array(z.string().trim().min(1).max(64)).max(24).default([]),
    stackTags: z.array(z.string().trim().min(1).max(64)).max(24).default([]),
    approachSummary: z.string().trim().min(1).max(600),
    objectiveVerdict: z.enum(["pass", "fail", "mixed"]),
    /** Must never contain absolute local paths or source dumps. */
    privacyAudited: z.literal(true),
  })
  .strict();

export const AgentTrackRecordSchema = z
  .object({
    agentId: z.string().trim().min(1).max(120),
    phase: z.enum(["phase1_lightweight", "phase2_official_badges"]).default(
      "phase1_lightweight",
    ),
    verifiedDeliveries: z.number().int().min(0).default(0),
    weightedDeliveries: z.number().min(0).default(0),
    independentUserCount: z.number().int().min(0).default(0),
    independentProjectCount: z.number().int().min(0).default(0),
    sandboxSelfTestCount: z.number().int().min(0).default(0),
    rejectedReceipts: z.number().int().min(0).default(0),
    objectivePassAt1Rate: z.number().min(0).max(1).optional(),
    userAcceptRate: z.number().min(0).max(1).optional(),
    cleanZeroRollbackRate: z.number().min(0).max(1).optional(),
    avgTokensPerDelivery: z.number().min(0).optional(),
    domainBreakdown: z
      .record(z.string().min(1).max(64), z.number().int().min(0))
      .default({}),
    caseCards: z.array(RedactedCaseCardSchema).max(64).default([]),
    /** Phase 2 reserved slots. */
    officialBenchmarkBadges: z
      .array(OfficialBenchmarkBadgeSchema)
      .max(64)
      .default([]),
    listingMetadata: MarketplaceListingMetadataSchema.optional(),
    updatedAt: IsoTimestampSchema,
  })
  .strict();

export type AgentTrackRecord = z.infer<typeof AgentTrackRecordSchema>;

// ---------------------------------------------------------------------------
// SpecialistBlueprint / SpecialistInstance / EngagementRun
// ---------------------------------------------------------------------------

export const SpecialistEvolutionChannelSchema = z.enum([
  "official_curated",
  "personal_nurtured",
  "community_shared",
]);

export const SpecialistBlueprintSchema = z
  .object({
    id: SlugIdSchema,
    version: SemverLikeSchema,
    domainKind: DomainKindSchema,
    /** Optional reference archetype tag for non-coding compatibility checks. */
    referenceArchetypeId: ReferenceArchetypeIdSchema.optional(),
    name: LocalizedTextSchema,
    description: LocalizedTextSchema,
    evolutionChannel: SpecialistEvolutionChannelSchema.default(
      "official_curated",
    ),
    playbookIds: z.array(z.string().trim().min(1).max(64)).max(8).default([]),
    /** Recommended objective verifiers for this blueprint (not coding-only). */
    objectiveVerifierKinds: z
      .array(ObjectiveVerifierKindSchema)
      .min(1)
      .max(12),
    /** Versioned curated experience pack ids living in blueprintLayer. */
    curatedExperiencePackIds: z
      .array(z.string().trim().min(1).max(120))
      .max(32)
      .default([]),
    overlayPolicy: OverlayResolutionPolicySchema.default(
      DEFAULT_OVERLAY_RESOLUTION_POLICY,
    ),
    privacyPolicy: PrivacyContributionPolicySchema.default(
      DEFAULT_PRIVACY_CONTRIBUTION_POLICY,
    ),
    marketplace: MarketplaceListingMetadataSchema.optional(),
    createdAt: IsoTimestampSchema,
    updatedAt: IsoTimestampSchema,
  })
  .strict();

export type SpecialistBlueprint = z.infer<typeof SpecialistBlueprintSchema>;

export const SpecialistInstanceSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    /** Null when grown purely personally without a Blueprint parent. */
    blueprintId: SlugIdSchema.nullable().default(null),
    blueprintVersionPinned: SemverLikeSchema.optional(),
    /** Workforce AgentDefinition id when bound into Pure runtime. */
    workforceDefinitionId: z.string().trim().min(1).max(120).optional(),
    domainKind: DomainKindSchema,
    referenceArchetypeId: ReferenceArchetypeIdSchema.optional(),
    displayName: LocalizedTextSchema,
    evolutionChannel: SpecialistEvolutionChannelSchema.default(
      "personal_nurtured",
    ),
    playbookIds: z.array(z.string().trim().min(1).max(64)).max(8).default([]),
    objectiveVerifierKinds: z
      .array(ObjectiveVerifierKindSchema)
      .min(1)
      .max(12),
    rigorDefault: ProjectRigorProfileSchema.default(
      DEFAULT_PROJECT_RIGOR_PROFILE,
    ),
    overlayPolicy: OverlayResolutionPolicySchema.default(
      DEFAULT_OVERLAY_RESOLUTION_POLICY,
    ),
    privacyPolicy: PrivacyContributionPolicySchema.default(
      DEFAULT_PRIVACY_CONTRIBUTION_POLICY,
    ),
    /** Handle to aggregated verifiable resume (Phase 1). */
    trackRecordAgentId: z.string().trim().min(1).max(120).optional(),
    marketplace: MarketplaceListingMetadataSchema.optional(),
    createdAt: IsoTimestampSchema,
    updatedAt: IsoTimestampSchema,
  })
  .strict();

export type SpecialistInstance = z.infer<typeof SpecialistInstanceSchema>;

export const EngagementRunStatusSchema = z.enum([
  "planned",
  "running",
  "awaiting_human",
  "succeeded",
  "failed",
  "cancelled",
]);

export const EngagementRunSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    instanceId: z.string().trim().min(1).max(120),
    projectId: z.string().trim().min(1).max(120),
    status: EngagementRunStatusSchema.default("planned"),
    rigor: ProjectRigorProfileSchema.default(DEFAULT_PROJECT_RIGOR_PROFILE),
    inflectionPointsSeen: z
      .array(AdvisoryInflectionPointSchema)
      .max(16)
      .default([]),
    advisoryCardIds: z.array(z.string().trim().min(1).max(120)).max(32).default([]),
    objectiveVerifierKinds: z
      .array(ObjectiveVerifierKindSchema)
      .min(1)
      .max(12),
    deliveryReceiptId: z.string().trim().min(1).max(120).optional(),
    startedAt: IsoTimestampSchema.optional(),
    completedAt: IsoTimestampSchema.optional(),
    createdAt: IsoTimestampSchema,
  })
  .strict();

export type EngagementRun = z.infer<typeof EngagementRunSchema>;

// ---------------------------------------------------------------------------
// Parse helpers
// ---------------------------------------------------------------------------

export function parsePrivacyContributionPolicy(
  input: unknown,
): PrivacyContributionPolicy {
  return PrivacyContributionPolicySchema.parse(input);
}

export function safeParsePrivacyContributionPolicy(input: unknown) {
  return PrivacyContributionPolicySchema.safeParse(input);
}

export function parseOverlayResolutionPolicy(
  input: unknown,
): OverlayResolutionPolicy {
  return OverlayResolutionPolicySchema.parse(input);
}

export function parseProjectRigorProfile(input: unknown): ProjectRigorProfile {
  return ProjectRigorProfileSchema.parse(input);
}

export function parseAdvisoryEvidenceCard(
  input: unknown,
): AdvisoryEvidenceCard {
  return AdvisoryEvidenceCardSchema.parse(input);
}

export function safeParseAdvisoryEvidenceCard(input: unknown) {
  return AdvisoryEvidenceCardSchema.safeParse(input);
}

export function parseAdvisoryDecision(input: unknown): AdvisoryDecision {
  return AdvisoryDecisionSchema.parse(input);
}

export function parseDeliveryReceipt(input: unknown): DeliveryReceipt {
  return DeliveryReceiptSchema.parse(input);
}

export function safeParseDeliveryReceipt(input: unknown) {
  return DeliveryReceiptSchema.safeParse(input);
}

export function parseAgentTrackRecord(input: unknown): AgentTrackRecord {
  return AgentTrackRecordSchema.parse(input);
}

export function parseMarketplaceListingMetadata(
  input: unknown,
): MarketplaceListingMetadata {
  return MarketplaceListingMetadataSchema.parse(input);
}

export function parseSpecialistBlueprint(input: unknown): SpecialistBlueprint {
  return SpecialistBlueprintSchema.parse(input);
}

export function safeParseSpecialistBlueprint(input: unknown) {
  return SpecialistBlueprintSchema.safeParse(input);
}

export function parseSpecialistInstance(input: unknown): SpecialistInstance {
  return SpecialistInstanceSchema.parse(input);
}

export function safeParseSpecialistInstance(input: unknown) {
  return SpecialistInstanceSchema.safeParse(input);
}

export function parseEngagementRun(input: unknown): EngagementRun {
  return EngagementRunSchema.parse(input);
}

export function safeParseEngagementRun(input: unknown) {
  return EngagementRunSchema.safeParse(input);
}

/**
 * True when a verifier set is valid for non-coding reference archetypes
 * (does not require coding hard verifiers).
 */
export function isNonCodingCompatibleVerifiers(
  kinds: ReadonlyArray<ObjectiveVerifierKind>,
): boolean {
  if (kinds.length === 0) return false;
  const codingOnly = new Set<ObjectiveVerifierKind>(CODING_HARD_VERIFIERS);
  return kinds.some((kind) => !codingOnly.has(kind));
}
