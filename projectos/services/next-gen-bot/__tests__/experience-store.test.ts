/**
 * Next-Gen Bot M1 Track 2 — ExperienceStore unit coverage.
 *
 * Uses only synthetic dummy secrets clearly marked fake
 * (e.g. FAKE_TEST_TOKEN_DO_NOT_USE). Never hardcode real API keys.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { auditExperiencePrivacy, type ExperienceUnit } from "../../harness/experience-distiller.js";
import {
  ExperienceStore,
  formatExperienceInjection,
} from "../experience-store.js";

/** Synthetic dummy — clearly not a real credential (shapes match redactors). */
const FAKE_SK = "sk-FAKE_TEST_TOKEN_DO_NOT_USE_abcdef";
/**
 * High-entropy synthetic blob that survives `redactForExperience` but still
 * trips `auditExperiencePrivacy` (`high_entropy_token`). Fake-only.
 */
const FAKE_HIGH_ENTROPY =
  "FAKE_TEST_TOKEN_DO_NOT_USE_" + "Aa1+/".repeat(12);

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

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "experience-store-"));
  tempDirs.push(dir);
  return dir;
}

describe("ExperienceStore overlay invariance (Blueprint upgrade)", () => {
  it("preserves private units and suppressions when Blueprint upgrades v1.0 → v1.1", () => {
    const privateUnit = baseUnit({
      id: "exp_private_local",
      domainTags: ["domain:shell", "stack:node"],
      approachSummary: "local private nurturing unit for node scripts",
      confidenceScore: 0.91,
    });
    const blueprintV1 = baseUnit({
      id: "exp_blueprint_shared",
      status: "observed_candidate",
      confidenceScore: 0.6,
      approachSummary: "blueprint v1.0 curated approach",
    });
    const store = new ExperienceStore({
      blueprintLayer: { version: "1.0", units: [blueprintV1] },
      privateLayer: {
        units: [privateUnit],
        suppressedUnitIds: ["exp_blueprint_shared"],
      },
    });

    expect(store.getAllowCrossUserExport()).toBe(false);

    const beforePrivate = store.getPrivateLayer();
    store.upgradeBlueprintLayer({
      version: "1.1",
      units: [
        baseUnit({
          id: "exp_blueprint_shared",
          status: "private_verified",
          confidenceScore: 0.88,
          approachSummary: "blueprint v1.1 improved curated approach",
        }),
        baseUnit({
          id: "exp_blueprint_new",
          approachSummary: "new unit introduced in blueprint v1.1",
          domainTags: ["domain:read", "stack:typescript"],
          confidenceScore: 0.7,
        }),
      ],
    });

    const afterPrivate = store.getPrivateLayer();
    expect(store.getBlueprintLayer().version).toBe("1.1");
    expect(store.getBlueprintLayer().units).toHaveLength(2);
    expect(afterPrivate.units).toEqual(beforePrivate.units);
    expect(afterPrivate.suppressedUnitIds).toEqual(["exp_blueprint_shared"]);
    expect(afterPrivate.units.map((u) => u.id)).toContain("exp_private_local");

    const activeIds = store.resolveActiveUnits().map((u) => u.id);
    // suppressed blueprint id stays hidden; private + new blueprint remain.
    expect(activeIds).toContain("exp_private_local");
    expect(activeIds).toContain("exp_blueprint_new");
    expect(activeIds).not.toContain("exp_blueprint_shared");
  });

  it("lets private same-id units override blueprint without mutating Blueprint layer", () => {
    const store = new ExperienceStore({
      blueprintLayer: {
        version: "1.0",
        units: [
          baseUnit({
            id: "exp_shared",
            approachSummary: "official blueprint summary",
            confidenceScore: 0.55,
          }),
        ],
      },
      privateLayer: {
        units: [
          baseUnit({
            id: "exp_shared",
            approachSummary: "local override summary",
            confidenceScore: 0.95,
          }),
        ],
        suppressedUnitIds: [],
      },
    });

    const resolved = store.resolveActiveUnits();
    expect(resolved).toHaveLength(1);
    expect(resolved[0]?.layer).toBe("private");
    expect(resolved[0]?.approachSummary).toBe("local override summary");
    expect(store.getBlueprintLayer().units[0]?.approachSummary).toBe(
      "official blueprint summary",
    );
  });
});

