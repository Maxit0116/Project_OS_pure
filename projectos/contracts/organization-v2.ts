/**
 * Organization v2 — Domain Contracts (Wave 1 / Phases A1+A2).
 *
 * Spec authority: docs/organization-v2/01-domain-model-and-charter.md (origin/graph).
 * Clean-slate persistence lives under `.projectos/organization-v2/`.
 *
 * Never hardcode or log real API keys / secrets in this module.
 */
import { z } from "zod";

import {
  LocalizedTextSchema,
  type LocalizedText,
} from "./domain-playbook.js";

export { LocalizedTextSchema, type LocalizedText };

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
export type IsoTimestamp = z.infer<typeof IsoTimestampSchema>;

const idPrefix = (prefix: string) =>
  z
    .string()
    .trim()
    .regex(
      new RegExp(`^${prefix}[A-Za-z0-9][A-Za-z0-9_-]{0,78}$`, "u"),
      `id must start with ${prefix}`,
    );

export const OrgIdSchema = idPrefix("org_");
export type OrgId = z.infer<typeof OrgIdSchema>;

export const PodIdSchema = idPrefix("pod_");
export type PodId = z.infer<typeof PodIdSchema>;

export const BlueprintIdSchema = idPrefix("nbp_");
export type BlueprintId = z.infer<typeof BlueprintIdSchema>;

export const CloneIdSchema = idPrefix("clone_");
export type CloneId = z.infer<typeof CloneIdSchema>;

export const RuleIdSchema = idPrefix("rule_");
export type RuleId = z.infer<typeof RuleIdSchema>;

export const PlaybookLoopIdSchema = idPrefix("ploop_");
export type PlaybookLoopId = z.infer<typeof PlaybookLoopIdSchema>;

export const ContractIdSchema = idPrefix("ac_");
export type ContractId = z.infer<typeof ContractIdSchema>;

export const GateIdSchema = idPrefix("gate_");
export type GateId = z.infer<typeof GateIdSchema>;

export const BlackboardEntryIdSchema = idPrefix("bb_");
export type BlackboardEntryId = z.infer<typeof BlackboardEntryIdSchema>;

export const DecisionCardIdSchema = idPrefix("dc_");
export type DecisionCardId = z.infer<typeof DecisionCardIdSchema>;

export const WarRoomIdSchema = idPrefix("wr_");
export type WarRoomId = z.infer<typeof WarRoomIdSchema>;

export const SteeringEventIdSchema = idPrefix("steer_");
export type SteeringEventId = z.infer<typeof SteeringEventIdSchema>;

export const BudgetPolicySchema = z
  .object({
    softTokenLimit: z.number().int().nonnegative(),
    hardTokenLimit: z.number().int().nonnegative(),
    softCostUsd: z.number().nonnegative().optional(),
    hardCostUsd: z.number().nonnegative().optional(),
    /** ISO date or duration from clone start, e.g. "PT24H" */
    defaultDeadline: z.string().trim().min(1).max(64).optional(),
  })
  .strict()
  .refine((value) => value.hardTokenLimit >= value.softTokenLimit, {
    message: "hardTokenLimit must be >= softTokenLimit",
  });
export type BudgetPolicy = z.infer<typeof BudgetPolicySchema>;

export const PrivacyBoundarySchema = z
  .object({
    /** Align NG-D4 — default false */
    allowCrossUserExport: z.boolean().default(false),
    requireExplicitOptIn: z.boolean().default(true),
    requireAutomatedRedaction: z.boolean().default(true),
    requirePrivacyAuditGate: z.boolean().default(true),
  })
  .strict();
export type PrivacyBoundary = z.infer<typeof PrivacyBoundarySchema>;

export const DEFAULT_PRIVACY_BOUNDARY: PrivacyBoundary =
  PrivacyBoundarySchema.parse({});

