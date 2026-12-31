/**
 * Next-Gen Bot M2-A — Unified Specialist Runtime
 *
 * End-to-end backend lifecycle for a Specialist Agent:
 * Blueprint → Instance → Kickoff recall → Inflection advisory →
 * Engagement distillation + signed DeliveryReceipt → non-destructive
 * Blueprint upgrade → Marketplace packaging (opt-in privacy gate).
 *
 * Reconciles minor field-name differences across M1 Tracks 1–4 via
 * typed adapter helpers without mutating those modules.
 *
 * Never hardcode or log real API keys / secrets.
 */
import { createHash, randomUUID } from "node:crypto";

import {
  auditExperiencePrivacy,
  distillTrajectoryToExperience,
  ExperienceUnitSchema,
  promoteExperienceUnit,
  redactForExperience,
  type ExperienceUnit,
} from "../harness/experience-distiller.js";
import type { CodingTrajectoryRecord } from "../harness/trajectory-store.js";

import {
  DEFAULT_PRIVACY_CONTRIBUTION_POLICY,
  DEFAULT_PROJECT_RIGOR_PROFILE,
  parseProjectRigorProfile,
  parseSpecialistBlueprint,
  parseSpecialistInstance,
  type AdvisoryDecision as ContractAdvisoryDecision,
  type AdvisoryInflectionPoint,
  type PrivacyContributionPolicy,
  type ProjectRigorLevel,
  type ProjectRigorProfile,
  type SpecialistBlueprint,
  type SpecialistInstance,
} from "./contracts.js";
import {
  ExperienceStore,
  type ExperienceRecallResult,
  type KickoffRecallQuery,
} from "./experience-store.js";
import {
  createProactiveAdvisoryEngine,
  INFLECTION_TRIGGERS,
  type AdvisoryCandidateRule,
  type AdvisoryEvaluationResult,
  type DeveloperDecision,
  type DeveloperDecisionRecord,
  type EvaluateInflectionInput,
  type InflectionTrigger,
  type ProactiveAdvisoryEngine,
  type ProjectRigorProfile as EngineRigorLevel,
  type ProjectStage,
  type RecordDeveloperDecisionInput,
} from "./proactive-advisory-engine.js";
import {
  createVerifiedTrackRecordService,
  type AggregatedTrackRecord,
  type DeliveryReceiptInput,
  type MarketplaceListingMetadata as TrackRecordMarketplaceMetadata,
  type MarketplaceLicenseModel,
  type ObjectiveVerdictSignals,
  type SignedDeliveryReceipt,
  type VerifiedTrackRecordService,
} from "./verified-track-record.js";

export type { CodingTrajectoryRecord };

// ---------------------------------------------------------------------------
// Adapter helpers — reconcile Track 1 contracts ↔ Tracks 2–4 local types
// ---------------------------------------------------------------------------

/** Human decision aliases used by product copy vs ledger enums. */
export type AdvisoryDecisionKindAlias =
  | "accept"
  | "dismiss"
  | "defer"
  | DeveloperDecision;

const DECISION_ALIAS_MAP: Readonly<
  Record<AdvisoryDecisionKindAlias, DeveloperDecision>
> = {
  accept: "accepted",
  accepted: "accepted",
  dismiss: "dismissed",
  dismissed: "dismissed",
  defer: "deferred",
  deferred: "deferred",
};

export function normalizeAdvisoryDecisionKind(
  decision: AdvisoryDecisionKindAlias,
): DeveloperDecision {
  const mapped = DECISION_ALIAS_MAP[decision];
  if (!mapped) {
    throw new Error(`Unknown advisory decision kind: ${String(decision)}`);
  }
  return mapped;
}

/**
 * contracts.ProjectRigorProfile is an object; the advisory engine uses a
 * string level (`prototype` | `mvp` | `production`).
 */
export function toEngineRigorLevel(
  rigor: ProjectRigorProfile | ProjectRigorLevel | EngineRigorLevel | undefined,
  fallback: EngineRigorLevel = "mvp",
): EngineRigorLevel {
  if (rigor === undefined || rigor === null) return fallback;
  if (typeof rigor === "string") {
    if (rigor === "prototype" || rigor === "mvp" || rigor === "production") {
      return rigor;
    }
    throw new Error(`Invalid rigor level: ${rigor}`);
  }
  const level = rigor.level;
  if (level === "prototype" || level === "mvp" || level === "production") {
    return level;
  }
  return fallback;
}

