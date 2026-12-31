/**
 * Milestone X1-D — ADR decision memory + auto-staleness unit tests.
 *
 * Includes a real temp git repo for bound-path staleness detection.
 * Never hardcodes real API keys / secrets.
 */
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";

import { ExperienceStore } from "../experience-store.js";
import {
  adrRecordToExperienceUnit,
  buildCompactPreferenceCard,
  createAdrExperienceStore,
  estimatePreferenceTokens,
  experienceUnitToAdrRecord,
  extractAdrDecisionsFromDiff,
  reconcileMemoryStaleness,
  type AdrDecisionRecord,
} from "../adr-memory-sync.js";

const tempRoots: string[] = [];

afterEach(() => {
  while (tempRoots.length > 0) {
    const root = tempRoots.pop();
    if (!root) continue;
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // ignore cleanup races
    }
  }
});

function trackTemp(root: string): string {
  tempRoots.push(root);
  return root;
}

function runGit(
  cwd: string,
  args: readonly string[],
): { ok: boolean; stdout: string; stderr: string } {
  const result = spawnSync("git", [...args], {
    cwd,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: "0",
      GIT_EDITOR: "true",
    },
  });
  return {
    ok: result.status === 0,
    stdout: (result.stdout ?? "").trim(),
    stderr: (result.stderr ?? "").trim(),
  };
}

function initGitRepo(
  contents: Record<string, string>,
): { root: string; commitSha: string } {
  const root = trackTemp(mkdtempSync(join(tmpdir(), "adr-memory-")));
  runGit(root, ["init"]);
  runGit(root, ["config", "user.email", "adr-memory@example.com"]);
  runGit(root, ["config", "user.name", "ADR Memory Test"]);
  runGit(root, ["checkout", "-b", "main"]);
  for (const [rel, body] of Object.entries(contents)) {
    const abs = join(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, body, "utf8");
    runGit(root, ["add", rel]);
  }
  const commit = runGit(root, ["commit", "-m", "init"]);
  expect(commit.ok).toBe(true);
  const sha = runGit(root, ["rev-parse", "HEAD"]);
  expect(sha.ok).toBe(true);
  return { root, commitSha: sha.stdout };
}

const SAMPLE_DIFF = `
diff --git a/src/auth/session.ts b/src/auth/session.ts
--- a/src/auth/session.ts
+++ b/src/auth/session.ts
@@ -1,3 +1,8 @@
+export function createSessionToken(): string {
+  return "tok";
+}
+
 export const SESSION_TTL_MS = 3_600_000;
`.trim();

describe("extractAdrDecisionsFromDiff", () => {
  it("extracts structured ADR fields and persists into ExperienceStore private layer", () => {
    const store = createAdrExperienceStore();
    const result = extractAdrDecisionsFromDiff({
      diffText: SAMPLE_DIFF,
      rationaleText: [
        "ADR: Isolate session token minting",
        "Why: Prevent auth helpers from leaking into UI bundles",
        "Invariant: createSessionToken must remain server-only",
      ].join("\n"),
      commitSha: "abc123def456",
      now: "2026-12-31T12:00:00.000Z",
      store,
    });

    expect(result.records).toHaveLength(1);
    const record = result.records[0]!;
    expect(record.title).toBe("Isolate session token minting");
    expect(record.why).toContain("Prevent auth helpers");
    expect(record.invariant).toContain("createSessionToken");
    expect(record.boundPaths).toContain("src/auth/session.ts");
    expect(record.boundSymbols).toContain("createSessionToken");
    expect(record.commitSha).toBe("abc123def456");
    expect(record.stale).toBe(false);
    expect(result.persistedUnitIds).toEqual([record.id]);

    const privateUnits = store.getPrivateLayer().units;
    expect(privateUnits).toHaveLength(1);
    expect(privateUnits[0]!.id).toBe(record.id);
    expect(privateUnits[0]!.domainTags).toContain("kind:adr");
    expect(privateUnits[0]!.verificationSignals.some((s) =>
      s.startsWith("bound_path:src/auth/session.ts"),
    )).toBe(true);
  });

  it("is deterministic for the same inputs", () => {
    const a = extractAdrDecisionsFromDiff({
      diffText: SAMPLE_DIFF,
      rationaleText: "ADR: Stable ids\nWhy: Cache keys must not churn\nInvariant: Keep ids stable",
      commitSha: "deadbeef",
      now: "2026-01-01T00:00:00.000Z",
      store: null,
    });
    const b = extractAdrDecisionsFromDiff({
      diffText: SAMPLE_DIFF,
      rationaleText: "ADR: Stable ids\nWhy: Cache keys must not churn\nInvariant: Keep ids stable",
      commitSha: "deadbeef",
      now: "2026-01-01T00:00:00.000Z",
      store: null,
    });
    expect(a.records).toEqual(b.records);
    expect(a.persistedUnitIds).toEqual([]);
  });

  it("falls back to path-derived title when rationale lacks ADR markers", () => {
    const { records } = extractAdrDecisionsFromDiff({
      diffText: SAMPLE_DIFF,
      rationaleText: "Keep auth helpers out of the client bundle for latency.",
      commitSha: "c0ffee",
      store: null,
    });
    expect(records).toHaveLength(1);
    expect(records[0]!.title).toContain("src/auth/session.ts");
    expect(records[0]!.boundSymbols).toContain("createSessionToken");
  });

  it("returns empty when there is no diff and no rationale", () => {
    expect(
      extractAdrDecisionsFromDiff({
        diffText: "",
        rationaleText: "",
        commitSha: "x",
        store: null,
      }),
    ).toEqual({ records: [], persistedUnitIds: [] });
  });

  it("round-trips through ExperienceUnit encoding", () => {
    const { records } = extractAdrDecisionsFromDiff({
      diffText: SAMPLE_DIFF,
      rationaleText:
        "ADR: Round trip\nWhy: Encoding must survive store snapshots\nInvariant: No schema fork",
      commitSha: "feedface",
      now: "2026-12-31T00:00:00.000Z",
      store: null,
    });
    const unit = adrRecordToExperienceUnit(records[0]!);
    const back = experienceUnitToAdrRecord(unit);
    expect(back).not.toBeNull();
    expect(back!.title).toBe(records[0]!.title);
    expect(back!.commitSha).toBe("feedface");
    expect(back!.boundPaths).toEqual(records[0]!.boundPaths);
    expect(back!.boundSymbols).toContain("createSessionToken");
  });
});

