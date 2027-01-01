/**
 * Milestone X9-D — Git-native incremental patch checkpoints + compact
 * clean-context verifier packet / preflight.
 */

import { execSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  IncrementalPatchCheckpointManager,
  createIncrementalPatchCheckpointManager,
} from "../incremental-patch-checkpoint.js";
import {
  buildCompactCleanContextVerifierPacket,
  buildVerificationCommandSummary,
  compactUnifiedDiffHunks,
  diffFilePriority,
  estimateVerifierPacketTokens,
  extractAcceptanceCriteria,
  extractTargetFilesFromPrompt,
  isLockfileOrGeneratedPath,
  runVerifierPreflight,
} from "../clean-context-verifier-packet.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

function tempRoot(prefix = "pos-x9d-"): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function initGitRepo(root: string): void {
  execSync("git init", { cwd: root, stdio: "ignore" });
  execSync("git config user.email 'x9d@test.local'", {
    cwd: root,
    stdio: "ignore",
  });
  execSync("git config user.name 'x9d'", { cwd: root, stdio: "ignore" });
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src", "app.ts"), "export const a = 0;\n", "utf8");
  writeFileSync(join(root, "README.md"), "# demo\n", "utf8");
  execSync("git add -A && git commit -m init", { cwd: root, stdio: "ignore" });
}

