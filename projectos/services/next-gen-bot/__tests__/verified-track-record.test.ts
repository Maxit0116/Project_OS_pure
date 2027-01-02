/**
 * Next-Gen Bot M1 Track 4 — VerifiedTrackRecord unit coverage.
 *
 * Uses only synthetic dummy secrets clearly marked fake
 * (e.g. FAKE_TEST_SIGNING_SECRET_DO_NOT_USE). Never hardcode real API keys.
 */
import { describe, expect, it } from "vitest";

import {
  EXPERIENCE_PATH_PLACEHOLDER,
  EXPERIENCE_REDACTED,
} from "../../harness/experience-distiller.js";
import {
  aggregateTrackRecord,
  buildIntegrityPayload,
  buildRedactedCaseCard,
  canonicalJson,
  canonicalize,
  compareTrustTier,
  createSignedDeliveryReceipt,
  createVerifiedTrackRecordService,
  deriveTrustTier,
  perGroupWeight,
  verifyDeliveryReceipt,
  type DeliveryReceiptInput,
  type ObjectiveVerdictSignals,
  type SignedDeliveryReceipt,
} from "../verified-track-record.js";

/** Synthetic HMAC secret — clearly not a production credential. */
const FAKE_SIGNING_SECRET = "FAKE_TEST_SIGNING_SECRET_DO_NOT_USE_vtr_m1";
const FAKE_OTHER_SECRET = "FAKE_TEST_SIGNING_SECRET_OTHER_DO_NOT_USE";

const AGENT_ID = "specialist.coding.api-fixer";
const NOW = "2026-12-31T15:00:00.000Z";

const ALL_PASS: ObjectiveVerdictSignals = {
  ciPassed: true,
  testsPassed: true,
  verifierPassed: true,
  userAccepted: true,
  zeroRollback: true,
};

function baseInput(
  overrides: Partial<DeliveryReceiptInput> = {},
): DeliveryReceiptInput {
  return {
    receiptId: "rcpt_test_001",
    agentId: AGENT_ID,
    deliveredAt: "2026-12-30T12:00:00.000Z",
    userId: "user_alpha",
    projectId: "proj_alpha",
    isSandboxSelfTest: false,
    domainTags: ["typescript", "api"],
    problemCategory: "api-auth-regression",
    approachSummary: "Tighten auth middleware and add regression tests",
    tokensUsed: 12_000,
    objective: { ...ALL_PASS },
    passAt1: true,
    ...overrides,
  };
}

function sign(
  overrides: Partial<DeliveryReceiptInput> = {},
  secret: string = FAKE_SIGNING_SECRET,
): SignedDeliveryReceipt {
  return createSignedDeliveryReceipt(baseInput(overrides), secret);
}

describe("canonicalJson / integrity hashing", () => {
  it("sorts object keys deterministically regardless of insertion order", () => {
    const a = canonicalize({ b: 1, a: { z: 2, y: 3 } });
    const b = canonicalize({ a: { y: 3, z: 2 }, b: 1 });
    expect(canonicalJson(a)).toBe(canonicalJson(b));
  });

  it("buildIntegrityPayload is stable for equivalent receipts", () => {
    const left = buildIntegrityPayload(baseInput());
    const right = buildIntegrityPayload(
      baseInput({
        domainTags: ["typescript", "api"],
        objective: { ...ALL_PASS },
      }),
    );
    expect(canonicalJson(left)).toBe(canonicalJson(right));
  });
});