export const DEFAULT_ORG_BUDGET_POLICY: BudgetPolicy = {
  softTokenLimit: 5_000_000,
  hardTokenLimit: 8_000_000,
};

export const DEFAULT_POD_BUDGET_POLICY: BudgetPolicy = {
  softTokenLimit: 2_000_000,
  hardTokenLimit: 3_000_000,
};

// ---------------------------------------------------------------------------
// Organization / DepartmentPod
// ---------------------------------------------------------------------------

export const OrgDefaultViewSchema = z.enum([
  "command_map",
  "roster_credentials",
]);
export type OrgDefaultView = z.infer<typeof OrgDefaultViewSchema>;

export const OrganizationSchema = z
  .object({
    schemaVersion: z.literal(1),
    id: OrgIdSchema,
    projectId: z.string().trim().min(1).max(200),
    name: LocalizedTextSchema,
    defaultView: OrgDefaultViewSchema.default("command_map"),
    budgetPolicy: BudgetPolicySchema,
    privacy: PrivacyBoundarySchema.default({}),
    podIds: z.array(PodIdSchema).default([]),
    experienceTeamOrgId: z.string().trim().min(1).max(120).nullable().optional(),
    createdAt: IsoTimestampSchema,
    updatedAt: IsoTimestampSchema,
  })
  .strict();
export type Organization = z.infer<typeof OrganizationSchema>;

export const PROTOCOL_TEMPLATE_IDS = [
  "lead_brief_daily",
  "artifact_handoff_strict",
  "verify_then_merge",
  "war_room_burst",
  "custom",
] as const;
export const ProtocolTemplateIdSchema = z.enum(PROTOCOL_TEMPLATE_IDS);
export type ProtocolTemplateId = z.infer<typeof ProtocolTemplateIdSchema>;

export const PodLayoutSchema = z
  .object({
    x: z.number(),
    y: z.number(),
    colorToken: z.string().trim().min(1).max(64).optional(),
  })
  .strict();

export const DepartmentPodSchema = z
  .object({
    schemaVersion: z.literal(1),
    id: PodIdSchema,
    orgId: OrgIdSchema,
    name: LocalizedTextSchema,
    description: LocalizedTextSchema.optional(),
    leadBotId: BlueprintIdSchema,
    protocolTemplate: ProtocolTemplateIdSchema,
    budgetPolicy: BudgetPolicySchema,
    memberBlueprintIds: z.array(BlueprintIdSchema).default([]),
    activeCloneIds: z.array(CloneIdSchema).default([]),
    playbookLoopIds: z.array(PlaybookLoopIdSchema).default([]),
    layout: PodLayoutSchema.optional(),
    createdAt: IsoTimestampSchema,
    updatedAt: IsoTimestampSchema,
  })
  .strict();
export type DepartmentPod = z.infer<typeof DepartmentPodSchema>;

// ---------------------------------------------------------------------------
// NextGenBotBlueprint / MissionClone
// ---------------------------------------------------------------------------

export const DOMAIN_KINDS = [
  "software_engineering",
  "game_design",
  "ecommerce_operations",
  "product_growth",
  "general_domain",
] as const;
export const OrgDomainKindSchema = z.enum(DOMAIN_KINDS);
export type OrgDomainKind = z.infer<typeof OrgDomainKindSchema>;

export const TrustTierSchema = z.enum([
  "sandbox_only",
  "single_tenant",
  "emerging",
  "established",
  "high_confidence",
]);
export type TrustTier = z.infer<typeof TrustTierSchema>;

export const RigorDefaultSchema = z.enum(["prototype", "mvp", "production"]);
export type RigorDefault = z.infer<typeof RigorDefaultSchema>;

