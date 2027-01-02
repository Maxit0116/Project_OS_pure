/**
 * Next-Gen Bot M1 Track 3 — ProactiveAdvisoryEngine
 * (主动领域顾问引擎 — Unknown Unknowns Detector with Anti-Noise Budget
 * & Evidence Cards).
 *
 * At five high-leverage inflection points, cross-checks project understanding
 * against Domain Playbook rules and verified ExperienceUnit pitfalls, then
 * surfaces high-value recommendations with mandatory 4-part evidence cards.
 *
 * Final decision authority stays 100% with the human developer. Anti-annoyance
 * is first-class: never spam like Clippy.
 *
 * Self-contained for parallel M1 tracks — do not import sibling contracts.ts
 * or re-export via index.ts yet.
 *
 * Never hardcode or log API keys / secrets.
 */
import { z } from "zod";

// ---------------------------------------------------------------------------
// Enumerations
// ---------------------------------------------------------------------------

export const INFLECTION_TRIGGERS = [
  "project_kickoff",
  "stage_transition",
  "high_risk_structural_diff",
  "post_rollback_stuck",
  "milestone_audit",
] as const;

export type InflectionTrigger = (typeof INFLECTION_TRIGGERS)[number];

export const PROJECT_RIGOR_PROFILES = [
  "prototype",
  "mvp",
  "production",
] as const;

export type ProjectRigorProfile = (typeof PROJECT_RIGOR_PROFILES)[number];

/** Alias: project stage advances along the same rigor ladder. */
export type ProjectStage = ProjectRigorProfile;

export const ADVISORY_SEVERITIES = [
  "irreversible_high_risk",
  "recommended",
  "nice_to_have",
] as const;

export type AdvisorySeverity = (typeof ADVISORY_SEVERITIES)[number];

export const ADVISORY_ROUTES = [
  "interrupt_card",
  "drawer_badge",
  "silent_coverage_log",
] as const;

export type AdvisoryRoute = (typeof ADVISORY_ROUTES)[number];

export const DEVELOPER_DECISIONS = [
  "accepted",
  "deferred",
  "dismissed",
] as const;

export type DeveloperDecision = (typeof DEVELOPER_DECISIONS)[number];

export const ADVISORY_OPTION_IDS = [
  "adopt_now",
  "defer_to_milestone",
  "dismiss_with_reason",
] as const;

export type AdvisoryOptionId = (typeof ADVISORY_OPTION_IDS)[number];

export const EVIDENCE_SOURCES = [
  "domain_playbook",
  "experience_unit",
] as const;

export type EvidenceSource = (typeof EVIDENCE_SOURCES)[number];

// ---------------------------------------------------------------------------
// Constants / scoring
// ---------------------------------------------------------------------------

export const DEFAULT_MAX_CARDS_PER_INFLECTION = 3;

export const SEVERITY_WEIGHT: Readonly<Record<AdvisorySeverity, number>> = {
  irreversible_high_risk: 3,
  recommended: 2,
  nice_to_have: 1,
};

export const SEVERITY_TO_ROUTE: Readonly<Record<AdvisorySeverity, AdvisoryRoute>> =
  {
    irreversible_high_risk: "interrupt_card",
    recommended: "drawer_badge",
    nice_to_have: "silent_coverage_log",
  };

const RIGOR_RANK: Readonly<Record<ProjectRigorProfile, number>> = {
  prototype: 0,
  mvp: 1,
  production: 2,
};

/** Default personal preference weight before any calibration. */
export const DEFAULT_PREFERENCE_WEIGHT = 1;

const PREFERENCE_FLOOR = 0.25;
const PREFERENCE_CEILING = 2.5;
const ACCEPT_BOOST = 0.15;
const DISMISS_DECAY = 0.2;
const DEFER_DECAY = 0.05;
const CATEGORY_ACCEPT_BOOST = 0.08;
const CATEGORY_DISMISS_DECAY = 0.1;

