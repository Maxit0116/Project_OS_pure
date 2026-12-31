/**
 * Next-Gen Bot M1 Track 1 — domain contract validation.
 *
 * Never hardcode real API keys; privacy tests use clearly-marked fakes only
 * as string content that must NOT appear in persisted contract fields.
 */
import { describe, expect, it } from "vitest";

import {
  ADVISORY_INFLECTION_POINTS,
  AdvisoryDecisionSchema,
  AgentTrackRecordSchema,
  CODING_HARD_VERIFIERS,
  DEFAULT_OVERLAY_RESOLUTION_POLICY,
  DEFAULT_PRIVACY_CONTRIBUTION_POLICY,
  DeliveryReceiptSchema,
  EngagementRunSchema,
  isNonCodingCompatibleVerifiers,
  MarketplaceListingMetadataSchema,
  OverlayResolutionPolicySchema,
  parseAdvisoryEvidenceCard,
  parseSpecialistBlueprint,
  parseSpecialistInstance,
  PrivacyContributionPolicySchema,
  ProjectRigorProfileSchema,
  REFERENCE_ARCHETYPES,
  safeParseAdvisoryEvidenceCard,
  safeParseEngagementRun,
  safeParseSpecialistBlueprint,
  safeParseSpecialistInstance,
  SpecialistBlueprintSchema,
  SpecialistInstanceSchema,
} from "../contracts.js";

const NOW = "2026-12-31T12:00:00.000Z";
const FAKE_SIG = "a".repeat(64);