export const BotNodeZonesSchema = z
  .object({
    identity: z
      .object({
        displayName: LocalizedTextSchema,
        domainKind: OrgDomainKindSchema,
        roleLabel: LocalizedTextSchema,
      })
      .strict(),
    capabilities: z
      .object({
        skillIds: z.array(z.string().min(1).max(120)).default([]),
        mcpServerIds: z.array(z.string().min(1).max(80)).default([]),
        objectiveVerifierKinds: z.array(z.string().min(1).max(80)).default([]),
        playbookIds: z.array(z.string().min(1).max(80)).default([]),
      })
      .strict(),
    credentials: z
      .object({
        instanceId: z.string().min(1).max(120).optional(),
        trackRecordAgentId: z.string().min(1).max(120).optional(),
        trustTier: TrustTierSchema.optional(),
        lastReceiptAt: IsoTimestampSchema.optional(),
      })
      .strict(),
    charter: z
      .object({
        defaultRuleIds: z.array(RuleIdSchema).default([]),
        rigorDefault: RigorDefaultSchema.default("mvp"),
      })
      .strict(),
  })
  .strict();
export type BotNodeZones = z.infer<typeof BotNodeZonesSchema>;

export const EvolutionChannelSchema = z.enum([
  "official_curated",
  "private_nurtured",
  "forked",
]);
export type EvolutionChannel = z.infer<typeof EvolutionChannelSchema>;

export const NextGenBotBlueprintSchema = z
  .object({
    schemaVersion: z.literal(1),
    id: BlueprintIdSchema,
    orgId: OrgIdSchema,
    specialistBlueprintId: z.string().min(1).max(120).optional(),
    specialistBlueprintVersion: z.string().min(1).max(40).optional(),
    specialistInstanceId: z.string().min(1).max(120).optional(),
    /** Legacy import only — do not write as authority */
    legacyWorkforceDefinitionId: z.string().min(1).max(120).optional(),
    zones: BotNodeZonesSchema,
    oneSentencePrompt: z.string().trim().min(1).max(4_000),
    evolutionChannel: EvolutionChannelSchema,
    createdAt: IsoTimestampSchema,
    updatedAt: IsoTimestampSchema,
  })
  .strict();
export type NextGenBotBlueprint = z.infer<typeof NextGenBotBlueprintSchema>;

export const MISSION_CLONE_STATUSES = [
  "draft",
  "provisioning",
  "running",
  "awaiting_human",
  "verifying",
  "paused",
  "succeeded",
  "failed",
  "cancelled",
  "archived",
] as const;
export const MissionCloneStatusSchema = z.enum(MISSION_CLONE_STATUSES);
export type MissionCloneStatus = z.infer<typeof MissionCloneStatusSchema>;

export const WorktreeBindingSchema = z
  .object({
    worktreeId: z.string().trim().min(1).max(200),
    branchName: z.string().trim().min(1).max(200),
    baseRef: z.string().trim().min(1).max(200),
    repoRoot: z.string().trim().min(1).max(1_000),
  })
  .strict();
export type WorktreeBinding = z.infer<typeof WorktreeBindingSchema>;

export const MissionCloneSchema = z
  .object({
    schemaVersion: z.literal(1),
    id: CloneIdSchema,
    orgId: OrgIdSchema,
    podId: PodIdSchema,
    blueprintId: BlueprintIdSchema,
    title: z.string().trim().min(1).max(240),
    missionPrompt: z.string().trim().min(1).max(12_000),
    status: MissionCloneStatusSchema,
    worktree: WorktreeBindingSchema.optional(),
    engagementRunId: z.string().min(1).max(120).optional(),
    budgetPolicy: BudgetPolicySchema,
    deadlineAt: IsoTimestampSchema.optional(),
    clonePatchRuleIds: z.array(RuleIdSchema).default([]),
    parentCloneId: CloneIdSchema.optional(),
    warRoomId: WarRoomIdSchema.optional(),
    tokenUsage: z
      .object({
        input: z.number().int().nonnegative(),
        output: z.number().int().nonnegative(),
        total: z.number().int().nonnegative(),
      })
      .strict()
      .optional(),
    costUsdEstimate: z.number().nonnegative().optional(),
    createdAt: IsoTimestampSchema,
    updatedAt: IsoTimestampSchema,
    closedAt: IsoTimestampSchema.optional(),
  })
  .strict();
