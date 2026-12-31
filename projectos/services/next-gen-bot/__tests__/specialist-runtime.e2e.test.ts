/**
 * Next-Gen Bot M2-A — Full Specialist Lifecycle E2E
 *
 * Blueprint instantiation → Kickoff prompt → Inflection evaluation (all 5
 * points, rigor adaptation, anti-noise cap) → Advisory dismiss/accept
 * compounding & stage-advance re-eligibility → Post-engagement distillation
 * + signed DeliveryReceipt + anti-gaming weighting → Non-destructive Blueprint
 * upgrade → Marketplace packaging (hard-blocked by default; succeeds with
 * optInConfirmed; rejects synthetic secret leak FAKE_TEST_TOKEN_DO_NOT_USE).
 *
 * Never hardcode real API keys / secrets.
 */
import { describe, expect, it } from "vitest";

import type { ExperienceUnit } from "../../harness/experience-distiller.js";
import { auditExperiencePrivacy } from "../../harness/experience-distiller.js";
import {
  CODING_HARD_VERIFIERS,
  DEFAULT_MAX_CARDS_PER_INFLECTION,
  DEFAULT_PRIVACY_CONTRIBUTION_POLICY,
  INFLECTION_TRIGGERS,
  NextGenSpecialistRuntime,
  createNextGenSpecialistRuntime,
  normalizeAdvisoryDecisionKind,
  toEngineRigorLevel,
  type AdvisoryCandidateRule,
  type InflectionTrigger,
  type SpecialistBlueprint,
} from "../index.js";

const FIXED_NOW = "2026-12-31T16:00:00.000Z";
const FAKE_SIGNING_SECRET = "FAKE_TEST_SIGNING_SECRET_DO_NOT_USE_m2a_e2e";

/**
 * High-entropy synthetic blob that survives redactForExperience but still
 * trips auditExperiencePrivacy (`high_entropy_token`). Fake-only.
 */
const FAKE_LEAK_TOKEN =
  "FAKE_TEST_TOKEN_DO_NOT_USE_" + "Aa1+/".repeat(12);

function codingBlueprint(
  overrides: Partial<SpecialistBlueprint> &
    Pick<SpecialistBlueprint, "version"> & { id?: string } = {
    version: "1.0.0",
  },
): SpecialistBlueprint {
  const { id: overrideId, ...rest } = overrides;
  return {
    id: overrideId ?? "coding_senior_specialist",
    domainKind: "software_engineering",
    name: { en: "Coding Specialist", zh: "软件工程专职" },
    description: {
      en: "Software engineering specialist with hard objective verifiers.",
      zh: "带硬客观验收的软件工程专职。",
    },
    evolutionChannel: "official_curated",
    playbookIds: ["pb.software_engineering", "pb.security"],
    objectiveVerifierKinds: [...CODING_HARD_VERIFIERS],
    curatedExperiencePackIds: ["pack_coding_floor_v1"],
    overlayPolicy: {
      precedence: ["private", "team", "blueprint"],
      preservePrivateOnBlueprintUpgrade: true,
      preserveTeamOnBlueprintUpgrade: true,
      preserveSuppressionsOnBlueprintUpgrade: true,
      honorPrivateSuppressions: true,
    },
    privacyPolicy: { ...DEFAULT_PRIVACY_CONTRIBUTION_POLICY },
    createdAt: FIXED_NOW,
    updatedAt: FIXED_NOW,
    ...rest,
  };
}

function experienceUnit(
  overrides: Partial<ExperienceUnit> & Pick<ExperienceUnit, "id">,
): ExperienceUnit {
  return {
    status: "private_verified",
    problemSignature:
      "task=react-query-cache;suite=core;outcome=success;tools=edit_file;paths=src/hooks/useCache.ts",
    domainTags: ["domain:edit", "stack:react", "stack:typescript"],
    approachSummary:
      "Invalidate react-query cache keys after mutation; re-read before edit_file",
    pitfallsAvoided: [
      "avoid_stale_cache_after_mutation",
      "avoid_edit_mismatch_without_re_read",
    ],
    verificationSignals: ["trajectory_passed", "unit_test", "diff_verifier"],
    confidenceScore: 0.88,
    verifiedRunCount: 4,
    failedRunCount: 0,
    lastVerifiedAt: FIXED_NOW,
    ...overrides,
  };
}

