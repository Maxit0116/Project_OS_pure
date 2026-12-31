/**
 * Next-Gen Bot M1 Track 3 — ProactiveAdvisoryEngine unit coverage.
 *
 * Covers: 5 inflection triggers, 4-part evidence card validation (rejecting
 * vague/ungrounded cards), prototype/mvp/production rigor filtering,
 * 3-tier severity routing + max-3 budget, dismissal suppression within the
 * same stage & re-eligibility on stage upgrade, and preference compounding.
 *
 * Never hardcode real API keys / secrets.
 */
import { describe, expect, it } from "vitest";

import {
  AdvisoryEvidenceCardSchema,
  ADVISORY_ROUTES,
  computeLeverageScore,
  createProactiveAdvisoryEngine,
  DEFAULT_MAX_CARDS_PER_INFLECTION,
  DEFAULT_PREFERENCE_WEIGHT,
  INFLECTION_TRIGGERS,
  isRuleEligibleForRigor,
  parseAdvisoryEvidenceCard,
  ProactiveAdvisoryEngine,
  routeForSeverity,
  safeParseAdvisoryEvidenceCard,
  SEVERITY_TO_ROUTE,
  stageAdvanced,
  type AdvisoryCandidateRule,
  type AdvisoryEvidenceCard,
  type InflectionTrigger,
  type ProjectRigorProfile,
} from "../proactive-advisory-engine.js";

const FIXED_NOW = "2026-12-31T15:00:00.000Z";

function validEvidence(
  overrides: Partial<AdvisoryEvidenceCard> = {},
): AdvisoryEvidenceCard {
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
  };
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

describe("Inflection triggers", () => {
  it("exposes exactly the five high-leverage inflection points", () => {
    expect(INFLECTION_TRIGGERS).toEqual([
      "project_kickoff",
      "stage_transition",
      "high_risk_structural_diff",
      "post_rollback_stuck",
      "milestone_audit",
    ]);
  });

  it.each([...INFLECTION_TRIGGERS] as InflectionTrigger[])(
    "evaluateInflection accepts trigger %s and filters by applicableTriggers",
    (trigger) => {
      const engine = createProactiveAdvisoryEngine({ now: () => FIXED_NOW });
      const matching = candidate({
        ruleId: `rule_${trigger}`,
        applicableTriggers: [trigger],
        severity: "recommended",
      });
      const other = candidate({
        ruleId: "rule_other_trigger",
        applicableTriggers: INFLECTION_TRIGGERS.filter((t) => t !== trigger),
        severity: "recommended",
      });

      const result = engine.evaluateInflection({
        trigger,
        projectStage: "mvp",
        candidates: [matching, other],
      });

      expect(result.trigger).toBe(trigger);
      expect(result.cards.map((c) => c.ruleId)).toEqual([`rule_${trigger}`]);
    },
  );
});

describe("AdvisoryEvidenceCard (4-part Zod validation)", () => {
  it("accepts a fully grounded 4-part evidence card", () => {
    const card = parseAdvisoryEvidenceCard(validEvidence());
    expect(card.concreteOptions).toHaveLength(3);
    expect(card.groundedIn.source).toBe("domain_playbook");
  });

  it("rejects empty / vague observedInProject generic advice", () => {
    const vagueCases = [
      "consider best practices for auth",
      "you should improve security",
      "it is recommended to use cookies",
      "best practices around sessions",
      "generally speaking use httpOnly",
      "short tip",
      // long enough but no concrete project anchor
      "The authentication subsystem needs stronger session hygiene overall.",
    ];
    for (const observedInProject of vagueCases) {
      const result = safeParseAdvisoryEvidenceCard(
        validEvidence({ observedInProject }),
      );
      expect(result.success).toBe(false);
    }
  });

  it("rejects ungrounded cards missing provenance or options", () => {
    expect(
      AdvisoryEvidenceCardSchema.safeParse({
        observedInProject: validEvidence().observedInProject,
        groundedIn: {
          source: "wiki",
          refId: "x",
          summary: "not a valid source",
        },
        costOfInaction: validEvidence().costOfInaction,
        concreteOptions: validEvidence().concreteOptions,
      }).success,
    ).toBe(false);

    expect(
      safeParseAdvisoryEvidenceCard(
        validEvidence({
          concreteOptions: [
            {
              id: "adopt_now",
              label: "Only one option",
              effortEstimate: "small",
            },
          ],
        }),
      ).success,
    ).toBe(false);

    expect(
      safeParseAdvisoryEvidenceCard(
        validEvidence({ costOfInaction: "consider later" }),
      ).success,
    ).toBe(false);
  });

  it("accepts experience_unit grounding with verifiedRunCount", () => {
    const card = parseAdvisoryEvidenceCard(
      validEvidence({
        groundedIn: {
          source: "experience_unit",
          refId: "exp_auth_localstorage_leak",
          verifiedRunCount: 7,
          summary:
            "Verified pitfall: localStorage JWT leaked via XSS in 7 prior runs.",
        },
      }),
    );
    expect(card.groundedIn.verifiedRunCount).toBe(7);
  });
});