export type MissionClone = z.infer<typeof MissionCloneSchema>;

// ---------------------------------------------------------------------------
// CharterRule
// ---------------------------------------------------------------------------

export const CHARTER_TIERS = [
  "org",
  "pod",
  "blueprint",
  "clone_patch",
] as const;
export const CharterTierSchema = z.enum(CHARTER_TIERS);
export type CharterTier = z.infer<typeof CharterTierSchema>;

export const CHARTER_RULE_KINDS = [
  "constraint",
  "protocol",
  "budget",
  "privacy",
  "verification",
  "communication",
] as const;
export const CharterRuleKindSchema = z.enum(CHARTER_RULE_KINDS);
export type CharterRuleKind = z.infer<typeof CharterRuleKindSchema>;

export const OVERRIDE_POLICIES = [
  "inherit",
  "allow_override",
  "forbid_override",
] as const;
export const OverridePolicySchema = z.enum(OVERRIDE_POLICIES);
export type OverridePolicy = z.infer<typeof OverridePolicySchema>;

export const CharterRuleSchema = z
  .object({
    schemaVersion: z.literal(1),
    id: RuleIdSchema,
    tier: CharterTierSchema,
    scopeId: z.union([OrgIdSchema, PodIdSchema, BlueprintIdSchema, CloneIdSchema]),
    kind: CharterRuleKindSchema,
    statement: z.string().trim().min(1).max(2_000),
    overridePolicy: OverridePolicySchema,
    promotedFromRuleId: RuleIdSchema.optional(),
    enabled: z.boolean().default(true),
    createdAt: IsoTimestampSchema,
    updatedAt: IsoTimestampSchema,
  })
  .strict();
export type CharterRule = z.infer<typeof CharterRuleSchema>;

export const ResolvedCharterConflictSchema = z
  .object({
    ruleId: RuleIdSchema,
    reason: z.string().min(1).max(1_000),
    requiresDecisionCard: z.boolean(),
  })
  .strict();

export const ResolvedCharterSchema = z
  .object({
    rules: z.array(CharterRuleSchema),
    winners: z.record(RuleIdSchema, CharterTierSchema),
    conflicts: z.array(ResolvedCharterConflictSchema),
  })
  .strict();
export type ResolvedCharter = z.infer<typeof ResolvedCharterSchema>;

export const CharterDiffPatchSchema = z
  .object({
    added: z.array(CharterRuleSchema),
    replaced: z.array(
      z
        .object({
          previous: CharterRuleSchema,
          next: CharterRuleSchema,
        })
        .strict(),
    ),
    rejected: z.array(
      z
        .object({
          rule: CharterRuleSchema,
          reason: z.string().min(1),
        })
        .strict(),
    ),
    conflicts: z.array(ResolvedCharterConflictSchema),
  })
  .strict();
export type CharterDiffPatch = z.infer<typeof CharterDiffPatchSchema>;

// ---------------------------------------------------------------------------
// PlaybookLoop
// ---------------------------------------------------------------------------

export const PlaybookLoopStepSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    title: LocalizedTextSchema,
    actor: z.enum(["lead", "member", "verifier", "human"]),
    artifactContractId: ContractIdSchema.optional(),
    verificationGateId: GateIdSchema.optional(),
    blackboardKeys: z.array(z.string().min(1).max(200)).optional(),
  })
  .strict();
export type PlaybookLoopStep = z.infer<typeof PlaybookLoopStepSchema>;

