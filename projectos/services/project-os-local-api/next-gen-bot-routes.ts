/**
 * Next-Gen Bot M2-B — Localhost HTTP API routes for project-os-local-api.
 *
 * Exposes UI-ready JSON endpoints over the four merged M1 modules:
 * contracts / ExperienceStore / ProactiveAdvisoryEngine / VerifiedTrackRecord.
 *
 * Import M1 modules directly (not via next-gen-bot/index.ts — owned by M2-A).
 * Never logs or returns real API keys / secrets.
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";

import {
  CODING_HARD_VERIFIERS,
  DEFAULT_PRIVACY_CONTRIBUTION_POLICY,
  DEFAULT_PROJECT_RIGOR_PROFILE,
  ProjectRigorProfileSchema,
  SpecialistBlueprintSchema,
  parseSpecialistBlueprint,
  parseSpecialistInstance,
  type PrivacyContributionPolicy,
  type ProjectRigorProfile,
  type SpecialistBlueprint,
  type SpecialistInstance,
} from "../next-gen-bot/contracts.js";
import { ExperienceStore } from "../next-gen-bot/experience-store.js";
import {
  ConcreteAdvisoryOptionSchema,
  EvidenceGroundingSchema,
  INFLECTION_TRIGGERS,
  PROJECT_RIGOR_PROFILES,
  ProactiveAdvisoryEngine,
  createProactiveAdvisoryEngine,
  type AdvisoryCandidateRule,
  type AdvisoryEvidenceCard,
  type DeveloperDecision,
  type InflectionTrigger,
  type ProjectRigorProfile as AdvisoryRigorProfile,
} from "../next-gen-bot/proactive-advisory-engine.js";
import {
  VerifiedTrackRecordService,
  createSignedDeliveryReceipt,
  createVerifiedTrackRecordService,
  type AggregatedTrackRecord,
  type DeliveryReceiptInput,
  type ObjectiveVerdictSignals,
  type SignedDeliveryReceipt,
} from "../next-gen-bot/verified-track-record.js";
import type { LocalApiRouteRegistrar } from "./harness-dispatch-routes.js";

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

export const NEXT_GEN_BOT_SPECIALISTS_PATH = "/api/next-gen-bot/specialists";
export const NEXT_GEN_BOT_ADVISORIES_EVALUATE_PATH =
  "/api/next-gen-bot/advisories/evaluate";
export const NEXT_GEN_BOT_ADVISORIES_DECIDE_PATH =
  "/api/next-gen-bot/advisories/decide";
export const NEXT_GEN_BOT_EXPERIENCE_PATH = "/api/next-gen-bot/experience";
export const NEXT_GEN_BOT_EXPERIENCE_EXPORT_PATH =
  "/api/next-gen-bot/experience/export";
export const NEXT_GEN_BOT_TRACK_RECORD_PATH = "/api/next-gen-bot/track-record";
export const NEXT_GEN_BOT_TRACK_RECORD_RECEIPT_PATH =
  "/api/next-gen-bot/track-record/receipt";

export const NEXT_GEN_BOT_ROUTE_PATHS = [
  NEXT_GEN_BOT_SPECIALISTS_PATH,
  NEXT_GEN_BOT_ADVISORIES_EVALUATE_PATH,
  NEXT_GEN_BOT_ADVISORIES_DECIDE_PATH,
  NEXT_GEN_BOT_EXPERIENCE_PATH,
  NEXT_GEN_BOT_EXPERIENCE_EXPORT_PATH,
  NEXT_GEN_BOT_TRACK_RECORD_PATH,
  NEXT_GEN_BOT_TRACK_RECORD_RECEIPT_PATH,
] as const;

/** Synthetic local signing secret — never a production credential. */
export const DEFAULT_NEXT_GEN_BOT_SIGNING_SECRET =
  "FAKE_TEST_SIGNING_SECRET_DO_NOT_USE_next_gen_bot_m2b";

export const DEFAULT_SOFTWARE_ENGINEERING_INSTANCE_ID =
  "inst_software_engineering_default";

export const DEFAULT_SOFTWARE_ENGINEERING_BLUEPRINT_ID =
  "coding_senior_specialist";

const DEFAULT_MAX_BODY_BYTES = 1024 * 1024;

// ---------------------------------------------------------------------------
// Zod request schemas
// ---------------------------------------------------------------------------

const LocalizedTextBodySchema = z
  .object({
    en: z.string().trim().min(1).max(600),
    zh: z.string().trim().min(1).max(600),
  })
  .strict();

const PrivacyPolicyBodySchema = z
  .object({
    allowCrossUserExport: z.boolean().optional(),
    requireExplicitOptIn: z.boolean().optional(),
    requireAutomatedRedaction: z.boolean().optional(),
    requirePrivacyAuditGate: z.boolean().optional(),
    notes: z.string().trim().max(1_000).optional(),
  })
  .strict();

