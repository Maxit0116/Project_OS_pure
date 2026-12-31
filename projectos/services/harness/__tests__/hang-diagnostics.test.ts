import { describe, expect, it } from "vitest";

import {
  analyzeCommandTimeout,
  looksLikeForegroundLongLivedServer,
  withForegroundServerTimeout,
  withNodeTestTimeout,
} from "../hang-diagnostics.js";

/** Realistic partial TAP from a hanging `node --test` (worker-pool style). */
const HANGING_NODE_TEST_TAP = `
TAP version 13
# Subtest: worker pool
    # Subtest: respects concurrency cap
    ok 1 - respects concurrency cap
      ---
      duration_ms: 45.2
      ...
    # Subtest: runs higher priority before lower (FIFO within same priority)
    ok 2 - runs higher priority before lower (FIFO within same priority)
      ---
      duration_ms: 52.1
      ...
    # Subtest: rejects when aborted before start
    ok 3 - rejects when aborted before start
      ---
      duration_ms: 18.0
      ...
    # Subtest: passes abort to running worker
    ok 4 - passes abort to running worker
      ---
      duration_ms: 22.4
      ...
    # Subtest: drain waits until queue empty and running settled
`.trim();

describe("hang-diagnostics (V9-3)", () => {
  it("extracts unfinished node --test case from partial TAP", () => {
    const report = analyzeCommandTimeout(
      "node --experimental-strip-types --test test.ts",
      HANGING_NODE_TEST_TAP,
      "",
      60_000,
    );

    expect(report.runner).toBe("node-test");
    expect(report.unfinishedTest).toBe(
      "drain waits until queue empty and running settled",
    );
    expect(report.lastStartedTest).toBe(
      "drain waits until queue empty and running settled",
    );
    expect(report.passedCount).toBe(4);
    expect(report.failedCount).toBe(0);
    expect(report.rootCauseHint).toMatch(/unsettled Promise|open handle/i);
    expect(report.diagnosticBlock.split("\n").length).toBeLessThan(15);
    expect(report.diagnosticBlock).toMatch(/hang \/ timeout diagnostic/);
    expect(report.diagnosticBlock).toMatch(/withNodeTestTimeout|--test-timeout/);
  });

  it("counts failures when TAP has not-ok lines before a hang", () => {
    const output = `
# Subtest: suite
    # Subtest: a
    ok 1 - a
    # Subtest: b
    not ok 2 - b
      ---
      failureType: 'testCodeFailure'
      ...
    # Subtest: never finishes
`.trim();
    const report = analyzeCommandTimeout(
      "node --test suite.test.js",
      output,
      "",
      15_000,
    );
    expect(report.passedCount).toBe(1);
    expect(report.failedCount).toBe(1);
    expect(report.unfinishedTest).toBe("never finishes");
  });

  it("parses vitest-style progressive output", () => {
    const output = `
 ✓ src/ok.test.ts (2)
   ✓ passes quickly
 ❯ src/hang.test.ts (1)
   · waits forever

 Test Files  1 failed | 1 passed (2)
      Tests  1 failed | 2 passed (3)
`.trim();
    const report = analyzeCommandTimeout(
      "npx vitest run",
      output,
      "",
      30_000,
    );
    expect(report.runner).toBe("vitest");
    expect(report.lastStartedTest).toBeTruthy();
    expect(report.diagnosticBlock.split("\n").length).toBeLessThan(15);
  });

  it("parses jest summary banners", () => {
    const output = `
PASS src/a.test.ts
RUNS src/b.test.ts
Tests:       0 failed, 3 passed, 3 total
`.trim();
    const report = analyzeCommandTimeout("npx jest", output, "", 20_000);
    expect(report.runner).toBe("jest");
    expect(report.passedCount).toBe(3);
    expect(report.lastStartedTest).toMatch(/b\.test/);
  });

  it("parses pytest verbose hang mid-case", () => {
    const output = `
test_pool.py::test_concurrency PASSED
test_pool.py::test_priority PASSED
test_pool.py::test_drain
`.trim();
    const report = analyzeCommandTimeout(
      "pytest -vv test_pool.py",
      output,
      "",
      45_000,
    );
    expect(report.runner).toBe("pytest");
    expect(report.unfinishedTest).toBe("test_pool.py::test_drain");
    expect(report.passedCount).toBeNull(); // no summary yet
    expect(report.rootCauseHint.length).toBeGreaterThan(0);
  });

  it("keeps diagnosticBlock under 15 lines for unknown runners", () => {
    const report = analyzeCommandTimeout(
      "make slow",
      "starting...\nstill going...",
      "",
      90_000,
    );
    expect(report.runner).toBe("unknown");
    expect(report.diagnosticBlock.split("\n").length).toBeLessThan(15);
    expect(report.diagnosticBlock).toMatch(/end diagnostic/);
  });

  describe("withNodeTestTimeout", () => {
    it("injects --test-timeout into node --test string commands", () => {
      const next = withNodeTestTimeout(
        "node --experimental-strip-types --test test.ts",
        15_000,
      );
      expect(next).toBe(
        "node --experimental-strip-types --test --test-timeout=15000 test.ts",
      );
    });

    it("injects into argv arrays", () => {
      const next = withNodeTestTimeout(
        ["node", "--test", "test.ts"],
        15_000,
      );
      expect(next).toEqual([
        "node",
        "--test",
        "--test-timeout=15000",
        "test.ts",
      ]);
    });

    it("does not double-inject when timeout already present", () => {
      expect(
        withNodeTestTimeout(
          "node --test --test-timeout=5000 test.ts",
          15_000,
        ),
      ).toBe("node --test --test-timeout=5000 test.ts");

      expect(
        withNodeTestTimeout(
          ["node", "--test", "--test-timeout=5000", "test.ts"],
          15_000,
        ),
      ).toEqual(["node", "--test", "--test-timeout=5000", "test.ts"]);
    });

    it("leaves non-node-test commands unchanged", () => {
      expect(withNodeTestTimeout("npm test", 15_000)).toBe("npm test");
      expect(withNodeTestTimeout("pytest -q", 15_000)).toBe("pytest -q");
      expect(
        withNodeTestTimeout(["vitest", "run"], 15_000),
      ).toEqual(["vitest", "run"]);
    });

    it("handles quoted paths in shell strings", () => {
      const next = withNodeTestTimeout(
        'node --test "path with spaces/test.ts"',
        10_000,
      );
      expect(next).toContain("--test-timeout=10000");
      expect(next).toContain("path with spaces/test.ts");
    });

    it("V12-2: preserves newlines in multiline bash heredocs", () => {
      const heredoc = [
        "cat <<'EOF' > out.txt",
        "line1",
        "line2",
        "EOF",
      ].join("\n");
      // Non-node-test: returned byte-identical (early return).
      expect(withNodeTestTimeout(heredoc, 15_000)).toBe(heredoc);

      // node --test + heredoc: inject timeout without flattening newlines.
      const nodeHeredoc = [
        "node --test <<'EOF'",
        "import test from 'node:test';",
        "test('ok', () => {});",
        "EOF",
      ].join("\n");
      const next = withNodeTestTimeout(nodeHeredoc, 15_000);
      expect(next).toContain("\n");
      expect(next.split("\n")).toEqual([
        "node --test --test-timeout=15000 <<'EOF'",
        "import test from 'node:test';",
        "test('ok', () => {});",
        "EOF",
      ]);
      // Heredoc body must remain intact (no space-joined flatten).
      expect(next).not.toBe(next.replace(/\n/g, " "));
      expect(next).toContain("import test from 'node:test';\ntest('ok'");
    });
  });

  it("end-to-end: hanging TAP + withNodeTestTimeout action guidance", () => {
    const cmd = "node --test test.ts";
    const safer = withNodeTestTimeout(cmd, 15_000);
    const report = analyzeCommandTimeout(
      cmd,
      HANGING_NODE_TEST_TAP,
      "Timeout after 60000ms",
      60_000,
    );

    expect(safer).toContain("--test-timeout=15000");
    expect(report.unfinishedTest).toMatch(/drain waits/);
    expect(report.rootCauseHint).toMatch(/unsettled Promise/);
    // Model-facing block stays compact + actionable
    const lines = report.diagnosticBlock.split("\n");
    expect(lines.length).toBeGreaterThan(5);
    expect(lines.length).toBeLessThan(15);
  });

  describe("foreground server hang guard (V15-1)", () => {
    it("detects node server.mjs / src/server.js / npm run dev", () => {
      expect(looksLikeForegroundLongLivedServer("node server.mjs")).toBe(true);
      expect(looksLikeForegroundLongLivedServer("node src/server.js")).toBe(
        true,
      );
      expect(looksLikeForegroundLongLivedServer("node ./server.js")).toBe(true);
      expect(looksLikeForegroundLongLivedServer("npm run dev")).toBe(true);
      expect(looksLikeForegroundLongLivedServer("pnpm start")).toBe(true);
      expect(looksLikeForegroundLongLivedServer("yarn dev")).toBe(true);
    });

    it("does NOT flag node --test or node -e one-shots", () => {
      expect(looksLikeForegroundLongLivedServer("node --test test.ts")).toBe(
        false,
      );
      expect(
        looksLikeForegroundLongLivedServer(
          "node --experimental-strip-types --test foo.test.ts",
        ),
      ).toBe(false);
      expect(
        looksLikeForegroundLongLivedServer(`node -e "console.log(1)"`),
      ).toBe(false);
      expect(
        looksLikeForegroundLongLivedServer(
          "node --test --test-timeout=15000 test.ts",
        ),
      ).toBe(false);
    });

    it("does NOT flag already-backgrounded or timeout-wrapped commands", () => {
      expect(
        looksLikeForegroundLongLivedServer(
          "node server.mjs & PID=$!; sleep 0.3; curl -sf http://127.0.0.1:3000/; kill $PID",
        ),
      ).toBe(false);
      expect(
        looksLikeForegroundLongLivedServer("timeout 8s node server.mjs"),
      ).toBe(false);
      expect(looksLikeForegroundLongLivedServer("node server.mjs &")).toBe(
        false,
      );
    });

    it("wraps foreground servers with timeout 8s without breaking other cmds", () => {
      expect(withForegroundServerTimeout("node server.mjs")).toBe(
        "timeout 8s node server.mjs",
      );
      expect(withForegroundServerTimeout("npm run dev", 10)).toBe(
        "timeout 10s npm run dev",
      );
      expect(withForegroundServerTimeout("node --test test.ts")).toBe(
        "node --test test.ts",
      );
      expect(withForegroundServerTimeout(`node -e "console.log(1)"`)).toBe(
        `node -e "console.log(1)"`,
      );
      expect(
        withForegroundServerTimeout(["node", "server.mjs"]),
      ).toEqual(["timeout", "8s", "node", "server.mjs"]);
      expect(
        withForegroundServerTimeout(["node", "--test", "t.ts"]),
      ).toEqual(["node", "--test", "t.ts"]);
    });

    it("analyzeCommandTimeout surfaces server-hang action for node server.mjs", () => {
      const report = analyzeCommandTimeout(
        "node server.mjs",
        "Listening on 3000\n",
        "",
        56_300,
      );
      expect(report.rootCauseHint).toMatch(/long-lived server/i);
      expect(report.diagnosticBlock).toMatch(/curl/);
      expect(report.diagnosticBlock).toMatch(/PID/);
      expect(report.diagnosticBlock).toMatch(/trap/);
      expect(report.diagnosticBlock).toMatch(/kill %1/);
      expect(report.diagnosticBlock.split("\n").length).toBeLessThan(15);
    });
  });
});