export const PlaybookLoopSchema = z
  .object({
    schemaVersion: z.literal(1),
    id: PlaybookLoopIdSchema,
    orgId: OrgIdSchema,
    podId: PodIdSchema.optional(),
    name: LocalizedTextSchema,
    description: LocalizedTextSchema.optional(),
    steps: z.array(PlaybookLoopStepSchema).default([]),
    protocolTemplate: ProtocolTemplateIdSchema,
    createdAt: IsoTimestampSchema,
    updatedAt: IsoTimestampSchema,
  })
  .strict();
export type PlaybookLoop = z.infer<typeof PlaybookLoopSchema>;

// ---------------------------------------------------------------------------
// Five enterprise primitives
// ---------------------------------------------------------------------------

export const ArtifactContractSchema = z
  .object({
    schemaVersion: z.literal(1),
    id: ContractIdSchema,
    orgId: OrgIdSchema,
    name: LocalizedTextSchema,
    payloadSchemaId: z.string().trim().min(1).max(200),
    requiredFields: z.array(z.string().min(1).max(120)).default([]),
    acceptanceChecks: z
      .array(
        z
          .object({
            id: z.string().min(1).max(120),
            type: z.enum([
              "json_schema",
              "command",
              "diff_verifier",
              "human_checklist",
            ]),
            spec: z.string().min(1).max(4_000),
          })
          .strict(),
      )
      .default([]),
    producerCloneId: CloneIdSchema.optional(),
    consumerCloneIds: z.array(CloneIdSchema).default([]),
    status: z.enum(["open", "delivered", "accepted", "rejected"]),
    artifactUri: z.string().min(1).max(2_000).optional(),
    createdAt: IsoTimestampSchema,
    updatedAt: IsoTimestampSchema,
  })
  .strict();
export type ArtifactContract = z.infer<typeof ArtifactContractSchema>;

export const VerificationGateSchema = z
  .object({
    schemaVersion: z.literal(1),
    id: GateIdSchema,
    orgId: OrgIdSchema,
    cloneId: CloneIdSchema,
    cleanContextSpec: z
      .object({
        mode: z.enum(["fresh_worktree", "ephemeral_sandbox", "clean_thread"]),
        pinnedInputUris: z.array(z.string().min(1).max(2_000)).default([]),
        forbidSharedChatHistory: z.boolean(),
      })
      .strict(),
    verifierBlueprintId: BlueprintIdSchema,
    maxRetries: z.number().int().nonnegative().default(2),
    attemptCount: z.number().int().nonnegative().default(0),
    status: z.enum([
      "pending",
      "running",
      "passed",
      "failed",
      "circuit_open",
    ]),
    lastErrorSummary: z.string().max(4_000).optional(),
    escalatedDecisionCardId: DecisionCardIdSchema.optional(),
    createdAt: IsoTimestampSchema,
    updatedAt: IsoTimestampSchema,
  })
  .strict();
export type VerificationGate = z.infer<typeof VerificationGateSchema>;

export const BlackboardEntrySchema = z
  .object({
    schemaVersion: z.literal(1),
    id: BlackboardEntryIdSchema,
    orgId: OrgIdSchema,
    podId: PodIdSchema.optional(),
    key: z.string().trim().min(1).max(240),
    value: z.unknown(),
    contentType: z.enum([
      "status",
      "metric",
      "artifact_ref",
      "risk",
      "note",
    ]),
    authorCloneId: CloneIdSchema.optional(),
    authorBlueprintId: BlueprintIdSchema.optional(),
    ttlSeconds: z.number().int().positive().optional(),
    createdAt: IsoTimestampSchema,
    updatedAt: IsoTimestampSchema,
  })
  .strict();
export type BlackboardEntry = z.infer<typeof BlackboardEntrySchema>;

export const DECISION_CARD_VARIANTS = [
  "advisory",
  "approval",
  "conflict",
  "budget",
  "org_expansion",
] as const;
export const DecisionCardVariantSchema = z.enum(DECISION_CARD_VARIANTS);
export type DecisionCardVariant = z.infer<typeof DecisionCardVariantSchema>;