describe("Project rigor profile adaptation", () => {
  it("keeps irreversible_high_risk guards active even when minRigor is production", () => {
    expect(
      isRuleEligibleForRigor(
        { minRigor: "production", severity: "irreversible_high_risk" },
        "prototype",
      ),
    ).toBe(true);
  });

  it("suppresses production-only recommended / nice_to_have in prototype and mvp", () => {
    for (const rigor of ["prototype", "mvp"] as ProjectRigorProfile[]) {
      expect(
        isRuleEligibleForRigor(
          { minRigor: "production", severity: "recommended" },
          rigor,
        ),
      ).toBe(false);
      expect(
        isRuleEligibleForRigor(
          { minRigor: "production", severity: "nice_to_have" },
          rigor,
        ),
      ).toBe(false);
    }
  });

  it("evaluateInflection filters enterprise over-engineering while keeping high-risk guards", () => {
    const engine = new ProactiveAdvisoryEngine({ now: () => FIXED_NOW });
    const highRisk = candidate({
      ruleId: "rule_irreversible_schema",
      minRigor: "production",
      severity: "irreversible_high_risk",
      confidence: 0.95,
      evidence: validEvidence({
        observedInProject:
          "services/billing/schema.ts introduces a destructive DROP COLUMN with no expand/contract path (file:services/billing/schema.ts).",
        groundedIn: {
          source: "experience_unit",
          refId: "exp_destructive_migration",
          verifiedRunCount: 3,
          summary: "Destructive migrations without expand/contract caused rollbacks.",
        },
        costOfInaction:
          "Shipping this migration blocks zero-downtime rollback and can corrupt production billing rows permanently.",
      }),
    });
    const enterpriseOnly = candidate({
      ruleId: "rule_enterprise_sso",
      minRigor: "production",
      severity: "recommended",
      confidence: 0.9,
      category: "enterprise",
      title: "Add enterprise SSO",
      evidence: validEvidence({
        observedInProject:
          "apps/web/login.tsx has password-only auth with no SAML/OIDC hooks (path:apps/web/login.tsx).",
      }),
    });
    const niceProd = candidate({
      ruleId: "rule_audit_log_sink",
      minRigor: "production",
      severity: "nice_to_have",
      confidence: 0.7,
      category: "ops",
      title: "Central audit log sink",
      evidence: validEvidence({
        observedInProject:
          "services/audit/index.ts writes only to stdout with no durable sink (file:services/audit/index.ts).",
      }),
    });

    const prototypeResult = engine.evaluateInflection({
      trigger: "project_kickoff",
      projectStage: "prototype",
      candidates: [highRisk, enterpriseOnly, niceProd],
    });

    expect(prototypeResult.cards.map((c) => c.ruleId)).toEqual([
      "rule_irreversible_schema",
    ]);
    expect(prototypeResult.filteredByRigorRuleIds.sort()).toEqual([
      "rule_audit_log_sink",
      "rule_enterprise_sso",
    ]);

    const productionResult = engine.evaluateInflection({
      trigger: "milestone_audit",
      projectStage: "production",
      candidates: [highRisk, enterpriseOnly, niceProd],
    });
    expect(productionResult.filteredByRigorRuleIds).toEqual([]);
    expect(productionResult.cards.some((c) => c.ruleId === "rule_enterprise_sso")).toBe(
      true,
    );
  });
});