function validEvidence(
  overrides: Record<string, unknown> = {},
): AdvisoryCandidateRule["evidence"] {
  return {
    observedInProject:
      "src/auth/session.ts still stores JWT in localStorage with no rotation path (node:auth-session).",
    groundedIn: {
      source: "domain_playbook",
      refId: "pb.security.token_storage",
      summary:
        "Playbook rule: never persist long-lived tokens in localStorage for production apps.",
      verifiedRunCount: 4,
    },
    costOfInaction:
      "Once accounts ship, XSS on any page becomes a full session-theft vector and forces an emergency auth rewrite.",
    concreteOptions: [
      {
        id: "adopt_now",
        label: "Move tokens to httpOnly cookies now",
        effortEstimate: "medium",
        description: "Swap storage + CSRF harden before first external users.",
      },
      {
        id: "defer_to_milestone",
        label: "Defer until production rigor",
        effortEstimate: "trivial",
      },
      {
        id: "dismiss_with_reason",
        label: "Dismiss — prototype-only demo",
        effortEstimate: "trivial",
      },
    ],
    ...overrides,
  } as AdvisoryCandidateRule["evidence"];
}

function candidate(
  overrides: Partial<AdvisoryCandidateRule> &
    Pick<AdvisoryCandidateRule, "ruleId">,
): AdvisoryCandidateRule {
  return {
    category: "security",
    title: "Secure session storage",
    minRigor: "mvp",
    severity: "recommended",
    confidence: 0.8,
    applicableTriggers: [...INFLECTION_TRIGGERS],
    evidence: validEvidence(),
    ...overrides,
  };
}

describe("adapter helpers", () => {
  it("normalizes accept|dismiss|defer aliases to ledger enums", () => {
    expect(normalizeAdvisoryDecisionKind("accept")).toBe("accepted");
    expect(normalizeAdvisoryDecisionKind("dismiss")).toBe("dismissed");
    expect(normalizeAdvisoryDecisionKind("defer")).toBe("deferred");
    expect(normalizeAdvisoryDecisionKind("accepted")).toBe("accepted");
  });

  it("maps contracts ProjectRigorProfile objects to engine rigor levels", () => {
    expect(
      toEngineRigorLevel({
        level: "production",
        projectStage: "production",
      }),
    ).toBe("production");
    expect(toEngineRigorLevel("prototype")).toBe("prototype");
  });
});

