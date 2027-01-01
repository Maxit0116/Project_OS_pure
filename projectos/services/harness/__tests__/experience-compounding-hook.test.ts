/**
 * Milestone X4-C — Experience compounding hook unit tests.
 *
 * Covers verified-pass gating, redaction, dedupe, ADR staleness filtering,
 * top-3 recall ranking, and ≤200-token Turn-1 injection budget.
 * Uses only synthetic dummy secrets (FAKE_TEST_TOKEN_DO_NOT_USE).
 */
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  EXPERIENCE_PATH_PLACEHOLDER,
  EXPERIENCE_REDACTED,
  type ExperienceUnit,
} from "../experience-distiller.js";
import {
  DEFAULT_RECALL_MAX_TOKENS,
  createRepoLessonExperienceStore,
  estimateRepoLessonTokens,
  formatRepoLessonInjection,
  getTurnOneRepoExperience,
  recallRepoLessons,
  recordRunExperience,
  recordVerifiedRunLesson,
  repoLessonToAdrRecord,
  REPO_LESSON_KIND_TAG,
} from "../experience-compounding-hook.js";

/** Synthetic dummy — clearly not a real credential. */
const FAKE_SK = "sk-FAKE_TEST_TOKEN_DO_NOT_USE_abcdef";
const FAKE_HOME = "/home/fakeuser/.config/secrets/token.env";

type RecordInput = Parameters<typeof recordVerifiedRunLesson>[0];

function baseRecordInput(
  overrides: Partial<RecordInput> = {},
): RecordInput {
  const store =
    overrides.store ??
    createRepoLessonExperienceStore({ allowCrossUserExport: false });
  const input: RecordInput = {
    store,
    verified: overrides.verified ?? true,
    passed: overrides.passed ?? true,
    touchedPaths: overrides.touchedPaths ?? [
      "src/auth/session.ts",
      "package.json",
    ],
    boundSymbols: overrides.boundSymbols ?? ["createSessionToken"],
    commitSha: overrides.commitSha ?? "abc123def456",
    now: overrides.now ?? "2026-12-31T12:00:00.000Z",
  };
  if (overrides.lessons) {
    input.lessons = overrides.lessons;
  } else {
    if (overrides.buildTestCommands) {
      input.buildTestCommands = overrides.buildTestCommands;
    } else if (!("buildTestCommands" in overrides)) {
      input.buildTestCommands = ["npm test -- --test-timeout=15000"];
    }
    if (overrides.failureGotchas) {
      input.failureGotchas = overrides.failureGotchas;
    } else if (!("failureGotchas" in overrides)) {
      input.failureGotchas = [
        "Do not flatten heredoc newlines in bash -lc wrappers",
      ];
    }
    if (overrides.architecturalInvariants) {
      input.architecturalInvariants = overrides.architecturalInvariants;
    }
  }
  if (typeof overrides.maxLessons === "number") {
    input.maxLessons = overrides.maxLessons;
  }
  return input;
}

describe("recordVerifiedRunLesson gating", () => {
  it("refuses failed runs", () => {
    const store = createRepoLessonExperienceStore();
    const result = recordVerifiedRunLesson(
      baseRecordInput({ store, passed: false, verified: true }),
    );
    expect(result.recorded).toEqual([]);
    expect(result.skippedReason).toBe("not_verified_passing_run");
    expect(store.getPrivateLayer().units).toEqual([]);
  });

  it("refuses unverified runs even when passed=true", () => {
    const store = createRepoLessonExperienceStore();
    const result = recordVerifiedRunLesson(
      baseRecordInput({ store, verified: false, passed: true }),
    );
    expect(result.recorded).toEqual([]);
    expect(result.skippedReason).toBe("not_verified_passing_run");
    expect(store.getPrivateLayer().units).toHaveLength(0);
  });

  it("records at most 2 lessons from a verified passing run", () => {
    const store = createRepoLessonExperienceStore();
    const result = recordVerifiedRunLesson(
      baseRecordInput({
        store,
        buildTestCommands: ["npm test", "npm run typecheck"],
        failureGotchas: ["avoid zero-diff finish"],
        architecturalInvariants: ["keep session minting server-only"],
        maxLessons: 2,
      }),
    );
    expect(result.candidateCount).toBe(2);
    expect(result.recorded).toHaveLength(2);
    expect(result.skippedReason).toBeNull();
    expect(store.getPrivateLayer().units).toHaveLength(2);
    for (const unit of result.recorded) {
      expect(unit.status).toBe("private_verified");
      expect(unit.domainTags).toContain(REPO_LESSON_KIND_TAG);
      expect(unit.domainTags).toContain("scope:private");
      expect(unit.verificationSignals).toContain("verified_passing_run");
      expect(
        unit.verificationSignals.some((s) =>
          s.startsWith("bound_path:src/auth/session.ts"),
        ),
      ).toBe(true);
    }
  });

  it("respects maxLessons=1", () => {
    const store = createRepoLessonExperienceStore();
    const result = recordVerifiedRunLesson(
      baseRecordInput({
        store,
        maxLessons: 1,
        buildTestCommands: ["npm test"],
        failureGotchas: ["gotcha"],
      }),
    );
    expect(result.recorded).toHaveLength(1);
  });
});