export function toProjectStage(
  rigor: ProjectRigorProfile | ProjectRigorLevel | EngineRigorLevel | string | undefined,
  fallback: ProjectStage = "mvp",
): ProjectStage {
  if (typeof rigor === "string") {
    if (rigor === "prototype" || rigor === "mvp" || rigor === "production") {
      return rigor;
    }
    // Free-form stage labels from contracts — coerce known ladder values only.
    const lower = rigor.trim().toLowerCase();
    if (lower === "prototype" || lower === "mvp" || lower === "production") {
      return lower;
    }
    return fallback;
  }
  if (rigor && typeof rigor === "object" && "projectStage" in rigor) {
    return toProjectStage(rigor.projectStage, toEngineRigorLevel(rigor, fallback));
  }
  return toEngineRigorLevel(rigor as ProjectRigorProfile | undefined, fallback);
}

export function ensureRigorProfile(
  input?: Partial<ProjectRigorProfile> | ProjectRigorLevel | EngineRigorLevel,
): ProjectRigorProfile {
  if (input === undefined) {
    return { ...DEFAULT_PROJECT_RIGOR_PROFILE };
  }
  if (typeof input === "string") {
    return parseProjectRigorProfile({
      level: input,
      projectStage: input,
    });
  }
  return parseProjectRigorProfile({
    ...DEFAULT_PROJECT_RIGOR_PROFILE,
    ...input,
    level: input.level ?? DEFAULT_PROJECT_RIGOR_PROFILE.level,
    projectStage:
      input.projectStage ??
      input.level ??
      DEFAULT_PROJECT_RIGOR_PROFILE.projectStage,
  });
}

export function isInflectionPoint(
  value: string,
): value is InflectionTrigger & AdvisoryInflectionPoint {
  return (INFLECTION_TRIGGERS as readonly string[]).includes(value);
}

/** Map contracts DeliveryReceipt-ish fields → Track 4 DeliveryReceiptInput. */
export function toDeliveryReceiptInput(
  input: EngagementReceiptInput,
  defaults: { agentId: string; deliveredAt: string },
): DeliveryReceiptInput {
  const objective = normalizeObjectiveSignals(input.objective ?? input.objectiveSignals);
  return {
    receiptId: input.receiptId ?? input.id ?? `rcpt_${randomUUID().replace(/-/gu, "")}`,
    agentId: input.agentId ?? defaults.agentId,
    deliveredAt: input.deliveredAt ?? defaults.deliveredAt,
    userId: input.userId ?? input.userFingerprint ?? "user_local",
    projectId: input.projectId ?? input.projectFingerprint ?? "proj_local",
    isSandboxSelfTest:
      input.isSandboxSelfTest ?? input.sandboxSelfTest ?? false,
    domainTags: [...(input.domainTags ?? [])],
    problemCategory: input.problemCategory,
    approachSummary: input.approachSummary,
    tokensUsed: input.tokensUsed ?? 0,
    objective,
    passAt1: input.passAt1 ?? true,
  };
}

function normalizeObjectiveSignals(
  raw:
    | ObjectiveVerdictSignals
    | Partial<ObjectiveVerdictSignals>
    | undefined,
): ObjectiveVerdictSignals {
  return {
    ciPassed: raw?.ciPassed === true,
    testsPassed: raw?.testsPassed === true,
    verifierPassed: raw?.verifierPassed === true,
    userAccepted: raw?.userAccepted === true,
    zeroRollback: raw?.zeroRollback === true,
  };
}

// ---------------------------------------------------------------------------
// Public runtime types
// ---------------------------------------------------------------------------

export type DomainMentalModelSummary = {
  domainKind: string;
  playbookIds: string[];
  objectiveVerifierKinds: string[];
  /** Condensed domain/stack tags derived from active experience overlay. */
  domainTags: string[];
  /** One-line operator summary for prompt injection. */
  summary: string;
};

export type CreateInstanceOptions = {
  instanceId?: string;
  displayName?: SpecialistInstance["displayName"];
  rigor?: Partial<ProjectRigorProfile> | ProjectRigorLevel;
  privacyPolicy?: Partial<PrivacyContributionPolicy>;
  /** Seed curated experience into the blueprint overlay layer. */
  blueprintExperienceUnits?: readonly ExperienceUnit[];
  teamExperienceUnits?: readonly ExperienceUnit[];
  teamOrgId?: string | null;
  privateExperienceUnits?: readonly ExperienceUnit[];
  suppressedUnitIds?: readonly string[];
  domainMentalModel?: Partial<DomainMentalModelSummary>;
  /** Synthetic/local HMAC secret for DeliveryReceipt signing (never a real key). */
  signingSecret?: string;
  workforceDefinitionId?: string;
  evolutionChannel?: SpecialistInstance["evolutionChannel"];
  now?: () => string;
  maxCardsPerInflection?: number;
};