export const DECISION_SEVERITIES = [
  "irreversible_high_risk",
  "recommended",
  "nice_to_have",
] as const;
export const DecisionSeveritySchema = z.enum(DECISION_SEVERITIES);
export type DecisionSeverity = z.infer<typeof DecisionSeveritySchema>;

export const DecisionCardSchema = z
  .object({
    schemaVersion: z.literal(1),
    id: DecisionCardIdSchema,
    orgId: OrgIdSchema,
    podId: PodIdSchema.optional(),
    cloneId: CloneIdSchema.optional(),
    variant: DecisionCardVariantSchema,
    severity: DecisionSeveritySchema,
    title: LocalizedTextSchema,
    body: LocalizedTextSchema,
    spotlight: z
      .object({
        podId: PodIdSchema.optional(),
        blueprintId: BlueprintIdSchema.optional(),
        cloneId: CloneIdSchema.optional(),
      })
      .strict(),
    actions: z
      .array(
        z
          .object({
            id: z.string().min(1).max(80),
            label: LocalizedTextSchema,
          })
          .strict(),
      )
      .min(1),
    sourceRefs: z.array(z.string().min(1).max(200)).optional(),
    status: z.enum(["open", "accepted", "rejected", "deferred", "expired"]),
    createdAt: IsoTimestampSchema,
    resolvedAt: IsoTimestampSchema.optional(),
    resolvedBy: z.enum(["human", "system_timeout"]).optional(),
  })
  .strict();
export type DecisionCard = z.infer<typeof DecisionCardSchema>;

export const EphemeralWarRoomSchema = z
  .object({
    schemaVersion: z.literal(1),
    id: WarRoomIdSchema,
    orgId: OrgIdSchema,
    podId: PodIdSchema,
    title: z.string().trim().min(1).max(240),
    participantCloneIds: z.array(CloneIdSchema).default([]),
    participantBlueprintIds: z.array(BlueprintIdSchema).default([]),
    threadId: z.string().trim().min(1).max(200),
    status: z.enum(["open", "summarizing", "archived"]),
    summaryArtifactUri: z.string().min(1).max(2_000).optional(),
    autoArchiveAt: IsoTimestampSchema,
    createdAt: IsoTimestampSchema,
    archivedAt: IsoTimestampSchema.optional(),
  })
  .strict();
export type EphemeralWarRoom = z.infer<typeof EphemeralWarRoomSchema>;

// ---------------------------------------------------------------------------
// Steering
// ---------------------------------------------------------------------------

export const STEERING_CLASSES = [
  "live_steer",
  "append",
  "auto_fork",
  "conflict_gate",
] as const;
export const SteeringClassSchema = z.enum(STEERING_CLASSES);
export type SteeringClass = z.infer<typeof SteeringClassSchema>;

export const SteeringEventSchema = z
  .object({
    schemaVersion: z.literal(1),
    id: SteeringEventIdSchema,
    orgId: OrgIdSchema,
    cloneId: CloneIdSchema,
    class: SteeringClassSchema,
    text: z.string().trim().min(1).max(12_000),
    priority: z.enum(["normal", "urgent"]).optional(),
    forkedCloneId: CloneIdSchema.optional(),
    decisionCardId: DecisionCardIdSchema.optional(),
    badge: z
      .enum(["hot_injected", "queued_next", "forked_parallel"])
      .optional(),
    createdAt: IsoTimestampSchema,
    consumedAt: IsoTimestampSchema.optional(),
  })
  .strict();
export type SteeringEvent = z.infer<typeof SteeringEventSchema>;

export const SteerClassifyModelHintSchema = z
  .object({
    intent: z.enum([
      "correct_current_step",
      "add_followup",
      "parallelize",
      "contradict_hard_constraint",
      "unknown",
    ]),
    confidence: z.number().min(0).max(1),
  })
  .strict();