describe("createSignedDeliveryReceipt + verifyDeliveryReceipt", () => {
  it("signs and verifies a valid receipt", () => {
    const service = createVerifiedTrackRecordService();
    const receipt = service.createSignedDeliveryReceipt(
      baseInput(),
      FAKE_SIGNING_SECRET,
    );
    expect(receipt.schemaVersion).toBe(1);
    expect(receipt.signatureAlg).toBe("HMAC-SHA256");
    expect(receipt.payloadHash).toMatch(/^[a-f0-9]{64}$/);
    expect(receipt.signature).toMatch(/^[a-f0-9]{64}$/);

    const verified = service.verifyDeliveryReceipt(
      receipt,
      FAKE_SIGNING_SECRET,
    );
    expect(verified).toEqual({ ok: true, payloadHash: receipt.payloadHash });
  });

  it("rejects tampered objective signals (hash mismatch)", () => {
    const receipt = sign();
    const tampered: SignedDeliveryReceipt = {
      ...receipt,
      objective: { ...receipt.objective, ciPassed: false },
    };
    const result = verifyDeliveryReceipt(tampered, FAKE_SIGNING_SECRET);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("hash_mismatch");
  });

  it("rejects forged signature with wrong secret", () => {
    const receipt = sign();
    const result = verifyDeliveryReceipt(receipt, FAKE_OTHER_SECRET);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("signature_invalid");
  });

  it("rejects payloadHash / signature bit flips", () => {
    const receipt = sign();
    const flippedHash: SignedDeliveryReceipt = {
      ...receipt,
      payloadHash: "0".repeat(64),
    };
    expect(verifyDeliveryReceipt(flippedHash, FAKE_SIGNING_SECRET).ok).toBe(
      false,
    );

    const flippedSig: SignedDeliveryReceipt = {
      ...receipt,
      signature: "ab".repeat(32),
    };
    // Hash still matches integrity; HMAC fails.
    const sigResult = verifyDeliveryReceipt(flippedSig, FAKE_SIGNING_SECRET);
    expect(sigResult.ok).toBe(false);
    if (!sigResult.ok) expect(sigResult.reason).toBe("signature_invalid");
  });
});

describe("anti-gaming independent-user / project weighting", () => {
  it("log curve: 50 same-tenant receipts << 10 independent tenants", () => {
    expect(perGroupWeight(50)).toBeCloseTo(Math.log2(51), 8);
    expect(perGroupWeight(1)).toBe(1);
    // 50 farmed loops contribute ~5.67; ten independent singles contribute 10.
    expect(perGroupWeight(50)).toBeLessThan(6);
    expect(10 * perGroupWeight(1)).toBe(10);
    expect(perGroupWeight(50)).toBeLessThan(10 * perGroupWeight(1));
  });

  it("1 user × 50 identical-project receipts scores far below 10×10 diversity", () => {
    const farmerReceipts = Array.from({ length: 50 }, (_, i) =>
      sign({
        receiptId: `rcpt_farm_${i}`,
        userId: "user_farmer",
        projectId: "proj_farm",
        deliveredAt: `2026-12-01T${String(i % 24).padStart(2, "0")}:00:00.000Z`,
        tokensUsed: 1_000,
        domainTags: ["typescript"],
      }),
    );

    const diverseReceipts: SignedDeliveryReceipt[] = [];
    for (let i = 0; i < 10; i += 1) {
      diverseReceipts.push(
        sign({
          receiptId: `rcpt_div_${i}`,
          userId: `user_div_${i}`,
          projectId: `proj_div_${i}`,
          deliveredAt: `2026-12-10T${String(i).padStart(2, "0")}:00:00.000Z`,
          tokensUsed: 1_000,
          domainTags: ["typescript"],
        }),
      );
    }

    const farmed = aggregateTrackRecord(AGENT_ID, farmerReceipts, {
      signingSecret: FAKE_SIGNING_SECRET,
      now: NOW,
    });
    const diverse = aggregateTrackRecord(AGENT_ID, diverseReceipts, {
      signingSecret: FAKE_SIGNING_SECRET,
      now: NOW,
    });

    expect(farmed.realDeliveryCount).toBe(50);
    expect(diverse.realDeliveryCount).toBe(10);
    expect(farmed.verifiedDeliveries).toBeCloseTo(Math.log2(51), 4);
    expect(diverse.verifiedDeliveries).toBeCloseTo(10, 4);

    // Effective weighted deliveries: farmer << diverse despite 5× raw volume.
    expect(farmed.verifiedDeliveries).toBeLessThan(
      diverse.verifiedDeliveries * 0.7,
    );
    expect(farmed.independentUserCount).toBe(1);
    expect(farmed.independentProjectCount).toBe(1);
    expect(diverse.independentUserCount).toBe(10);
    expect(diverse.independentProjectCount).toBe(10);

    expect(farmed.trustTier).toBe("single_tenant");
    expect(diverse.trustTier).toBe("high_confidence");
    expect(compareTrustTier(farmed.trustTier, diverse.trustTier)).toBeLessThan(
      0,
    );
  });

  it("sandbox self-tests never inflate verifiedDeliveries", () => {
    const receipts = [
      sign({
        receiptId: "rcpt_real",
        isSandboxSelfTest: false,
        userId: "u1",
        projectId: "p1",
      }),
      sign({
        receiptId: "rcpt_sandbox_1",
        isSandboxSelfTest: true,
        userId: "u1",
        projectId: "p1",
      }),
      sign({
        receiptId: "rcpt_sandbox_2",
        isSandboxSelfTest: true,
        userId: "u1",
        projectId: "p1",
      }),
    ];
    const record = aggregateTrackRecord(AGENT_ID, receipts, {
      signingSecret: FAKE_SIGNING_SECRET,
      now: NOW,
    });
    expect(record.sandboxSelfTestCount).toBe(2);
    expect(record.realDeliveryCount).toBe(1);
    expect(record.verifiedDeliveries).toBe(1);
    expect(record.acceptedReceipts).toBe(3);
  });
});

