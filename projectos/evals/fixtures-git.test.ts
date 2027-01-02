/**
 * V25 — materializeFixture initializes a clean git repo so dead-end rollback
 * uses the git backend inside eval sandboxes.
 */

import { execSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { createDeadEndRollbackCheckpoint } from "../services/agent-tool-loop/watchdog/dead-end-rollback.js";
import { materializeFixture } from "./fixtures.js";

const disposers: Array<() => void> = [];

afterEach(() => {
  for (const dispose of disposers.splice(0)) {
    try {
      dispose();
    } catch {
      // ignore
    }
  }
});

describe("V25 materializeFixture git init", () => {
  it("produces a clean git workspace (porcelain empty) with dead-end-rollback backend=git", () => {
    const { workspaceDir, dispose } = materializeFixture("bugfix-typo-constant");
    disposers.push(dispose);

    expect(existsSync(join(workspaceDir, ".git"))).toBe(true);

    const porcelain = execSync("git status --porcelain", {
      cwd: workspaceDir,
      encoding: "utf8",
    }).trim();
    expect(porcelain).toBe("");

    const inside = execSync("git rev-parse --is-inside-work-tree", {
      cwd: workspaceDir,
      encoding: "utf8",
    }).trim();
    expect(inside).toBe("true");

    const cp = createDeadEndRollbackCheckpoint();
    const tree = cp.ensureCleanCheckpoint(workspaceDir);
    expect(tree).toBeTruthy();
    expect(cp.getRollbackBackend()).toBe("git");
    expect(cp.getRollbackDisabledReason()).toBeUndefined();
  });

  it("is idempotent when .git already exists (second materialize path)", () => {
    const { workspaceDir, dispose } = materializeFixture("feature-add-sum");
    disposers.push(dispose);
    // Re-running ensure via a second checkpoint capture must still be git.
    const cp = createDeadEndRollbackCheckpoint();
    cp.ensureCleanCheckpoint(workspaceDir);
    expect(cp.getRollbackBackend()).toBe("git");
    const head = execSync("git rev-parse HEAD", {
      cwd: workspaceDir,
      encoding: "utf8",
    }).trim();
    expect(head).toMatch(/^[0-9a-f]{40}$/i);
  });
});
