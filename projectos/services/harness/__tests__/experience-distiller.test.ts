/**
 * V28 Track D — ExperienceUnit distiller + privacy firewall unit coverage.
 *
 * Uses only synthetic dummy secrets clearly marked fake
 * (e.g. FAKE_TEST_TOKEN_DO_NOT_USE). Never hardcode real API keys.
 */
import { describe, expect, it } from "vitest";

import type { CodingTrajectoryRecord } from "../trajectory-store.js";
import {
  DEPRECATE_CONFIDENCE_FLOOR,
  EXPERIENCE_CODE_PLACEHOLDER,
  EXPERIENCE_EMAIL_PLACEHOLDER,
  EXPERIENCE_PATH_PLACEHOLDER,
  EXPERIENCE_REDACTED,
  ExperienceUnitSchema,
  PROMOTE_CONFIDENCE_THRESHOLD,
  PROMOTE_MIN_VERIFIED_RUNS,
  auditExperiencePrivacy,
  distillTrajectoryToExperience,
  parseExperienceUnit,
  promoteExperienceUnit,
  recordExperienceOutcome,
  redactForExperience,
  safeParseExperienceUnit,
  type ExperienceUnit,
} from "../experience-distiller.js";

/** Synthetic dummy — clearly not a real credential (shapes match redactors). */
const FAKE_SK = "sk-FAKE_TEST_TOKEN_DO_NOT_USE_abcdef";
const FAKE_KEY = "key_FAKE_TEST_TOKEN_DO_NOT_USE_xyz";
/** ghp_ body must be 20+ alphanumeric (no underscores) to match PAT shape. */
const FAKE_GHP = "ghp_FAKETESTTOKENDONotUse0001";
const FAKE_BEARER = "Bearer FAKE_TEST_TOKEN_DO_NOT_USE_bearer_value";
/** AKIA + exactly 16 alphanumeric chars — AWS example-shaped fake. */
const FAKE_AWS = "AKIAFAKETESTTOKEN000";
const FAKE_EMAIL = "agent.fake@example.test";

function baseUnit(overrides: Partial<ExperienceUnit> = {}): ExperienceUnit {
  return {
    id: "exp_test_unit_001",
    status: "observed_candidate",
    problemSignature: "task=demo;suite=core;outcome=success;stop=completed;tools=read_file;paths=src/a.ts",
    domainTags: ["suite:core", "outcome:pass", "domain:read"],
    approachSummary: "runner=mock;model=fake;turns=3;stop=completed;tools=read_file",
    pitfallsAvoided: [],
    verificationSignals: ["trajectory_passed", "stop:completed"],
    confidenceScore: 0.55,
    verifiedRunCount: 1,
    failedRunCount: 0,
    lastVerifiedAt: "2026-12-31T00:00:00.000Z",
    ...overrides,
  };
}

function baseRecord(
  overrides: Partial<CodingTrajectoryRecord> = {},
): CodingTrajectoryRecord {
  return {
    trajectoryId: "traj-exp-001",
    timestamp: "2026-12-31T12:00:00.000Z",
    taskId: "feature-multifile-api",
    suite: "core",
    runner: "mock",
    model: "fake-model",
    passed: true,
    stopReason: "completed",
    turns: 4,
    durationMs: 8_000,
    tokens: {
      input: 1_000,
      output: 200,
      cachedInput: 100,
      subagentTokens: 0,
      effectiveTokens: 1_100,
    },
    toolCalls: [
      {
        turn: 1,
        name: "read_file",
        argsSummary: '{"path":"src/index.ts"}',
        ok: true,
        durationMs: 10,
        outputPreview: "export const ok = true;",
      },
      {
        turn: 2,
        name: "edit_file",
        argsSummary: '{"path":"src/index.ts"}',
        ok: true,
        durationMs: 20,
        outputPreview: "patched",
      },
    ],
    changedPaths: ["src/index.ts"],
    verifierSummary: "tests_passed",
    ...overrides,
  };
}

describe("redactForExperience (V28 privacy firewall)", () => {
  it("strips sk-*, key_*, ghp_*, Bearer tokens, and AWS access keys", () => {
    const raw = [
      `api=${FAKE_SK}`,
      `cursor=${FAKE_KEY}`,
      `gh=${FAKE_GHP}`,
      FAKE_BEARER,
      `aws=${FAKE_AWS}`,
      "Authorization: Bearer FAKE_TEST_TOKEN_DO_NOT_USE_hdr",
    ].join(" | ");

    const redacted = redactForExperience(raw);

    expect(redacted).not.toContain(FAKE_SK);
    expect(redacted).not.toContain(FAKE_KEY);
    expect(redacted).not.toContain(FAKE_GHP);
    expect(redacted).not.toContain("FAKE_TEST_TOKEN_DO_NOT_USE_bearer_value");
    expect(redacted).not.toContain(FAKE_AWS);
    expect(redacted).toContain(EXPERIENCE_REDACTED);
  });

  it("redacts absolute local user paths and /workspace/local-secrets", () => {
    const raw =
      "opened /Users/alice/project/secret.env and /home/bob/.ssh/id_rsa then /workspace/local-secrets/api.key";
    const redacted = redactForExperience(raw);
    expect(redacted).not.toContain("/Users/alice");
    expect(redacted).not.toContain("/home/bob");
    expect(redacted).not.toContain("/workspace/local-secrets/");
    expect(redacted).toContain(EXPERIENCE_PATH_PLACEHOLDER);
  });

  it("redacts emails and private code literals", () => {
    const raw = `contact ${FAKE_EMAIL}; password="FAKE_TEST_TOKEN_DO_NOT_USE_pass"`;
    const redacted = redactForExperience(raw);
    expect(redacted).not.toContain(FAKE_EMAIL);
    expect(redacted).toContain(EXPERIENCE_EMAIL_PLACEHOLDER);
    expect(redacted).toContain(EXPERIENCE_CODE_PLACEHOLDER);
    expect(redacted).not.toContain("FAKE_TEST_TOKEN_DO_NOT_USE_pass");
  });
});