describe("aggregateTrackRecord metrics + rejection", () => {
  it("rejects tampered / wrong-agent receipts cleanly", () => {
    const good = sign({ receiptId: "good" });
    const wrongAgent = sign({ receiptId: "wrong_agent", agentId: "other.agent" });
    const tampered = {
      ...sign({ receiptId: "tampered" }),
      objective: { ...ALL_PASS, testsPassed: false },
    };
    const garbage = { not: "a receipt" };

    const record = aggregateTrackRecord(
      AGENT_ID,
      [good, wrongAgent, tampered, garbage],
      { signingSecret: FAKE_SIGNING_SECRET, now: NOW },
    );
    expect(record.rejectedReceipts).toBe(3);
    expect(record.acceptedReceipts).toBe(1);
    expect(record.verifiedDeliveries).toBe(1);
  });

  it("computes weighted rates, tokens, and domain breakdown", () => {
    const receipts = [
      sign({
        receiptId: "r1",
        userId: "u1",
        projectId: "p1",
        domainTags: ["typescript", "api"],
        tokensUsed: 10_000,
        passAt1: true,
        objective: { ...ALL_PASS },
      }),
      sign({
        receiptId: "r2",
        userId: "u2",
        projectId: "p2",
        domainTags: ["typescript"],
        tokensUsed: 20_000,
        passAt1: false,
        objective: {
          ...ALL_PASS,
          userAccepted: false,
          zeroRollback: false,
        },
      }),
      sign({
        receiptId: "r3",
        userId: "u3",
        projectId: "p3",
        domainTags: ["react"],
        tokensUsed: 30_000,
        passAt1: true,
        objective: { ...ALL_PASS, userAccepted: true, zeroRollback: true },
      }),
    ];

    const record = aggregateTrackRecord(AGENT_ID, receipts, {
      signingSecret: FAKE_SIGNING_SECRET,
      now: NOW,
    });

    expect(record.verifiedDeliveries).toBe(3);
    expect(record.independentUserCount).toBe(3);
    expect(record.independentProjectCount).toBe(3);
    // 2/3 passAt1, 2/3 accept, 2/3 zeroRollback
    expect(record.objectivePassAt1Rate).toBeCloseTo(2 / 3, 4);
    expect(record.userAcceptRate).toBeCloseTo(2 / 3, 4);
    expect(record.cleanZeroRollbackRate).toBeCloseTo(2 / 3, 4);
    expect(record.avgTokensPerDelivery).toBeCloseTo(20_000, 4);

    const byDomain = Object.fromEntries(
      record.domainBreakdown.map((d) => [d.domain, d]),
    );
    expect(byDomain.typescript?.receiptCount).toBe(2);
    expect(byDomain.typescript?.weightedDeliveries).toBeCloseTo(2, 4);
    expect(byDomain.api?.receiptCount).toBe(1);
    expect(byDomain.react?.receiptCount).toBe(1);
  });
});