describe("recordVerifiedRunLesson redaction", () => {
  it("scrubs API-key shaped secrets and absolute home paths before persist", () => {
    const store = createRepoLessonExperienceStore();
    const result = recordVerifiedRunLesson(
      baseRecordInput({
        store,
        lessons: [
          {
            kind: "failure_gotcha",
            text: `Never log ${FAKE_SK} from ${FAKE_HOME}`,
            boundPaths: ["src/auth/session.ts"],
          },
        ],
      }),
    );

    expect(result.recorded).toHaveLength(1);
    const unit = result.recorded[0]!;
    const blob = [
      unit.approachSummary,
      unit.problemSignature,
      ...unit.pitfallsAvoided,
      ...unit.verificationSignals,
      ...unit.domainTags,
    ].join("\n");

    expect(blob).not.toContain(FAKE_SK);
    expect(blob).not.toContain("/home/fakeuser");
    expect(blob).toContain(EXPERIENCE_REDACTED);
    expect(blob).toContain(EXPERIENCE_PATH_PLACEHOLDER);
    expect(store.getAllowCrossUserExport()).toBe(false);
  });
});

describe("recordVerifiedRunLesson dedupe", () => {
  it("does not bloat the private layer with duplicate lesson text", () => {
    const store = createRepoLessonExperienceStore();
    const input = baseRecordInput({
      store,
      lessons: [
        {
          kind: "build_test_quirk",
          text: "Always inject --test-timeout=15000 for bare node --test",
          boundPaths: ["services/harness/os-sandbox-runner.ts"],
        },
      ],
    });

    const first = recordVerifiedRunLesson(input);
    expect(first.recorded).toHaveLength(1);

    const second = recordVerifiedRunLesson(input);
    expect(second.recorded).toHaveLength(0);
    expect(second.dedupedCount).toBe(1);
    expect(store.getPrivateLayer().units).toHaveLength(1);

    // Whitespace / case-insensitive near-duplicate also dedupes.
    const third = recordVerifiedRunLesson(
      baseRecordInput({
        store,
        lessons: [
          {
            kind: "build_test_quirk",
            text: "  ALWAYS inject --test-timeout=15000 for bare node --test  ",
            boundPaths: ["services/harness/os-sandbox-runner.ts"],
          },
        ],
      }),
    );
    expect(third.dedupedCount).toBe(1);
    expect(store.getPrivateLayer().units).toHaveLength(1);
  });

  it("allows the same text under a different lesson kind", () => {
    const store = createRepoLessonExperienceStore();
    const text = "Preserve createSessionToken as server-only";
    recordVerifiedRunLesson(
      baseRecordInput({
        store,
        lessons: [
          {
            kind: "architectural_invariant",
            text,
            boundPaths: ["src/auth/session.ts"],
          },
        ],
      }),
    );
    const second = recordVerifiedRunLesson(
      baseRecordInput({
        store,
        lessons: [
          {
            kind: "failure_gotcha",
            text,
            boundPaths: ["src/auth/session.ts"],
          },
        ],
      }),
    );
    expect(second.recorded).toHaveLength(1);
    expect(store.getPrivateLayer().units).toHaveLength(2);
  });
});