function codingBlueprint(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id: "coding_senior_specialist",
    version: "1.0.0",
    domainKind: "software_engineering",
    name: { en: "Coding Specialist", zh: "软件工程专职" },
    description: {
      en: "Software engineering specialist with hard objective verifiers.",
      zh: "带硬客观验收的软件工程专职。",
    },
    objectiveVerifierKinds: [...CODING_HARD_VERIFIERS],
    playbookIds: [],
    curatedExperiencePackIds: ["pack_coding_floor_v1"],
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function gameDesignerInstance(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  const archetype = REFERENCE_ARCHETYPES.find((a) => a.id === "game_designer");
  if (!archetype) throw new Error("missing game_designer archetype");
  return {
    id: "inst_game_designer_001",
    blueprintId: null,
    domainKind: archetype.domainKind,
    referenceArchetypeId: archetype.id,
    displayName: archetype.name,
    objectiveVerifierKinds: [...archetype.suggestedVerifierKinds],
    playbookIds: [],
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

describe("PrivacyContributionPolicy (default local)", () => {
  it("defaults to 100% local private with opt-in + audit gates", () => {
    const policy = PrivacyContributionPolicySchema.parse({});
    expect(policy.allowCrossUserExport).toBe(false);
    expect(policy.requireExplicitOptIn).toBe(true);
    expect(policy.requireAutomatedRedaction).toBe(true);
    expect(policy.requirePrivacyAuditGate).toBe(true);
    expect(DEFAULT_PRIVACY_CONTRIBUTION_POLICY.allowCrossUserExport).toBe(false);
  });

  it("rejects unknown keys (strict)", () => {
    expect(
      PrivacyContributionPolicySchema.safeParse({
        allowCrossUserExport: false,
        apiKey: "sk-FAKE_TEST_TOKEN_DO_NOT_USE",
      }).success,
    ).toBe(false);
  });
});

describe("OverlayResolutionPolicy", () => {
  it("defaults to private > team > blueprint and non-destructive upgrades", () => {
    const policy = OverlayResolutionPolicySchema.parse({});
    expect(policy.precedence).toEqual(["private", "team", "blueprint"]);
    expect(policy.preservePrivateOnBlueprintUpgrade).toBe(true);
    expect(policy.preserveTeamOnBlueprintUpgrade).toBe(true);
    expect(policy.preserveSuppressionsOnBlueprintUpgrade).toBe(true);
    expect(DEFAULT_OVERLAY_RESOLUTION_POLICY.honorPrivateSuppressions).toBe(
      true,
    );
  });
});

describe("SpecialistBlueprint + coding launch vertical", () => {
  it("accepts a coding blueprint with compile/unit_test/diff_verifier", () => {
    const parsed = parseSpecialistBlueprint(codingBlueprint());
    expect(parsed.domainKind).toBe("software_engineering");
    expect(parsed.objectiveVerifierKinds).toEqual([
      "compile",
      "unit_test",
      "diff_verifier",
    ]);
    expect(parsed.privacyPolicy.allowCrossUserExport).toBe(false);
    expect(parsed.overlayPolicy.preservePrivateOnBlueprintUpgrade).toBe(true);
  });

  it("rejects empty verifier lists", () => {
    const result = safeParseSpecialistBlueprint(
      codingBlueprint({ objectiveVerifierKinds: [] }),
    );
    expect(result.success).toBe(false);
  });

  it("rejects invalid semver", () => {
    const result = safeParseSpecialistBlueprint(
      codingBlueprint({ version: "v1" }),
    );
    expect(result.success).toBe(false);
  });
});

describe("Non-coding reference archetypes (abstraction compatibility)", () => {
  it("documents exactly three reference archetypes", () => {
    expect(REFERENCE_ARCHETYPES.map((a) => a.id)).toEqual([
      "game_designer",
      "ecommerce_operations",
      "product_growth",
    ]);
  });

  it.each(REFERENCE_ARCHETYPES)(
    "instance for $id validates without DiffVerifier",
    (archetype) => {
      const raw = {
        id: `inst_${archetype.id}_compat`,
        blueprintId: null,
        domainKind: archetype.domainKind,
        referenceArchetypeId: archetype.id,
        displayName: archetype.name,
        objectiveVerifierKinds: [...archetype.suggestedVerifierKinds],
        createdAt: NOW,
        updatedAt: NOW,
      };
      const parsed = parseSpecialistInstance(raw);
      expect(parsed.referenceArchetypeId).toBe(archetype.id);
      expect(parsed.objectiveVerifierKinds).not.toContain("diff_verifier");
      expect(
        isNonCodingCompatibleVerifiers(parsed.objectiveVerifierKinds),
      ).toBe(true);
      expect(parsed.privacyPolicy.allowCrossUserExport).toBe(false);
    },
  );

  it("blueprint for ecommerce ops does not require coding hard verifiers", () => {
    const parsed = SpecialistBlueprintSchema.parse({
      id: "ecommerce_ops_floor",
      version: "0.1.0",
      domainKind: "ecommerce_operations",
      referenceArchetypeId: "ecommerce_operations",
      name: { en: "E-Com Ops Floor", zh: "电商运营地板蓝图" },
      description: {
        en: "Reference blueprint for non-coding verifier kinds.",
        zh: "非编码验收种类的参考蓝图。",
      },
      objectiveVerifierKinds: [
        "checklist_coverage",
        "metric_gate",
        "human_review",
      ],
      playbookIds: ["ecommerce"],
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(parsed.objectiveVerifierKinds).not.toEqual(
      expect.arrayContaining(["diff_verifier"]),
    );
  });
});

describe("EngagementRun + ProjectRigorProfile", () => {
  it("defaults rigor to mvp and accepts inflection point enums", () => {
    const run = EngagementRunSchema.parse({
      id: "eng_001",
      instanceId: "inst_coding_001",
      projectId: "proj_demo",
      objectiveVerifierKinds: ["compile", "unit_test", "diff_verifier"],
      inflectionPointsSeen: [...ADVISORY_INFLECTION_POINTS],
      createdAt: NOW,
    });
    expect(run.rigor.level).toBe("mvp");
    expect(run.inflectionPointsSeen).toHaveLength(5);
  });

  it("rejects unknown inflection points", () => {
    const result = safeParseEngagementRun({
      id: "eng_bad",
      instanceId: "inst_x",
      projectId: "proj_x",
      objectiveVerifierKinds: ["human_review"],
      inflectionPointsSeen: ["random_nag"],
      createdAt: NOW,
    });
    expect(result.success).toBe(false);
  });

  it("parses prototype / mvp / production rigor profiles", () => {
    for (const level of ["prototype", "mvp", "production"] as const) {
      const profile = ProjectRigorProfileSchema.parse({
        level,
        projectStage: level,
      });
      expect(profile.level).toBe(level);
    }
  });
});

describe("AdvisoryEvidenceCard (4-part)", () => {
  const validCard = {
    id: "card_kickoff_auth",
    ruleId: "rule_auth_boundary",
    inflectionPoint: "project_kickoff",
    severity: "irreversible_high_risk",
    presentation: "interrupt_card",
    minRigor: "prototype",
    confidence: 0.82,
    title: { en: "Auth boundary missing", zh: "缺少鉴权边界" },
    observedInProject:
      "No auth middleware under src/api; routes export public handlers.",
    groundedIn: {
      source: "domain_playbook",
      refId: "ecommerce:security_privacy",
      summary: "Playbook marks auth/privacy as risky before launch.",
    },
    costOfInaction:
      "Shipping without auth makes later tenancy splits irreversible and leaks PII.",
    concreteOptions: [
      {
        id: "adopt_now",
        label: { en: "Add auth gate now", zh: "现在加鉴权闸门" },
        effort: "medium",
      },
      {
        id: "defer_to_milestone",
        label: { en: "Defer to MVP hardening", zh: "推迟到 MVP 加固" },
        effort: "small",
      },
      {
        id: "dismiss_with_reason",
        label: { en: "Dismiss with reason", zh: "带理由关闭" },
        effort: "trivial",
      },
    ],
    createdAt: NOW,
  };

  it("accepts a complete 4-part evidence card", () => {
    const card = parseAdvisoryEvidenceCard(validCard);
    expect(card.observedInProject.length).toBeGreaterThanOrEqual(12);
    expect(card.groundedIn.source).toBe("domain_playbook");
    expect(card.concreteOptions).toHaveLength(3);
  });

  it("rejects vague / too-short observedInProject", () => {
    const result = safeParseAdvisoryEvidenceCard({
      ...validCard,
      observedInProject: "be careful",
    });
    expect(result.success).toBe(false);
  });

  it("rejects fewer than 2 concrete options", () => {
    const result = safeParseAdvisoryEvidenceCard({
      ...validCard,
      concreteOptions: [validCard.concreteOptions[0]],
    });
    expect(result.success).toBe(false);
  });

  it("records human-only advisory decisions", () => {
    const decision = AdvisoryDecisionSchema.parse({
      id: "dec_001",
      ruleId: "rule_auth_boundary",
      cardId: "card_kickoff_auth",
      decision: "dismissed",
      projectStage: "mvp",
      reason: "Prototype spike only; revisit at production.",
      decidedAt: NOW,
    });
    expect(decision.decidedBy).toBe("human_developer");
  });
});

describe("DeliveryReceipt + AgentTrackRecord + Marketplace reserves", () => {
  it("accepts a signed receipt with objective signals", () => {
    const receipt = DeliveryReceiptSchema.parse({
      id: "rcpt_001",
      agentId: "inst_coding_001",
      projectFingerprint: "proj_fp_abc",
      userFingerprint: "user_fp_xyz",
      sandboxSelfTest: false,
      domainTags: ["software_engineering"],
      stackTags: ["typescript"],
      problemCategory: "api_auth_gate",
      approachSummary: "Added middleware + unit tests; DiffVerifier clean.",
      objectiveSignals: {
        testsPassed: true,
        verifierPassed: true,
        zeroRollback: true,
      },
      verifierKinds: ["unit_test", "diff_verifier"],
      deliveredAt: NOW,
      signature: FAKE_SIG,
    });
    expect(receipt.signatureAlg).toBe("hmac-sha256");
    expect(receipt.sandboxSelfTest).toBe(false);
  });

  it("rejects receipts without any objective signal", () => {
    const result = DeliveryReceiptSchema.safeParse({
      id: "rcpt_bad",
      agentId: "inst_x",
      projectFingerprint: "p",
      userFingerprint: "u",
      problemCategory: "x",
      approachSummary: "claimed success without signals",
      objectiveSignals: {},
      deliveredAt: NOW,
      signature: FAKE_SIG,
    });
    expect(result.success).toBe(false);
  });

  it("round-trips reserved monetization fields without enabling billing", () => {
    const listing = MarketplaceListingMetadataSchema.parse({
      listingId: "community_growth_pack",
      trustTier: "community",
      displayName: { en: "Growth Pack", zh: "增长包" },
      pricingModel: "free",
      licenseModel: "free_community",
      revenueShareBps: 0,
      experiencePackLicensing: {
        enabled: false,
        licenseModel: "experience_pack_private",
        notes: "Reserved for future private pack licensing.",
      },
    });
    expect(listing.pricingModel).toBe("free");
    expect(listing.experiencePackLicensing?.enabled).toBe(false);

    const track = AgentTrackRecordSchema.parse({
      agentId: "inst_coding_001",
      verifiedDeliveries: 3,
      weightedDeliveries: 2.4,
      independentUserCount: 2,
      independentProjectCount: 2,
      caseCards: [
        {
          id: "case_001",
          problemCategory: "api_auth_gate",
          domainTags: ["software_engineering"],
          stackTags: ["typescript"],
          approachSummary: "Middleware + tests; no private paths.",
          objectiveVerdict: "pass",
          privacyAudited: true,
        },
      ],
      officialBenchmarkBadges: [],
      listingMetadata: listing,
      updatedAt: NOW,
    });
    expect(track.phase).toBe("phase1_lightweight");
    expect(track.listingMetadata?.revenueShareBps).toBe(0);
  });
});

describe("SpecialistInstance personal nurturing path", () => {
  it("allows null blueprintId for pure personal nurturing", () => {
    const inst = SpecialistInstanceSchema.parse(gameDesignerInstance());
    expect(inst.blueprintId).toBeNull();
    expect(inst.evolutionChannel).toBe("personal_nurtured");
  });

  it("can pin an official blueprint version while keeping private privacy defaults", () => {
    const inst = parseSpecialistInstance({
      id: "inst_from_blueprint",
      blueprintId: "coding_senior_specialist",
      blueprintVersionPinned: "1.1.0",
      domainKind: "software_engineering",
      displayName: { en: "My Coding Twin", zh: "我的编码分身" },
      evolutionChannel: "personal_nurtured",
      objectiveVerifierKinds: ["compile", "unit_test", "diff_verifier"],
      workforceDefinitionId: "agent_mkt_curated_code_reviewer",
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(inst.blueprintVersionPinned).toBe("1.1.0");
    expect(inst.privacyPolicy.allowCrossUserExport).toBe(false);
  });

  it("rejects unknown domainKind", () => {
    const result = safeParseSpecialistInstance(
      gameDesignerInstance({ domainKind: "astrology" }),
    );
    expect(result.success).toBe(false);
  });
});