export type KickoffPromptQuery = KickoffRecallQuery & {
  /** Optional free-text user query (aliased to taskSummary). */
  query?: string;
};

export type KickoffPromptSection = {
  section: string;
  experienceUnits: ExperienceUnit[];
  scores: number[];
  mentalModel: DomainMentalModelSummary;
  rigor: ProjectRigorProfile;
  injection: string;
};

export type EvaluateInflectionRuntimeInput = {
  trigger: InflectionTrigger | AdvisoryInflectionPoint;
  /** Stage for dismissal ledger; defaults to instance rigor.projectStage. */
  projectStage?: ProjectStage | string;
  /** Effective rigor; accepts contracts object or engine string level. */
  rigorProfile?: ProjectRigorProfile | ProjectRigorLevel | EngineRigorLevel;
  candidates: readonly AdvisoryCandidateRule[];
  maxCardsPerInflection?: number;
};

export type RecordAdvisoryDecisionInput = {
  ruleId: string;
  decision: AdvisoryDecisionKindAlias;
  projectStage?: ProjectStage | string;
  reason?: string;
  category?: string;
  cardId?: string;
  id?: string;
};

/** Contracts-shaped decision aliases accepted at the runtime boundary. */
export type EngagementReceiptInput = {
  receiptId?: string;
  id?: string;
  agentId?: string;
  deliveredAt?: string;
  userId?: string;
  /** contracts.ts field alias */
  userFingerprint?: string;
  projectId?: string;
  /** contracts.ts field alias */
  projectFingerprint?: string;
  isSandboxSelfTest?: boolean;
  /** contracts.ts field alias */
  sandboxSelfTest?: boolean;
  domainTags?: string[];
  problemCategory: string;
  approachSummary: string;
  tokensUsed?: number;
  objective?: Partial<ObjectiveVerdictSignals>;
  /** contracts.ts field alias */
  objectiveSignals?: Partial<ObjectiveVerdictSignals>;
  passAt1?: boolean;
};

export type RecordEngagementOutcomeInput = {
  /** Pre-built experience units to upsert into the private overlay. */
  units?: readonly ExperienceUnit[];
  /**
   * Optional trajectory record — distilled via `experience-distiller`
   * when units are not fully provided.
   */
  trajectory?: CodingTrajectoryRecord;
  /** Objective delivery receipt fields (never LLM self-claims). */
  receipt: EngagementReceiptInput;
  signingSecret?: string;
  /** Promote distilled candidates that clear confidence thresholds. */
  promote?: boolean;
};

export type RecordEngagementOutcomeResult = {
  distilledUnits: ExperienceUnit[];
  receipt: SignedDeliveryReceipt;
  trackRecord: AggregatedTrackRecord;
};

export type UpgradeBlueprintOptions = {
  /** Optional replacement curated experience pack for the new Blueprint version. */
  blueprintExperienceUnits?: readonly ExperienceUnit[];
  /** When set, replaces domain mental model fields derived from the blueprint. */
  domainMentalModel?: Partial<DomainMentalModelSummary>;
};

export type MarketplacePackageOptions = {
  /** Hard privacy gate — must be exactly true. */
  optInConfirmed: boolean;
  includePrivateUnits?: boolean;
  pricingTier?: TrackRecordMarketplaceMetadata["pricingTier"];
  licenseModel?: MarketplaceLicenseModel;
  revenueShareBps?: number;
  signingSecret?: string;
};

export type MarketplacePackageResult = {
  instanceId: string;
  blueprintId: string | null;
  blueprintVersion: string | null;
  experiencePack: ExperienceUnit[];
  caseCards: AggregatedTrackRecord["caseCards"];
  trackRecord: AggregatedTrackRecord;
  /** Reserved Marketplace 2.0 monetization / licensing metadata. */
  marketplace: {
    pricingTier?: TrackRecordMarketplaceMetadata["pricingTier"];
    licenseModel?: MarketplaceLicenseModel;
    revenueShareBps?: number;
  };
  privacyAudit: { ok: true; auditedUnitCount: number };
};

export type NextGenSpecialistRuntimeOptions = {
  defaultSigningSecret?: string;
  now?: () => string;
  maxCardsPerInflection?: number;
};

type InstanceState = {
  instance: SpecialistInstance;
  blueprint: SpecialistBlueprint | null;
  store: ExperienceStore;
  advisory: ProactiveAdvisoryEngine;
  trackRecord: VerifiedTrackRecordService;
  receipts: SignedDeliveryReceipt[];
  mentalModel: DomainMentalModelSummary;
  signingSecret: string;
  now: () => string;
};