describe("recallRepoLessons staleness filtering", () => {
  it("filters lessons whose bound paths were marked stale via reconcileMemoryStaleness", () => {
    const store = createRepoLessonExperienceStore();
    recordVerifiedRunLesson(
      baseRecordInput({
        store,
        lessons: [
          {
            kind: "architectural_invariant",
            text: "Keep createSessionToken server-only",
            boundPaths: ["src/auth/session.ts"],
            boundSymbols: ["createSessionToken"],
          },
          {
            kind: "build_test_quirk",
            text: "Use vitest run for harness unit tests",
            boundPaths: ["projectos/package.json"],
          },
        ],
        maxLessons: 2,
      }),
    );
    expect(store.getPrivateLayer().units).toHaveLength(2);

    const recalled = recallRepoLessons({
      store,
      workspaceRoot: "/tmp/unused-workspace",
      taskPrompt:
        "Fix auth session minting in src/auth/session.ts createSessionToken",
      changedFiles: ["src/auth/session.ts"],
      now: "2026-12-31T13:00:00.000Z",
      maxTokens: 200,
    });

    expect(recalled.staleFilteredIds.length).toBeGreaterThanOrEqual(1);
    expect(
      recalled.lessons.every(
        (unit) => !unit.verificationSignals.includes(
          "bound_path:src/auth/session.ts",
        ) || unit.status === "deprecated",
      ),
    ).toBe(true);
    // The package.json-bound lesson remains eligible.
    expect(
      recalled.lessons.some((unit) =>
        unit.approachSummary.includes("vitest run"),
      ),
    ).toBe(true);
    expect(recalled.tokenEstimate).toBeLessThanOrEqual(DEFAULT_RECALL_MAX_TOKENS);
    expect(estimateRepoLessonTokens(recalled.injection)).toBeLessThanOrEqual(
      DEFAULT_RECALL_MAX_TOKENS,
    );
  });

  it("repoLessonToAdrRecord exposes bound paths for ADR reconcile", () => {
    const store = createRepoLessonExperienceStore();
    const recorded = recordVerifiedRunLesson(
      baseRecordInput({
        store,
        lessons: [
          {
            kind: "failure_gotcha",
            text: "Avoid double-installing workbench deps",
            boundPaths: ["projectos/workbench/package.json"],
            boundSymbols: ["ci-workbench-typecheck"],
          },
        ],
      }),
    );
    const unit = recorded.recorded[0]!;
    const adr = repoLessonToAdrRecord(unit);
    expect(adr.id).toBe(unit.id);
    expect(adr.boundPaths).toContain("projectos/workbench/package.json");
    expect(adr.boundSymbols).toContain("ci-workbench-typecheck");
    expect(adr.stale).toBe(false);
    expect(adr.commitSha).toBe("abc123def456");
  });
});