function gitOut(root: string, args: string | string[]): string {
  const argv = Array.isArray(args) ? args : args.split(" ").filter(Boolean);
  return (
    spawnSync("git", argv, {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).stdout ?? ""
  ).trim();
}

// ---------------------------------------------------------------------------
// Incremental patch checkpoints (real git init)
// ---------------------------------------------------------------------------

describe("X9-D IncrementalPatchCheckpointManager", () => {
  it("saveCheckpoint / list / diffSince / restore round-trip without polluting branch, log, or stash", () => {
    const root = tempRoot();
    initGitRepo(root);

    const logBefore = gitOut(root, "log --oneline");
    const stashBefore = gitOut(root, "stash list");
    const headBefore = gitOut(root, "rev-parse HEAD");
    const branchBefore = gitOut(root, "symbolic-ref -q HEAD");

    const mgr = createIncrementalPatchCheckpointManager(root);

    writeFileSync(join(root, "src", "app.ts"), "export const a = 1;\n", "utf8");
    const ck1 = mgr.saveCheckpoint("pre-risky-edit", {
      trigger: "pre_risky_edit",
      turn: 1,
    });
    expect(ck1.label).toBe("pre-risky-edit");
    expect(ck1.treeSha).toMatch(/^[a-f0-9]{40}$/);
    expect(ck1.metadata.trigger).toBe("pre_risky_edit");
    expect(ck1.refName).toContain("refs/projectos/checkpoints/");

    // Untracked nested path + further edits
    mkdirSync(join(root, "src", "nested", "deep"), { recursive: true });
    writeFileSync(
      join(root, "src", "nested", "deep", "util.ts"),
      "export const u = 1;\n",
      "utf8",
    );
    writeFileSync(join(root, "src", "app.ts"), "export const a = 2;\n", "utf8");

    const diff = mgr.diffSinceCheckpoint(ck1.id);
    expect(diff.changedFiles.some((f) => f.includes("app.ts"))).toBe(true);
    expect(diff.changedFiles.some((f) => f.includes("util.ts"))).toBe(true);
    expect(diff.unifiedDiff).toContain("export const a = 1");
    expect(diff.unifiedDiff).toContain("export const a = 2");
    expect(diff.additions).toBeGreaterThan(0);

    const ck2 = mgr.saveCheckpoint("post-verify-pass", {
      trigger: "post_verify_pass",
      verificationPassed: true,
    });
    expect(mgr.listCheckpoints()).toHaveLength(2);
    expect(mgr.listCheckpoints().map((c) => c.id)).toEqual([ck1.id, ck2.id]);

    // Pollution guards
    expect(gitOut(root, "log --oneline")).toBe(logBefore);
    expect(gitOut(root, "stash list")).toBe(stashBefore);
    expect(gitOut(root, "rev-parse HEAD")).toBe(headBefore);
    expect(gitOut(root, "symbolic-ref -q HEAD")).toBe(branchBefore);

    // Restore first checkpoint — nested untracked file + empty dirs removed
    const restored = mgr.restoreCheckpoint(ck1.id);
    expect(restored.headUnchanged).toBe(true);
    expect(restored.branchUnchanged).toBe(true);
    expect(readFileSync(join(root, "src", "app.ts"), "utf8")).toBe(
      "export const a = 1;\n",
    );
    expect(existsSync(join(root, "src", "nested", "deep", "util.ts"))).toBe(
      false,
    );
    expect(existsSync(join(root, "src", "nested", "deep"))).toBe(false);
    expect(existsSync(join(root, "src", "nested"))).toBe(false);
    expect(restored.removedFiles.some((f) => f.includes("util.ts"))).toBe(
      true,
    );
    expect(restored.removedEmptyDirs.length).toBeGreaterThan(0);

    expect(gitOut(root, "log --oneline")).toBe(logBefore);
    expect(gitOut(root, "stash list")).toBe(stashBefore);
    expect(gitOut(root, "rev-parse HEAD")).toBe(headBefore);
  });

  it("handles untracked files safely across save/restore", () => {
    const root = tempRoot();
    initGitRepo(root);
    const mgr = new IncrementalPatchCheckpointManager({ workspaceRoot: root });

    const baseline = mgr.saveCheckpoint("clean-base");
    writeFileSync(join(root, "untracked.txt"), "hello\n", "utf8");
    mkdirSync(join(root, "tmp", "x"), { recursive: true });
    writeFileSync(join(root, "tmp", "x", "y.txt"), "y\n", "utf8");

    const after = mgr.saveCheckpoint("with-untracked");
    expect(after.changedFilesAtSave).toEqual(
      expect.arrayContaining(["tmp/x/y.txt", "untracked.txt"]),
    );

    const diff = mgr.diffSinceCheckpoint(baseline.id);
    expect(diff.changedFiles).toEqual(
      expect.arrayContaining(["tmp/x/y.txt", "untracked.txt"]),
    );

    mgr.restoreCheckpoint(baseline.id);
    expect(existsSync(join(root, "untracked.txt"))).toBe(false);
    expect(existsSync(join(root, "tmp", "x", "y.txt"))).toBe(false);
    expect(existsSync(join(root, "tmp"))).toBe(false);
  });

  it("cleanup is idempotent and removes local checkpoint refs only", () => {
    const root = tempRoot();
    initGitRepo(root);
    const mgr = createIncrementalPatchCheckpointManager(root);
    const ck = mgr.saveCheckpoint("to-clean");

    const refsBefore = gitOut(root, [
      "for-each-ref",
      "--format=%(refname)",
      "refs/projectos/checkpoints/",
    ]);
    expect(refsBefore).toContain(ck.refName);

    const first = mgr.cleanup();
    expect(first.alreadyClean).toBe(false);
    expect(first.removedRefs).toContain(ck.refName);
    expect(mgr.listCheckpoints()).toHaveLength(0);

    const refsAfter = spawnSync(
      "git",
      ["for-each-ref", "--format=%(refname)", "refs/projectos/checkpoints/"],
      { cwd: root, encoding: "utf8" },
    );
    expect((refsAfter.stdout ?? "").trim()).toBe("");

    const second = mgr.cleanup();
    expect(second.alreadyClean).toBe(true);
    expect(second.removedRefs).toEqual([]);
  });

  it("throws on unknown checkpoint and empty label", () => {
    const root = tempRoot();
    initGitRepo(root);
    const mgr = createIncrementalPatchCheckpointManager(root);
    expect(() => mgr.saveCheckpoint("  ")).toThrow(/non-empty/i);
    expect(() => mgr.restoreCheckpoint("missing")).toThrow(/not found/i);
    expect(() => mgr.diffSinceCheckpoint("missing")).toThrow(/not found/i);
  });
});

// ---------------------------------------------------------------------------
// Compact verifier packet + preflight (deterministic unit tests)
// ---------------------------------------------------------------------------

describe("X9-D compact clean-context verifier packet", () => {
  const sampleDiff = [
    "diff --git a/src/app.ts b/src/app.ts",
    "--- a/src/app.ts",
    "+++ b/src/app.ts",
    "@@ -1,1 +1,2 @@",
    " export const a = 0;",
    "+export const b = 1;",
    "diff --git a/package-lock.json b/package-lock.json",
    "--- a/package-lock.json",
    "+++ b/package-lock.json",
    "@@ -1,1 +1,2 @@",
    " {}",
    '+{"name":"x"}',
    "diff --git a/src/util.ts b/src/util.ts",
    "new file mode 100644",
    "--- /dev/null",
    "+++ b/src/util.ts",
    "@@ -0,0 +1,1 @@",
    "+export const u = 1;",
  ].join("\n");

  it("extracts acceptance criteria and target files from the prompt", () => {
    const prompt = [
      "Fix the leak in src/app.ts and update src/util.ts.",
      "",
      "Acceptance criteria:",
      "- must close the SSE stream on client disconnect",
      "- should add a unit test",
      "3. ensure no conflict markers remain",
    ].join("\n");

    expect(extractTargetFilesFromPrompt(prompt)).toEqual([
      "src/app.ts",
      "src/util.ts",
    ]);
    const criteria = extractAcceptanceCriteria(prompt);
    expect(criteria.some((c) => /SSE stream/i.test(c))).toBe(true);
    expect(criteria.some((c) => /unit test/i.test(c))).toBe(true);
  });

  it("prioritizes source files over lockfiles when compacting hunks", () => {
    expect(isLockfileOrGeneratedPath("package-lock.json")).toBe(true);
    expect(diffFilePriority("src/app.ts")).toBeLessThan(
      diffFilePriority("package-lock.json"),
    );

    const compacted = compactUnifiedDiffHunks(sampleDiff, {
      byteBudget: 280,
      lineBudget: 20,
      preferPaths: ["src/app.ts", "src/util.ts"],
    });
    expect(compacted.compactDiff).toContain("src/app.ts");
    expect(compacted.prioritizedFiles[0]).not.toBe("package-lock.json");
    // Lockfile should be omitted under a tight budget before source files.
    expect(
      compacted.omittedFiles.includes("package-lock.json") ||
        !compacted.compactDiff.includes('{"name":"x"}'),
    ).toBe(true);
    expect(compacted.truncated).toBe(true);
  });

  it("builds a token-bounded packet with structured verification summary", () => {
    const prompt = [
      "Update src/app.ts.",
      "Acceptance criteria:",
      "- must export b",
      "- must keep tests green",
    ].join("\n");

    const packet = buildCompactCleanContextVerifierPacket({
      taskPrompt: prompt,
      unifiedDiff: sampleDiff,
      verificationOutput:
        "Tests  0 failed | 12 passed (12)\n✓ src/app.test.ts",
      verificationExitCode: 0,
      diffByteBudget: 2_000,
      diffLineBudget: 80,
      allowedScope: ["src"],
    });

    expect(packet.schemaVersion).toBe(1);
    expect(packet.targetFiles).toContain("src/app.ts");
    expect(packet.acceptanceCriteria.length).toBeGreaterThan(0);
    expect(packet.verification.passed).toBe(true);
    expect(packet.verification.passedCount).toBe(12);
    expect(packet.verification.failedCount).toBe(0);
    expect(packet.compactDiff).toContain("export const b");
    expect(packet.packetText).toContain("Clean-context verifier packet");
    expect(packet.packetText).toContain("Acceptance criteria");
    expect(packet.estimatedTokens).toBe(
      estimateVerifierPacketTokens(packet.packetText),
    );
    expect(packet.preflight.llmTokensUsed).toBe(0);
  });

  it("preflight flags untouched required files, out-of-scope edits, conflict markers, and debug artifacts in <10ms", () => {
    const root = tempRoot("pos-x9d-preflight-");
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(
      join(root, "src", "app.ts"),
      "export const a = 1;\ndebugger;\n",
      "utf8",
    );
    writeFileSync(
      join(root, "src", "util.ts"),
      "export const u = 1;\n",
      "utf8",
    );
    writeFileSync(
      join(root, "hack.ts"),
      "<<<<<<< HEAD\nexport const x = 1;\n>>>>>>> other\n",
      "utf8",
    );

    const prompt =
      "Edit src/app.ts and src/util.ts.\nAcceptance criteria:\n- must touch both files";
    const changedFiles = ["src/app.ts", "hack.ts"];
    const unifiedDiff = [
      "diff --git a/src/app.ts b/src/app.ts",
      "--- a/src/app.ts",
      "+++ b/src/app.ts",
      "@@ -1,1 +1,2 @@",
      " export const a = 1;",
      "+debugger;",
      "diff --git a/hack.ts b/hack.ts",
      "--- a/hack.ts",
      "+++ b/hack.ts",
      "@@ -1,1 +1,3 @@",
      "+<<<<<<< HEAD",
      "+export const x = 1;",
      "+>>>>>>> other",
    ].join("\n");

    const report = runVerifierPreflight({
      taskPrompt: prompt,
      changedFiles,
      unifiedDiff,
      workspaceRoot: root,
      allowedScope: ["src"],
    });

    expect(report.llmTokensUsed).toBe(0);
    expect(report.durationMs).toBeLessThan(10);
    expect(report.ok).toBe(false);
    expect(
      report.findings.some(
        (f) =>
          f.code === "untouched_required_file" && f.path === "src/util.ts",
      ),
    ).toBe(true);
    expect(
      report.findings.some(
        (f) =>
          f.code === "out_of_scope_modification" && f.path === "hack.ts",
      ),
    ).toBe(true);
    expect(report.findings.some((f) => f.code === "conflict_marker")).toBe(
      true,
    );
    expect(report.findings.some((f) => f.code === "debug_artifact")).toBe(
      true,
    );
  });

  it("buildVerificationCommandSummary treats non-zero exit as fail", () => {
    const summary = buildVerificationCommandSummary({
      output: "Tests  2 failed | 3 passed (5)",
      exitCode: 1,
    });
    expect(summary.passed).toBe(false);
    expect(summary.failedCount).toBe(2);
    expect(summary.passedCount).toBe(3);
  });

  it("diff-only preflight catches added conflict markers without workspace I/O", () => {
    const report = runVerifierPreflight({
      taskPrompt: "touch nothing particular",
      changedFiles: ["src/x.ts"],
      unifiedDiff: [
        "diff --git a/src/x.ts b/src/x.ts",
        "--- a/src/x.ts",
        "+++ b/src/x.ts",
        "@@ -1,1 +1,2 @@",
        " export const x = 1;",
        "+<<<<<<< HEAD",
      ].join("\n"),
      allowedScope: [],
    });
    expect(report.durationMs).toBeLessThan(10);
    expect(report.findings.some((f) => f.code === "conflict_marker")).toBe(
      true,
    );
    expect(report.llmTokensUsed).toBe(0);
  });
});
