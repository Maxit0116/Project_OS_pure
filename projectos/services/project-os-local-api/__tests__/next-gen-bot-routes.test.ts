/**
 * Next-Gen Bot M2-B — localhost HTTP route coverage.
 *
 * Offline / deterministic: injectable NextGenBotRouteState (no real CLIs,
 * no API keys, no network beyond loopback). Synthetic secrets only
 * (FAKE_TEST_*_DO_NOT_USE).
 */
import { afterEach, describe, expect, it } from "vitest";

import type { ExperienceUnit } from "../../harness/experience-distiller.js";
import { CODING_HARD_VERIFIERS } from "../../next-gen-bot/contracts.js";
import {
  DEFAULT_SOFTWARE_ENGINEERING_INSTANCE_ID,
  NEXT_GEN_BOT_ADVISORIES_DECIDE_PATH,
  NEXT_GEN_BOT_ADVISORIES_EVALUATE_PATH,
  NEXT_GEN_BOT_EXPERIENCE_EXPORT_PATH,
  NEXT_GEN_BOT_EXPERIENCE_PATH,
  NEXT_GEN_BOT_SPECIALISTS_PATH,
  NEXT_GEN_BOT_TRACK_RECORD_PATH,
  NEXT_GEN_BOT_TRACK_RECORD_RECEIPT_PATH,
  createNextGenBotRouteState,
  registerNextGenBotRoutes,
  type NextGenBotRouteState,
} from "../next-gen-bot-routes.js";
import {
  LocalApiHttpRouter,
  createLocalApiHttpServer,
  type LocalApiHttpServerHandle,
} from "../router.js";

const FIXED_NOW = "2026-12-31T16:00:00.000Z";
const FAKE_SIGNING_SECRET = "FAKE_TEST_SIGNING_SECRET_DO_NOT_USE_m2b_routes";
/** Synthetic high-entropy blob that survives redact but fails privacy audit. */
const FAKE_HIGH_ENTROPY =
  "FAKE_TEST_TOKEN_DO_NOT_USE_" + "Aa1+/".repeat(12);

const servers: LocalApiHttpServerHandle[] = [];

afterEach(async () => {
  while (servers.length > 0) {
    const handle = servers.pop()!;
    try {
      await handle.stop();
    } catch {
      /* ignore */
    }
  }
});

function baseUnit(overrides: Partial<ExperienceUnit> = {}): ExperienceUnit {
  return {
    id: "exp_base_001",
    status: "private_verified",
    problemSignature:
      "task=react-query-cache;suite=core;outcome=success;stop=completed;tools=edit_file;paths=src/hooks/useCache.ts",
    domainTags: ["domain:edit", "stack:react", "stack:typescript", "suite:core"],
    approachSummary:
      "runner=mock;model=fake;turns=4;stop=completed;tools=read_file → edit_file; invalidate react-query cache keys after mutation",
    pitfallsAvoided: [
      "avoid_stale_cache_after_mutation",
      "tool_fail:edit_filex0",
    ],
    verificationSignals: ["trajectory_passed", "stop:completed"],
    confidenceScore: 0.82,
    verifiedRunCount: 3,
    failedRunCount: 0,
    lastVerifiedAt: "2026-12-31T00:00:00.000Z",
    ...overrides,
  };
}