describe("reconcileMemoryStaleness", () => {
  it("marks memories stale when an explicit changedFiles list hits bound paths", () => {
    const base: AdrDecisionRecord = {
      id: "adr_test_1",
      title: "Keep router pure",
      why: "Avoid side effects in selection",
      invariant: "DualEngineRoutingPolicy stays pure",
      boundPaths: ["src/router.ts", "src/other.ts"],
      boundSymbols: ["selectEngine"],
      commitSha: "aaa111",
      stale: false,
      updatedAt: "2026-12-30T00:00:00.000Z",
    };

    const result = reconcileMemoryStaleness({
      workspaceRoot: "/tmp/unused",
      records: [base],
      changedFiles: ["src/router.ts", "README.md"],
      now: "2026-12-31T01:00:00.000Z",
    });

    expect(result.newlyStaleIds).toEqual(["adr_test_1"]);
    expect(result.records[0]).toMatchObject({
      stale: true,
      changedBoundPaths: ["src/router.ts"],
    });
    expect(result.records[0]!.staleReason).toContain("bound_paths_changed");
  });

  it("leaves memories fresh when bound paths are untouched", () => {
    const base: AdrDecisionRecord = {
      id: "adr_test_2",
      title: "Unrelated",
      why: "Still valid",
      invariant: "Keep contract",
      boundPaths: ["src/stable.ts"],
      boundSymbols: [],
      commitSha: "bbb222",
      stale: false,
      updatedAt: "2026-12-30T00:00:00.000Z",
    };
    const result = reconcileMemoryStaleness({
      workspaceRoot: "/tmp/unused",
      records: [base],
      changedFiles: ["docs/readme.md"],
      now: "2026-12-31T01:00:00.000Z",
    });
    expect(result.newlyStaleIds).toEqual([]);
    expect(result.records[0]!.stale).toBe(false);
    expect(result.records[0]!.changedBoundPaths).toBeUndefined();
  });

  it("detects staleness via real git diff when a bound file changes", () => {
    const { root, commitSha } = initGitRepo({
      "src/auth/session.ts": "export const SESSION_TTL_MS = 1;\n",
      "src/unrelated.ts": "export const ok = true;\n",
    });

    const store = new ExperienceStore();
    const extracted = extractAdrDecisionsFromDiff({
      diffText: [
        "diff --git a/src/auth/session.ts b/src/auth/session.ts",
        "--- a/src/auth/session.ts",
        "+++ b/src/auth/session.ts",
        "@@ -1 +1,2 @@",
        " export const SESSION_TTL_MS = 1;",
        "+export function createSessionToken() { return 'x'; }",
      ].join("\n"),
      rationaleText: [
        "ADR: Session helper isolation",
        "Why: Bound path must invalidate memory on edit",
        "Invariant: session.ts contract stays intentional",
      ].join("\n"),
      commitSha,
      store,
      now: "2026-12-31T10:00:00.000Z",
    });
    expect(extracted.records).toHaveLength(1);
    expect(extracted.records[0]!.boundPaths).toContain("src/auth/session.ts");

    // Mutate the bound file and commit so git diff <sha>..HEAD notices it.
    writeFileSync(
      join(root, "src/auth/session.ts"),
      "export const SESSION_TTL_MS = 2;\nexport function createSessionToken() { return 'y'; }\n",
      "utf8",
    );
    runGit(root, ["add", "src/auth/session.ts"]);
    const second = runGit(root, ["commit", "-m", "touch bound path"]);
    expect(second.ok).toBe(true);

    const reconciled = reconcileMemoryStaleness({
      workspaceRoot: root,
      records: extracted.records,
      now: "2026-12-31T11:00:00.000Z",
    });

    expect(reconciled.newlyStaleIds).toEqual([extracted.records[0]!.id]);
    expect(reconciled.records[0]!.stale).toBe(true);
    expect(reconciled.records[0]!.changedBoundPaths).toContain(
      "src/auth/session.ts",
    );

    // Unrelated-only change after a fresh extract should stay fresh.
    const freshCommit = runGit(root, ["rev-parse", "HEAD"]).stdout;
    const freshExtract = extractAdrDecisionsFromDiff({
      diffText: SAMPLE_DIFF,
      rationaleText:
        "ADR: Fresh after commit\nWhy: New baseline\nInvariant: Stay fresh until next bound edit",
      commitSha: freshCommit,
      store: null,
      now: "2026-12-31T12:00:00.000Z",
    });
    writeFileSync(join(root, "src/unrelated.ts"), "export const ok = false;\n", "utf8");
    runGit(root, ["add", "src/unrelated.ts"]);
    expect(runGit(root, ["commit", "-m", "unrelated"]).ok).toBe(true);

    const stillFresh = reconcileMemoryStaleness({
      workspaceRoot: root,
      records: freshExtract.records,
      now: "2026-12-31T13:00:00.000Z",
    });
    // SAMPLE_DIFF binds src/auth/session.ts which did not change after freshCommit.
    expect(stillFresh.newlyStaleIds).toEqual([]);
    expect(stillFresh.records[0]!.stale).toBe(false);
  });
});