describe("Redacted Case Cards + privacy rejection", () => {
  it("emits privacy-safe case cards from clean receipts", () => {
    const receipt = sign({
      problemCategory: "flaky-ci-timeout",
      approachSummary: "Quarantine flaky suite and tighten waits",
      domainTags: ["ci", "vitest"],
    });
    const built = buildRedactedCaseCard(receipt);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.card.problemCategory).toBe("flaky-ci-timeout");
    expect(built.card.approachSummary).toContain("Quarantine");
    expect(built.card.objectiveVerdict.ciPassed).toBe(true);
  });

  it("redacts secrets/paths and rejects residual-leak case cards", () => {
    const scrubbed = sign({
      receiptId: "rcpt_scrubbed",
      // Absolute user path + sk- shaped token — redactor must scrub both.
      approachSummary:
        "Fixed auth in /Users/alice/secret-app/src/auth.ts using sk-FAKE_TEST_TOKEN_DO_NOT_USE_abcdef123456",
      problemCategory: "auth-leak-demo",
    });

    const scrubbedBuilt = buildRedactedCaseCard(scrubbed);
    expect(scrubbedBuilt.ok).toBe(true);
    if (!scrubbedBuilt.ok) return;
    expect(scrubbedBuilt.card.approachSummary).toContain(
      EXPERIENCE_PATH_PLACEHOLDER,
    );
    expect(scrubbedBuilt.card.approachSummary).toContain(EXPERIENCE_REDACTED);
    expect(scrubbedBuilt.card.approachSummary).not.toMatch(/\/Users\/alice/);
    expect(scrubbedBuilt.card.approachSummary).not.toMatch(
      /\bsk-[A-Za-z0-9_-]{4,}\b/,
    );

    // High-entropy blob that survives redaction patterns but fails the
    // independent privacy audit gate → Case Card must be rejected.
    const residualEntropy = `FAKEENTROPYBLOB_DO_NOT_USE_${"x".repeat(48)}`;
    const leaky = sign({
      receiptId: "rcpt_leaky_entropy",
      approachSummary: `Investigated opaque blob ${residualEntropy}`,
      problemCategory: "entropy-leak-demo",
    });
    const leakyBuilt = buildRedactedCaseCard(leaky);
    expect(leakyBuilt.ok).toBe(false);
    if (leakyBuilt.ok) return;
    expect(leakyBuilt.violations.length).toBeGreaterThan(0);

    const record = aggregateTrackRecord(AGENT_ID, [scrubbed, leaky], {
      signingSecret: FAKE_SIGNING_SECRET,
      now: NOW,
    });
    expect(record.rejectedCaseCards).toBeGreaterThanOrEqual(1);
    expect(record.caseCards.length).toBeGreaterThanOrEqual(1);
    for (const card of record.caseCards) {
      expect(card.approachSummary).not.toMatch(/\/Users\/[A-Za-z0-9._-]+/);
      expect(card.approachSummary).not.toMatch(/\bsk-[A-Za-z0-9_-]{4,}\b/);
      expect(card.approachSummary).not.toContain(residualEntropy);
    }
    expect(record.caseCards.length + record.rejectedCaseCards).toBe(
      record.realDeliveryCount,
    );
  });
});

describe("reserved badge / monetization metadata roundtrip", () => {
  it("preserves officialBenchmarkBadges and listingMetadata", () => {
    const receipt = sign();
    const record = aggregateTrackRecord(AGENT_ID, [receipt], {
      signingSecret: FAKE_SIGNING_SECRET,
      now: NOW,
      officialBadges: [
        {
          suiteId: "official.coding.smoke",
          suiteVersion: "0.1.0",
          passed: true,
          scoredAt: "2026-12-31T00:00:00.000Z",
          score: 0.98,
          label: "Coding Smoke (Phase 2 slot)",
        },
      ],
      listingMetadata: {
        pricingTier: [
          {
            id: "community_free",
            label: "Community Free",
            priceCents: 0,
            currency: "USD",
          },
          {
            id: "pro",
            label: "Pro",
            priceCents: 1900,
            currency: "USD",
          },
        ],
        licenseModel: "freemium",
        revenueShareBps: 1500,
      },
    });

    expect(record.officialBenchmarkBadges).toHaveLength(1);
    expect(record.officialBenchmarkBadges[0]?.suiteId).toBe(
      "official.coding.smoke",
    );
    expect(record.officialBenchmarkBadges[0]?.score).toBe(0.98);
    expect(record.listingMetadata?.licenseModel).toBe("freemium");
    expect(record.listingMetadata?.revenueShareBps).toBe(1500);
    expect(record.listingMetadata?.pricingTier?.map((t) => t.id)).toEqual([
      "community_free",
      "pro",
    ]);
  });
});

describe("deriveTrustTier", () => {
  it("maps evidence ladders as expected", () => {
    expect(
      deriveTrustTier({
        sandboxSelfTestCount: 3,
        realDeliveryCount: 0,
        verifiedDeliveries: 0,
        independentUserCount: 0,
        independentProjectCount: 0,
      }),
    ).toBe("sandbox_only");

    expect(
      deriveTrustTier({
        sandboxSelfTestCount: 0,
        realDeliveryCount: 50,
        verifiedDeliveries: 5.6,
        independentUserCount: 1,
        independentProjectCount: 1,
      }),
    ).toBe("single_tenant");

    expect(
      deriveTrustTier({
        sandboxSelfTestCount: 0,
        realDeliveryCount: 10,
        verifiedDeliveries: 10,
        independentUserCount: 10,
        independentProjectCount: 10,
      }),
    ).toBe("high_confidence");
  });
});