describe("recallForKickoff ranking", () => {
  it("ranks matching stack/domain + higher confidence first; excludes deprecated & suppressed", () => {
    const store = new ExperienceStore({
      blueprintLayer: {
        version: "1.0",
        units: [
          baseUnit({
            id: "exp_react_high",
            domainTags: ["domain:edit", "stack:react", "stack:typescript"],
            approachSummary: "fix react-query stale cache after mutations",
            problemSignature: "react-query cache invalidation after mutation",
            confidenceScore: 0.92,
            status: "private_verified",
          }),
          baseUnit({
            id: "exp_react_low",
            domainTags: ["domain:edit", "stack:react"],
            approachSummary: "partial react cache tip",
            problemSignature: "react-query cache tip",
            confidenceScore: 0.5,
            status: "observed_candidate",
          }),
          baseUnit({
            id: "exp_python",
            domainTags: ["domain:shell", "stack:python"],
            approachSummary: "python packaging wheel build",
            problemSignature: "python setuptools wheel",
            confidenceScore: 0.99,
            status: "private_verified",
          }),
          baseUnit({
            id: "exp_deprecated_react",
            domainTags: ["domain:edit", "stack:react"],
            approachSummary: "old react advice",
            problemSignature: "react-query cache",
            confidenceScore: 0.99,
            status: "deprecated",
          }),
          baseUnit({
            id: "exp_suppressed_react",
            domainTags: ["domain:edit", "stack:react", "stack:typescript"],
            approachSummary: "suppressed react advice",
            problemSignature: "react-query cache invalidation",
            confidenceScore: 0.99,
            status: "private_verified",
          }),
        ],
      },
      privateLayer: {
        units: [],
        suppressedUnitIds: ["exp_suppressed_react"],
      },
    });

    const result = store.recallForKickoff({
      domainTags: ["domain:edit"],
      stackTags: ["stack:react", "stack:typescript"],
      taskSummary: "Invalidate react-query cache keys after a mutation edit",
      maxResults: 5,
      minConfidence: 0.45,
    });

    const ids = result.units.map((u) => u.id);
    expect(ids).not.toContain("exp_deprecated_react");
    expect(ids).not.toContain("exp_suppressed_react");
    expect(ids[0]).toBe("exp_react_high");
    expect(ids).toContain("exp_react_low");
    // Unrelated python unit should rank below react matches (or be absent if score 0).
    if (ids.includes("exp_python")) {
      expect(ids.indexOf("exp_react_high")).toBeLessThan(ids.indexOf("exp_python"));
      expect(ids.indexOf("exp_react_low")).toBeLessThan(ids.indexOf("exp_python"));
    }
    expect(result.injection).toContain("## Recalled Experience Units");
    expect(result.injection).toContain("exp_react_high");
    expect(result.scores.length).toBe(result.units.length);
    expect(result.scores[0] ?? 0).toBeGreaterThan(result.scores[1] ?? 0);
  });

  it("respects minConfidence floor", () => {
    const store = new ExperienceStore({
      blueprintLayer: {
        version: "1.0",
        units: [
          baseUnit({
            id: "exp_weak",
            confidenceScore: 0.3,
            domainTags: ["stack:react"],
            problemSignature: "react cache",
            approachSummary: "react cache",
          }),
          baseUnit({
            id: "exp_ok",
            confidenceScore: 0.7,
            domainTags: ["stack:react"],
            problemSignature: "react cache",
            approachSummary: "react cache",
          }),
        ],
      },
    });

    const result = store.recallForKickoff({
      stackTags: ["stack:react"],
      taskSummary: "react cache",
      minConfidence: 0.45,
    });
    expect(result.units.map((u) => u.id)).toEqual(["exp_ok"]);
  });
});

describe("recallForError", () => {
  it("surfaces matching pitfall/fix for a stuck error signature", () => {
    const store = new ExperienceStore({
      blueprintLayer: {
        version: "1.0",
        units: [
          baseUnit({
            id: "exp_edit_mismatch",
            problemSignature:
              "failure=edit_mismatch;tools=edit_file;context=search_replace_failed",
            pitfallsAvoided: [
              "avoid_edit_mismatch_without_re_read",
              "tool_fail:edit_filex2",
              "error:Search/Replace mismatch on target file",
            ],
            approachSummary:
              "re-read file then apply smaller unique context patches via edit_file",
            domainTags: ["domain:edit", "failure:edit_mismatch"],
            confidenceScore: 0.86,
          }),
          baseUnit({
            id: "exp_unrelated_timeout",
            problemSignature: "failure=timeout_or_hang;tools=run_shell",
            pitfallsAvoided: ["tool_fail:run_shellx1"],
            approachSummary: "kill hung vitest process group",
            domainTags: ["domain:shell", "failure:timeout_or_hang"],
            confidenceScore: 0.9,
          }),
        ],
      },
    });

    const result = store.recallForError({
      errorSignature: "edit_mismatch Search/Replace failed on target file",
      failingTool: "edit_file",
      domainTags: ["domain:edit"],
      maxResults: 2,
    });

    expect(result.units.length).toBeGreaterThan(0);
    expect(result.units[0]?.id).toBe("exp_edit_mismatch");
    expect(result.injection).toContain("exp_edit_mismatch");
    expect(result.injection).toContain("avoid_edit_mismatch_without_re_read");
  });
});