describe("Anti-noise routing & per-inflection budget", () => {
  it("routes severity tiers to interrupt_card / drawer_badge / silent_coverage_log", () => {
    expect(routeForSeverity("irreversible_high_risk")).toBe("interrupt_card");
    expect(routeForSeverity("recommended")).toBe("drawer_badge");
    expect(routeForSeverity("nice_to_have")).toBe("silent_coverage_log");
    expect(Object.values(SEVERITY_TO_ROUTE).sort()).toEqual(
      [...ADVISORY_ROUTES].sort(),
    );
  });

  it("defaults maxCardsPerInflection to 3 and prioritizes highest leverage", () => {
    expect(DEFAULT_MAX_CARDS_PER_INFLECTION).toBe(3);
    const engine = createProactiveAdvisoryEngine({ now: () => FIXED_NOW });

    const rules: AdvisoryCandidateRule[] = [
      candidate({
        ruleId: "low_conf_recommended",
        severity: "recommended",
        confidence: 0.4,
        category: "dx",
      }),
      candidate({
        ruleId: "high_risk",
        severity: "irreversible_high_risk",
        confidence: 0.9,
        minRigor: "prototype",
        category: "architecture",
      }),
      candidate({
        ruleId: "mid_recommended",
        severity: "recommended",
        confidence: 0.75,
        category: "security",
      }),
      candidate({
        ruleId: "another_recommended",
        severity: "recommended",
        confidence: 0.7,
        category: "data",
      }),
      candidate({
        ruleId: "nice",
        severity: "nice_to_have",
        confidence: 0.99,
        category: "polish",
        evidence: validEvidence({
          observedInProject:
            "apps/web/Button.tsx missing loading skeleton (file:apps/web/Button.tsx).",
        }),
      }),
    ];

    const result = engine.evaluateInflection({
      trigger: "high_risk_structural_diff",
      projectStage: "mvp",
      candidates: rules,
    });

    expect(result.maxCardsPerInflection).toBe(3);
    expect(result.cards).toHaveLength(3);
    expect(result.cards[0]?.ruleId).toBe("high_risk");
    expect(result.cards[0]?.route).toBe("interrupt_card");
    expect(result.cards.every((c) => c.route !== "silent_coverage_log")).toBe(
      true,
    );

    const overflow = result.silentCoverageLog.find(
      (e) => e.reason === "budget_overflow",
    );
    expect(overflow?.ruleId).toBe("low_conf_recommended");

    const nice = result.silentCoverageLog.find((e) => e.ruleId === "nice");
    expect(nice?.reason).toBe("nice_to_have");
  });

  it("scores leverage as severity × confidence × personalPreferenceWeight", () => {
    expect(
      computeLeverageScore({
        severity: "irreversible_high_risk",
        confidence: 1,
        personalPreferenceWeight: 1,
      }),
    ).toBe(3);
    expect(
      computeLeverageScore({
        severity: "recommended",
        confidence: 0.5,
        personalPreferenceWeight: 2,
      }),
    ).toBe(2);
  });

  it("boosts accepted rules above equally severe peers via preference weight", () => {
    const engine = createProactiveAdvisoryEngine({ now: () => FIXED_NOW });
    engine.recordDeveloperDecision({
      ruleId: "favored",
      decision: "accepted",
      projectStage: "mvp",
      category: "security",
    });
    engine.recordDeveloperDecision({
      ruleId: "favored",
      decision: "accepted",
      projectStage: "mvp",
      category: "security",
    });

    const result = engine.evaluateInflection({
      trigger: "stage_transition",
      projectStage: "mvp",
      candidates: [
        candidate({
          ruleId: "favored",
          severity: "recommended",
          confidence: 0.8,
          category: "security",
        }),
        candidate({
          ruleId: "peer",
          severity: "recommended",
          confidence: 0.8,
          category: "security",
        }),
      ],
    });

    expect(result.cards[0]?.ruleId).toBe("favored");
    expect(result.cards[0]!.personalPreferenceWeight).toBeGreaterThan(
      result.cards[1]!.personalPreferenceWeight,
    );
  });
});