/**
 * Phrases that make an observation too vague for an evidence card.
 * Concrete file/node/progress anchors are required.
 */
const VAGUE_OBSERVATION_PATTERNS: readonly RegExp[] = [
  /^\s*$/u,
  /^consider\b/iu,
  /^you should\b/iu,
  /^it is recommended\b/iu,
  /^best practices?\b/iu,
  /^generally speaking\b/iu,
  /^in general\b/iu,
  /^as a rule of thumb\b/iu,
  /^always\b.*\brecommended\b/iu,
  /^improve (the )?code\b/iu,
  /^add (some )?tests?\b/iu,
];

/** Observation must look grounded in a path, node id, milestone, or progress signal. */
const CONCRETE_ANCHOR_PATTERN =
  /(?:[./][\w.-]+\.\w{1,10}\b|node[:#][\w.-]+|graph[:#][\w.-]+|stage[:#][\w.-]+|milestone[:#][\w.-]+|progress[:#][\w.%/-]+|file[:#][\w./-]+|path[:#][\w./-]+|\bsrc\/|\bapps?\/|\bservices\/|\bpackages\/)/iu;

// ---------------------------------------------------------------------------
// Zod schemas — mandatory 4-part Evidence Card
// ---------------------------------------------------------------------------

export const EvidenceGroundingSchema = z
  .object({
    source: z.enum(EVIDENCE_SOURCES),
    refId: z.string().trim().min(1).max(128),
    verifiedRunCount: z.number().int().min(0).optional(),
    summary: z.string().trim().min(8).max(800),
  })
  .strict();

export const ConcreteAdvisoryOptionSchema = z
  .object({
    id: z.enum(ADVISORY_OPTION_IDS),
    label: z.string().trim().min(1).max(120),
    effortEstimate: z.enum(["trivial", "small", "medium", "large"]),
    description: z.string().trim().min(1).max(400).optional(),
  })
  .strict();

function rejectVagueObservation(
  value: string,
  ctx: z.RefinementCtx,
  path: (string | number)[],
): void {
  const trimmed = value.trim();
  if (trimmed.length < 16) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path,
      message:
        "observedInProject must be a concrete file/node/progress observation (≥16 chars)",
    });
    return;
  }
  for (const pattern of VAGUE_OBSERVATION_PATTERNS) {
    if (pattern.test(trimmed)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path,
        message:
          "observedInProject rejects empty/vague generic advice — cite a concrete project anchor",
      });
      return;
    }
  }
  if (!CONCRETE_ANCHOR_PATTERN.test(trimmed)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path,
      message:
        "observedInProject must cite a concrete file path, node id, milestone, or progress signal",
    });
  }
}

export const AdvisoryEvidenceCardSchema = z
  .object({
    /** 1. Concrete file/node/progress observation (rejects empty/vague advice). */
    observedInProject: z.string().trim().min(1).max(1_200),
    /** 2. Explicit provenance from Domain Playbook or ExperienceUnit. */
    groundedIn: EvidenceGroundingSchema,
    /** 3. Concrete explanation of when & how it breaks later. */
    costOfInaction: z.string().trim().min(16).max(1_200),
    /** 4. Two–three actionable choices with effort estimates. */
    concreteOptions: z.array(ConcreteAdvisoryOptionSchema).min(2).max(3),
  })
  .strict()
  .superRefine((card, ctx) => {
    rejectVagueObservation(card.observedInProject, ctx, ["observedInProject"]);
    if (/^consider\b|^you should\b|^later\b/iu.test(card.costOfInaction.trim())) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["costOfInaction"],
        message:
          "costOfInaction must explain a concrete later failure mode, not vague advice",
      });
    }
  });

export type EvidenceGrounding = z.infer<typeof EvidenceGroundingSchema>;
export type ConcreteAdvisoryOption = z.infer<typeof ConcreteAdvisoryOptionSchema>;
export type AdvisoryEvidenceCard = z.infer<typeof AdvisoryEvidenceCardSchema>;

