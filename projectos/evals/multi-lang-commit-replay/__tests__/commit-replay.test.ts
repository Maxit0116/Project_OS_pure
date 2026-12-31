/**
 * X2-D — Multi-language commit-replay harness tests.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  createGoldPatchRunner,
  createNoopRunner,
  getCommitReplayFixture,
  isTestPath,
  materializeCommitReplayFixture,
  missingBinaries,
  MULTI_LANG_COMMIT_REPLAY_FIXTURES,
  runCommitReplaySuite,
  runFixtureVerify,
  whichBinary,
} from "../index.js";

const disposers: Array<() => void> = [];

afterEach(() => {
  while (disposers.length > 0) {
    try {
      disposers.pop()?.();
    } catch {
      // ignore
    }
  }
});

const PATH_HINT_RE =
  /\b(?:src|tests?|rate_limiter|bucket|services)\/[A-Za-z0-9_./-]+\.[A-Za-z]+\b|\bline\s+\d+\b/i;

describe("fixture catalog", () => {
  it("ships eight language fixtures (2 per language) with blind prompts", () => {
    expect(MULTI_LANG_COMMIT_REPLAY_FIXTURES).toHaveLength(8);
    const languages = MULTI_LANG_COMMIT_REPLAY_FIXTURES.map(
      (fixture) => fixture.language,
    );
    expect(languages.filter((l) => l === "typescript")).toHaveLength(2);
    expect(languages.filter((l) => l === "python")).toHaveLength(2);
    expect(languages.filter((l) => l === "go")).toHaveLength(2);
    expect(languages.filter((l) => l === "rust")).toHaveLength(2);

    for (const fixture of MULTI_LANG_COMMIT_REPLAY_FIXTURES) {
      expect(fixture.prompt.trim().length).toBeGreaterThan(40);
      expect(fixture.prompt).not.toMatch(PATH_HINT_RE);
      expect(Object.keys(fixture.parentFiles).length).toBeGreaterThan(1);
      expect(Object.keys(fixture.fixFiles).length).toBeGreaterThan(
        Object.keys(fixture.parentFiles).length - 1,
      );
      expect(
        Object.keys(fixture.fixFiles).some((path) =>
          isTestPath(path, fixture.testPathGlobs),
        ),
      ).toBe(true);
      expect(getCommitReplayFixture(fixture.id)?.id).toBe(fixture.id);
    }
  });

  it("classifies test path globs", () => {
    expect(isTestPath("test/verify.ts", ["test/**"])).toBe(true);
    expect(isTestPath("src/invoice.ts", ["test/**"])).toBe(false);
    expect(isTestPath("bucket/bucket_test.go", ["**/*_test.go"])).toBe(true);
    expect(isTestPath("tests/verify.rs", ["tests/**"])).toBe(true);
  });
});

describe("materializeCommitReplayFixture", () => {
  it("builds parent/fix/replay commits and keeps fix tests on buggy sources", () => {
    const fixture = getCommitReplayFixture("typescript-invoice-total");
    expect(fixture).toBeTruthy();
    const materialize = materializeCommitReplayFixture(fixture!);
    disposers.push(materialize.dispose);

    expect(materialize.parentCommit).toMatch(/^[0-9a-f]{40}$/i);
    expect(materialize.fixCommit).toMatch(/^[0-9a-f]{40}$/i);
    expect(materialize.replayHead).toMatch(/^[0-9a-f]{40}$/i);
    expect(materialize.parentCommit).not.toBe(materialize.fixCommit);

    const replayInvoice = readFileSync(
      join(materialize.workspaceDir, "src/invoice.ts"),
      "utf8",
    );
    expect(replayInvoice).toContain("tax += taxOn(lines.length, taxRate)");
    expect(replayInvoice).not.toContain("const taxable = discounted");

    const verify = readFileSync(
      join(materialize.workspaceDir, "test/verify.ts"),
      "utf8",
    );
    expect(verify).toContain("discount applies before tax");
  });
});