/**
 * POST /api/next-gen-bot/specialists
 * Register a specialist instance from a blueprint (+ optional rigor profile).
 */
export const CreateSpecialistBodySchema = z
  .object({
    blueprint: SpecialistBlueprintSchema,
    rigorProfile: ProjectRigorProfileSchema.optional(),
    instanceId: z.string().trim().min(1).max(120).optional(),
    displayName: LocalizedTextBodySchema.optional(),
    privacyPolicy: PrivacyPolicyBodySchema.optional(),
    /** Defaults false — 100% local-private. */
    allowCrossUserExport: z.boolean().optional(),
    trackRecordAgentId: z.string().trim().min(1).max(120).optional(),
  })
  .strict();

export type CreateSpecialistBody = z.infer<typeof CreateSpecialistBodySchema>;

const AdvisoryEvidenceBodySchema = z
  .object({
    observedInProject: z.string().trim().min(1).max(1_200),
    groundedIn: EvidenceGroundingSchema,
    costOfInaction: z.string().trim().min(16).max(1_200),
    concreteOptions: z.array(ConcreteAdvisoryOptionSchema).min(2).max(3),
  })
  .strict();

const AdvisoryCandidateBodySchema = z
  .object({
    ruleId: z.string().trim().min(1).max(120),
    category: z.string().trim().min(1).max(120),
    title: z.string().trim().min(1).max(200),
    minRigor: z.enum(PROJECT_RIGOR_PROFILES),
    severity: z.enum([
      "irreversible_high_risk",
      "recommended",
      "nice_to_have",
    ]),
    confidence: z.number().min(0).max(1),
    applicableTriggers: z.array(z.enum(INFLECTION_TRIGGERS)).min(1),
    evidence: AdvisoryEvidenceBodySchema,
  })
  .strict();

/**
 * POST /api/next-gen-bot/advisories/evaluate
 */
export const EvaluateAdvisoriesBodySchema = z
  .object({
    trigger: z.enum(INFLECTION_TRIGGERS).optional(),
    /** Alias accepted for UI clients that say "inflectionPoint". */
    inflectionPoint: z.enum(INFLECTION_TRIGGERS).optional(),
    projectStage: z.enum(PROJECT_RIGOR_PROFILES),
    rigorProfile: z.enum(PROJECT_RIGOR_PROFILES).optional(),
    candidates: z.array(AdvisoryCandidateBodySchema).min(1).max(64),
    maxCardsPerInflection: z.number().int().positive().max(16).optional(),
    instanceId: z.string().trim().min(1).max(120).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (!value.trigger && !value.inflectionPoint) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "trigger or inflectionPoint is required",
        path: ["trigger"],
      });
    }
  });

export type EvaluateAdvisoriesBody = z.infer<typeof EvaluateAdvisoriesBodySchema>;

const ApiDecisionKindSchema = z.enum(["accept", "dismiss", "defer"]);

/**
 * POST /api/next-gen-bot/advisories/decide
 * UI verbs map onto engine decisions: accept→accepted, dismiss→dismissed, defer→deferred.
 */
export const DecideAdvisoryBodySchema = z
  .object({
    ruleId: z.string().trim().min(1).max(120),
    decision: ApiDecisionKindSchema,
    projectStage: z.enum(PROJECT_RIGOR_PROFILES),
    cardId: z.string().trim().min(1).max(120).optional(),
    reason: z.string().trim().max(600).optional(),
    category: z.string().trim().min(1).max(120).optional(),
    instanceId: z.string().trim().min(1).max(120).optional(),
  })
  .strict();

export type DecideAdvisoryBody = z.infer<typeof DecideAdvisoryBodySchema>;

/**
 * POST /api/next-gen-bot/experience/export
 */
export const ExportExperienceBodySchema = z
  .object({
    instanceId: z.string().trim().min(1).max(120),
    optInConfirmed: z.boolean(),
    includePrivateUnits: z.boolean().optional(),
  })
  .strict();

export type ExportExperienceBody = z.infer<typeof ExportExperienceBodySchema>;

const ObjectiveSignalsBodySchema = z
  .object({
    ciPassed: z.boolean(),
    testsPassed: z.boolean(),
    verifierPassed: z.boolean(),
    userAccepted: z.boolean(),
    zeroRollback: z.boolean(),
  })
  .strict();

/**
 * POST /api/next-gen-bot/track-record/receipt
 * Accepts unsigned objective delivery input; server signs via HMAC-SHA256.
 */
export const RecordDeliveryReceiptBodySchema = z
  .object({
    receiptId: z.string().trim().min(1).max(120),
    agentId: z.string().trim().min(1).max(120).optional(),
    instanceId: z.string().trim().min(1).max(120).optional(),
    deliveredAt: z.string().trim().min(1).max(64),
    userId: z.string().trim().min(1).max(128),
    projectId: z.string().trim().min(1).max(128),
    isSandboxSelfTest: z.boolean().default(false),
    domainTags: z.array(z.string().trim().min(1).max(64)).max(24).default([]),
    problemCategory: z.string().trim().min(1).max(120),
    approachSummary: z.string().trim().min(1).max(600),
    tokensUsed: z.number().int().min(0).default(0),
    objective: ObjectiveSignalsBodySchema,
    passAt1: z.boolean().default(true),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (!value.agentId && !value.instanceId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "agentId or instanceId is required",
        path: ["agentId"],
      });
    }
  });