export function parseAdvisoryEvidenceCard(input: unknown): AdvisoryEvidenceCard {
  return AdvisoryEvidenceCardSchema.parse(input);
}

export function safeParseAdvisoryEvidenceCard(
  input: unknown,
):
  | { success: true; data: AdvisoryEvidenceCard }
  | { success: false; error: z.ZodError } {
  const result = AdvisoryEvidenceCardSchema.safeParse(input);
  if (result.success) return { success: true, data: result.data };
  return { success: false, error: result.error };
}

// ---------------------------------------------------------------------------
// Candidate rules & evaluation I/O
// ---------------------------------------------------------------------------

export type AdvisoryCandidateRule = {
  ruleId: string;
  category: string;
  title: string;
  minRigor: ProjectRigorProfile;
  severity: AdvisorySeverity;
  /** Base confidence in [0, 1] before preference weighting. */
  confidence: number;
  applicableTriggers: readonly InflectionTrigger[];
  evidence: AdvisoryEvidenceCard;
};

export type SurfacedAdvisory = {
  ruleId: string;
  category: string;
  title: string;
  severity: AdvisorySeverity;
  route: AdvisoryRoute;
  confidence: number;
  personalPreferenceWeight: number;
  leverageScore: number;
  evidence: AdvisoryEvidenceCard;
  /** True when demoted from a visible route due to the per-inflection budget. */
  budgetOverflow?: boolean;
};

export type SilentCoverageEntry = {
  ruleId: string;
  category: string;
  title: string;
  severity: AdvisorySeverity;
  reason:
    | "nice_to_have"
    | "budget_overflow"
    | "invalid_evidence"
    | "suppressed_by_decision";
};

export type AdvisoryEvaluationResult = {
  trigger: InflectionTrigger;
  projectStage: ProjectStage;
  rigorProfile: ProjectRigorProfile;
  maxCardsPerInflection: number;
  cards: SurfacedAdvisory[];
  silentCoverageLog: SilentCoverageEntry[];
  suppressedRuleIds: string[];
  filteredByRigorRuleIds: string[];
};

export type RecordDeveloperDecisionInput = {
  ruleId: string;
  decision: DeveloperDecision;
  projectStage: ProjectStage;
  reason?: string;
  /** Optional category for preference calibration when known. */
  category?: string;
};

export type DeveloperDecisionRecord = {
  ruleId: string;
  decision: DeveloperDecision;
  projectStage: ProjectStage;
  reason?: string;
  category?: string;
  recordedAt: string;
};

export type RulePreferenceStats = {
  ruleId: string;
  acceptCount: number;
  deferCount: number;
  dismissCount: number;
  /** Multiplicative weight applied to leverage scoring. */
  preferenceWeight: number;
};

export type CategoryPreferenceStats = {
  category: string;
  acceptCount: number;
  dismissCount: number;
  preferenceWeight: number;
};

export type ProactiveAdvisoryEngineOptions = {
  maxCardsPerInflection?: number;
  /** Clock override for deterministic tests. */
  now?: () => string;
};

