/**
 * X3-A Fix 1 — Immutable Golden Checkpoint Lock.
 *
 * Canonical test exit 0 locks the git tree; automatic rollback may only
 * restore *to* that golden tree. Ad-hoc probes never drive rollback.
 */

import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";

import {
  classifyTestCommand,
  lockImmutableGoldenCheckpoint,
  shouldLockGoldenFromCommand,
} from "../completion-and-checkpoint-guard.js";
import {
  createDeadEndRollbackCheckpoint,
  isCanonicalRepoTestCommand,
} from "../watchdog/dead-end-rollback.js";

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

function tempWorkspace(prefix = "pos-x3a-golden-"): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  mkdirSync(join(root, "src"), { recursive: true });
  return root;
}

function initGit(root: string): void {
  spawnSync("git", ["init"], { cwd: root, encoding: "utf8" });
  spawnSync("git", ["config", "user.email", "x3a@test"], {
    cwd: root,
    encoding: "utf8",
  });
  spawnSync("git", ["config", "user.name", "x3a"], {
    cwd: root,
    encoding: "utf8",
  });
  writeFileSync(join(root, "src/dispatcher.ts"), "export const v = 0;\n", "utf8");
  writeFileSync(join(root, "src/metrics-handler.ts"), "export const m = 0;\n", "utf8");
  writeFileSync(join(root, "src/metrics-cmd.ts"), "export const c = 0;\n", "utf8");
  spawnSync("git", ["add", "."], { cwd: root, encoding: "utf8" });
  spawnSync("git", ["commit", "-m", "init"], { cwd: root, encoding: "utf8" });
}

describe("X3-A canonical vs ad-hoc classification", () => {
  it("accepts official runners and rejects ad-hoc probes", () => {
    expect(isCanonicalRepoTestCommand("npm test")).toBe(true);
    expect(isCanonicalRepoTestCommand("npx vitest run")).toBe(true);
    expect(isCanonicalRepoTestCommand("node --test test/a.test.js")).toBe(true);
    expect(isCanonicalRepoTestCommand("pytest -q")).toBe(true);
    expect(isCanonicalRepoTestCommand("go test ./...")).toBe(true);
    expect(isCanonicalRepoTestCommand("cargo test")).toBe(true);

    expect(isCanonicalRepoTestCommand("node -e 'console.log(1)'")).toBe(false);
    expect(isCanonicalRepoTestCommand("node /tmp/probe.mjs")).toBe(false);
    expect(isCanonicalRepoTestCommand("curl -sf localhost:3000/health")).toBe(
      false,
    );
    expect(isCanonicalRepoTestCommand("cat src/a.ts")).toBe(false);
    expect(classifyTestCommand("npm test")).toBe("canonical");
    expect(classifyTestCommand("curl localhost:1")).toBe("adhoc");
    expect(shouldLockGoldenFromCommand("vitest run")).toBe(true);
  });
});