const DEFAULT_FAKE_SIGNING_SECRET =
  "FAKE_TEST_SIGNING_SECRET_DO_NOT_USE_next_gen_runtime";

// ---------------------------------------------------------------------------
// Runtime
// ---------------------------------------------------------------------------

export class NextGenSpecialistRuntime {
  private readonly instances = new Map<string, InstanceState>();
  private readonly defaultSigningSecret: string;
  private readonly defaultNow: () => string;
  private readonly defaultMaxCards: number | undefined;

  constructor(options: NextGenSpecialistRuntimeOptions = {}) {
    this.defaultSigningSecret =
      options.defaultSigningSecret ?? DEFAULT_FAKE_SIGNING_SECRET;
    this.defaultNow = options.now ?? (() => new Date().toISOString());
    this.defaultMaxCards = options.maxCardsPerInflection;
  }

  /**
   * Instantiate a Specialist from a Blueprint with default-local privacy
   * (`allowCrossUserExport: false`) and an active ProjectRigorProfile.
   */
  createInstance(
    blueprintInput: SpecialistBlueprint | unknown,
    options: CreateInstanceOptions = {},
  ): SpecialistInstance {
    const blueprint = parseSpecialistBlueprint(blueprintInput);
    const now = options.now ?? this.defaultNow;
    const timestamp = now();
    const rigorDefault = options.rigor
      ? ensureRigorProfile(options.rigor)
      : { ...DEFAULT_PROJECT_RIGOR_PROFILE };

    const privacyPolicy = {
      ...DEFAULT_PRIVACY_CONTRIBUTION_POLICY,
      ...blueprint.privacyPolicy,
      ...options.privacyPolicy,
      allowCrossUserExport: false,
    };

    const instanceId =
      options.instanceId ??
      `inst_${blueprint.id}_${createHash("sha256")
        .update(`${blueprint.id}:${blueprint.version}:${timestamp}`)
        .digest("hex")
        .slice(0, 12)}`;

    const instance = parseSpecialistInstance({
      id: instanceId,
      blueprintId: blueprint.id,
      blueprintVersionPinned: blueprint.version,
      workforceDefinitionId: options.workforceDefinitionId,
      domainKind: blueprint.domainKind,
      referenceArchetypeId: blueprint.referenceArchetypeId,
      displayName: options.displayName ?? blueprint.name,
      evolutionChannel: options.evolutionChannel ?? "personal_nurtured",
      playbookIds: [...blueprint.playbookIds],
      objectiveVerifierKinds: [...blueprint.objectiveVerifierKinds],
      rigorDefault,
      overlayPolicy: blueprint.overlayPolicy,
      privacyPolicy,
      trackRecordAgentId: instanceId,
      createdAt: timestamp,
      updatedAt: timestamp,
    });

    const store = new ExperienceStore({
      allowCrossUserExport: false,
      blueprintLayer: {
        version: blueprint.version,
        units: [...(options.blueprintExperienceUnits ?? [])].map((u) =>
          ExperienceUnitSchema.parse(u),
        ),
      },
      teamLayer:
        options.teamExperienceUnits !== undefined
          ? {
              orgId: options.teamOrgId ?? null,
              units: [...options.teamExperienceUnits].map((u) =>
                ExperienceUnitSchema.parse(u),
              ),
            }
          : null,
      privateLayer: {
        units: [...(options.privateExperienceUnits ?? [])].map((u) =>
          ExperienceUnitSchema.parse(u),
        ),
        suppressedUnitIds: [...(options.suppressedUnitIds ?? [])],
      },
    });

    const mentalModel = buildDomainMentalModel({
      domainKind: instance.domainKind,
      playbookIds: instance.playbookIds,
      objectiveVerifierKinds: instance.objectiveVerifierKinds,
      store,
      ...(options.domainMentalModel
        ? { override: options.domainMentalModel }
        : {}),
    });

    const maxCards =
      options.maxCardsPerInflection ?? this.defaultMaxCards;
    const state: InstanceState = {
      instance,
      blueprint,
      store,
      advisory: createProactiveAdvisoryEngine({
        now,
        ...(maxCards !== undefined
          ? { maxCardsPerInflection: maxCards }
          : {}),
      }),
      trackRecord: createVerifiedTrackRecordService(),
      receipts: [],
      mentalModel,
      signingSecret: options.signingSecret ?? this.defaultSigningSecret,
      now,
    };

    this.instances.set(instanceId, state);
    return cloneInstance(instance);
  }