export type EvaluateInflectionInput = {
  trigger: InflectionTrigger;
  /** Current project stage on the prototype → mvp → production ladder. */
  projectStage: ProjectStage;
  /**
   * Effective rigor profile (usually equals projectStage; may be set independently
   * when auditing against a target rigor).
   */
  rigorProfile?: ProjectRigorProfile;
  candidates: readonly AdvisoryCandidateRule[];
  maxCardsPerInflection?: number;
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function isInflectionTrigger(value: string): value is InflectionTrigger {
  return (INFLECTION_TRIGGERS as readonly string[]).includes(value);
}

export function rigorAtLeast(
  current: ProjectRigorProfile,
  minimum: ProjectRigorProfile,
): boolean {
  return RIGOR_RANK[current] >= RIGOR_RANK[minimum];
}

export function stageAdvanced(
  previous: ProjectStage,
  next: ProjectStage,
): boolean {
  return RIGOR_RANK[next] > RIGOR_RANK[previous];
}

export function routeForSeverity(severity: AdvisorySeverity): AdvisoryRoute {
  return SEVERITY_TO_ROUTE[severity];
}

export function computeLeverageScore(input: {
  severity: AdvisorySeverity;
  confidence: number;
  personalPreferenceWeight: number;
}): number {
  const confidence = clamp(input.confidence, 0, 1);
  const weight = clamp(
    input.personalPreferenceWeight,
    PREFERENCE_FLOOR,
    PREFERENCE_CEILING,
  );
  return SEVERITY_WEIGHT[input.severity] * confidence * weight;
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function clampPreference(n: number): number {
  return clamp(n, PREFERENCE_FLOOR, PREFERENCE_CEILING);
}

/**
 * Rigor adaptation:
 * - Rules whose minRigor exceeds the current profile are suppressed, except
 *   irreversible_high_risk architectural pitfall guards (always eligible).
 * - In prototype / mvp this drops production-only enterprise over-engineering
 *   (recommended / nice_to_have) while keeping high-risk guards active.
 */
export function isRuleEligibleForRigor(
  rule: Pick<AdvisoryCandidateRule, "minRigor" | "severity">,
  rigorProfile: ProjectRigorProfile,
): boolean {
  if (rule.severity === "irreversible_high_risk") return true;
  return rigorAtLeast(rigorProfile, rule.minRigor);
}

// ---------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------

export class ProactiveAdvisoryEngine {
  readonly maxCardsPerInflection: number;
  private readonly now: () => string;

  private readonly decisions: DeveloperDecisionRecord[] = [];
  /** ruleId → stages where the rule was dismissed (permanent for that stage). */
  private readonly dismissedAtStage = new Map<string, Set<ProjectStage>>();
  /** ruleId → stages where the rule was deferred until stage advances. */
  private readonly deferredAtStage = new Map<string, Set<ProjectStage>>();
  private readonly ruleStats = new Map<string, RulePreferenceStats>();
  private readonly categoryStats = new Map<string, CategoryPreferenceStats>();

  constructor(options: ProactiveAdvisoryEngineOptions = {}) {
    this.maxCardsPerInflection =
      options.maxCardsPerInflection ?? DEFAULT_MAX_CARDS_PER_INFLECTION;
    this.now = options.now ?? (() => new Date().toISOString());
  }

  /**
   * Evaluate candidates at an inflection point: rigor filter → dismissal
   * suppression → evidence validation → severity routing → anti-noise budget.
   */
  evaluateInflection(input: EvaluateInflectionInput): AdvisoryEvaluationResult {
    if (!isInflectionTrigger(input.trigger)) {
      throw new Error(`Unknown inflection trigger: ${String(input.trigger)}`);
    }

    const rigorProfile = input.rigorProfile ?? input.projectStage;
    const budget = input.maxCardsPerInflection ?? this.maxCardsPerInflection;
    const cards: SurfacedAdvisory[] = [];
    const silentCoverageLog: SilentCoverageEntry[] = [];
    const suppressedRuleIds: string[] = [];
    const filteredByRigorRuleIds: string[] = [];

    const scored: SurfacedAdvisory[] = [];

    for (const rule of input.candidates) {
      if (!rule.applicableTriggers.includes(input.trigger)) continue;

      if (!isRuleEligibleForRigor(rule, rigorProfile)) {
        filteredByRigorRuleIds.push(rule.ruleId);
        continue;
      }

      if (this.isSuppressedForStage(rule.ruleId, input.projectStage)) {
        suppressedRuleIds.push(rule.ruleId);
        silentCoverageLog.push({
          ruleId: rule.ruleId,
          category: rule.category,
          title: rule.title,
          severity: rule.severity,
          reason: "suppressed_by_decision",
        });
        continue;
      }

      const evidenceResult = AdvisoryEvidenceCardSchema.safeParse(rule.evidence);
      if (!evidenceResult.success) {
        silentCoverageLog.push({
          ruleId: rule.ruleId,
          category: rule.category,
          title: rule.title,
          severity: rule.severity,
          reason: "invalid_evidence",
        });
        continue;
      }

      const personalPreferenceWeight = this.resolvePreferenceWeight(
        rule.ruleId,
        rule.category,
      );
      const leverageScore = computeLeverageScore({
        severity: rule.severity,
        confidence: rule.confidence,
        personalPreferenceWeight,
      });
      const route = routeForSeverity(rule.severity);

      scored.push({
        ruleId: rule.ruleId,
        category: rule.category,
        title: rule.title,
        severity: rule.severity,
        route,
        confidence: clamp(rule.confidence, 0, 1),
        personalPreferenceWeight,
        leverageScore,
        evidence: evidenceResult.data,
      });
    }

    scored.sort((a, b) => {
      if (b.leverageScore !== a.leverageScore) {
        return b.leverageScore - a.leverageScore;
      }
      // Stable tie-break: higher severity weight, then ruleId.
      const sev = SEVERITY_WEIGHT[b.severity] - SEVERITY_WEIGHT[a.severity];
      if (sev !== 0) return sev;
      return a.ruleId.localeCompare(b.ruleId);
    });

    let visibleSlotsUsed = 0;
    for (const item of scored) {
      if (item.route === "silent_coverage_log") {
        silentCoverageLog.push({
          ruleId: item.ruleId,
          category: item.category,
          title: item.title,
          severity: item.severity,
          reason: "nice_to_have",
        });
        continue;
      }

      if (visibleSlotsUsed >= budget) {
        silentCoverageLog.push({
          ruleId: item.ruleId,
          category: item.category,
          title: item.title,
          severity: item.severity,
          reason: "budget_overflow",
        });
        cards.push({ ...item, route: "silent_coverage_log", budgetOverflow: true });
        continue;
      }

      cards.push(item);
      visibleSlotsUsed += 1;
    }

    return {
      trigger: input.trigger,
      projectStage: input.projectStage,
      rigorProfile,
      maxCardsPerInflection: budget,
      cards: cards.filter((c) => !c.budgetOverflow),
      silentCoverageLog,
      suppressedRuleIds,
      filteredByRigorRuleIds,
    };
  }

  /**
   * Record a human decision. Dismissed rules are permanently suppressed for
   * that projectStage and only re-eligible when the stage advances
   * (e.g. mvp → production). Deferred rules are likewise held for the stage.
   * Acceptance / dismissal stats compound into preference weights.
   */
  recordDeveloperDecision(
    input: RecordDeveloperDecisionInput,
  ): DeveloperDecisionRecord {
    const record: DeveloperDecisionRecord = {
      ruleId: input.ruleId,
      decision: input.decision,
      projectStage: input.projectStage,
      recordedAt: this.now(),
      ...(input.reason !== undefined ? { reason: input.reason } : {}),
      ...(input.category !== undefined ? { category: input.category } : {}),
    };
    this.decisions.push(record);

    if (input.decision === "dismissed") {
      this.markStageSet(this.dismissedAtStage, input.ruleId, input.projectStage);
    } else if (input.decision === "deferred") {
      this.markStageSet(this.deferredAtStage, input.ruleId, input.projectStage);
    }

    this.applyPreferenceCompounding(input);
    return record;
  }

  /** True when a prior dismissal/deferral at this exact stage still blocks the rule. */
  isSuppressedForStage(ruleId: string, projectStage: ProjectStage): boolean {
    if (this.dismissedAtStage.get(ruleId)?.has(projectStage)) return true;
    if (this.deferredAtStage.get(ruleId)?.has(projectStage)) return true;
    return false;
  }

  getDecisionLedger(): readonly DeveloperDecisionRecord[] {
    return this.decisions.slice();
  }

  getRulePreferenceStats(ruleId: string): RulePreferenceStats {
    return (
      this.ruleStats.get(ruleId) ?? {
        ruleId,
        acceptCount: 0,
        deferCount: 0,
        dismissCount: 0,
        preferenceWeight: DEFAULT_PREFERENCE_WEIGHT,
      }
    );
  }

  getCategoryPreferenceStats(category: string): CategoryPreferenceStats {
    return (
      this.categoryStats.get(category) ?? {
        category,
        acceptCount: 0,
        dismissCount: 0,
        preferenceWeight: DEFAULT_PREFERENCE_WEIGHT,
      }
    );
  }

  resolvePreferenceWeight(ruleId: string, category: string): number {
    const ruleWeight = this.getRulePreferenceStats(ruleId).preferenceWeight;
    const categoryWeight =
      this.getCategoryPreferenceStats(category).preferenceWeight;
    // Blend rule-level and category-level calibration.
    return clampPreference((ruleWeight + categoryWeight) / 2);
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  private markStageSet(
    map: Map<string, Set<ProjectStage>>,
    ruleId: string,
    stage: ProjectStage,
  ): void {
    const existing = map.get(ruleId);
    if (existing) {
      existing.add(stage);
      return;
    }
    map.set(ruleId, new Set([stage]));
  }

  private applyPreferenceCompounding(
    input: RecordDeveloperDecisionInput,
  ): void {
    const stats = this.ensureRuleStats(input.ruleId);
    if (input.decision === "accepted") {
      stats.acceptCount += 1;
      stats.preferenceWeight = clampPreference(
        stats.preferenceWeight + ACCEPT_BOOST,
      );
    } else if (input.decision === "dismissed") {
      stats.dismissCount += 1;
      stats.preferenceWeight = clampPreference(
        stats.preferenceWeight - DISMISS_DECAY,
      );
    } else {
      stats.deferCount += 1;
      stats.preferenceWeight = clampPreference(
        stats.preferenceWeight - DEFER_DECAY,
      );
    }

    if (input.category) {
      const cat = this.ensureCategoryStats(input.category);
      if (input.decision === "accepted") {
        cat.acceptCount += 1;
        cat.preferenceWeight = clampPreference(
          cat.preferenceWeight + CATEGORY_ACCEPT_BOOST,
        );
      } else if (input.decision === "dismissed") {
        cat.dismissCount += 1;
        cat.preferenceWeight = clampPreference(
          cat.preferenceWeight - CATEGORY_DISMISS_DECAY,
        );
      }
    }
  }

  private ensureRuleStats(ruleId: string): RulePreferenceStats {
    const existing = this.ruleStats.get(ruleId);
    if (existing) return existing;
    const created: RulePreferenceStats = {
      ruleId,
      acceptCount: 0,
      deferCount: 0,
      dismissCount: 0,
      preferenceWeight: DEFAULT_PREFERENCE_WEIGHT,
    };
    this.ruleStats.set(ruleId, created);
    return created;
  }

  private ensureCategoryStats(category: string): CategoryPreferenceStats {
    const existing = this.categoryStats.get(category);
    if (existing) return existing;
    const created: CategoryPreferenceStats = {
      category,
      acceptCount: 0,
      dismissCount: 0,
      preferenceWeight: DEFAULT_PREFERENCE_WEIGHT,
    };
    this.categoryStats.set(category, created);
    return created;
  }
}

export function createProactiveAdvisoryEngine(
  options?: ProactiveAdvisoryEngineOptions,
): ProactiveAdvisoryEngine {
  return new ProactiveAdvisoryEngine(options);
}