describe("exportShareablePack privacy gate", () => {
  it("refuses when optInConfirmed is false (default-local)", () => {
    const store = new ExperienceStore({
      blueprintLayer: { version: "1.0", units: [baseUnit()] },
    });
    expect(store.getAllowCrossUserExport()).toBe(false);
    expect(() =>
      store.exportShareablePack({ optInConfirmed: false }),
    ).toThrow(/optInConfirmed must be true/i);
  });

  it("blocks leaky units via auditExperiencePrivacy while exporting clean ones", () => {
    const clean = baseUnit({ id: "exp_clean_export" });
    const leaky = baseUnit({
      id: "exp_leaky_export",
      // Residual high-entropy fake that survives redact but fails audit.
      approachSummary: `debug dump ${FAKE_HIGH_ENTROPY}`,
      // Also include sk-/path shapes that redact cleans — export must still
      // reject because the high-entropy residual remains post-redaction.
      problemSignature: `path=/Users/alice/project/secret.env token=${FAKE_SK}`,
    });

    // Confirm audit rejects the leaky fixture (synthetic fake only).
    expect(auditExperiencePrivacy(leaky).ok).toBe(false);
    expect(FAKE_HIGH_ENTROPY.length).toBeGreaterThanOrEqual(48);

    const store = new ExperienceStore({
      blueprintLayer: { version: "1.0", units: [clean, leaky] },
      privateLayer: {
        units: [
          baseUnit({
            id: "exp_private_clean",
            approachSummary: "private verified local tip",
          }),
        ],
        suppressedUnitIds: [],
      },
    });

    const result = store.exportShareablePack({
      optInConfirmed: true,
      includePrivateUnits: true,
    });

    const exportedIds = result.exported.map((u) => u.id);
    const rejectedIds = result.rejected.map((r) => r.unit.id);

    expect(exportedIds).toContain("exp_clean_export");
    expect(exportedIds).toContain("exp_private_clean");
    expect(exportedIds).not.toContain("exp_leaky_export");
    expect(rejectedIds).toContain("exp_leaky_export");

    const leakyRejection = result.rejected.find(
      (r) => r.unit.id === "exp_leaky_export",
    );
    expect(leakyRejection?.reason).toBe("privacy_audit_failed");
    expect(leakyRejection?.violations.length).toBeGreaterThan(0);

    for (const unit of result.exported) {
      expect(auditExperiencePrivacy(unit).ok).toBe(true);
      expect(JSON.stringify(unit)).not.toContain(FAKE_SK);
      expect(JSON.stringify(unit)).not.toContain("/Users/alice");
    }
  });

  it("can omit private units when includePrivateUnits is false", () => {
    const store = new ExperienceStore({
      blueprintLayer: {
        version: "1.0",
        units: [baseUnit({ id: "exp_public" })],
      },
      privateLayer: {
        units: [baseUnit({ id: "exp_only_private" })],
        suppressedUnitIds: [],
      },
    });
    const result = store.exportShareablePack({
      optInConfirmed: true,
      includePrivateUnits: false,
    });
    expect(result.exported.map((u) => u.id)).toEqual(["exp_public"]);
  });
});

describe("JSONL persistence", () => {
  it("round-trips layers through atomic JSONL save/load", () => {
    const dir = tempDir();
    const path = join(dir, "experience.jsonl");
    const store = new ExperienceStore({
      allowCrossUserExport: false,
      blueprintLayer: {
        version: "1.0",
        units: [baseUnit({ id: "exp_bp" })],
      },
      teamLayer: {
        orgId: "org_demo",
        units: [baseUnit({ id: "exp_team", domainTags: ["stack:node"] })],
      },
      privateLayer: {
        units: [baseUnit({ id: "exp_priv" })],
        suppressedUnitIds: ["exp_bp"],
      },
    });

    store.saveToJsonl(path);
    const disk = readFileSync(path, "utf8");
    expect(disk.split("\n").filter(Boolean).length).toBeGreaterThanOrEqual(4);

    const loaded = ExperienceStore.loadFromJsonl(path);
    expect(loaded.getBlueprintLayer().version).toBe("1.0");
    expect(loaded.getTeamLayer()?.orgId).toBe("org_demo");
    expect(loaded.getPrivateLayer().suppressedUnitIds).toEqual(["exp_bp"]);
    expect(loaded.resolveActiveUnits().map((u) => u.id).sort()).toEqual([
      "exp_priv",
      "exp_team",
    ]);
    expect(loaded.getAllowCrossUserExport()).toBe(false);
  });
});

describe("formatExperienceInjection", () => {
  it("returns empty string for no units and structured markdown otherwise", () => {
    expect(formatExperienceInjection([])).toBe("");
    const text = formatExperienceInjection([baseUnit({ id: "exp_fmt" })]);
    expect(text.startsWith("## Recalled Experience Units")).toBe(true);
    expect(text).toContain("`exp_fmt`");
    expect(text).toContain("problemSignature:");
  });
});