export type RecordDeliveryReceiptBody = z.infer<
  typeof RecordDeliveryReceiptBodySchema
>;

// ---------------------------------------------------------------------------
// Runtime registry
// ---------------------------------------------------------------------------

export type RegisteredSpecialist = {
  instance: SpecialistInstance;
  blueprint: SpecialistBlueprint;
  experience: ExperienceStore;
  rigorProfile: ProjectRigorProfile;
  privacyPolicy: PrivacyContributionPolicy;
};

export type NextGenBotRouteState = {
  specialists: Map<string, RegisteredSpecialist>;
  receiptsByAgentId: Map<string, SignedDeliveryReceipt[]>;
  advisoryEngine: ProactiveAdvisoryEngine;
  trackRecordService: VerifiedTrackRecordService;
  signingSecret: string;
  now: () => string;
  getSpecialist: (instanceId: string) => RegisteredSpecialist | undefined;
  listSpecialists: () => RegisteredSpecialist[];
  upsertExperienceUnit: (
    instanceId: string,
    unit: Parameters<ExperienceStore["upsertPrivateUnit"]>[0],
  ) => boolean;
};

export type NextGenBotRouteDeps = {
  /** Shared mutable state (tests inject a pre-seeded registry). */
  state?: NextGenBotRouteState;
  advisoryEngine?: ProactiveAdvisoryEngine;
  trackRecordService?: VerifiedTrackRecordService;
  /** HMAC secret for delivery receipts (synthetic default for localhost). */
  signingSecret?: string;
  now?: () => string;
  maxBodyBytes?: number;
  /** When false, skip seeding the default software-engineering specialist. */
  seedDefaultSpecialist?: boolean;
};

// ---------------------------------------------------------------------------
// HTTP helpers (mirror harness-dispatch-routes conventions)
// ---------------------------------------------------------------------------

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
): void {
  if (res.headersSent || res.writableEnded) return;
  const text = `${JSON.stringify(body)}\n`;
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(text),
  });
  res.end(text);
}

function readJsonBody(
  req: IncomingMessage,
  maxBytes: number,
): Promise<
  | { ok: true; raw: string; value: unknown }
  | {
      ok: false;
      status: 400 | 413;
      code: "invalid_json" | "payload_too_large" | "empty_body";
      error: string;
    }
> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;
    const finish = (
      result:
        | { ok: true; raw: string; value: unknown }
        | {
            ok: false;
            status: 400 | 413;
            code: "invalid_json" | "payload_too_large" | "empty_body";
            error: string;
          },
    ) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    req.on("data", (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.byteLength;
      if (total > maxBytes) {
        req.destroy();
        finish({
          ok: false,
          status: 413,
          code: "payload_too_large",
          error: `Request body exceeds ${maxBytes} bytes`,
        });
        return;
      }
      chunks.push(buf);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      if (!raw.trim()) {
        finish({
          ok: false,
          status: 400,
          code: "empty_body",
          error: "Request body must be a JSON object",
        });
        return;
      }
      try {
        finish({ ok: true, raw, value: JSON.parse(raw) as unknown });
      } catch {
        finish({
          ok: false,
          status: 400,
          code: "invalid_json",
          error: "Request body must be valid JSON",
        });
      }
    });
    req.on("error", () => {
      finish({
        ok: false,
        status: 400,
        code: "invalid_json",
        error: "Failed to read request body",
      });
    });
  });
}

function zodIssues(error: z.ZodError): Array<{ path: string; message: string }> {
  return error.issues.map((issue) => ({
    path: issue.path.join("."),
    message: issue.message,
  }));
}

function mapApiDecision(decision: z.infer<typeof ApiDecisionKindSchema>): DeveloperDecision {
  if (decision === "accept") return "accepted";
  if (decision === "dismiss") return "dismissed";
  return "deferred";
}

// ---------------------------------------------------------------------------
// Default software-engineering specialist
// ---------------------------------------------------------------------------

export function createDefaultSoftwareEngineeringBlueprint(
  nowIso: string,
): SpecialistBlueprint {
  return parseSpecialistBlueprint({
    id: DEFAULT_SOFTWARE_ENGINEERING_BLUEPRINT_ID,
    version: "1.0.0",
    domainKind: "software_engineering",
    name: { en: "Coding Specialist", zh: "软件工程专职" },
    description: {
      en: "Default software-engineering specialist with hard objective verifiers.",
      zh: "默认软件工程专职（硬客观验收）。",
    },
    evolutionChannel: "official_curated",
    playbookIds: ["software_engineering"],
    objectiveVerifierKinds: [...CODING_HARD_VERIFIERS],
    curatedExperiencePackIds: ["pack_coding_floor_v1"],
    privacyPolicy: { ...DEFAULT_PRIVACY_CONTRIBUTION_POLICY },
    createdAt: nowIso,
    updatedAt: nowIso,
  });
}