describe("auditExperiencePrivacy", () => {
  it("accepts a clean unit", () => {
    const audit = auditExperiencePrivacy(baseUnit());
    expect(audit.ok).toBe(true);
    expect(audit.violations).toEqual([]);
  });

  it("rejects units that still contain secret-like entropy or local paths", () => {
    const leaky = baseUnit({
      approachSummary: `used ${FAKE_SK} from /Users/carol/code`,
      pitfallsAvoided: [`email=${FAKE_EMAIL}`],
    });
    const audit = auditExperiencePrivacy(leaky);
    expect(audit.ok).toBe(false);
    expect(audit.violations).toEqual(
      expect.arrayContaining(["sk_api_key", "users_path", "email"]),
    );
  });
});

describe("promoteExperienceUnit / recordExperienceOutcome (anti-rot)", () => {
  it("boosts confidence on verified passes and promotes at threshold", () => {
    let unit = baseUnit({
      confidenceScore: 0.55,
      verifiedRunCount: 1,
      status: "observed_candidate",
    });

    unit = recordExperienceOutcome(unit, {
      passed: true,
      verifiedBy: "ci",
      at: "2026-12-31T01:00:00.000Z",
    });
    expect(unit.verifiedRunCount).toBe(2);
    expect(unit.confidenceScore).toBeGreaterThan(0.55);
    expect(unit.lastVerifiedAt).toBe("2026-12-31T01:00:00.000Z");
    // 0.55 + 0.18 = 0.73 >= promote threshold with 2 verified runs
    expect(unit.confidenceScore).toBeGreaterThanOrEqual(
      PROMOTE_CONFIDENCE_THRESHOLD,
    );
    expect(unit.verifiedRunCount).toBeGreaterThanOrEqual(PROMOTE_MIN_VERIFIED_RUNS);
    expect(unit.status).toBe("private_verified");
  });

  it("promoteExperienceUnit is a pure gate on confidence + verified count", () => {
    const low = promoteExperienceUnit(
      baseUnit({ confidenceScore: 0.9, verifiedRunCount: 1 }),
    );
    expect(low.status).toBe("observed_candidate");

    const ready = promoteExperienceUnit(
      baseUnit({
        confidenceScore: PROMOTE_CONFIDENCE_THRESHOLD,
        verifiedRunCount: PROMOTE_MIN_VERIFIED_RUNS,
      }),
    );
    expect(ready.status).toBe("private_verified");
  });

  it("decays confidence on failures and deprecates when anti-rot triggers", () => {
    let unit = baseUnit({
      confidenceScore: 0.4,
      verifiedRunCount: 1,
      failedRunCount: 0,
      status: "observed_candidate",
    });

    unit = recordExperienceOutcome(unit, {
      passed: false,
      verifiedBy: "unit_test",
    });
    expect(unit.failedRunCount).toBe(1);
    expect(unit.confidenceScore).toBeLessThan(0.4);

    // Drive below deprecate floor.
    unit = recordExperienceOutcome(unit, {
      passed: false,
      verifiedBy: "ci",
    });
    expect(unit.confidenceScore).toBeLessThan(DEPRECATE_CONFIDENCE_FLOOR);
    expect(unit.status).toBe("deprecated");

    // Deprecated units are frozen.
    const frozen = recordExperienceOutcome(unit, {
      passed: true,
      verifiedBy: "ci",
    });
    expect(frozen.status).toBe("deprecated");
    expect(frozen.verifiedRunCount).toBe(unit.verifiedRunCount);
  });

  it("demotes private_verified when confidence slips below promote threshold", () => {
    let unit = baseUnit({
      status: "private_verified",
      confidenceScore: 0.72,
      verifiedRunCount: 3,
      failedRunCount: 0,
    });
    unit = recordExperienceOutcome(unit, {
      passed: false,
      verifiedBy: "user_accept",
    });
    expect(unit.confidenceScore).toBeLessThan(PROMOTE_CONFIDENCE_THRESHOLD);
    expect(unit.status).toBe("observed_candidate");
  });
});