describe("recallRepoLessons ranking + token budget", () => {
  function seedThreeLessons(): ReturnType<typeof createRepoLessonExperienceStore> {
    const store = createRepoLessonExperienceStore();
    recordVerifiedRunLesson(
      baseRecordInput({
        store,
        lessons: [
          {
            kind: "build_test_quirk",
            text: "Harness vitest path: npx vitest run services/harness",
            boundPaths: ["projectos/services/harness/package-hint.ts"],
            boundSymbols: ["estimateTokensFromText"],
          },
          {
            kind: "failure_gotcha",
            text: "Do not mutate KV-cache prefix messages during compaction",
            boundPaths: ["projectos/services/harness/context-compactor.ts"],
            boundSymbols: ["compactMessages"],
          },
        ],
        maxLessons: 2,
      }),
    );
    recordVerifiedRunLesson(
      baseRecordInput({
        store,
        lessons: [
          {
            kind: "architectural_invariant",
            text: "ExperienceStore private layer stays local-private by default",
            boundPaths: ["projectos/services/next-gen-bot/experience-store.ts"],
            boundSymbols: ["ExperienceStore"],
          },
        ],
        maxLessons: 1,
        now: "2026-12-31T12:05:00.000Z",
      }),
    );
    expect(store.getPrivateLayer().units).toHaveLength(3);
    return store;
  }

  it("returns top-3 ranked by path/symbol overlap with the task prompt", () => {
    const store = seedThreeLessons();
    const recalled = recallRepoLessons({
      store,
      workspaceRoot: "/tmp/unused",
      taskPrompt:
        "Tighten context-compactor.ts compactMessages so KV-cache prefix stays immutable",
      changedFiles: [],
      maxLessons: 3,
      maxTokens: 200,
    });

    expect(recalled.lessons.length).toBeGreaterThan(0);
    expect(recalled.lessons.length).toBeLessThanOrEqual(3);
    expect(recalled.lessons[0]!.approachSummary).toContain("KV-cache");
    expect(recalled.scores[0]!).toBeGreaterThan(0);
    expect(recalled.injection).toContain("## Repo Lessons");
    expect(recalled.tokenEstimate).toBeLessThanOrEqual(200);
  });

  it("enforces a ≤200-token injection budget even with long lesson text", () => {
    const store = createRepoLessonExperienceStore();
    const long =
      "Verified quirk: " +
      "always prefer deterministic local unit tests over live network calls; ".repeat(
        40,
      );
    recordVerifiedRunLesson(
      baseRecordInput({
        store,
        lessons: [
          {
            kind: "build_test_quirk",
            text: long,
            boundPaths: ["src/long.ts"],
          },
          {
            kind: "failure_gotcha",
            text: long + " secondary gotcha padding ".repeat(20),
            boundPaths: ["src/long.ts"],
          },
        ],
        maxLessons: 2,
      }),
    );

    const recalled = recallRepoLessons({
      store,
      workspaceRoot: "/tmp/unused",
      taskPrompt: "fix src/long.ts build quirks",
      changedFiles: [],
      maxTokens: 200,
    });

    expect(estimateRepoLessonTokens(recalled.injection)).toBeLessThanOrEqual(
      200,
    );
    expect(recalled.tokenEstimate).toBe(estimateRepoLessonTokens(recalled.injection));
    expect(recalled.injection.startsWith("## Repo Lessons")).toBe(true);
  });

  it("formatRepoLessonInjection respects custom maxTokens", () => {
    const units: ExperienceUnit[] = [
      {
        id: "repo_lesson_a",
        status: "private_verified",
        problemSignature: "lesson=failure_gotcha;commit=x;paths=a.ts;symbols=-",
        domainTags: [REPO_LESSON_KIND_TAG, "scope:private"],
        approachSummary: "A".repeat(400),
        pitfallsAvoided: ["A".repeat(400)],
        verificationSignals: [
          "lesson_kind:failure_gotcha",
          "bound_path:a.ts",
          "verified_passing_run",
        ],
        confidenceScore: 0.8,
        verifiedRunCount: 1,
        failedRunCount: 0,
        lastVerifiedAt: "2026-12-31T00:00:00.000Z",
      },
      {
        id: "repo_lesson_b",
        status: "private_verified",
        problemSignature: "lesson=build_test_quirk;commit=x;paths=b.ts;symbols=-",
        domainTags: [REPO_LESSON_KIND_TAG, "scope:private"],
        approachSummary: "B".repeat(400),
        pitfallsAvoided: ["B".repeat(400)],
        verificationSignals: [
          "lesson_kind:build_test_quirk",
          "bound_path:b.ts",
          "verified_passing_run",
        ],
        confidenceScore: 0.8,
        verifiedRunCount: 1,
        failedRunCount: 0,
        lastVerifiedAt: "2026-12-31T00:00:00.000Z",
      },
    ];

    const tight = formatRepoLessonInjection(units, 40);
    expect(estimateRepoLessonTokens(tight)).toBeLessThanOrEqual(40);
    expect(tight).toContain("## Repo Lessons");
  });

  it("returns an empty block when the store has no repo lessons", () => {
    const store = createRepoLessonExperienceStore();
    const recalled = recallRepoLessons({
      store,
      workspaceRoot: "/tmp/unused",
      taskPrompt: "anything",
      changedFiles: [],
    });
    expect(recalled.lessons).toEqual([]);
    expect(recalled.injection).toContain("## Repo Lessons");
    expect(recalled.tokenEstimate).toBeLessThanOrEqual(200);
  });
});

describe("workspace-scoped Turn-1 / recordRunExperience helpers", () => {
  it("persists and recalls ≤120-token Turn-1 injections from disk", () => {
    const root = mkdtempSync(join(tmpdir(), "pos-x4c-ws-"));
    try {
      const recorded = recordRunExperience(root, {
        verified: true,
        passed: true,
        touchedPaths: ["server.mjs"],
        failureGotchas: ["Drain SSE frames before asserting body substrings"],
        commitSha: "abc123",
        now: "2026-12-31T12:00:00.000Z",
      });
      expect(recorded.persisted).toBe(true);
      expect(existsSync(recorded.storePath)).toBe(true);

      const turnOne = getTurnOneRepoExperience({
        workspaceRoot: root,
        taskPrompt: "debug SSE drain on server.mjs",
        maxTokens: 120,
        changedFiles: [],
        now: "2026-12-31T12:00:00.000Z",
      });
      expect(turnOne.tokenEstimate).toBeLessThanOrEqual(120);
      expect(turnOne.injection).toMatch(/Repo Lessons|Drain SSE/i);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