export function createDefaultSoftwareEngineeringInstance(
  nowIso: string,
  blueprint: SpecialistBlueprint,
): SpecialistInstance {
  return parseSpecialistInstance({
    id: DEFAULT_SOFTWARE_ENGINEERING_INSTANCE_ID,
    blueprintId: blueprint.id,
    blueprintVersionPinned: blueprint.version,
    domainKind: blueprint.domainKind,
    displayName: blueprint.name,
    evolutionChannel: "official_curated",
    playbookIds: [...blueprint.playbookIds],
    objectiveVerifierKinds: [...blueprint.objectiveVerifierKinds],
    rigorDefault: { ...DEFAULT_PROJECT_RIGOR_PROFILE, updatedAt: nowIso },
    privacyPolicy: { ...blueprint.privacyPolicy },
    overlayPolicy: blueprint.overlayPolicy,
    trackRecordAgentId: `agent.${blueprint.id}.default`,
    createdAt: nowIso,
    updatedAt: nowIso,
  });
}

function registerSpecialistEntry(
  state: NextGenBotRouteState,
  input: {
    blueprint: SpecialistBlueprint;
    instance: SpecialistInstance;
    rigorProfile?: ProjectRigorProfile;
    allowCrossUserExport?: boolean;
  },
): RegisteredSpecialist {
  const privacyPolicy: PrivacyContributionPolicy = {
    ...input.instance.privacyPolicy,
    allowCrossUserExport:
      input.allowCrossUserExport === true ||
      input.instance.privacyPolicy.allowCrossUserExport === true,
  };
  const rigorProfile =
    input.rigorProfile ??
    input.instance.rigorDefault ??
    DEFAULT_PROJECT_RIGOR_PROFILE;
  const experience = new ExperienceStore({
    allowCrossUserExport: privacyPolicy.allowCrossUserExport,
  });
  const entry: RegisteredSpecialist = {
    instance: {
      ...input.instance,
      privacyPolicy,
      rigorDefault: rigorProfile,
      updatedAt: state.now(),
    },
    blueprint: input.blueprint,
    experience,
    rigorProfile,
    privacyPolicy,
  };
  state.specialists.set(entry.instance.id, entry);
  return entry;
}

export function createNextGenBotRouteState(
  deps: NextGenBotRouteDeps = {},
): NextGenBotRouteState {
  const now = deps.now ?? (() => new Date().toISOString());
  const advisoryEngine =
    deps.advisoryEngine ?? createProactiveAdvisoryEngine({ now });
  const trackRecordService =
    deps.trackRecordService ?? createVerifiedTrackRecordService();
  const signingSecret =
    deps.signingSecret ?? DEFAULT_NEXT_GEN_BOT_SIGNING_SECRET;

  const specialists = new Map<string, RegisteredSpecialist>();
  const receiptsByAgentId = new Map<string, SignedDeliveryReceipt[]>();

  const state: NextGenBotRouteState = {
    specialists,
    receiptsByAgentId,
    advisoryEngine,
    trackRecordService,
    signingSecret,
    now,
    getSpecialist: (instanceId) => specialists.get(instanceId),
    listSpecialists: () => [...specialists.values()],
    upsertExperienceUnit: (instanceId, unit) => {
      const entry = specialists.get(instanceId);
      if (!entry) return false;
      entry.experience.upsertPrivateUnit(unit);
      return true;
    },
  };

  if (deps.seedDefaultSpecialist !== false) {
    const blueprint = createDefaultSoftwareEngineeringBlueprint(now());
    const instance = createDefaultSoftwareEngineeringInstance(now(), blueprint);
    registerSpecialistEntry(state, { blueprint, instance });
  }

  return state;
}

function resolveState(deps: NextGenBotRouteDeps): NextGenBotRouteState {
  return deps.state ?? createNextGenBotRouteState(deps);
}

// ---------------------------------------------------------------------------
// Response mappers
// ---------------------------------------------------------------------------

function specialistListItem(entry: RegisteredSpecialist) {
  return {
    instance: entry.instance,
    blueprint: {
      id: entry.blueprint.id,
      version: entry.blueprint.version,
      domainKind: entry.blueprint.domainKind,
      name: entry.blueprint.name,
      description: entry.blueprint.description,
      evolutionChannel: entry.blueprint.evolutionChannel,
      objectiveVerifierKinds: entry.blueprint.objectiveVerifierKinds,
      playbookIds: entry.blueprint.playbookIds,
      curatedExperiencePackIds: entry.blueprint.curatedExperiencePackIds,
      privacyPolicy: entry.blueprint.privacyPolicy,
    },
    rigorProfile: entry.rigorProfile,
    privacyPolicy: entry.privacyPolicy,
  };
}