function validEvidence(overrides: Record<string, unknown> = {}) {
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

function candidate(overrides: Record<string, unknown> = {}) {
  return {
    ruleId: "rule_secure_session",
    category: "security",
    title: "Secure session storage",
    minRigor: "mvp",
    severity: "recommended",
    confidence: 0.85,
    applicableTriggers: [
      "project_kickoff",
      "stage_transition",
      "high_risk_structural_diff",
      "post_rollback_stuck",
      "milestone_audit",
    ],
    evidence: validEvidence(),
    ...overrides,
  };
}

function codingBlueprint(now = FIXED_NOW) {
  return {
    id: "coding_api_specialist",
    version: "1.0.0",
    domainKind: "software_engineering",
    name: { en: "API Coding Specialist", zh: "API 软件工程专职" },
    description: {
      en: "Software engineering specialist for API work.",
      zh: "面向 API 的软件工程专职。",
    },
    objectiveVerifierKinds: [...CODING_HARD_VERIFIERS],
    playbookIds: ["software_engineering"],
    curatedExperiencePackIds: ["pack_coding_floor_v1"],
    createdAt: now,
    updatedAt: now,
  };
}

async function startServer(options: {
  state?: NextGenBotRouteState;
  registerHarnessRoutes?: boolean;
} = {}): Promise<{
  handle: LocalApiHttpServerHandle;
  state: NextGenBotRouteState;
}> {
  const state =
    options.state ??
    createNextGenBotRouteState({
      now: () => FIXED_NOW,
      signingSecret: FAKE_SIGNING_SECRET,
    });
  const handle = await createLocalApiHttpServer({
    registerHarnessRoutes: options.registerHarnessRoutes ?? false,
    nextGenBot: { state },
  });
  servers.push(handle);
  return { handle, state };
}

describe("registerNextGenBotRoutes — registration", () => {
  it("registers all eight Next-Gen Bot paths on the local-api router", () => {
    const router = new LocalApiHttpRouter();
    registerNextGenBotRoutes(router, {
      now: () => FIXED_NOW,
      signingSecret: FAKE_SIGNING_SECRET,
    });
    expect(router.has("GET", NEXT_GEN_BOT_SPECIALISTS_PATH)).toBe(true);
    expect(router.has("POST", NEXT_GEN_BOT_SPECIALISTS_PATH)).toBe(true);
    expect(router.has("POST", NEXT_GEN_BOT_ADVISORIES_EVALUATE_PATH)).toBe(true);
    expect(router.has("POST", NEXT_GEN_BOT_ADVISORIES_DECIDE_PATH)).toBe(true);
    expect(router.has("GET", NEXT_GEN_BOT_EXPERIENCE_PATH)).toBe(true);
    expect(router.has("POST", NEXT_GEN_BOT_EXPERIENCE_EXPORT_PATH)).toBe(true);
    expect(router.has("GET", NEXT_GEN_BOT_TRACK_RECORD_PATH)).toBe(true);
    expect(router.has("POST", NEXT_GEN_BOT_TRACK_RECORD_RECEIPT_PATH)).toBe(
      true,
    );
  });
});

describe("GET /api/next-gen-bot/specialists", () => {
  it("lists the default software-engineering specialist with rigor + privacy", async () => {
    const { handle } = await startServer();
    const res = await fetch(`${handle.url}${NEXT_GEN_BOT_SPECIALISTS_PATH}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/application\/json/);

    const body = (await res.json()) as {
      count: number;
      specialists: Array<{
        instance: { id: string; domainKind: string };
        blueprint: { id: string; domainKind: string };
        rigorProfile: { level: string; projectStage: string };
        privacyPolicy: { allowCrossUserExport: boolean };
      }>;
    };

    expect(body.count).toBeGreaterThanOrEqual(1);
    const def = body.specialists.find(
      (s) => s.instance.id === DEFAULT_SOFTWARE_ENGINEERING_INSTANCE_ID,
    );
    expect(def).toBeDefined();
    expect(def?.instance.domainKind).toBe("software_engineering");
    expect(def?.blueprint.domainKind).toBe("software_engineering");
    expect(def?.rigorProfile.level).toBe("mvp");
    expect(def?.privacyPolicy.allowCrossUserExport).toBe(false);

    const serialized = JSON.stringify(body).toLowerCase();
    expect(serialized).not.toMatch(
      /api[_-]?key|password|authorization|sk-[a-z0-9]/,
    );
  });
});

describe("POST /api/next-gen-bot/specialists", () => {
  it("registers a specialist from a blueprint with default-local privacy", async () => {
    const { handle } = await startServer();
    const res = await fetch(`${handle.url}${NEXT_GEN_BOT_SPECIALISTS_PATH}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        blueprint: codingBlueprint(),
        instanceId: "inst_coding_api_001",
        rigorProfile: { level: "prototype", projectStage: "prototype" },
      }),
    });

    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      specialist: {
        instance: { id: string; privacyPolicy: { allowCrossUserExport: boolean } };
        rigorProfile: { level: string };
        privacyPolicy: { allowCrossUserExport: boolean };
      };
    };
    expect(body.specialist.instance.id).toBe("inst_coding_api_001");
    expect(body.specialist.rigorProfile.level).toBe("prototype");
    expect(body.specialist.privacyPolicy.allowCrossUserExport).toBe(false);
    expect(body.specialist.instance.privacyPolicy.allowCrossUserExport).toBe(
      false,
    );
  });

  it("returns Zod 400 for invalid blueprint payloads", async () => {
    const { handle } = await startServer();
    const res = await fetch(`${handle.url}${NEXT_GEN_BOT_SPECIALISTS_PATH}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        blueprint: {
          id: "Bad Id",
          version: "v1",
          domainKind: "software_engineering",
        },
      }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { code?: string; issues?: unknown[] };
    expect(body.code).toBe("invalid_request");
    expect(Array.isArray(body.issues)).toBe(true);
    expect((body.issues?.length ?? 0) > 0).toBe(true);
  });
});

describe("POST /api/next-gen-bot/advisories/evaluate + decide", () => {
  it("evaluates an inflection and returns routed Evidence Cards + budget metadata", async () => {
    const { handle } = await startServer();
    const res = await fetch(
      `${handle.url}${NEXT_GEN_BOT_ADVISORIES_EVALUATE_PATH}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          trigger: "project_kickoff",
          projectStage: "mvp",
          candidates: [
            candidate({
              ruleId: "rule_high_risk",
              severity: "irreversible_high_risk",
              confidence: 0.95,
              minRigor: "prototype",
            }),
            candidate({
              ruleId: "rule_recommended",
              severity: "recommended",
              confidence: 0.8,
            }),
            candidate({
              ruleId: "rule_nice",
              severity: "nice_to_have",
              confidence: 0.9,
              evidence: validEvidence({
                observedInProject:
                  "apps/web/Button.tsx missing loading skeleton (file:apps/web/Button.tsx).",
              }),
            }),
          ],
        }),
      },
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      trigger: string;
      cards: Array<{ ruleId: string; route: string }>;
      routed: {
        interrupt_card: unknown[];
        drawer_badge: unknown[];
        silent_coverage_log: Array<{ ruleId: string; reason: string }>;
      };
      budget: {
        maxCardsPerInflection: number;
        surfacedCount: number;
        silentCount: number;
      };
    };

    expect(body.trigger).toBe("project_kickoff");
    expect(body.routed.interrupt_card.length).toBe(1);
    expect(body.routed.drawer_badge.length).toBe(1);
    expect(
      body.routed.silent_coverage_log.some((e) => e.ruleId === "rule_nice"),
    ).toBe(true);
    expect(body.budget.maxCardsPerInflection).toBe(3);
    expect(body.budget.surfacedCount).toBe(2);
    expect(body.cards.every((c) => c.route !== "silent_coverage_log")).toBe(
      true,
    );
  });

  it("returns Zod 400 when trigger/inflectionPoint is missing", async () => {
    const { handle } = await startServer();
    const res = await fetch(
      `${handle.url}${NEXT_GEN_BOT_ADVISORIES_EVALUATE_PATH}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectStage: "mvp",
          candidates: [candidate()],
        }),
      },
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { code?: string };
    expect(body.code).toBe("invalid_request");
  });

  it("returns 404 for unknown specialist instanceId on evaluate", async () => {
    const { handle } = await startServer();
    const res = await fetch(
      `${handle.url}${NEXT_GEN_BOT_ADVISORIES_EVALUATE_PATH}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          inflectionPoint: "milestone_audit",
          projectStage: "mvp",
          instanceId: "inst_does_not_exist",
          candidates: [candidate()],
        }),
      },
    );
    expect(res.status).toBe(404);
    const body = (await res.json()) as { code?: string };
    expect(body.code).toBe("specialist_not_found");
  });

  it("suppresses a dismissed rule in the same stage and re-enables after stage advance", async () => {
    const { handle } = await startServer();

    const first = await fetch(
      `${handle.url}${NEXT_GEN_BOT_ADVISORIES_EVALUATE_PATH}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          trigger: "stage_transition",
          projectStage: "mvp",
          candidates: [candidate({ ruleId: "rule_dismiss_me" })],
        }),
      },
    );
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as {
      cards: Array<{ ruleId: string }>;
    };
    expect(firstBody.cards.map((c) => c.ruleId)).toContain("rule_dismiss_me");

    const decide = await fetch(
      `${handle.url}${NEXT_GEN_BOT_ADVISORIES_DECIDE_PATH}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ruleId: "rule_dismiss_me",
          decision: "dismiss",
          projectStage: "mvp",
          category: "security",
          reason: "prototype-only demo",
        }),
      },
    );
    expect(decide.status).toBe(200);
    const decideBody = (await decide.json()) as {
      suppressedForStage: boolean;
      decision: { decision: string };
      preference: { dismissCount: number; preferenceWeight: number };
    };
    expect(decideBody.decision.decision).toBe("dismissed");
    expect(decideBody.suppressedForStage).toBe(true);
    expect(decideBody.preference.dismissCount).toBe(1);
    expect(decideBody.preference.preferenceWeight).toBeLessThan(1);

    const suppressed = await fetch(
      `${handle.url}${NEXT_GEN_BOT_ADVISORIES_EVALUATE_PATH}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          trigger: "stage_transition",
          projectStage: "mvp",
          candidates: [candidate({ ruleId: "rule_dismiss_me" })],
        }),
      },
    );
    const suppressedBody = (await suppressed.json()) as {
      cards: Array<{ ruleId: string }>;
      suppressedRuleIds: string[];
      silentCoverageLog: Array<{ ruleId: string; reason: string }>;
    };
    expect(suppressedBody.cards.map((c) => c.ruleId)).not.toContain(
      "rule_dismiss_me",
    );
    expect(suppressedBody.suppressedRuleIds).toContain("rule_dismiss_me");
    expect(
      suppressedBody.silentCoverageLog.some(
        (e) =>
          e.ruleId === "rule_dismiss_me" && e.reason === "suppressed_by_decision",
      ),
    ).toBe(true);

    const advanced = await fetch(
      `${handle.url}${NEXT_GEN_BOT_ADVISORIES_EVALUATE_PATH}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          trigger: "stage_transition",
          projectStage: "production",
          candidates: [candidate({ ruleId: "rule_dismiss_me" })],
        }),
      },
    );
    const advancedBody = (await advanced.json()) as {
      cards: Array<{ ruleId: string }>;
      suppressedRuleIds: string[];
    };
    expect(advancedBody.cards.map((c) => c.ruleId)).toContain("rule_dismiss_me");
    expect(advancedBody.suppressedRuleIds).not.toContain("rule_dismiss_me");
  });

  it("returns Zod 400 for invalid decide payloads", async () => {
    const { handle } = await startServer();
    const res = await fetch(
      `${handle.url}${NEXT_GEN_BOT_ADVISORIES_DECIDE_PATH}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ruleId: "rule_x",
          decision: "ignore",
          projectStage: "mvp",
        }),
      },
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { code?: string };
    expect(body.code).toBe("invalid_request");
  });
});

describe("GET /api/next-gen-bot/experience", () => {
  it("returns layered overlay counts and supports kickoff recall query", async () => {
    const { handle, state } = await startServer();
    const instanceId = DEFAULT_SOFTWARE_ENGINEERING_INSTANCE_ID;
    expect(
      state.upsertExperienceUnit(
        instanceId,
        baseUnit({
          id: "exp_react_high",
          domainTags: ["domain:edit", "stack:react"],
          confidenceScore: 0.9,
        }),
      ),
    ).toBe(true);

    const overlayRes = await fetch(
      `${handle.url}${NEXT_GEN_BOT_EXPERIENCE_PATH}?instanceId=${encodeURIComponent(instanceId)}`,
    );
    expect(overlayRes.status).toBe(200);
    const overlayBody = (await overlayRes.json()) as {
      overlay: {
        private: { unitCount: number };
        activeUnitCount: number;
        allowCrossUserExport: boolean;
      };
    };
    expect(overlayBody.overlay.allowCrossUserExport).toBe(false);
    expect(overlayBody.overlay.private.unitCount).toBe(1);
    expect(overlayBody.overlay.activeUnitCount).toBe(1);

    const recallRes = await fetch(
      `${handle.url}${NEXT_GEN_BOT_EXPERIENCE_PATH}?instanceId=${encodeURIComponent(instanceId)}&query=${encodeURIComponent("Invalidate react-query cache")}&stackTag=stack:react`,
    );
    expect(recallRes.status).toBe(200);
    const recallBody = (await recallRes.json()) as {
      recall: { units: Array<{ id: string }>; injection: string };
    };
    expect(recallBody.recall.units.some((u) => u.id === "exp_react_high")).toBe(
      true,
    );
    expect(recallBody.recall.injection).toContain("Recalled Experience Units");
  });

  it("returns 400 without instanceId and 404 for unknown specialist", async () => {
    const { handle } = await startServer();
    const missingParam = await fetch(
      `${handle.url}${NEXT_GEN_BOT_EXPERIENCE_PATH}`,
    );
    expect(missingParam.status).toBe(400);

    const unknown = await fetch(
      `${handle.url}${NEXT_GEN_BOT_EXPERIENCE_PATH}?instanceId=inst_missing`,
    );
    expect(unknown.status).toBe(404);
    const body = (await unknown.json()) as { code?: string };
    expect(body.code).toBe("specialist_not_found");
  });
});

describe("POST /api/next-gen-bot/experience/export — privacy gate", () => {
  it("hard-blocks export by default (403) even with optInConfirmed", async () => {
    const { handle } = await startServer();
    const res = await fetch(
      `${handle.url}${NEXT_GEN_BOT_EXPERIENCE_EXPORT_PATH}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          instanceId: DEFAULT_SOFTWARE_ENGINEERING_INSTANCE_ID,
          optInConfirmed: true,
        }),
      },
    );
    expect(res.status).toBe(403);
    const body = (await res.json()) as {
      code?: string;
      allowCrossUserExport?: boolean;
    };
    expect(body.code).toBe("privacy_export_blocked");
    expect(body.allowCrossUserExport).toBe(false);
  });

  it("hard-blocks when optInConfirmed is false", async () => {
    const { handle } = await startServer();
    const create = await fetch(`${handle.url}${NEXT_GEN_BOT_SPECIALISTS_PATH}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        blueprint: {
          ...codingBlueprint(),
          id: "coding_export_enabled",
          privacyPolicy: { allowCrossUserExport: true },
        },
        instanceId: "inst_export_enabled",
        allowCrossUserExport: true,
      }),
    });
    expect(create.status).toBe(201);

    const res = await fetch(
      `${handle.url}${NEXT_GEN_BOT_EXPERIENCE_EXPORT_PATH}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          instanceId: "inst_export_enabled",
          optInConfirmed: false,
        }),
      },
    );
    expect(res.status).toBe(403);
    const body = (await res.json()) as { code?: string; optInConfirmed?: boolean };
    expect(body.code).toBe("privacy_export_blocked");
    expect(body.optInConfirmed).toBe(false);
  });

  it("exports clean units when opted-in + allowCrossUserExport, rejecting FAKE_TEST_TOKEN_DO_NOT_USE leaks", async () => {
    const { handle, state } = await startServer();
    const create = await fetch(`${handle.url}${NEXT_GEN_BOT_SPECIALISTS_PATH}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        blueprint: {
          ...codingBlueprint(),
          id: "coding_export_clean",
          privacyPolicy: { allowCrossUserExport: true },
        },
        instanceId: "inst_export_clean",
        allowCrossUserExport: true,
      }),
    });
    expect(create.status).toBe(201);

    state.upsertExperienceUnit(
      "inst_export_clean",
      baseUnit({ id: "exp_clean_export" }),
    );
    state.upsertExperienceUnit(
      "inst_export_clean",
      baseUnit({
        id: "exp_leaky_export",
        approachSummary: `debug dump ${FAKE_HIGH_ENTROPY}`,
        problemSignature: `path=/Users/alice/project/secret.env token=sk-FAKE_TEST_TOKEN_DO_NOT_USE_abcdef`,
      }),
    );

    const res = await fetch(
      `${handle.url}${NEXT_GEN_BOT_EXPERIENCE_EXPORT_PATH}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          instanceId: "inst_export_clean",
          optInConfirmed: true,
          includePrivateUnits: true,
        }),
      },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      exported: Array<{ id: string }>;
      rejected: Array<{ unit: { id: string }; reason: string }>;
    };
    expect(body.exported.map((u) => u.id)).toContain("exp_clean_export");
    expect(body.exported.map((u) => u.id)).not.toContain("exp_leaky_export");
    expect(body.rejected.some((r) => r.unit.id === "exp_leaky_export")).toBe(
      true,
    );
    expect(JSON.stringify(body.exported)).not.toContain(
      "FAKE_TEST_TOKEN_DO_NOT_USE",
    );
  });

  it("returns 404 for unknown specialist on export", async () => {
    const { handle } = await startServer();
    const res = await fetch(
      `${handle.url}${NEXT_GEN_BOT_EXPERIENCE_EXPORT_PATH}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          instanceId: "inst_missing_export",
          optInConfirmed: true,
        }),
      },
    );
    expect(res.status).toBe(404);
    const body = (await res.json()) as { code?: string };
    expect(body.code).toBe("specialist_not_found");
  });
});

describe("track-record receipt + verification", () => {
  it("records a signed delivery receipt and surfaces verifiable track-record metrics", async () => {
    const { handle } = await startServer();
    const instanceId = DEFAULT_SOFTWARE_ENGINEERING_INSTANCE_ID;

    const receiptRes = await fetch(
      `${handle.url}${NEXT_GEN_BOT_TRACK_RECORD_RECEIPT_PATH}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          receiptId: "rcpt_m2b_001",
          instanceId,
          deliveredAt: "2026-12-30T12:00:00.000Z",
          userId: "user_alpha",
          projectId: "proj_alpha",
          isSandboxSelfTest: false,
          domainTags: ["typescript", "api"],
          problemCategory: "api-auth-regression",
          approachSummary: "Tighten auth middleware and add regression tests",
          tokensUsed: 12_000,
          objective: {
            ciPassed: true,
            testsPassed: true,
            verifierPassed: true,
            userAccepted: true,
            zeroRollback: true,
          },
          passAt1: true,
        }),
      },
    );
    expect(receiptRes.status).toBe(201);
    const receiptBody = (await receiptRes.json()) as {
      verified: boolean;
      receipt: {
        signature: string;
        payloadHash: string;
        signatureAlg: string;
        agentId: string;
      };
      signedReceiptCount: number;
    };
    expect(receiptBody.verified).toBe(true);
    expect(receiptBody.signedReceiptCount).toBe(1);
    expect(receiptBody.receipt.signatureAlg).toBe("HMAC-SHA256");
    expect(receiptBody.receipt.signature).toMatch(/^[a-f0-9]{64}$/i);
    expect(receiptBody.receipt.payloadHash).toMatch(/^[a-f0-9]{64}$/i);

    const trackRes = await fetch(
      `${handle.url}${NEXT_GEN_BOT_TRACK_RECORD_PATH}?instanceId=${encodeURIComponent(instanceId)}`,
    );
    expect(trackRes.status).toBe(200);
    const trackBody = (await trackRes.json()) as {
      signedReceiptCount: number;
      trackRecord: {
        agentId: string;
        verifiedDeliveries: number;
        weightedDeliveries: number;
        independentUserCount: number;
        independentProjectCount: number;
        caseCards: unknown[];
        officialBenchmarkBadges: unknown[];
        listingMetadata: unknown;
        trustTier: string;
      };
    };
    expect(trackBody.signedReceiptCount).toBe(1);
    expect(trackBody.trackRecord.verifiedDeliveries).toBe(1);
    expect(trackBody.trackRecord.weightedDeliveries).toBeGreaterThan(0);
    expect(trackBody.trackRecord.independentUserCount).toBe(1);
    expect(trackBody.trackRecord.independentProjectCount).toBe(1);
    expect(trackBody.trackRecord.caseCards.length).toBeGreaterThanOrEqual(1);
    expect(Array.isArray(trackBody.trackRecord.officialBenchmarkBadges)).toBe(
      true,
    );
    expect(trackBody.trackRecord.listingMetadata).toBeNull();
  });

  it("rejects missing / incomplete objective signals with 400", async () => {
    const { handle } = await startServer();
    const res = await fetch(
      `${handle.url}${NEXT_GEN_BOT_TRACK_RECORD_RECEIPT_PATH}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          receiptId: "rcpt_bad",
          instanceId: DEFAULT_SOFTWARE_ENGINEERING_INSTANCE_ID,
          deliveredAt: "2026-12-30T12:00:00.000Z",
          userId: "user_alpha",
          projectId: "proj_alpha",
          problemCategory: "api-auth-regression",
          approachSummary: "missing objective",
          objective: {
            ciPassed: true,
            // incomplete — Zod requires all five booleans
          },
        }),
      },
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { code?: string };
    expect(body.code).toBe("invalid_request");
  });

  it("returns 404 for unknown specialist when recording a receipt", async () => {
    const { handle } = await startServer();
    const res = await fetch(
      `${handle.url}${NEXT_GEN_BOT_TRACK_RECORD_RECEIPT_PATH}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          receiptId: "rcpt_missing",
          instanceId: "inst_missing_receipt",
          deliveredAt: "2026-12-30T12:00:00.000Z",
          userId: "user_alpha",
          projectId: "proj_alpha",
          problemCategory: "api-auth-regression",
          approachSummary: "n/a",
          objective: {
            ciPassed: true,
            testsPassed: true,
            verifierPassed: true,
            userAccepted: true,
            zeroRollback: true,
          },
        }),
      },
    );
    expect(res.status).toBe(404);
    const body = (await res.json()) as { code?: string };
    expect(body.code).toBe("specialist_not_found");
  });

  it("returns 400 for track-record GET without instanceId/agentId", async () => {
    const { handle } = await startServer();
    const res = await fetch(`${handle.url}${NEXT_GEN_BOT_TRACK_RECORD_PATH}`);
    expect(res.status).toBe(400);
  });
});

describe("LocalApiHttpRouter — Next-Gen Bot 404", () => {
  it("returns JSON 404 for unknown next-gen paths", async () => {
    const { handle } = await startServer();
    const res = await fetch(`${handle.url}/api/next-gen-bot/unknown`);
    expect(res.status).toBe(404);
    const body = (await res.json()) as { code?: string };
    expect(body.code).toBe("not_found");
  });
});