export type SteerClassifyModelHint = z.infer<
  typeof SteerClassifyModelHintSchema
>;

export const SteerClassifyInputSchema = z
  .object({
    cloneId: CloneIdSchema,
    text: z.string().trim().min(1).max(12_000),
    cloneStatus: MissionCloneStatusSchema,
    resolvedCharter: ResolvedCharterSchema,
    openDecisionCardIds: z.array(DecisionCardIdSchema).default([]),
    modelHint: SteerClassifyModelHintSchema.optional(),
  })
  .strict();
export type SteerClassifyInput = z.infer<typeof SteerClassifyInputSchema>;

export const SteeringAckSchema = z
  .object({
    accepted: z.literal(true),
    event: SteeringEventSchema,
    decisionCard: DecisionCardSchema.optional(),
    forkedClone: MissionCloneSchema.optional(),
    latencyMs: z.number().nonnegative(),
  })
  .strict();
export type SteeringAck = z.infer<typeof SteeringAckSchema>;

// ---------------------------------------------------------------------------
// Index / store root helpers
// ---------------------------------------------------------------------------

export const OrganizationV2IndexSchema = z
  .object({
    schemaVersion: z.literal(1),
    orgId: OrgIdSchema,
    podIds: z.array(PodIdSchema).default([]),
    blueprintIds: z.array(BlueprintIdSchema).default([]),
    activeCloneIds: z.array(CloneIdSchema).default([]),
    openDecisionCardCount: z.number().int().nonnegative().default(0),
    rebuiltAt: IsoTimestampSchema,
  })
  .strict();
export type OrganizationV2Index = z.infer<typeof OrganizationV2IndexSchema>;

// ---------------------------------------------------------------------------
// Parsers
// ---------------------------------------------------------------------------

export function parseOrganization(input: unknown): Organization {
  return OrganizationSchema.parse(input);
}
export function parseDepartmentPod(input: unknown): DepartmentPod {
  return DepartmentPodSchema.parse(input);
}
export function parseNextGenBotBlueprint(input: unknown): NextGenBotBlueprint {
  return NextGenBotBlueprintSchema.parse(input);
}
export function parseMissionClone(input: unknown): MissionClone {
  return MissionCloneSchema.parse(input);
}
export function parseCharterRule(input: unknown): CharterRule {
  return CharterRuleSchema.parse(input);
}
export function parseDecisionCard(input: unknown): DecisionCard {
  return DecisionCardSchema.parse(input);
}
export function parseSteeringEvent(input: unknown): SteeringEvent {
  return SteeringEventSchema.parse(input);
}

export function createOrgId(suffix = crypto.randomUUID()): OrgId {
  return `org_${suffix.replace(/[^A-Za-z0-9_-]/gu, "").slice(0, 48) || "default"}`;
}
export function createPodId(suffix = crypto.randomUUID()): PodId {
  return `pod_${suffix.replace(/[^A-Za-z0-9_-]/gu, "").slice(0, 48) || "default"}`;
}
export function createBlueprintId(suffix = crypto.randomUUID()): BlueprintId {
  return `nbp_${suffix.replace(/[^A-Za-z0-9_-]/gu, "").slice(0, 48) || "default"}`;
}
export function createCloneId(suffix = crypto.randomUUID()): CloneId {
  return `clone_${suffix.replace(/[^A-Za-z0-9_-]/gu, "").slice(0, 48) || "default"}`;
}
export function createRuleId(suffix = crypto.randomUUID()): RuleId {
  return `rule_${suffix.replace(/[^A-Za-z0-9_-]/gu, "").slice(0, 48) || "default"}`;
}
export function createDecisionCardId(
  suffix = crypto.randomUUID(),
): DecisionCardId {
  return `dc_${suffix.replace(/[^A-Za-z0-9_-]/gu, "").slice(0, 48) || "default"}`;
}
export function createSteeringEventId(
  suffix = crypto.randomUUID(),
): SteeringEventId {
  return `steer_${suffix.replace(/[^A-Za-z0-9_-]/gu, "").slice(0, 48) || "default"}`;
}
export function createContractId(suffix = crypto.randomUUID()): ContractId {
  return `ac_${suffix.replace(/[^A-Za-z0-9_-]/gu, "").slice(0, 48) || "default"}`;
}
export function createGateId(suffix = crypto.randomUUID()): GateId {
  return `gate_${suffix.replace(/[^A-Za-z0-9_-]/gu, "").slice(0, 48) || "default"}`;
}
export function createBlackboardEntryId(
  suffix = crypto.randomUUID(),
): BlackboardEntryId {
  return `bb_${suffix.replace(/[^A-Za-z0-9_-]/gu, "").slice(0, 48) || "default"}`;
}
export function createWarRoomId(suffix = crypto.randomUUID()): WarRoomId {
  return `wr_${suffix.replace(/[^A-Za-z0-9_-]/gu, "").slice(0, 48) || "default"}`;
}