describe("verification baselines and gold oracle", () => {
  it("typescript replay fails baseline and passes gold patch", async () => {
    const fixture = getCommitReplayFixture("typescript-invoice-total")!;
    const materialize = materializeCommitReplayFixture(fixture);
    disposers.push(materialize.dispose);

    const baseline = runFixtureVerify(fixture, materialize.workspaceDir);
    expect(baseline.skipped).toBe(false);
    expect(baseline.ok).toBe(false);

    const gold = createGoldPatchRunner();
    await gold.runTask({
      fixture,
      workspaceDir: materialize.workspaceDir,
      prompt: fixture.prompt,
    });
    const after = runFixtureVerify(fixture, materialize.workspaceDir);
    expect(after.ok).toBe(true);
  }, 60_000);

  it("python fixture skips or runs depending on python3 availability", async () => {
    const fixture = getCommitReplayFixture("python-rate-limiter")!;
    if (missingBinaries(fixture.requiredBinaries).length > 0) {
      expect(whichBinary("python3")).toBeNull();
      const suite = await runCommitReplaySuite({
        runner: createNoopRunner(),
        fixtures: [fixture],
      });
      expect(suite.skipped).toBe(1);
      expect(suite.grades[0]?.skipReason).toBe("missing-binary");
      return;
    }

    const materialize = materializeCommitReplayFixture(fixture);
    disposers.push(materialize.dispose);
    const baseline = runFixtureVerify(fixture, materialize.workspaceDir);
    expect(baseline.ok).toBe(false);
    await createGoldPatchRunner().runTask({
      fixture,
      workspaceDir: materialize.workspaceDir,
      prompt: fixture.prompt,
    });
    expect(runFixtureVerify(fixture, materialize.workspaceDir).ok).toBe(true);
  }, 60_000);

  it("go fixture skips or runs depending on go availability", async () => {
    const fixture = getCommitReplayFixture("go-token-bucket")!;
    if (missingBinaries(fixture.requiredBinaries).length > 0) {
      const suite = await runCommitReplaySuite({
        runner: createNoopRunner(),
        fixtures: [fixture],
      });
      expect(suite.grades[0]?.skipped).toBe(true);
      return;
    }

    const materialize = materializeCommitReplayFixture(fixture);
    disposers.push(materialize.dispose);
    expect(runFixtureVerify(fixture, materialize.workspaceDir).ok).toBe(false);
    await createGoldPatchRunner().runTask({
      fixture,
      workspaceDir: materialize.workspaceDir,
      prompt: fixture.prompt,
    });
    expect(runFixtureVerify(fixture, materialize.workspaceDir).ok).toBe(true);
  }, 90_000);

  it("rust fixture skips or runs depending on cargo availability", async () => {
    const fixture = getCommitReplayFixture("rust-checksum")!;
    if (missingBinaries(fixture.requiredBinaries).length > 0) {
      const suite = await runCommitReplaySuite({
        runner: createNoopRunner(),
        fixtures: [fixture],
      });
      expect(suite.grades[0]?.skipped).toBe(true);
      return;
    }

    const materialize = materializeCommitReplayFixture(fixture);
    disposers.push(materialize.dispose);
    expect(runFixtureVerify(fixture, materialize.workspaceDir).ok).toBe(false);
    await createGoldPatchRunner().runTask({
      fixture,
      workspaceDir: materialize.workspaceDir,
      prompt: fixture.prompt,
    });
    expect(runFixtureVerify(fixture, materialize.workspaceDir).ok).toBe(true);
  }, 180_000);

  it.each([
    "typescript-async-mutex-race",
    "python-state-machine",
    "go-json-escape-parser",
    "rust-ttl-cache",
  ] as const)(
    "X4-B fixture %s: baseline fails, gold passes (or skip if binary missing)",
    async (fixtureId) => {
      const fixture = getCommitReplayFixture(fixtureId)!;
      expect(fixture).toBeTruthy();
      if (missingBinaries(fixture.requiredBinaries).length > 0) {
        const suite = await runCommitReplaySuite({
          runner: createNoopRunner(),
          fixtures: [fixture],
        });
        expect(suite.grades[0]?.skipped).toBe(true);
        expect(suite.grades[0]?.skipReason).toBe("missing-binary");
        return;
      }
      const materialize = materializeCommitReplayFixture(fixture);
      disposers.push(materialize.dispose);
      expect(runFixtureVerify(fixture, materialize.workspaceDir).ok).toBe(false);
      await createGoldPatchRunner().runTask({
        fixture,
        workspaceDir: materialize.workspaceDir,
        prompt: fixture.prompt,
      });
      expect(runFixtureVerify(fixture, materialize.workspaceDir).ok).toBe(true);
    },
    180_000,
  );
});

describe("runCommitReplaySuite", () => {
  it("noop fails available fixtures; gold passes available fixtures", async () => {
    const noop = await runCommitReplaySuite({ runner: createNoopRunner() });
    expect(noop.grades).toHaveLength(8);
    for (const grade of noop.grades) {
      if (grade.skipped) {
        expect(grade.skipReason).toBe("missing-binary");
        continue;
      }
      expect(grade.passed).toBe(false);
      expect(grade.baselineFailed).toBe(true);
    }

    const gold = await runCommitReplaySuite({ runner: createGoldPatchRunner() });
    expect(gold.failed).toBe(0);
    for (const grade of gold.grades) {
      if (grade.skipped) continue;
      expect(grade.passed).toBe(true);
      expect(grade.baselineFailed).toBe(true);
      expect(grade.trace.filesWritten.length).toBeGreaterThan(0);
    }
  }, 300_000);
});