describe("Dismissal → decision ledger suppression", () => {
  it("permanently suppresses a dismissed rule for the same projectStage", () => {
    const engine = createProactiveAdvisoryEngine({ now: () => FIXED_NOW });
    const rule = candidate({
      ruleId: "rule_dismiss_me",
      severity: "recommended",
    });

    engine.recordDeveloperDecision({
      ruleId: "rule_dismiss_me",
      decision: "dismissed",
      projectStage: "mvp",
      reason: "not relevant for this product",
      category: "security",
    });

    expect(engine.isSuppressedForStage("rule_dismiss_me", "mvp")).toBe(true);

    const again = engine.evaluateInflection({
      trigger: "milestone_audit",
      projectStage: "mvp",
      candidates: [rule],
    });
    expect(again.cards).toHaveLength(0);
    expect(again.suppressedRuleIds).toContain("rule_dismiss_me");
    expect(
      again.silentCoverageLog.some(
        (e) =>
          e.ruleId === "rule_dismiss_me" && e.reason === "suppressed_by_decision",
      ),
    ).toBe(true);

    // Never nags twice at the same stage.
    const secondPass = engine.evaluateInflection({
      trigger: "post_rollback_stuck",
      projectStage: "mvp",
      candidates: [rule],
    });
    expect(secondPass.cards).toHaveLength(0);
  });

  it("re-eligibles a dismissed rule only after projectStage advances (mvp → production)", () => {
    const engine = createProactiveAdvisoryEngine({ now: () => FIXED_NOW });
    expect(stageAdvanced("mvp", "production")).toBe(true);

    engine.recordDeveloperDecision({
      ruleId: "rule_stage_guard",
      decision: "dismissed",
      projectStage: "mvp",
      category: "security",
    });

    const rule = candidate({
      ruleId: "rule_stage_guard",
      minRigor: "mvp",
      severity: "recommended",
    });

    expect(
      engine.evaluateInflection({
        trigger: "stage_transition",
        projectStage: "mvp",
        candidates: [rule],
      }).cards,
    ).toHaveLength(0);

    const upgraded = engine.evaluateInflection({
      trigger: "stage_transition",
      projectStage: "production",
      candidates: [rule],
    });
    expect(upgraded.cards.map((c) => c.ruleId)).toEqual(["rule_stage_guard"]);
    expect(engine.isSuppressedForStage("rule_stage_guard", "production")).toBe(
      false,
    );
  });

  it("records accepted / deferred / dismissed in the decision ledger", () => {
    const engine = createProactiveAdvisoryEngine({ now: () => FIXED_NOW });
    engine.recordDeveloperDecision({
      ruleId: "a",
      decision: "accepted",
      projectStage: "prototype",
    });
    engine.recordDeveloperDecision({
      ruleId: "b",
      decision: "deferred",
      projectStage: "prototype",
      reason: "after demo",
    });
    engine.recordDeveloperDecision({
      ruleId: "c",
      decision: "dismissed",
      projectStage: "prototype",
    });

    const ledger = engine.getDecisionLedger();
    expect(ledger).toHaveLength(3);
    expect(ledger.map((d) => d.decision)).toEqual([
      "accepted",
      "deferred",
      "dismissed",
    ]);
    expect(ledger[0]?.recordedAt).toBe(FIXED_NOW);
    expect(engine.isSuppressedForStage("b", "prototype")).toBe(true);
  });
});