  getInstance(instanceId: string): SpecialistInstance | null {
    const state = this.instances.get(instanceId);
    return state ? cloneInstance(state.instance) : null;
  }

  /** Expose overlay store for advanced callers / tests (read-mostly). */
  getExperienceStore(instanceId: string): ExperienceStore {
    return this.require(instanceId).store;
  }

  getAdvisoryEngine(instanceId: string): ProactiveAdvisoryEngine {
    return this.require(instanceId).advisory;
  }

  getDomainMentalModel(instanceId: string): DomainMentalModelSummary {
    return { ...this.require(instanceId).mentalModel };
  }

  /**
   * Assemble a structured kickoff prompt block: top relevant experience units
   * + Domain Mental Model + active rigor — ready for workforce-agent-assemble
   * or any coding harness injection.
   */
  assembleKickoffPromptSection(
    instanceId: string,
    query: KickoffPromptQuery | string = {},
  ): KickoffPromptSection {
    const state = this.require(instanceId);
    let normalized: KickoffRecallQuery;
    if (typeof query === "string") {
      normalized = { taskSummary: query };
    } else {
      const taskSummary = query.taskSummary ?? query.query;
      normalized = {
        ...(query.domainTags !== undefined
          ? { domainTags: query.domainTags }
          : {}),
        ...(query.stackTags !== undefined
          ? { stackTags: query.stackTags }
          : {}),
        ...(query.maxResults !== undefined
          ? { maxResults: query.maxResults }
          : {}),
        ...(query.minConfidence !== undefined
          ? { minConfidence: query.minConfidence }
          : {}),
        ...(taskSummary !== undefined ? { taskSummary } : {}),
      };
    }

    const recalled = state.store.recallForKickoff(normalized);
    const rigor = state.instance.rigorDefault;
    const mentalModel = refreshMentalModel(state);

    const section = [
      "## Next-Gen Specialist Kickoff Context",
      "",
      `### Specialist`,
      `- instanceId: \`${state.instance.id}\``,
      `- blueprint: \`${state.instance.blueprintId ?? "none"}@${state.instance.blueprintVersionPinned ?? "?"}\``,
      `- domainKind: ${state.instance.domainKind}`,
      "",
      `### Active Rigor Profile`,
      `- level: ${rigor.level}`,
      `- projectStage: ${rigor.projectStage}`,
      rigor.milestoneLabel
        ? `- milestone: ${rigor.milestoneLabel.en} / ${rigor.milestoneLabel.zh}`
        : null,
      "",
      `### Domain Mental Model`,
      `- ${mentalModel.summary}`,
      `- playbooks: ${mentalModel.playbookIds.length > 0 ? mentalModel.playbookIds.join(", ") : "(none)"}`,
      `- verifiers: ${mentalModel.objectiveVerifierKinds.join(", ")}`,
      `- domainTags: ${mentalModel.domainTags.length > 0 ? mentalModel.domainTags.join(", ") : "(none)"}`,
      "",
      recalled.injection ||
        "## Recalled Experience Units\n\n_(no matching units above confidence floor)_",
    ]
      .filter((line) => line !== null)
      .join("\n");

    return {
      section,
      experienceUnits: recalled.units,
      scores: recalled.scores,
      mentalModel,
      rigor: { ...rigor },
      injection: recalled.injection,
    };
  }

  /**
   * High-precision pitfall recall when the agent hits a bug / dead-end.
   * `errorSignature` may be a string or a structured query.
   */
  recallOnError(
    instanceId: string,
    errorSignature:
      | string
      | {
          errorSignature: string;
          failingTool?: string;
          domainTags?: readonly string[];
          maxResults?: number;
        },
  ): ExperienceRecallResult {
    const state = this.require(instanceId);
    const query =
      typeof errorSignature === "string"
        ? { errorSignature }
        : errorSignature;
    return state.store.recallForError(query);
  }

  /**
   * Evaluate advisory candidates across the 5 inflection points with
   * mandatory 4-part Evidence Cards, rigor filtering, anti-noise budget,
   * and dismissal ledger suppression.
   */
  evaluateInflection(
    instanceId: string,
    input: EvaluateInflectionRuntimeInput,
  ): AdvisoryEvaluationResult {
    const state = this.require(instanceId);
    if (!isInflectionPoint(input.trigger)) {
      throw new Error(`Unknown inflection trigger: ${String(input.trigger)}`);
    }

    const projectStage = toProjectStage(
      input.projectStage ?? state.instance.rigorDefault.projectStage,
      toEngineRigorLevel(state.instance.rigorDefault),
    );
    const rigorProfile = toEngineRigorLevel(
      input.rigorProfile ?? state.instance.rigorDefault,
      projectStage,
    );

    const engineInput: EvaluateInflectionInput = {
      trigger: input.trigger,
      projectStage,
      rigorProfile,
      candidates: input.candidates,
      ...(input.maxCardsPerInflection !== undefined
        ? { maxCardsPerInflection: input.maxCardsPerInflection }
        : {}),
    };
    return state.advisory.evaluateInflection(engineInput);
  }