describe("distillTrajectoryToExperience (e2e)", () => {
  it("distills a passing trajectory into a scrubbed observed_candidate", () => {
    const unit = distillTrajectoryToExperience(baseRecord(), {
      id: "exp_pass_fixture",
      now: "2026-12-31T12:00:00.000Z",
    });
    expect(unit).not.toBeNull();
    expect(unit!.id).toBe("exp_pass_fixture");
    expect(unit!.status).toBe("observed_candidate");
    expect(unit!.verifiedRunCount).toBe(1);
    expect(unit!.failedRunCount).toBe(0);
    expect(unit!.lastVerifiedAt).toBe("2026-12-31T12:00:00.000Z");
    expect(unit!.domainTags).toEqual(
      expect.arrayContaining(["outcome:pass", "suite:core", "domain:edit"]),
    );
    expect(unit!.verificationSignals).toEqual(
      expect.arrayContaining(["trajectory_passed", "stop:completed"]),
    );
    expect(ExperienceUnitSchema.safeParse(unit).success).toBe(true);
    expect(auditExperiencePrivacy(unit!).ok).toBe(true);
  });

  it("distills a failing trajectory with dead-end signals and pitfalls", () => {
    const unit = distillTrajectoryToExperience(
      baseRecord({
        passed: false,
        stopReason: "max_turns",
        failureClass: "incomplete_plan",
        changedPaths: [],
        deadEndBreakerTriggers: 2,
        deadEndRollbacks: 1,
        errorSummary: "Stopped early",
        toolCalls: [
          {
            turn: 1,
            name: "edit_file",
            argsSummary: "{}",
            ok: false,
            durationMs: 5,
            outputPreview: "fail",
          },
          {
            turn: 2,
            name: "edit_file",
            argsSummary: "{}",
            ok: false,
            durationMs: 5,
            outputPreview: "fail",
          },
          {
            turn: 3,
            name: "run_shell",
            argsSummary: "{}",
            ok: false,
            durationMs: 5,
            outputPreview: "fail",
          },
        ],
      }),
      { id: "exp_fail_fixture" },
    );

    expect(unit).not.toBeNull();
    expect(unit!.verifiedRunCount).toBe(0);
    expect(unit!.failedRunCount).toBe(1);
    expect(unit!.lastVerifiedAt).toBeNull();
    expect(unit!.pitfallsAvoided).toEqual(
      expect.arrayContaining([
        "avoid_failure_class:incomplete_plan",
        "avoid_zero_diff_finish",
        "dead_end_breaker_triggered:2",
        "dead_end_rollback_used:1",
        "tool_fail:edit_filex2",
      ]),
    );
    expect(unit!.domainTags).toEqual(
      expect.arrayContaining([
        "outcome:fail",
        "failure:incomplete_plan",
        "dead-end-breaker",
        "dead-end-rollback",
      ]),
    );
    expect(auditExperiencePrivacy(unit!).ok).toBe(true);
  });

  it("redacts secrets/paths from trajectory text before persisting a candidate", () => {
    const unit = distillTrajectoryToExperience(
      baseRecord({
        errorSummary: `leak ${FAKE_SK} at /Users/dave/repo and ${FAKE_EMAIL}`,
        verifierSummary: `ok ${FAKE_BEARER}`,
        changedPaths: ["/home/eve/project/src/a.ts", "src/b.ts"],
      }),
      { id: "exp_redact_fixture" },
    );
    expect(unit).not.toBeNull();
    const serialized = JSON.stringify(unit);
    expect(serialized).not.toContain(FAKE_SK);
    expect(serialized).not.toContain("/Users/dave");
    expect(serialized).not.toContain("/home/eve");
    expect(serialized).not.toContain(FAKE_EMAIL);
    expect(serialized).not.toContain("FAKE_TEST_TOKEN_DO_NOT_USE_bearer_value");
    expect(auditExperiencePrivacy(unit!).ok).toBe(true);
  });

  it("returns null when a candidate still fails the privacy audit after redaction", () => {
    // 50-char opaque blob is not matched by secret prefix redactors but trips
    // the high-entropy residual audit — distill must refuse to persist it.
    const opaque =
      "Aa1Bb2Cc3Dd4Ee5Ff6Gg7Hh8Ii9Jj0Kk1Ll2Mm3Nn4Oo5Pp6Qq";
    expect(opaque.length).toBeGreaterThanOrEqual(48);

    const unit = distillTrajectoryToExperience(
      baseRecord({
        errorSummary: opaque,
      }),
      { id: "exp_reject_fixture" },
    );
    expect(unit).toBeNull();

    // Manual leaky unit is also rejected by the independent audit gate.
    const leaky = baseUnit({
      approachSummary: `token=${FAKE_SK}`,
    });
    expect(auditExperiencePrivacy(leaky).ok).toBe(false);
  });
});

describe("ExperienceUnit schema helpers", () => {
  it("parseExperienceUnit / safeParseExperienceUnit validate shape", () => {
    const ok = parseExperienceUnit(baseUnit());
    expect(ok.id).toBe("exp_test_unit_001");

    const bad = safeParseExperienceUnit({ id: "x" });
    expect(bad.success).toBe(false);
  });
});
