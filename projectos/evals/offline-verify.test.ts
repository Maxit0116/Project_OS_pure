/**
 * V27 Track D — unit tests for the zero-cost `--offline-verify` gate.
 */
import { describe, expect, it } from "vitest";

import {
  formatOfflineVerifyJson,
  formatOfflineVerifyMarkdown,
  runOfflineVerify,
} from "./offline-verify.js";

describe("V27 offline-verify gate", () => {
  it("passes suite schema + materialize git checks", () => {
    const report = runOfflineVerify({
      fixtureSampleIds: [
        "bugfix-typo-constant",
        "tier3-circular-dep-barrel-refactor",
      ],
      // Keep bwrap deterministic in unit tests: exercise skip path here.
      platform: "darwin",
      bwrapAvailable: false,
    });
    expect(report.ok).toBe(true);
    const schema = report.checks.find((c) => c.id === "suites-schema");
    const git = report.checks.find((c) => c.id === "materialize-git");
    const bwrap = report.checks.find((c) => c.id === "linux-bwrap");
    expect(schema?.passed).toBe(true);
    expect(git?.passed).toBe(true);
    expect(bwrap?.skipped).toBe(true);
    expect(report.summary).toMatch(/PASS/);
  }, 120_000);

  it("linux-bwrap check validates local-secrets + /tmp isolation policy", () => {
    const report = runOfflineVerify({
      fixtureSampleIds: ["bugfix-typo-constant"],
      platform: "linux",
      bwrapAvailable: true,
      sandboxMode: "linux-bwrap",
    });
    const bwrap = report.checks.find((c) => c.id === "linux-bwrap");
    expect(bwrap?.skipped).toBeFalsy();
    expect(bwrap?.passed, bwrap?.detail).toBe(true);
    expect(bwrap?.detail).toMatch(/local-secrets/);
  }, 120_000);

  it("formats markdown and json summaries", () => {
    const report = runOfflineVerify({
      fixtureSampleIds: ["feature-add-sum"],
      platform: "darwin",
      bwrapAvailable: false,
    });
    const md = formatOfflineVerifyMarkdown(report);
    expect(md).toContain("# Offline verify");
    expect(md).toContain("PASS");
    const json = JSON.parse(formatOfflineVerifyJson(report));
    expect(json.ok).toBe(true);
    expect(Array.isArray(json.checks)).toBe(true);
  }, 60_000);
});