  /**
   * Record accept | dismiss | defer (aliases accepted) into the dismissal
   * ledger and preference compounding weights.
   */
  recordAdvisoryDecision(
    instanceId: string,
    decision: RecordAdvisoryDecisionInput | ContractAdvisoryDecision,
  ): DeveloperDecisionRecord {
    const state = this.require(instanceId);
    const kind = normalizeAdvisoryDecisionKind(
      ("decision" in decision
        ? decision.decision
        : "accepted") as AdvisoryDecisionKindAlias,
    );
    const projectStage = toProjectStage(
      decision.projectStage ?? state.instance.rigorDefault.projectStage,
      toEngineRigorLevel(state.instance.rigorDefault),
    );

    const payload: RecordDeveloperDecisionInput = {
      ruleId: decision.ruleId,
      decision: kind,
      projectStage,
      ...(decision.reason !== undefined ? { reason: decision.reason } : {}),
      ...("category" in decision && decision.category !== undefined
        ? { category: decision.category }
        : {}),
    };

    return state.advisory.recordDeveloperDecision(payload);
  }

  /**
   * Post-engagement: distill ExperienceUnits into the private overlay
   * (redaction + privacy audit), issue a signed DeliveryReceipt, and
   * return the aggregated anti-gaming track record.
   */
  recordEngagementOutcome(
    instanceId: string,
    outcome: RecordEngagementOutcomeInput,
  ): RecordEngagementOutcomeResult {
    const state = this.require(instanceId);
    const timestamp = state.now();
    const distilledUnits: ExperienceUnit[] = [];

    if (outcome.trajectory) {
      const distilled = distillTrajectoryToExperience(outcome.trajectory, {
        now: timestamp,
      });
      if (distilled) {
        const unit =
          outcome.promote === false
            ? distilled
            : promoteExperienceUnit(distilled);
        distilledUnits.push(unit);
      }
    }

    for (const raw of outcome.units ?? []) {
      const scrubbed = scrubExperienceUnit(raw);
      const audit = auditExperiencePrivacy(scrubbed);
      if (!audit.ok) {
        throw new Error(
          `recordEngagementOutcome refused: privacy audit failed (${audit.violations.join(", ")})`,
        );
      }
      const unit =
        outcome.promote === false ? scrubbed : promoteExperienceUnit(scrubbed);
      distilledUnits.push(unit);
    }

    for (const unit of distilledUnits) {
      state.store.upsertPrivateUnit(unit);
    }

    const receiptInput = toDeliveryReceiptInput(outcome.receipt, {
      agentId: state.instance.trackRecordAgentId ?? state.instance.id,
      deliveredAt: timestamp,
    });
    const signingSecret = outcome.signingSecret ?? state.signingSecret;
    const receipt = state.trackRecord.createSignedDeliveryReceipt(
      receiptInput,
      signingSecret,
    );
    state.receipts.push(receipt);

    const trackRecord = state.trackRecord.aggregateTrackRecord(
      receipt.agentId,
      state.receipts,
      { signingSecret, now: timestamp },
    );

    state.instance = parseSpecialistInstance({
      ...state.instance,
      updatedAt: timestamp,
    });
    refreshMentalModel(state);

    return { distilledUnits, receipt, trackRecord };
  }