describe("X3-A immutable Golden Checkpoint lock", () => {
  it("never rolls back behind a golden lock after ad-hoc probe breaker triggers", () => {
    const root = tempWorkspace();
    initGit(root);
    const cp = createDeadEndRollbackCheckpoint({
      breakerTriggerThreshold: 2,
      editFailCycleThreshold: 3,
    });

    // Baseline (broken) checkpoint before fixes.
    cp.ensureCleanCheckpoint(root);

    // Agent fixes three files (the large-repo-priority-starvation scenario).
    writeFileSync(
      join(root, "src/dispatcher.ts"),
      "export const v = 1; // fixed\n",
      "utf8",
    );
    writeFileSync(
      join(root, "src/metrics-handler.ts"),
      "export const m = 1; // fixed\n",
      "utf8",
    );
    writeFileSync(
      join(root, "src/metrics-cmd.ts"),
      "export const c = 1; // fixed\n",
      "utf8",
    );
    cp.observeSourceEdit();

    // Canonical tests pass → lock immutable Golden Checkpoint.
    const golden = lockImmutableGoldenCheckpoint(cp, root);
    expect(golden).toBeTruthy();
    expect(cp.isGoldenLocked()).toBe(true);
    expect(cp.getGoldenTreeSha()).toBe(golden);

    // Later buggy ad-hoc probe + breaker triggers must NOT wipe the golden fixes.
    writeFileSync(
      join(root, "src/dispatcher.ts"),
      "export const v = 999; // broken probe edit\n",
      "utf8",
    );
    cp.observeSourceEdit();
    // Ad-hoc probe failure must not count toward editFailCycles.
    cp.observeVerificationOrBash({
      ok: false,
      content: "ECONNREFUSED probe",
      isCanonicalTest: false,
    });
    expect(cp.getEditFailCycles()).toBe(0);

    const action = cp.maybeRollback({
      workspaceRoot: root,
      deadEndBreakerTriggers: 9,
    });
    // No rollback from ad-hoc breaker alone while golden is locked.
    expect(action).toBeNull();
    // Fixed files still present (dispatcher was mutated after golden, but we
    // did not restore behind golden to the empty baseline).
    expect(readFileSync(join(root, "src/metrics-handler.ts"), "utf8")).toContain(
      "fixed",
    );
    expect(readFileSync(join(root, "src/metrics-cmd.ts"), "utf8")).toContain(
      "fixed",
    );
  });

  it("restores TO the golden checkpoint after post-golden canonical failures", () => {
    const root = tempWorkspace();
    initGit(root);
    const cp = createDeadEndRollbackCheckpoint({
      breakerTriggerThreshold: 99,
      editFailCycleThreshold: 3,
    });
    cp.ensureCleanCheckpoint(root);

    writeFileSync(
      join(root, "src/dispatcher.ts"),
      "export const v = 1; // fixed\n",
      "utf8",
    );
    writeFileSync(
      join(root, "src/metrics-handler.ts"),
      "export const m = 1; // fixed\n",
      "utf8",
    );
    writeFileSync(
      join(root, "src/metrics-cmd.ts"),
      "export const c = 1; // fixed\n",
      "utf8",
    );
    cp.observeSourceEdit();
    lockImmutableGoldenCheckpoint(cp, root);

    // Post-golden broken edits + 3 canonical fail cycles → restore TO golden.
    for (let i = 0; i < 3; i += 1) {
      writeFileSync(
        join(root, "src/dispatcher.ts"),
        `export const v = ${100 + i}; // broken\n`,
        "utf8",
      );
      writeFileSync(
        join(root, "src/metrics-handler.ts"),
        `export const m = ${100 + i}; // broken\n`,
        "utf8",
      );
      writeFileSync(
        join(root, "src/metrics-cmd.ts"),
        `export const c = ${100 + i}; // broken\n`,
        "utf8",
      );
      cp.observeSourceEdit();
      cp.observeVerificationOrBash({
        ok: false,
        content: `FAIL cycle ${i}`,
        isCanonicalTest: true,
      });
    }

    const action = cp.maybeRollback({
      workspaceRoot: root,
      deadEndBreakerTriggers: 0,
    });
    expect(action).not.toBeNull();
    expect(action!.rolledBack).toBe(true);
    // Restored TO golden (fixed), never behind it (v=0 baseline).
    expect(readFileSync(join(root, "src/dispatcher.ts"), "utf8")).toContain(
      "fixed",
    );
    expect(readFileSync(join(root, "src/metrics-handler.ts"), "utf8")).toContain(
      "fixed",
    );
    expect(readFileSync(join(root, "src/metrics-cmd.ts"), "utf8")).toContain(
      "fixed",
    );
    expect(readFileSync(join(root, "src/dispatcher.ts"), "utf8")).not.toContain(
      "export const v = 0;",
    );
  });
});
