/**
 * V30 Track B — Smart Test-Hang Watchdog & Bash Mutation / Loop Accounting.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  BashFailureSignatureTracker,
  DEFAULT_TEST_IDLE_TIMEOUT_MS,
  DEFAULT_TEST_WALL_TIMEOUT_MS,
  detectBashMutations,
  fingerprintTestFailureOutput,
  formatBashEditNote,
  formatRepeatedFailureWarning,
  formatTestHangDiagnostic,
  isSourceFilePath,
  isTestOrBuildCommand,
  looksLikeInlineScriptEdit,
  normalizeTestFailureOutput,
  resetBashFailureSignatureTrackers,
  resolveTestHangTimeouts,
  runWithTestHangWatchdog,
  snapshotWorkspaceGit,
} from "../bash-test-watchdog.js";

const isPosix = process.platform !== "win32";

afterEach(() => {
  resetBashFailureSignatureTrackers();
});

describe("isTestOrBuildCommand", () => {
  it.each([
    "npx vitest run",
    "vitest run src/foo.test.ts",
    "npm test",
    "npm run test",
    "pnpm test",
    "yarn test",
    "node --test suite.test.js",
    "node --experimental-strip-types --test foo.ts",
    "npx jest",
    "jest --runInBand",
    "tsx scripts/check.ts",
    "tsc -p tsconfig.json --noEmit",
    "pytest -q",
    "python -m pytest tests/",
    "go test ./...",
    "cargo test",
    // X14 polyglot runners
    "make test",
    "make check",
    "make build",
    "javac Main.java",
    "java -cp out Main",
    "mvn test",
    "mvn -q verify",
    "gradle test",
    "./gradlew check",
    "ctest --output-on-failure",
  ])("detects %s", (cmd) => {
    expect(isTestOrBuildCommand(cmd)).toBe(true);
  });

  it.each([
    "git status",
    "ls -la",
    "node server.mjs",
    "npm install",
    "echo hello",
  ])("rejects non-test %s", (cmd) => {
    expect(isTestOrBuildCommand(cmd)).toBe(false);
  });
});

describe("resolveTestHangTimeouts", () => {
  it("uses 25s idle / 45s wall defaults for test commands", () => {
    const resolved = resolveTestHangTimeouts("npx vitest run");
    expect(resolved.isTestOrBuild).toBe(true);
    expect(resolved.idleTimeoutMs).toBe(DEFAULT_TEST_IDLE_TIMEOUT_MS);
    expect(resolved.wallTimeoutMs).toBe(DEFAULT_TEST_WALL_TIMEOUT_MS);
  });

  it("respects a shorter caller timeout for both limits", () => {
    const resolved = resolveTestHangTimeouts("npm test", {
      callerTimeoutMs: 10_000,
    });
    expect(resolved.wallTimeoutMs).toBe(10_000);
    expect(resolved.idleTimeoutMs).toBe(10_000);
  });

  it("allows option overrides", () => {
    const resolved = resolveTestHangTimeouts("cargo test", {
      idleTimeoutMs: 500,
      wallTimeoutMs: 1_500,
    });
    expect(resolved.idleTimeoutMs).toBe(500);
    expect(resolved.wallTimeoutMs).toBe(1_500);
  });
});

describe("formatTestHangDiagnostic", () => {
  it("emits the actionable TEST_HANG_DETECTED line", () => {
    const line = formatTestHangDiagnostic({
      killedAfterSec: 1.4,
      hangReason: "idle",
    });
    expect(line).toMatch(/^\[TEST_HANG_DETECTED: killed after 1s \(idle timeout\)/);
    expect(line).toMatch(/async deadlock/);
    expect(line).toMatch(/backpressure\/drain/);
  });
});

describe("runWithTestHangWatchdog (real process)", () => {
  it.skipIf(!isPosix)(
    "kills a hanging node process-group on idle timeout with TEST_HANG_DETECTED in <3s",
    async () => {
      const started = Date.now();
      const result = await runWithTestHangWatchdog({
        command: process.execPath,
        args: ["-e", "setInterval(()=>{}, 1000)"],
        // Force watchdog: bare `node -e` is not classified as test/build.
        forceWatchdog: true,
        idleTimeoutMs: 500,
        wallTimeoutMs: 1_500,
        killGraceMs: 200,
        detectCommand: "node --test hang.test.js",
      });
      const elapsed = Date.now() - started;

      expect(elapsed).toBeLessThan(3_000);
      expect(result.testHangDetected).toBe(true);
      expect(result.hangReason).toBe("idle");
      expect(result.idleTimedOut).toBe(true);
      expect(result.timedOut).toBe(true);
      expect(result.output).toMatch(/\[TEST_HANG_DETECTED:/);
      expect(result.hangDiagnostic).toMatch(/idle timeout/);
      expect(result.lingeringPids).toEqual([]);
      expect(["process-group", "direct-child-only", "not_needed"]).toContain(
        result.processCleanup,
      );
    },
  );

  it.skipIf(!isPosix)(
    "kills on wall timeout when output keeps flowing",
    async () => {
      const started = Date.now();
      const result = await runWithTestHangWatchdog({
        command: process.execPath,
        args: [
          "-e",
          "setInterval(() => process.stdout.write('tick\\n'), 40)",
        ],
        forceWatchdog: true,
        idleTimeoutMs: 5_000,
        wallTimeoutMs: 400,
        killGraceMs: 150,
        detectCommand: "vitest run",
      });
      const elapsed = Date.now() - started;

      expect(elapsed).toBeLessThan(3_000);
      expect(result.testHangDetected).toBe(true);
      expect(result.hangReason).toBe("wall");
      expect(result.idleTimedOut).toBe(false);
      expect(result.output).toMatch(/\[TEST_HANG_DETECTED:.*wall timeout/);
      expect(result.lingeringPids).toEqual([]);
    },
  );

  it("returns cleanly for a short successful command", async () => {
    const result = await runWithTestHangWatchdog({
      command: process.execPath,
      args: ["-e", "process.stdout.write('ok')"],
      forceWatchdog: true,
      idleTimeoutMs: 2_000,
      wallTimeoutMs: 2_000,
      detectCommand: "npm test",
    });
    expect(result.exitCode).toBe(0);
    expect(result.testHangDetected).toBe(false);
    expect(result.stdout).toContain("ok");
    expect(result.timedOut).toBe(false);
  });
});

describe("bash workspace mutation detection (real temp git repo)", () => {
  let repo: string | undefined;

  afterEach(() => {
    if (repo) {
      rmSync(repo, { recursive: true, force: true });
      repo = undefined;
    }
  });

  function initRepo(): string {
    const root = mkdtempSync(join(tmpdir(), "pos-bash-mut-"));
    execFileSync("git", ["init"], { cwd: root, stdio: "ignore" });
    execFileSync("git", ["config", "user.email", "test@example.com"], {
      cwd: root,
      stdio: "ignore",
    });
    execFileSync("git", ["config", "user.name", "Test"], {
      cwd: root,
      stdio: "ignore",
    });
    writeFileSync(join(root, "backpressure.ts"), "export const n = 1;\n", "utf8");
    execFileSync("git", ["add", "backpressure.ts"], {
      cwd: root,
      stdio: "ignore",
    });
    execFileSync("git", ["commit", "-m", "init"], {
      cwd: root,
      stdio: "ignore",
    });
    repo = root;
    return root;
  }

  it("detects source mutation via node -e rewrite", async () => {
    const root = initRepo();
    const before = await snapshotWorkspaceGit(root);
    expect(before.ok).toBe(true);

    const rewrite = `
      const fs = require('fs');
      fs.writeFileSync('backpressure.ts', 'export const n = 2;\\n');
    `;
    execFileSync(process.execPath, ["-e", rewrite], { cwd: root });

    const after = await snapshotWorkspaceGit(root);
    const report = detectBashMutations(before, after);

    expect(report.bashEditDetected).toBe(true);
    expect(report.mutatedFiles).toContain("backpressure.ts");
    expect(report.sourceEditDetected).toBe(true);
    expect(isSourceFilePath("backpressure.ts")).toBe(true);

    const cmd = `node -e ${JSON.stringify(rewrite)}`;
    expect(looksLikeInlineScriptEdit(cmd)).toBe(true);
    expect(formatBashEditNote(report.mutatedFiles)).toMatch(
      /\[NOTE: Source files mutated via bash \(backpressure\.ts\)/,
    );
  });

  it("detects new file created via shell redirection", async () => {
    const root = initRepo();
    const before = await snapshotWorkspaceGit(root);

    execFileSync("bash", ["-lc", "echo 'export const x = 1' > helper.ts"], {
      cwd: root,
    });

    const after = await snapshotWorkspaceGit(root);
    const report = detectBashMutations(before, after);

    expect(report.bashEditDetected).toBe(true);
    expect(report.mutatedFiles).toContain("helper.ts");
    expect(looksLikeInlineScriptEdit("echo 'export const x = 1' > helper.ts")).toBe(
      true,
    );
  });

  it("no-ops gracefully outside a git repo", async () => {
    const root = mkdtempSync(join(tmpdir(), "pos-nongit-"));
    repo = root;
    mkdirSync(join(root, "sub"));
    const snap = await snapshotWorkspaceGit(join(root, "sub"));
    expect(snap.ok).toBe(false);
    const report = detectBashMutations(snap, snap);
    expect(report.bashEditDetected).toBe(false);
    expect(report.mutatedFiles).toEqual([]);
  });
});

describe("fingerprintTestFailureOutput", () => {
  const failureA = `
FAIL  src/framer.test.ts
  ● framer › drains on backpressure

    Expected: true
    Received: false

      at Object.<anonymous> (src/framer.test.ts:42:15)

Test Suites: 1 failed, 1 total
Time:        1.234 s
Ran at 2026-03-15T12:00:01.000Z
tmp=/tmp/vitest-abc123/runner.js
`;

  const failureB = `
FAIL  src/framer.test.ts
  ● framer › drains on backpressure

    Expected: true
    Received: false

      at Object.<anonymous> (src/framer.test.ts:99:3)

Test Suites: 1 failed, 1 total
Time:        9.876 s
Ran at 2026-03-15T18:44:59.999Z
tmp=/tmp/vitest-xyz999/runner.js
`;

  it("is stable across changing timestamps, durations, temp paths, and line/col", () => {
    const a = fingerprintTestFailureOutput(failureA);
    const b = fingerprintTestFailureOutput(failureB);
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{24}$/);
  });

  it("differs when the assertion message changes", () => {
    const other = failureA.replace("Received: false", "Received: undefined");
    expect(fingerprintTestFailureOutput(failureA)).not.toBe(
      fingerprintTestFailureOutput(other),
    );
  });

  it("normalizeTestFailureOutput strips noise", () => {
    const norm = normalizeTestFailureOutput(failureA);
    expect(norm).not.toMatch(/2026-03-15/);
    expect(norm).not.toMatch(/\d+\.\d+\s*s/);
    expect(norm).toContain("<ts>");
    expect(norm).toContain("<dur>");
  });
});

describe("BashFailureSignatureTracker repeated failures", () => {
  it("emits REPEATED_FAILURE_SIGNATURE on the 3rd identical failure", () => {
    const tracker = new BashFailureSignatureTracker(3);
    const output =
      "FAIL foo.test.ts — Expected 1 Received 2 Time: 12ms at 2026-01-01T00:00:00Z";

    const first = tracker.observe({ failed: true, output });
    expect(first.repeated).toBe(false);
    expect(first.consecutiveCount).toBe(1);

    const second = tracker.observe({
      failed: true,
      output: output.replace("12ms", "99ms").replace(
        "2026-01-01T00:00:00Z",
        "2026-01-02T11:22:33Z",
      ),
    });
    expect(second.repeated).toBe(false);
    expect(second.consecutiveCount).toBe(2);
    expect(second.fingerprint).toBe(first.fingerprint);

    const third = tracker.observe({ failed: true, output });
    expect(third.repeated).toBe(true);
    expect(third.consecutiveCount).toBe(3);
    expect(third.warning).toBe(formatRepeatedFailureWarning(3));
    expect(third.warning).toMatch(/\[REPEATED_FAILURE_SIGNATURE:/);
  });

  it("resets streak on success", () => {
    const tracker = new BashFailureSignatureTracker(3);
    const output = "not ok 1 - deadlock";
    tracker.observe({ failed: true, output });
    tracker.observe({ failed: true, output });
    const ok = tracker.observe({ failed: false, output: "ok" });
    expect(ok.consecutiveCount).toBe(0);
    const again = tracker.observe({ failed: true, output });
    expect(again.consecutiveCount).toBe(1);
    expect(again.repeated).toBe(false);
  });
});

describe("looksLikeInlineScriptEdit", () => {
  it.each([
    [`python -c "open('x.ts','w').write('a')"`],
    [`node -e "require('fs').writeFileSync('a.ts','x')"`],
    [`sed -i 's/foo/bar/' src/a.ts`],
    [`perl -i -pe 's/a/b/' file.rs`],
    [`cat <<EOF > out.ts\nhello\nEOF`],
    [`echo hi > foo.py`],
  ])("flags %s", (cmd) => {
    expect(looksLikeInlineScriptEdit(cmd)).toBe(true);
  });

  it("does not flag plain reads", () => {
    expect(looksLikeInlineScriptEdit("cat src/a.ts")).toBe(false);
    expect(looksLikeInlineScriptEdit("git status")).toBe(false);
  });
});