  /**
   * Non-destructive Blueprint upgrade: replace blueprint layer / metadata
   * while preserving 100% of private overlay units, suppressedUnitIds, and
   * personal advisory preference weights (same advisory engine instance).
   */
  upgradeBlueprint(
    instanceId: string,
    nextBlueprintInput: SpecialistBlueprint | unknown,
    options: UpgradeBlueprintOptions = {},
  ): SpecialistInstance {
    const state = this.require(instanceId);
    const nextBlueprint = parseSpecialistBlueprint(nextBlueprintInput);
    const timestamp = state.now();

    const privateBefore = state.store.getPrivateLayer();
    const preferenceSnapshot = snapshotPreferenceWeights(state.advisory);

    state.store.upgradeBlueprintLayer({
      version: nextBlueprint.version,
      units: [...(options.blueprintExperienceUnits ?? [])].map((u) =>
        ExperienceUnitSchema.parse(u),
      ),
    });

    const privateAfter = state.store.getPrivateLayer();
    if (
      privateAfter.units.length !== privateBefore.units.length ||
      privateAfter.suppressedUnitIds.join("\0") !==
        privateBefore.suppressedUnitIds.join("\0") ||
      !sameUnitIds(privateBefore.units, privateAfter.units)
    ) {
      throw new Error(
        "upgradeBlueprint invariant violated: private overlay mutated",
      );
    }

    // Preference weights live on the advisory engine — never recreate it.
    const preferenceAfter = snapshotPreferenceWeights(state.advisory);
    if (JSON.stringify(preferenceSnapshot) !== JSON.stringify(preferenceAfter)) {
      throw new Error(
        "upgradeBlueprint invariant violated: advisory preference weights mutated",
      );
    }

    state.blueprint = nextBlueprint;
    state.instance = parseSpecialistInstance({
      ...state.instance,
      blueprintId: nextBlueprint.id,
      blueprintVersionPinned: nextBlueprint.version,
      domainKind: nextBlueprint.domainKind,
      referenceArchetypeId:
        nextBlueprint.referenceArchetypeId ?? state.instance.referenceArchetypeId,
      playbookIds: [...nextBlueprint.playbookIds],
      objectiveVerifierKinds: [...nextBlueprint.objectiveVerifierKinds],
      overlayPolicy: nextBlueprint.overlayPolicy,
      privacyPolicy: {
        ...nextBlueprint.privacyPolicy,
        allowCrossUserExport: false,
      },
      updatedAt: timestamp,
    });

    state.mentalModel = buildDomainMentalModel({
      domainKind: state.instance.domainKind,
      playbookIds: state.instance.playbookIds,
      objectiveVerifierKinds: state.instance.objectiveVerifierKinds,
      store: state.store,
      override: options.domainMentalModel ?? state.mentalModel,
    });

    return cloneInstance(state.instance);
  }

  /**
   * Package for Marketplace 2.0. Hard-blocks unless `optInConfirmed === true`.
   * Runs redaction + privacy audit on the experience pack and case cards;
   * refuses the entire package if any payload leaks.
   */
  packageForMarketplace(
    instanceId: string,
    options: MarketplacePackageOptions,
  ): MarketplacePackageResult {
    const state = this.require(instanceId);

    if (options.optInConfirmed !== true) {
      throw new Error(
        "packageForMarketplace refused: optInConfirmed must be true (default-local privacy; marketplace export requires explicit opt-in)",
      );
    }

    if (state.instance.privacyPolicy.requireExplicitOptIn && options.optInConfirmed !== true) {
      throw new Error("packageForMarketplace refused: explicit opt-in required");
    }

    const exported = state.store.exportShareablePack({
      optInConfirmed: true,
      ...(options.includePrivateUnits !== undefined
        ? { includePrivateUnits: options.includePrivateUnits }
        : {}),
    });

    // Marketplace packaging is all-or-nothing: any privacy rejection hard-blocks.
    if (exported.rejected.length > 0) {
      const reasons = exported.rejected
        .map((r) => `${r.unit.id}:${r.reason}:${r.violations.join("|")}`)
        .join("; ");
      throw new Error(
        `packageForMarketplace refused: privacy audit rejected ${exported.rejected.length} unit(s) (${reasons})`,
      );
    }

    // Defense-in-depth: re-audit every exported unit.
    for (const unit of exported.exported) {
      const audit = auditExperiencePrivacy(unit);
      if (!audit.ok) {
        throw new Error(
          `packageForMarketplace refused: residual privacy leak in ${unit.id} (${audit.violations.join(", ")})`,
        );
      }
    }

    const marketplace: TrackRecordMarketplaceMetadata = {
      ...(options.pricingTier
        ? { pricingTier: options.pricingTier.map((t) => ({ ...t })) }
        : {}),
      ...(options.licenseModel ? { licenseModel: options.licenseModel } : {}),
      ...(options.revenueShareBps !== undefined
        ? { revenueShareBps: options.revenueShareBps }
        : {}),
    };

    const signingSecret = options.signingSecret ?? state.signingSecret;
    const trackRecord = state.trackRecord.aggregateTrackRecord(
      state.instance.trackRecordAgentId ?? state.instance.id,
      state.receipts,
      {
        signingSecret,
        now: state.now(),
        listingMetadata: marketplace,
      },
    );

    if (trackRecord.rejectedCaseCards > 0) {
      throw new Error(
        `packageForMarketplace refused: ${trackRecord.rejectedCaseCards} case card(s) failed privacy audit`,
      );
    }

    for (const card of trackRecord.caseCards) {
      const audit = auditExperiencePrivacy(card as unknown as Record<string, unknown>);
      if (!audit.ok) {
        throw new Error(
          `packageForMarketplace refused: case card privacy leak (${audit.violations.join(", ")})`,
        );
      }
    }

    return {
      instanceId: state.instance.id,
      blueprintId: state.instance.blueprintId,
      blueprintVersion: state.instance.blueprintVersionPinned ?? null,
      experiencePack: exported.exported,
      caseCards: trackRecord.caseCards,
      trackRecord,
      marketplace: {
        ...(marketplace.pricingTier
          ? { pricingTier: marketplace.pricingTier }
          : {}),
        ...(marketplace.licenseModel
          ? { licenseModel: marketplace.licenseModel }
          : {}),
        ...(marketplace.revenueShareBps !== undefined
          ? { revenueShareBps: marketplace.revenueShareBps }
          : {}),
      },
      privacyAudit: {
        ok: true,
        auditedUnitCount: exported.exported.length,
      },
    };
  }