// ---------------------------------------------------------------------------
// Push / WebSocket events (Wave 2 / Phase A4)
// ---------------------------------------------------------------------------

export const ORG_V2_PUSH_EVENT_TYPES = [
  "clone.status",
  "clone.tool_log",
  "clone.spawned",
  "steering.ack",
  "decision.upsert",
  "blackboard.upsert",
  "blackboard.update",
  "gate.status",
  "war_room.status",
  "budget.warning",
  "budget.alert",
] as const;
export type OrgV2PushEventType = (typeof ORG_V2_PUSH_EVENT_TYPES)[number];

export type OrgV2PushEvent =
  | {
      type: "clone.status";
      cloneId: CloneId;
      status: MissionCloneStatus;
      ts: IsoTimestamp;
    }
  | {
      type: "clone.tool_log";
      cloneId: CloneId;
      chunk: string;
      ts: IsoTimestamp;
    }
  | {
      type: "clone.spawned";
      clone: MissionClone;
      ts: IsoTimestamp;
    }
  | {
      type: "steering.ack";
      event: SteeringEvent;
      ts: IsoTimestamp;
    }
  | {
      type: "decision.upsert";
      card: DecisionCard;
      ts: IsoTimestamp;
    }
  | {
      type: "blackboard.upsert" | "blackboard.update";
      entry: BlackboardEntry;
      ts: IsoTimestamp;
    }
  | {
      type: "gate.status";
      gate: VerificationGate;
      ts: IsoTimestamp;
    }
  | {
      type: "war_room.status";
      room: EphemeralWarRoom;
      ts: IsoTimestamp;
    }
  | {
      type: "budget.warning" | "budget.alert";
      cloneId: CloneId;
      level: "soft" | "hard";
      tokenUsage?: number;
      hardTokenLimit?: number;
      softTokenLimit?: number;
      ts: IsoTimestamp;
    };

export const DecisionResolveActionSchema = z.enum([
  "accept",
  "reject",
  "ask_more",
  "follow_up",
  "abandon_and_switch",
  "keep_and_fork",
]);
export type DecisionResolveAction = z.infer<typeof DecisionResolveActionSchema>;

export const CONFLICT_GATE_RESOLVE_ACTIONS = [
  "abandon_and_switch",
  "keep_and_fork",
] as const;
export type ConflictGateResolveAction =
  (typeof CONFLICT_GATE_RESOLVE_ACTIONS)[number];

/** Normalize Wave-2 aliases onto frozen-spec decision actions. */
export function normalizeDecisionResolveAction(
  action: DecisionResolveAction,
): "accept" | "reject" | "ask_more" | "abandon_and_switch" | "keep_and_fork" {
  if (action === "follow_up") return "ask_more";
  return action;
}