function toAgentTrackRecordView(
  aggregate: AggregatedTrackRecord,
): Record<string, unknown> {
  return {
    agentId: aggregate.agentId,
    phase: "phase1_lightweight",
    verifiedDeliveries: aggregate.realDeliveryCount,
    weightedDeliveries: aggregate.verifiedDeliveries,
    independentUserCount: aggregate.independentUserCount,
    independentProjectCount: aggregate.independentProjectCount,
    sandboxSelfTestCount: aggregate.sandboxSelfTestCount,
    rejectedReceipts: aggregate.rejectedReceipts,
    acceptedReceipts: aggregate.acceptedReceipts,
    objectivePassAt1Rate: aggregate.objectivePassAt1Rate,
    userAcceptRate: aggregate.userAcceptRate,
    cleanZeroRollbackRate: aggregate.cleanZeroRollbackRate,
    avgTokensPerDelivery: aggregate.avgTokensPerDelivery,
    domainBreakdown: Object.fromEntries(
      aggregate.domainBreakdown.map((row) => [row.domain, row.receiptCount]),
    ),
    domainBreakdownWeighted: aggregate.domainBreakdown,
    trustTier: aggregate.trustTier,
    caseCards: aggregate.caseCards,
    rejectedCaseCards: aggregate.rejectedCaseCards,
    officialBenchmarkBadges: aggregate.officialBenchmarkBadges,
    listingMetadata: aggregate.listingMetadata,
    updatedAt: aggregate.generatedAt,
    schemaVersion: aggregate.schemaVersion,
  };
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

export function handleGetSpecialists(
  _req: IncomingMessage,
  res: ServerResponse,
  deps: NextGenBotRouteDeps = {},
): void {
  const state = resolveState(deps);
  sendJson(res, 200, {
    specialists: state.listSpecialists().map(specialistListItem),
    count: state.specialists.size,
  });
}

export async function handlePostSpecialists(
  req: IncomingMessage,
  res: ServerResponse,
  deps: NextGenBotRouteDeps = {},
): Promise<void> {
  const state = resolveState(deps);
  const maxBody = deps.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const parsedBody = await readJsonBody(req, maxBody);
  if (!parsedBody.ok) {
    sendJson(res, parsedBody.status, {
      error: parsedBody.error,
      code: parsedBody.code,
    });
    return;
  }

  const parsed = CreateSpecialistBodySchema.safeParse(parsedBody.value);
  if (!parsed.success) {
    sendJson(res, 400, {
      error: "Invalid specialist registration request",
      code: "invalid_request",
      issues: zodIssues(parsed.error),
    });
    return;
  }

  const body = parsed.data;
  const nowIso = state.now();
  const allowCrossUserExport =
    body.allowCrossUserExport === true ||
    body.privacyPolicy?.allowCrossUserExport === true ||
    body.blueprint.privacyPolicy.allowCrossUserExport === true;

  const privacyPolicy: PrivacyContributionPolicy = {
    allowCrossUserExport,
    requireExplicitOptIn:
      body.privacyPolicy?.requireExplicitOptIn ??
      body.blueprint.privacyPolicy.requireExplicitOptIn,
    requireAutomatedRedaction:
      body.privacyPolicy?.requireAutomatedRedaction ??
      body.blueprint.privacyPolicy.requireAutomatedRedaction,
    requirePrivacyAuditGate:
      body.privacyPolicy?.requirePrivacyAuditGate ??
      body.blueprint.privacyPolicy.requirePrivacyAuditGate,
    ...(body.privacyPolicy?.notes !== undefined
      ? { notes: body.privacyPolicy.notes }
      : body.blueprint.privacyPolicy.notes !== undefined
        ? { notes: body.blueprint.privacyPolicy.notes }
        : {}),
  };

  const rigorProfile =
    body.rigorProfile ??
    DEFAULT_PROJECT_RIGOR_PROFILE;

  const instanceId =
    body.instanceId ??
    `inst_${body.blueprint.id}_${Date.now().toString(36)}`;

  if (state.specialists.has(instanceId)) {
    sendJson(res, 400, {
      error: `Specialist instance already registered: ${instanceId}`,
      code: "duplicate_instance",
    });
    return;
  }

  const instance = parseSpecialistInstance({
    id: instanceId,
    blueprintId: body.blueprint.id,
    blueprintVersionPinned: body.blueprint.version,
    domainKind: body.blueprint.domainKind,
    referenceArchetypeId: body.blueprint.referenceArchetypeId,
    displayName: body.displayName ?? body.blueprint.name,
    evolutionChannel: "personal_nurtured",
    playbookIds: [...body.blueprint.playbookIds],
    objectiveVerifierKinds: [...body.blueprint.objectiveVerifierKinds],
    rigorDefault: { ...rigorProfile, updatedAt: nowIso },
    overlayPolicy: body.blueprint.overlayPolicy,
    privacyPolicy,
    trackRecordAgentId:
      body.trackRecordAgentId ?? `agent.${body.blueprint.id}.${instanceId}`,
    marketplace: body.blueprint.marketplace,
    createdAt: nowIso,
    updatedAt: nowIso,
  });

  const entry = registerSpecialistEntry(state, {
    blueprint: body.blueprint,
    instance,
    rigorProfile,
    allowCrossUserExport,
  });

  sendJson(res, 201, {
    specialist: specialistListItem(entry),
  });
}

export async function handlePostAdvisoriesEvaluate(
  req: IncomingMessage,
  res: ServerResponse,
  deps: NextGenBotRouteDeps = {},
): Promise<void> {
  const state = resolveState(deps);
  const maxBody = deps.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const parsedBody = await readJsonBody(req, maxBody);
  if (!parsedBody.ok) {
    sendJson(res, parsedBody.status, {
      error: parsedBody.error,
      code: parsedBody.code,
    });
    return;
  }

  const parsed = EvaluateAdvisoriesBodySchema.safeParse(parsedBody.value);
  if (!parsed.success) {
    sendJson(res, 400, {
      error: "Invalid advisory evaluation request",
      code: "invalid_request",
      issues: zodIssues(parsed.error),
    });
    return;
  }

  const body = parsed.data;
  if (body.instanceId && !state.getSpecialist(body.instanceId)) {
    sendJson(res, 404, {
      error: `Unknown specialist instance: ${body.instanceId}`,
      code: "specialist_not_found",
      instanceId: body.instanceId,
    });
    return;
  }

  const trigger = (body.trigger ?? body.inflectionPoint) as InflectionTrigger;
  const candidates: AdvisoryCandidateRule[] = body.candidates.map((c) => ({
    ruleId: c.ruleId,
    category: c.category,
    title: c.title,
    minRigor: c.minRigor,
    severity: c.severity,
    confidence: c.confidence,
    applicableTriggers: c.applicableTriggers,
    evidence: c.evidence as AdvisoryEvidenceCard,
  }));

  const result = state.advisoryEngine.evaluateInflection({
    trigger,
    projectStage: body.projectStage,
    rigorProfile: (body.rigorProfile ?? body.projectStage) as AdvisoryRigorProfile,
    candidates,
    ...(body.maxCardsPerInflection !== undefined
      ? { maxCardsPerInflection: body.maxCardsPerInflection }
      : {}),
  });

  const routed = {
    interrupt_card: result.cards.filter((c) => c.route === "interrupt_card"),
    drawer_badge: result.cards.filter((c) => c.route === "drawer_badge"),
    silent_coverage_log: result.silentCoverageLog,
  };

  sendJson(res, 200, {
    ...result,
    routed,
    budget: {
      maxCardsPerInflection: result.maxCardsPerInflection,
      surfacedCount: result.cards.length,
      silentCount: result.silentCoverageLog.length,
    },
  });
}

export async function handlePostAdvisoriesDecide(
  req: IncomingMessage,
  res: ServerResponse,
  deps: NextGenBotRouteDeps = {},
): Promise<void> {
  const state = resolveState(deps);
  const maxBody = deps.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const parsedBody = await readJsonBody(req, maxBody);
  if (!parsedBody.ok) {
    sendJson(res, parsedBody.status, {
      error: parsedBody.error,
      code: parsedBody.code,
    });
    return;
  }

  const parsed = DecideAdvisoryBodySchema.safeParse(parsedBody.value);
  if (!parsed.success) {
    sendJson(res, 400, {
      error: "Invalid advisory decision request",
      code: "invalid_request",
      issues: zodIssues(parsed.error),
    });
    return;
  }

  const body = parsed.data;
  if (body.instanceId && !state.getSpecialist(body.instanceId)) {
    sendJson(res, 404, {
      error: `Unknown specialist instance: ${body.instanceId}`,
      code: "specialist_not_found",
      instanceId: body.instanceId,
    });
    return;
  }

  const record = state.advisoryEngine.recordDeveloperDecision({
    ruleId: body.ruleId,
    decision: mapApiDecision(body.decision),
    projectStage: body.projectStage,
    ...(body.reason !== undefined ? { reason: body.reason } : {}),
    ...(body.category !== undefined ? { category: body.category } : {}),
  });

  const preference = state.advisoryEngine.getRulePreferenceStats(body.ruleId);
  sendJson(res, 200, {
    decision: record,
    apiDecision: body.decision,
    cardId: body.cardId ?? null,
    suppressedForStage: state.advisoryEngine.isSuppressedForStage(
      body.ruleId,
      body.projectStage,
    ),
    preference,
  });
}

export function handleGetExperience(
  _req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  deps: NextGenBotRouteDeps = {},
): void {
  const state = resolveState(deps);
  const instanceId = url.searchParams.get("instanceId")?.trim() ?? "";
  if (!instanceId) {
    sendJson(res, 400, {
      error: "instanceId query parameter is required",
      code: "invalid_request",
      issues: [{ path: "instanceId", message: "Required" }],
    });
    return;
  }

  const entry = state.getSpecialist(instanceId);
  if (!entry) {
    sendJson(res, 404, {
      error: `Unknown specialist instance: ${instanceId}`,
      code: "specialist_not_found",
      instanceId,
    });
    return;
  }

  const query = url.searchParams.get("query")?.trim() ?? "";
  const blueprint = entry.experience.getBlueprintLayer();
  const team = entry.experience.getTeamLayer();
  const priv = entry.experience.getPrivateLayer();
  const active = entry.experience.resolveActiveUnits();

  const overlay = {
    allowCrossUserExport: entry.experience.getAllowCrossUserExport(),
    blueprint: {
      version: blueprint.version,
      unitCount: blueprint.units.length,
      units: blueprint.units,
    },
    team: team
      ? { orgId: team.orgId, unitCount: team.units.length, units: team.units }
      : null,
    private: {
      unitCount: priv.units.length,
      suppressedUnitIds: priv.suppressedUnitIds,
      units: priv.units,
    },
    activeUnitCount: active.length,
    activeUnits: active,
  };

  if (query) {
    const domainTags = url.searchParams.getAll("domainTag");
    const stackTags = url.searchParams.getAll("stackTag");
    const recall = entry.experience.recallForKickoff({
      taskSummary: query,
      domainTags,
      stackTags,
    });
    sendJson(res, 200, {
      instanceId,
      overlay,
      recall,
    });
    return;
  }

  sendJson(res, 200, {
    instanceId,
    overlay,
  });
}

export async function handlePostExperienceExport(
  req: IncomingMessage,
  res: ServerResponse,
  deps: NextGenBotRouteDeps = {},
): Promise<void> {
  const state = resolveState(deps);
  const maxBody = deps.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const parsedBody = await readJsonBody(req, maxBody);
  if (!parsedBody.ok) {
    sendJson(res, parsedBody.status, {
      error: parsedBody.error,
      code: parsedBody.code,
    });
    return;
  }

  const parsed = ExportExperienceBodySchema.safeParse(parsedBody.value);
  if (!parsed.success) {
    sendJson(res, 400, {
      error: "Invalid experience export request",
      code: "invalid_request",
      issues: zodIssues(parsed.error),
    });
    return;
  }

  const body = parsed.data;
  const entry = state.getSpecialist(body.instanceId);
  if (!entry) {
    sendJson(res, 404, {
      error: `Unknown specialist instance: ${body.instanceId}`,
      code: "specialist_not_found",
      instanceId: body.instanceId,
    });
    return;
  }

  const allowCrossUserExport =
    entry.privacyPolicy.allowCrossUserExport === true &&
    entry.experience.getAllowCrossUserExport() === true;

  if (body.optInConfirmed !== true || !allowCrossUserExport) {
    sendJson(res, 403, {
      error:
        "Experience export blocked: explicit opt-in and allowCrossUserExport are required (default-local privacy)",
      code: "privacy_export_blocked",
      optInConfirmed: body.optInConfirmed === true,
      allowCrossUserExport,
    });
    return;
  }

  try {
    const result = entry.experience.exportShareablePack({
      optInConfirmed: true,
      ...(body.includePrivateUnits !== undefined
        ? { includePrivateUnits: body.includePrivateUnits }
        : {}),
    });
    sendJson(res, 200, {
      instanceId: body.instanceId,
      exported: result.exported,
      rejected: result.rejected,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    sendJson(res, 403, {
      error: message,
      code: "privacy_export_blocked",
    });
  }
}

export function handleGetTrackRecord(
  _req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  deps: NextGenBotRouteDeps = {},
): void {
  const state = resolveState(deps);
  const instanceId = url.searchParams.get("instanceId")?.trim() ?? "";
  const agentIdParam = url.searchParams.get("agentId")?.trim() ?? "";

  let agentId = agentIdParam;
  if (instanceId) {
    const entry = state.getSpecialist(instanceId);
    if (!entry) {
      sendJson(res, 404, {
        error: `Unknown specialist instance: ${instanceId}`,
        code: "specialist_not_found",
        instanceId,
      });
      return;
    }
    agentId = entry.instance.trackRecordAgentId ?? entry.instance.id;
  }

  if (!agentId) {
    sendJson(res, 400, {
      error: "instanceId or agentId query parameter is required",
      code: "invalid_request",
      issues: [
        {
          path: "instanceId",
          message: "instanceId or agentId is required",
        },
      ],
    });
    return;
  }

  const receipts = state.receiptsByAgentId.get(agentId) ?? [];
  const aggregate = state.trackRecordService.aggregateTrackRecord(
    agentId,
    receipts,
    {
      signingSecret: state.signingSecret,
      now: state.now(),
    },
  );

  sendJson(res, 200, {
    trackRecord: toAgentTrackRecordView(aggregate),
    signedReceiptCount: receipts.length,
  });
}

export async function handlePostTrackRecordReceipt(
  req: IncomingMessage,
  res: ServerResponse,
  deps: NextGenBotRouteDeps = {},
): Promise<void> {
  const state = resolveState(deps);
  const maxBody = deps.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const parsedBody = await readJsonBody(req, maxBody);
  if (!parsedBody.ok) {
    sendJson(res, parsedBody.status, {
      error: parsedBody.error,
      code: parsedBody.code,
    });
    return;
  }

  const parsed = RecordDeliveryReceiptBodySchema.safeParse(parsedBody.value);
  if (!parsed.success) {
    sendJson(res, 400, {
      error: "Invalid delivery receipt request",
      code: "invalid_request",
      issues: zodIssues(parsed.error),
    });
    return;
  }

  const body = parsed.data;
  let agentId = body.agentId;
  if (body.instanceId) {
    const entry = state.getSpecialist(body.instanceId);
    if (!entry) {
      sendJson(res, 404, {
        error: `Unknown specialist instance: ${body.instanceId}`,
        code: "specialist_not_found",
        instanceId: body.instanceId,
      });
      return;
    }
    agentId = entry.instance.trackRecordAgentId ?? entry.instance.id;
  }

  if (!agentId) {
    sendJson(res, 400, {
      error: "agentId or instanceId is required",
      code: "invalid_request",
    });
    return;
  }

  const objective = body.objective as ObjectiveVerdictSignals;
  const input: DeliveryReceiptInput = {
    receiptId: body.receiptId,
    agentId,
    deliveredAt: body.deliveredAt,
    userId: body.userId,
    projectId: body.projectId,
    isSandboxSelfTest: body.isSandboxSelfTest,
    domainTags: [...body.domainTags],
    problemCategory: body.problemCategory,
    approachSummary: body.approachSummary,
    tokensUsed: body.tokensUsed,
    objective,
    passAt1: body.passAt1,
  };

  let signed: SignedDeliveryReceipt;
  try {
    signed = state.trackRecordService.createSignedDeliveryReceipt(
      input,
      state.signingSecret,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    sendJson(res, 400, {
      error: message,
      code: "invalid_objective_signals",
    });
    return;
  }

  const verified = state.trackRecordService.verifyDeliveryReceipt(
    signed,
    state.signingSecret,
  );
  if (!verified.ok) {
    sendJson(res, 400, {
      error: `Delivery receipt failed verification: ${verified.reason}`,
      code: "receipt_verification_failed",
      reason: verified.reason,
    });
    return;
  }

  const bucket = state.receiptsByAgentId.get(agentId) ?? [];
  bucket.push(signed);
  state.receiptsByAgentId.set(agentId, bucket);

  sendJson(res, 201, {
    receipt: signed,
    verified: true,
    signedReceiptCount: bucket.length,
  });
}

// ---------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------

/**
 * Register Next-Gen Bot localhost HTTP routes on a local-api router.
 * Additive only — does not replace existing registrations.
 * Returns the shared mutable state (handy for tests / seeding units).
 */
export function registerNextGenBotRoutes(
  router: LocalApiRouteRegistrar,
  deps: NextGenBotRouteDeps = {},
): NextGenBotRouteState {
  const state = resolveState(deps);
  const bound: NextGenBotRouteDeps = { ...deps, state };

  router.register("GET", NEXT_GEN_BOT_SPECIALISTS_PATH, (req, res) =>
    handleGetSpecialists(req, res, bound),
  );
  router.register("POST", NEXT_GEN_BOT_SPECIALISTS_PATH, (req, res) =>
    handlePostSpecialists(req, res, bound),
  );
  router.register("POST", NEXT_GEN_BOT_ADVISORIES_EVALUATE_PATH, (req, res) =>
    handlePostAdvisoriesEvaluate(req, res, bound),
  );
  router.register("POST", NEXT_GEN_BOT_ADVISORIES_DECIDE_PATH, (req, res) =>
    handlePostAdvisoriesDecide(req, res, bound),
  );
  router.register("GET", NEXT_GEN_BOT_EXPERIENCE_PATH, (req, res, url) =>
    handleGetExperience(req, res, url, bound),
  );
  router.register("POST", NEXT_GEN_BOT_EXPERIENCE_EXPORT_PATH, (req, res) =>
    handlePostExperienceExport(req, res, bound),
  );
  router.register("GET", NEXT_GEN_BOT_TRACK_RECORD_PATH, (req, res, url) =>
    handleGetTrackRecord(req, res, url, bound),
  );
  router.register("POST", NEXT_GEN_BOT_TRACK_RECORD_RECEIPT_PATH, (req, res) =>
    handlePostTrackRecordReceipt(req, res, bound),
  );

  return state;
}

/** Re-export for tests that want to sign receipts with the same helper. */
export { createSignedDeliveryReceipt };