describe("Advisory compounding & personal preference calibration", () => {
  it("boosts high-acceptance rules and decays frequently dismissed ones", () => {
    const engine = createProactiveAdvisoryEngine({ now: () => FIXED_NOW });
    expect(engine.getRulePreferenceStats("r1").preferenceWeight).toBe(
      DEFAULT_PREFERENCE_WEIGHT,
    );

    engine.recordDeveloperDecision({
      ruleId: "r1",
      decision: "accepted",
      projectStage: "mvp",
      category: "architecture",
    });
    engine.recordDeveloperDecision({
      ruleId: "r1",
      decision: "accepted",
      projectStage: "mvp",
      category: "architecture",
    });
    engine.recordDeveloperDecision({
      ruleId: "r2",
      decision: "dismissed",
      projectStage: "mvp",
      category: "polish",
    });
    engine.recordDeveloperDecision({
      ruleId: "r2",
      decision: "dismissed",
      projectStage: "mvp",
      category: "polish",
    });

    const r1 = engine.getRulePreferenceStats("r1");
    const r2 = engine.getRulePreferenceStats("r2");
    expect(r1.acceptCount).toBe(2);
    expect(r1.preferenceWeight).toBeGreaterThan(DEFAULT_PREFERENCE_WEIGHT);
    expect(r2.dismissCount).toBe(2);
    expect(r2.preferenceWeight).toBeLessThan(DEFAULT_PREFERENCE_WEIGHT);

    const arch = engine.getCategoryPreferenceStats("architecture");
    const polish = engine.getCategoryPreferenceStats("polish");
    expect(arch.preferenceWeight).toBeGreaterThan(polish.preferenceWeight);

    // Auto-deprioritize: dismissed rule loses to accepted peer at equal confidence.
    const result = engine.evaluateInflection({
      trigger: "milestone_audit",
      projectStage: "mvp",
      candidates: [
        candidate({
          ruleId: "r1",
          category: "architecture",
          severity: "recommended",
          confidence: 0.8,
        }),
        candidate({
          ruleId: "r2",
          category: "polish",
          severity: "recommended",
          confidence: 0.8,
          // not suppressed: dismissed at mvp but we use a fresh rule id... wait r2 WAS dismissed
        }),
      ],
    });
    // r2 is suppressed at mvp due to dismissal — only r1 surfaces.
    expect(result.cards.map((c) => c.ruleId)).toEqual(["r1"]);
    expect(result.suppressedRuleIds).toContain("r2");
  });

  it("tunes category preference weights independently of rule suppression", () => {
    const engine = createProactiveAdvisoryEngine({ now: () => FIXED_NOW });
    for (let i = 0; i < 3; i += 1) {
      engine.recordDeveloperDecision({
        ruleId: `accepted_${i}`,
        decision: "accepted",
        projectStage: "production",
        category: "data_integrity",
      });
    }
    for (let i = 0; i < 3; i += 1) {
      engine.recordDeveloperDecision({
        ruleId: `dismissed_${i}`,
        decision: "dismissed",
        projectStage: "prototype",
        category: "visual_polish",
      });
    }

    const result = engine.evaluateInflection({
      trigger: "project_kickoff",
      projectStage: "production",
      candidates: [
        candidate({
          ruleId: "fresh_data",
          category: "data_integrity",
          severity: "recommended",
          confidence: 0.7,
          minRigor: "prototype",
        }),
        candidate({
          ruleId: "fresh_polish",
          category: "visual_polish",
          severity: "recommended",
          confidence: 0.7,
          minRigor: "prototype",
        }),
      ],
    });

    expect(result.cards[0]?.ruleId).toBe("fresh_data");
    expect(result.cards[0]!.leverageScore).toBeGreaterThan(
      result.cards[1]!.leverageScore,
    );
  });
});

describe("Invalid evidence is never surfaced as a card", () => {
  it("logs invalid_evidence into silent coverage instead of interrupting", () => {
    const engine = createProactiveAdvisoryEngine({ now: () => FIXED_NOW });
    const bad = candidate({
      ruleId: "vague",
      severity: "irreversible_high_risk",
      evidence: validEvidence({
        observedInProject: "consider best practices",
      }),
    });
    const result = engine.evaluateInflection({
      trigger: "post_rollback_stuck",
      projectStage: "production",
      candidates: [bad],
    });
    expect(result.cards).toHaveLength(0);
    expect(result.silentCoverageLog).toEqual([
      expect.objectContaining({
        ruleId: "vague",
        reason: "invalid_evidence",
      }),
    ]);
  });
});