describe("buildCompactPreferenceCard", () => {
  it("renders red-line rules before soft preferences and stays deterministic", () => {
    const card = buildCompactPreferenceCard([
      { id: "style.semicolons", text: "Prefer semicolons", kind: "preference" },
      { id: "security.no-secrets", text: "Never commit API keys", kind: "red_line" },
      { id: "style.imports", text: "Group imports by layer", kind: "preference" },
    ]);
    expect(card.startsWith("## Coding Preferences")).toBe(true);
    const lines = card.split("\n");
    expect(lines[1]).toContain("RED_LINE");
    expect(lines[1]).toContain("security.no-secrets");
    expect(lines[2]).toContain("PREF");
    expect(estimatePreferenceTokens(card)).toBeLessThanOrEqual(300);

    const again = buildCompactPreferenceCard([
      { id: "style.imports", text: "Group imports by layer", kind: "preference" },
      { id: "security.no-secrets", text: "Never commit API keys", kind: "red_line" },
      { id: "style.semicolons", text: "Prefer semicolons", kind: "preference" },
    ]);
    expect(again).toBe(card);
  });

  it("respects maxTokens and never exceeds the budget", () => {
    const prefs = Array.from({ length: 40 }, (_, i) => ({
      id: `pref.${String(i).padStart(2, "0")}`,
      text: `Preference number ${i} with enough words to consume tokens deliberately`,
      kind: i === 0 ? ("red_line" as const) : ("preference" as const),
    }));
    const card = buildCompactPreferenceCard(prefs, 80);
    expect(estimatePreferenceTokens(card)).toBeLessThanOrEqual(80);
    expect(card).toContain("RED_LINE");
    // Soft prefs may be truncated; red line should survive.
    expect(card).toContain("pref.00");
  });

  it("renders an empty card when no preferences are provided", () => {
    const card = buildCompactPreferenceCard([]);
    expect(card).toContain("## Coding Preferences");
    expect(card).toContain("(none)");
    expect(estimatePreferenceTokens(card)).toBeLessThanOrEqual(300);
  });
});