  /** Test / introspection helper. */
  listInstanceIds(): string[] {
    return [...this.instances.keys()].sort();
  }

  private require(instanceId: string): InstanceState {
    const state = this.instances.get(instanceId);
    if (!state) {
      throw new Error(`Unknown specialist instance: ${instanceId}`);
    }
    return state;
  }
}

export function createNextGenSpecialistRuntime(
  options?: NextGenSpecialistRuntimeOptions,
): NextGenSpecialistRuntime {
  return new NextGenSpecialistRuntime(options);
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

function cloneInstance(instance: SpecialistInstance): SpecialistInstance {
  return parseSpecialistInstance(structuredClone(instance));
}

function scrubExperienceUnit(unit: ExperienceUnit): ExperienceUnit {
  return ExperienceUnitSchema.parse({
    ...unit,
    problemSignature: redactForExperience(unit.problemSignature),
    domainTags: unit.domainTags.map(redactForExperience),
    approachSummary: redactForExperience(unit.approachSummary),
    pitfallsAvoided: unit.pitfallsAvoided.map(redactForExperience),
    verificationSignals: unit.verificationSignals.map(redactForExperience),
  });
}

function sameUnitIds(
  a: readonly ExperienceUnit[],
  b: readonly ExperienceUnit[],
): boolean {
  const idsA = a.map((u) => u.id).sort().join("\0");
  const idsB = b.map((u) => u.id).sort().join("\0");
  return idsA === idsB;
}

function snapshotPreferenceWeights(
  advisory: ProactiveAdvisoryEngine,
): Record<string, number> {
  const ledger = advisory.getDecisionLedger();
  const out: Record<string, number> = {};
  for (const entry of ledger) {
    out[entry.ruleId] = advisory.getRulePreferenceStats(
      entry.ruleId,
    ).preferenceWeight;
    if (entry.category) {
      out[`cat:${entry.category}`] = advisory.getCategoryPreferenceStats(
        entry.category,
      ).preferenceWeight;
    }
  }
  return out;
}

function buildDomainMentalModel(input: {
  domainKind: string;
  playbookIds: readonly string[];
  objectiveVerifierKinds: readonly string[];
  store: ExperienceStore;
  override?: Partial<DomainMentalModelSummary>;
}): DomainMentalModelSummary {
  const tagCounts = new Map<string, number>();
  for (const unit of input.store.resolveActiveUnits()) {
    for (const tag of unit.domainTags) {
      tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
    }
  }
  const domainTags = [...tagCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 12)
    .map(([tag]) => tag);

  const summary =
    input.override?.summary ??
    `${input.domainKind} specialist; playbooks=${input.playbookIds.join("|") || "none"}; verifiers=${input.objectiveVerifierKinds.join(",")}; activeTags=${domainTags.slice(0, 5).join(",") || "none"}`;

  return {
    domainKind: input.override?.domainKind ?? input.domainKind,
    playbookIds: [
      ...(input.override?.playbookIds ?? input.playbookIds),
    ],
    objectiveVerifierKinds: [
      ...(input.override?.objectiveVerifierKinds ??
        input.objectiveVerifierKinds),
    ],
    domainTags: [...(input.override?.domainTags ?? domainTags)],
    summary,
  };
}

function refreshMentalModel(state: InstanceState): DomainMentalModelSummary {
  state.mentalModel = buildDomainMentalModel({
    domainKind: state.instance.domainKind,
    playbookIds: state.instance.playbookIds,
    objectiveVerifierKinds: state.instance.objectiveVerifierKinds,
    store: state.store,
    override: { summary: state.mentalModel.summary },
  });
  return state.mentalModel;
}