describe("NextGenSpecialistRuntime full lifecycle E2E", () => {
  it("runs Blueprint → Kickoff → Inflections → Decisions → Outcome → Upgrade → Marketplace", () => {
    const runtime = createNextGenSpecialistRuntime({
      defaultSigningSecret: FAKE_SIGNING_SECRET,
      now: () => FIXED_NOW,
    });

    // ------------------------------------------------------------------
    // 1) Blueprint instantiation (default-local privacy + rigor)
    // ------------------------------------------------------------------
    const blueprintV1 = codingBlueprint({ version: "1.0.0" });
    const blueprintUnit = experienceUnit({
      id: "exp_blueprint_react_cache",
      confidenceScore: 0.8,
    });
    const privateSeed = experienceUnit({
      id: "exp_private_local_tip",
      domainTags: ["domain:shell", "stack:node"],
      approachSummary: "local private nurturing tip for node scripts",
      confidenceScore: 0.92,
    });

    const instance = runtime.createInstance(blueprintV1, {
      instanceId: "inst_coding_e2e_001",
      rigor: { level: "mvp", projectStage: "mvp" },
      blueprintExperienceUnits: [blueprintUnit],
      privateExperienceUnits: [privateSeed],
      suppressedUnitIds: [],
      domainMentalModel: {
        summary:
          "Software engineering coding specialist focused on React/TS cache correctness and auth hardening.",
      },
    });

    expect(instance.id).toBe("inst_coding_e2e_001");
    expect(instance.blueprintId).toBe("coding_senior_specialist");
    expect(instance.blueprintVersionPinned).toBe("1.0.0");
    expect(instance.privacyPolicy.allowCrossUserExport).toBe(false);
    expect(instance.rigorDefault.level).toBe("mvp");
    expect(runtime.getInstance("inst_coding_e2e_001")?.id).toBe(
      "inst_coding_e2e_001",
    );

    // ------------------------------------------------------------------
    // 2) Kickoff prompt assembly
    // ------------------------------------------------------------------
    const kickoff = runtime.assembleKickoffPromptSection(
      instance.id,
      {
        domainTags: ["domain:edit"],
        stackTags: ["stack:react", "stack:typescript"],
        query: "Invalidate react-query cache keys after a mutation edit",
        maxResults: 5,
      },
    );

    expect(kickoff.section).toContain("## Next-Gen Specialist Kickoff Context");
    expect(kickoff.section).toContain("### Active Rigor Profile");
    expect(kickoff.section).toContain("level: mvp");
    expect(kickoff.section).toContain("### Domain Mental Model");
    expect(kickoff.section).toContain("React/TS cache correctness");
    expect(kickoff.experienceUnits.map((u) => u.id)).toContain(
      "exp_blueprint_react_cache",
    );
    expect(kickoff.mentalModel.domainKind).toBe("software_engineering");
    expect(kickoff.rigor.level).toBe("mvp");

    // Error recall path
    const errorRecall = runtime.recallOnError(instance.id, {
      errorSignature: "edit_mismatch Search/Replace failed on target file",
      failingTool: "edit_file",
      domainTags: ["domain:edit"],
    });
    expect(errorRecall.units.length).toBeGreaterThan(0);
    expect(errorRecall.injection).toContain("avoid_edit_mismatch_without_re_read");

    // ------------------------------------------------------------------
    // 3) Inflection evaluation — all 5 points, rigor, anti-noise
    // ------------------------------------------------------------------
    const highRisk = candidate({
      ruleId: "rule_auth_localstorage",
      severity: "irreversible_high_risk",
      minRigor: "production",
      confidence: 0.95,
      category: "security",
    });
    const recommendedA = candidate({
      ruleId: "rule_cache_invalidation",
      severity: "recommended",
      minRigor: "mvp",
      confidence: 0.85,
      category: "data",
      title: "Cache invalidation after mutation",
      evidence: validEvidence({
        observedInProject:
          "src/hooks/useCache.ts mutates without invalidating react-query keys (file:src/hooks/useCache.ts).",
        groundedIn: {
          source: "experience_unit",
          refId: "exp_blueprint_react_cache",
          summary: "Verified experience: always invalidate cache keys after mutation.",
          verifiedRunCount: 4,
        },
      }),
    });
    const recommendedB = candidate({
      ruleId: "rule_csrf",
      severity: "recommended",
      minRigor: "mvp",
      confidence: 0.7,
      category: "security",
      title: "CSRF on cookie auth",
    });
    const recommendedC = candidate({
      ruleId: "rule_rate_limit",
      severity: "recommended",
      minRigor: "mvp",
      confidence: 0.65,
      category: "reliability",
      title: "Add rate limiting",
      evidence: validEvidence({
        observedInProject:
          "services/api/login.ts has no rate limit ahead of production launch (file:services/api/login.ts).",
      }),
    });
    const niceToHave = candidate({
      ruleId: "rule_telemetry_polish",
      severity: "nice_to_have",
      minRigor: "mvp",
      confidence: 0.5,
      category: "observability",
      title: "Extra telemetry polish",
    });
    const productionOnly = candidate({
      ruleId: "rule_enterprise_sso",
      severity: "recommended",
      minRigor: "production",
      confidence: 0.9,
      category: "security",
      title: "Enterprise SSO",
    });

    const allCandidates = [
      highRisk,
      recommendedA,
      recommendedB,
      recommendedC,
      niceToHave,
      productionOnly,
    ];

    for (const trigger of INFLECTION_TRIGGERS as readonly InflectionTrigger[]) {
      const result = runtime.evaluateInflection(instance.id, {
        trigger,
        projectStage: "mvp",
        rigorProfile: { level: "mvp", projectStage: "mvp" },
        candidates: allCandidates.map((c) => ({
          ...c,
          applicableTriggers: [trigger],
        })),
      });

      expect(result.trigger).toBe(trigger);
      expect(result.maxCardsPerInflection).toBe(DEFAULT_MAX_CARDS_PER_INFLECTION);
      // Anti-noise: at most 3 visible cards.
      expect(result.cards.length).toBeLessThanOrEqual(3);
      // Irreversible high-risk survives even when minRigor=production under mvp.
      expect(result.cards.some((c) => c.ruleId === "rule_auth_localstorage")).toBe(
        true,
      );
      // Production-only recommended filtered at mvp rigor.
      expect(result.filteredByRigorRuleIds).toContain("rule_enterprise_sso");
      // Evidence cards always carry the mandatory 4 parts.
      for (const card of result.cards) {
        expect(card.evidence.observedInProject.length).toBeGreaterThan(12);
        expect(card.evidence.groundedIn.refId).toBeTruthy();
        expect(card.evidence.costOfInaction.length).toBeGreaterThan(12);
        expect(card.evidence.concreteOptions.length).toBeGreaterThanOrEqual(2);
      }
      // Nice-to-have routes to silent coverage.
      expect(
        result.silentCoverageLog.some(
          (e) => e.ruleId === "rule_telemetry_polish" && e.reason === "nice_to_have",
        ),
      ).toBe(true);
      // Budget overflow when >3 visible candidates.
      expect(
        result.silentCoverageLog.some((e) => e.reason === "budget_overflow"),
      ).toBe(true);
    }

    // Prototype rigor still keeps irreversible_high_risk.
    const proto = runtime.evaluateInflection(instance.id, {
      trigger: "project_kickoff",
      projectStage: "prototype",
      rigorProfile: "prototype",
      candidates: [highRisk, productionOnly],
    });
    expect(proto.cards.map((c) => c.ruleId)).toContain("rule_auth_localstorage");
    expect(proto.filteredByRigorRuleIds).toContain("rule_enterprise_sso");

    // ------------------------------------------------------------------
    // 4) Advisory dismiss/accept compounding + stage re-eligibility
    // ------------------------------------------------------------------
    const kickoffEval = runtime.evaluateInflection(instance.id, {
      trigger: "project_kickoff",
      projectStage: "mvp",
      candidates: [recommendedA, recommendedB],
    });
    expect(kickoffEval.cards.length).toBeGreaterThan(0);

    runtime.recordAdvisoryDecision(instance.id, {
      ruleId: "rule_cache_invalidation",
      decision: "dismiss", // alias
      projectStage: "mvp",
      category: "data",
      reason: "not relevant for this prototype slice",
    });
    runtime.recordAdvisoryDecision(instance.id, {
      ruleId: "rule_csrf",
      decision: "accept", // alias
      projectStage: "mvp",
      category: "security",
    });

    const afterDismiss = runtime.evaluateInflection(instance.id, {
      trigger: "project_kickoff",
      projectStage: "mvp",
      candidates: [recommendedA, recommendedB],
    });
    expect(afterDismiss.suppressedRuleIds).toContain("rule_cache_invalidation");
    expect(
      afterDismiss.cards.some((c) => c.ruleId === "rule_cache_invalidation"),
    ).toBe(false);

    const advisory = runtime.getAdvisoryEngine(instance.id);
    const dismissedWeight = advisory.getRulePreferenceStats(
      "rule_cache_invalidation",
    ).preferenceWeight;
    const acceptedWeight = advisory.getRulePreferenceStats("rule_csrf")
      .preferenceWeight;
    expect(dismissedWeight).toBeLessThan(1);
    expect(acceptedWeight).toBeGreaterThan(1);

    // Stage advance mvp → production re-eligibilizes the dismissed rule.
    const afterStageAdvance = runtime.evaluateInflection(instance.id, {
      trigger: "stage_transition",
      projectStage: "production",
      rigorProfile: "production",
      candidates: [recommendedA, productionOnly],
    });
    expect(afterStageAdvance.suppressedRuleIds).not.toContain(
      "rule_cache_invalidation",
    );
    expect(
      afterStageAdvance.cards.some((c) => c.ruleId === "rule_cache_invalidation"),
    ).toBe(true);
    expect(
      afterStageAdvance.cards.some((c) => c.ruleId === "rule_enterprise_sso"),
    ).toBe(true);

    // ------------------------------------------------------------------
    // 5) Post-engagement distillation + signed receipt + anti-gaming
    // ------------------------------------------------------------------
    const distilledPrivate = experienceUnit({
      id: "exp_private_post_engagement",
      status: "observed_candidate",
      confidenceScore: 0.75,
      verifiedRunCount: 2,
      approachSummary:
        "Added httpOnly cookie session store and CSRF tokens after advisory accept",
      domainTags: ["domain:auth", "stack:typescript"],
    });

    const outcome1 = runtime.recordEngagementOutcome(instance.id, {
      units: [distilledPrivate],
      promote: true,
      receipt: {
        receiptId: "rcpt_e2e_001",
        userFingerprint: "user_alpha",
        projectFingerprint: "proj_alpha",
        domainTags: ["typescript", "auth"],
        problemCategory: "session-storage-hardening",
        approachSummary: "httpOnly cookies + CSRF for session auth",
        tokensUsed: 8_000,
        objectiveSignals: {
          ciPassed: true,
          testsPassed: true,
          verifierPassed: true,
          userAccepted: true,
          zeroRollback: true,
        },
        passAt1: true,
        sandboxSelfTest: false,
      },
    });

    expect(outcome1.distilledUnits).toHaveLength(1);
    expect(outcome1.distilledUnits[0]?.status).toBe("private_verified");
    expect(outcome1.receipt.signature).toMatch(/^[a-f0-9]{64}$/i);
    expect(outcome1.receipt.payloadHash).toMatch(/^[a-f0-9]{64}$/i);
    expect(outcome1.receipt.signatureAlg).toBe("HMAC-SHA256");
    expect(outcome1.trackRecord.realDeliveryCount).toBe(1);
    expect(outcome1.trackRecord.independentUserCount).toBe(1);
    expect(outcome1.trackRecord.independentProjectCount).toBe(1);

    // Same user/project loop — anti-gaming logarithmic diminishing returns.
    for (let i = 2; i <= 6; i += 1) {
      runtime.recordEngagementOutcome(instance.id, {
        units: [],
        receipt: {
          receiptId: `rcpt_e2e_00${i}`,
          userId: "user_alpha",
          projectId: "proj_alpha",
          domainTags: ["typescript"],
          problemCategory: "session-storage-hardening",
          approachSummary: `follow-up delivery ${i}`,
          tokensUsed: 1_000,
          objective: {
            ciPassed: true,
            testsPassed: true,
            verifierPassed: true,
            userAccepted: true,
            zeroRollback: true,
          },
          passAt1: true,
        },
      });
    }

    // Independent user/project — full weight.
    const outcomeIndependent = runtime.recordEngagementOutcome(instance.id, {
      units: [],
      receipt: {
        receiptId: "rcpt_e2e_other",
        userId: "user_beta",
        projectId: "proj_beta",
        domainTags: ["typescript", "api"],
        problemCategory: "api-auth-regression",
        approachSummary: "Independent tenant delivery",
        tokensUsed: 5_000,
        objective: {
          ciPassed: true,
          testsPassed: true,
          verifierPassed: true,
          userAccepted: true,
          zeroRollback: true,
        },
        passAt1: true,
      },
    });

    // 6 same-group receipts → log2(1+6) ≈ 2.807; +1 independent → ≈ 3.807
    expect(outcomeIndependent.trackRecord.realDeliveryCount).toBe(7);
    expect(outcomeIndependent.trackRecord.independentUserCount).toBe(2);
    expect(outcomeIndependent.trackRecord.independentProjectCount).toBe(2);
    expect(outcomeIndependent.trackRecord.verifiedDeliveries).toBeLessThan(7);
    expect(outcomeIndependent.trackRecord.verifiedDeliveries).toBeGreaterThan(3);

    // Sandbox self-tests do not inflate resume metrics.
    const sandbox = runtime.recordEngagementOutcome(instance.id, {
      units: [],
      receipt: {
        receiptId: "rcpt_e2e_sandbox",
        userId: "user_alpha",
        projectId: "proj_alpha",
        isSandboxSelfTest: true,
        domainTags: ["typescript"],
        problemCategory: "sandbox-self-test",
        approachSummary: "Local sandbox self-test",
        tokensUsed: 100,
        objective: {
          ciPassed: true,
          testsPassed: true,
          verifierPassed: true,
          userAccepted: false,
          zeroRollback: true,
        },
        passAt1: true,
      },
    });
    expect(sandbox.trackRecord.sandboxSelfTestCount).toBe(1);
    expect(sandbox.trackRecord.realDeliveryCount).toBe(7);

    // Private overlay holds distilled unit.
    const privateLayer = runtime.getExperienceStore(instance.id).getPrivateLayer();
    expect(privateLayer.units.map((u) => u.id)).toEqual(
      expect.arrayContaining([
        "exp_private_local_tip",
        "exp_private_post_engagement",
      ]),
    );

    // ------------------------------------------------------------------
    // 6) Non-destructive Blueprint upgrade
    // ------------------------------------------------------------------
    const prefBefore = {
      cache: advisory.getRulePreferenceStats("rule_cache_invalidation")
        .preferenceWeight,
      csrf: advisory.getRulePreferenceStats("rule_csrf").preferenceWeight,
    };
    const suppressedBefore = [...privateLayer.suppressedUnitIds];
    // Add a suppression to prove upgrade preserves it.
    runtime.getExperienceStore(instance.id).suppressUnit("exp_blueprint_react_cache");
    const privateIdsBefore = runtime
      .getExperienceStore(instance.id)
      .getPrivateLayer()
      .units.map((u) => u.id)
      .sort();

    const blueprintV11 = codingBlueprint({
      version: "1.1.0",
      curatedExperiencePackIds: ["pack_coding_floor_v1_1"],
      updatedAt: "2026-12-31T17:00:00.000Z",
    });
    const upgraded = runtime.upgradeBlueprint(instance.id, blueprintV11, {
      blueprintExperienceUnits: [
        experienceUnit({
          id: "exp_blueprint_react_cache",
          confidenceScore: 0.95,
          approachSummary: "v1.1 curated cache invalidation guidance",
        }),
        experienceUnit({
          id: "exp_blueprint_new_csrf",
          approachSummary: "v1.1 curated CSRF checklist",
          domainTags: ["domain:auth", "stack:typescript"],
        }),
      ],
    });

    expect(upgraded.blueprintVersionPinned).toBe("1.1.0");
    const storeAfter = runtime.getExperienceStore(instance.id);
    expect(storeAfter.getBlueprintLayer().version).toBe("1.1.0");
    expect(storeAfter.getBlueprintLayer().units.map((u) => u.id)).toEqual(
      expect.arrayContaining([
        "exp_blueprint_react_cache",
        "exp_blueprint_new_csrf",
      ]),
    );

    const privateAfter = storeAfter.getPrivateLayer();
    expect(privateAfter.units.map((u) => u.id).sort()).toEqual(privateIdsBefore);
    expect(privateAfter.suppressedUnitIds).toContain("exp_blueprint_react_cache");
    expect(privateAfter.suppressedUnitIds).toEqual(
      expect.arrayContaining([...suppressedBefore, "exp_blueprint_react_cache"]),
    );

    // Preference weights preserved (same advisory engine instance).
    expect(
      runtime.getAdvisoryEngine(instance.id).getRulePreferenceStats(
        "rule_cache_invalidation",
      ).preferenceWeight,
    ).toBe(prefBefore.cache);
    expect(
      runtime.getAdvisoryEngine(instance.id).getRulePreferenceStats("rule_csrf")
        .preferenceWeight,
    ).toBe(prefBefore.csrf);

    // ------------------------------------------------------------------
    // 7) Marketplace packaging
    // ------------------------------------------------------------------
    // Hard-blocked without opt-in.
    expect(() =>
      runtime.packageForMarketplace(instance.id, { optInConfirmed: false }),
    ).toThrow(/optInConfirmed must be true/i);
    expect(() =>
      runtime.packageForMarketplace(instance.id, {
        optInConfirmed: false as unknown as true,
      }),
    ).toThrow(/optInConfirmed must be true/i);

    // Succeeds with explicit opt-in + reserved Marketplace 2.0 metadata.
    const packaged = runtime.packageForMarketplace(instance.id, {
      optInConfirmed: true,
      includePrivateUnits: true,
      pricingTier: [
        { id: "free", label: "Community Free", priceCents: 0, currency: "USD" },
      ],
      licenseModel: "free",
      revenueShareBps: 0,
    });

    expect(packaged.privacyAudit.ok).toBe(true);
    expect(packaged.experiencePack.length).toBeGreaterThan(0);
    expect(packaged.marketplace.pricingTier?.[0]?.id).toBe("free");
    expect(packaged.marketplace.licenseModel).toBe("free");
    expect(packaged.marketplace.revenueShareBps).toBe(0);
    expect(packaged.trackRecord.listingMetadata?.licenseModel).toBe("free");
    for (const unit of packaged.experiencePack) {
      expect(auditExperiencePrivacy(unit).ok).toBe(true);
    }
    for (const card of packaged.caseCards) {
      expect(auditExperiencePrivacy(card as unknown as Record<string, unknown>).ok).toBe(
        true,
      );
    }

    // Reject synthetic secret leak FAKE_TEST_TOKEN_DO_NOT_USE (hard-block).
    runtime.getExperienceStore(instance.id).upsertPrivateUnit(
      experienceUnit({
        id: "exp_leaky_secret",
        approachSummary: `debug dump ${FAKE_LEAK_TOKEN}`,
      }),
    );
    expect(FAKE_LEAK_TOKEN.includes("FAKE_TEST_TOKEN_DO_NOT_USE")).toBe(true);
    expect(
      auditExperiencePrivacy(
        experienceUnit({
          id: "exp_leaky_secret",
          approachSummary: `debug dump ${FAKE_LEAK_TOKEN}`,
        }),
      ).ok,
    ).toBe(false);

    expect(() =>
      runtime.packageForMarketplace(instance.id, {
        optInConfirmed: true,
        includePrivateUnits: true,
      }),
    ).toThrow(/privacy audit rejected/i);
  });

  it("createNextGenSpecialistRuntime factory returns a working runtime", () => {
    const runtime = new NextGenSpecialistRuntime({
      now: () => FIXED_NOW,
      defaultSigningSecret: FAKE_SIGNING_SECRET,
    });
    const inst = runtime.createInstance(codingBlueprint({ version: "1.0.0" }), {
      instanceId: "inst_factory_smoke",
    });
    expect(runtime.listInstanceIds()).toContain(inst.id);
    expect(runtime.getDomainMentalModel(inst.id).domainKind).toBe(
      "software_engineering",
    );
  });
});
