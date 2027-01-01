/**
 * X9-B — Unified 10-language structured compiler & test diagnostic parser.
 */

import { describe, expect, it } from "vitest";

import {
  formatDiagnosticsSummary,
  normalizeDiagnosticFilePath,
  parseVerificationDiagnostics,
  stripAnsi,
  type StructuredDiagnostic,
} from "../index.js";

const ESC = "\u001b";

describe("X9-B stripAnsi / path normalization", () => {
  it("strips ANSI color codes", () => {
    const colored = `${ESC}[31merror${ESC}[0m TS2322: ${ESC}[1mbad${ESC}[22m`;
    expect(stripAnsi(colored)).toBe("error TS2322: bad");
  });

  it("normalizes Windows and POSIX paths under workspaceRoot", () => {
    expect(
      normalizeDiagnosticFilePath(
        "C:\\repo\\src\\a.ts",
        "C:\\repo",
      ),
    ).toBe("src/a.ts");
    expect(
      normalizeDiagnosticFilePath("/workspace/pkg/main.go", "/workspace"),
    ).toBe("pkg/main.go");
    expect(normalizeDiagnosticFilePath("./src/x.py")).toBe("src/x.py");
  });
});

describe("X9-B TypeScript / JavaScript", () => {
  it("parses classic and colon-form tsc diagnostics", () => {
    const output = [
      "src/a.ts(10,5): error TS2322: Type 'string' is not assignable to type 'number'.",
      "lib/util.ts:44:9 - error TS2345: Argument of type 'number' is not assignable.",
      "src/b.ts(2,1): warning TS6133: 'unused' is declared but its value is never read.",
    ].join("\n");

    const parsed = parseVerificationDiagnostics(output, {
      languageHint: "typescript",
    });
    expect(parsed.length).toBe(3);
    expect(parsed[0]).toMatchObject({
      language: "typescript",
      tool: "tsc",
      severity: "error",
      filePath: "src/a.ts",
      line: 10,
      column: 5,
      code: "TS2322",
    } satisfies Partial<StructuredDiagnostic>);
    expect(parsed[1]).toMatchObject({
      filePath: "lib/util.ts",
      code: "TS2345",
      line: 44,
    });
    expect(parsed[2]).toMatchObject({
      severity: "warning",
      code: "TS6133",
    });
  });

  it("parses vitest failures with Expected/Received assertion diffs", () => {
    const output = [
      " FAIL  src/math.test.ts > add",
      "AssertionError: expected 4 to be 5",
      "",
      "Expected: 5",
      "Received: 4",
      "",
      " ❯ src/math.test.ts:12:5",
    ].join("\n");

    const parsed = parseVerificationDiagnostics(output);
    expect(parsed.length).toBeGreaterThanOrEqual(1);
    expect(parsed[0]).toMatchObject({
      tool: "vitest",
      severity: "failure",
      filePath: "src/math.test.ts",
      line: 12,
      column: 5,
      expected: "5",
      received: "4",
    });
  });

  it("parses jest-style Expected/Received blocks", () => {
    const output = [
      " FAIL  src/sum.test.js",
      "  ● sum › adds",
      "",
      "    expect(received).toBe(expected)",
      "",
      "    Expected: 3",
      "    Received: 2",
      "",
      "      10 |",
      "    > 11 |     expect(sum(1,1)).toBe(3)",
      "      at Object.<anonymous> (src/sum.test.js:11:22)",
    ].join("\n");

    const parsed = parseVerificationDiagnostics(output, {
      languageHint: "javascript",
    });
    expect(parsed.some((d) => d.filePath === "src/sum.test.js")).toBe(true);
    const hit = parsed.find((d) => d.filePath === "src/sum.test.js");
    expect(hit?.expected ?? hit?.message).toBeTruthy();
  });

  it("parses ANSI-colored tsc output under a Windows workspace root", () => {
    const output = `${ESC}[91mC:\\proj\\src\\app.ts(3,1): error TS1005: '{' expected.${ESC}[0m`;
    const parsed = parseVerificationDiagnostics(output, {
      workspaceRoot: "C:\\proj",
    });
    expect(parsed).toEqual([
      expect.objectContaining({
        tool: "tsc",
        filePath: "src/app.ts",
        line: 3,
        column: 1,
        code: "TS1005",
      }),
    ]);
  });
});

describe("X9-B Python", () => {
  it("parses pytest traceback failures with assertion diffs", () => {
    const output = [
      "============================= FAILURES =============================",
      "_______________________________ test_add _______________________________",
      "",
      "    def test_add():",
      ">       assert add(1, 1) == 3",
      "E       assert 2 == 3",
      "",
      "tests/test_math.py:8: AssertionError",
      "===== short test summary info =====",
      "FAILED tests/test_math.py::test_add - assert 2 == 3",
    ].join("\n");

    // Prefer File/line traceback style
    const withTb = [
      "================================ FAILURES =================================",
      "________________________________ test_add _________________________________",
      "",
      "    def test_add():",
      ">       assert add(1, 1) == 3",
      "E       assert 2 == 3",
      "",
      'tests/test_math.py:8: AssertionError',
      "",
      "During handling, pytest collected:",
      '  File "tests/test_math.py", line 8, in test_add',
      "E       AssertionError: assert 2 == 3",
      "        +  where 2 = add(1, 1)",
      "FAILED tests/test_math.py::test_add",
    ].join("\n");

    const parsed = parseVerificationDiagnostics(withTb, {
      languageHint: "python",
    });
    expect(parsed.length).toBeGreaterThanOrEqual(1);
    const hit = parsed.find((d) => d.filePath?.includes("test_math.py"));
    expect(hit).toMatchObject({
      language: "python",
      tool: "pytest",
      severity: "failure",
      line: 8,
    });
  });

  it("parses mypy and pyright diagnostics", () => {
    const mypy = parseVerificationDiagnostics(
      "src/util.py:12:5: error: Incompatible types in assignment (expression has type \"str\", variable has type \"int\")  [assignment]",
      { languageHint: "python" },
    );
    expect(mypy[0]).toMatchObject({
      tool: "mypy",
      code: "assignment",
      filePath: "src/util.py",
      line: 12,
      column: 5,
      severity: "error",
    });

    const pyright = parseVerificationDiagnostics(
      'app.py:4:10 - error: Argument of type "Literal[1]" cannot be assigned to parameter "x" of type "str" (reportArgumentType)',
    );
    expect(pyright[0]).toMatchObject({
      tool: "pyright",
      code: "reportArgumentType",
      filePath: "app.py",
      line: 4,
      column: 10,
    });
  });
});

describe("X9-B Go", () => {
  it("parses go build and go test failures", () => {
    const build = parseVerificationDiagnostics(
      "pkg/math.go:15:2: undefined: Addd",
      { languageHint: "go" },
    );
    expect(build[0]).toMatchObject({
      language: "go",
      tool: "go",
      severity: "error",
      filePath: "pkg/math.go",
      line: 15,
      column: 2,
      message: "undefined: Addd",
    });

    const test = [
      "--- FAIL: TestAdd (0.00s)",
      "    math_test.go:12: expected 3; got 2",
      "FAIL",
      "FAIL\texample.com/math\t0.005s",
    ].join("\n");
    const parsed = parseVerificationDiagnostics(test);
    expect(parsed.some((d) => d.severity === "failure" || d.symbol === "TestAdd")).toBe(
      true,
    );
    expect(parsed[0]?.filePath).toBe("math_test.go");
  });
});

describe("X9-B Rust", () => {
  it("parses cargo check rustc error[E####] with arrow location", () => {
    const output = [
      "   Compiling demo v0.1.0",
      "error[E0308]: mismatched types",
      "  --> src/main.rs:4:5",
      "   |",
      " 4 |     x",
      "   |     ^ expected `i32`, found `&str`",
      "error: aborting due to previous error",
    ].join("\n");

    const parsed = parseVerificationDiagnostics(output, {
      languageHint: "rust",
    });
    expect(parsed[0]).toMatchObject({
      language: "rust",
      tool: "cargo",
      severity: "error",
      code: "E0308",
      filePath: "src/main.rs",
      line: 4,
      column: 5,
      message: "mismatched types",
    });
  });

  it("parses cargo test panics with left/right", () => {
    const output = [
      "running 1 test",
      "test tests::it_adds ... FAILED",
      "",
      "---- tests::it_adds stdout ----",
      "thread 'tests::it_adds' panicked at src/lib.rs:20:5:",
      "assertion `left == right` failed",
      "  left: 2",
      " right: 3",
    ].join("\n");

    const parsed = parseVerificationDiagnostics(output);
    const hit = parsed.find((d) => d.tool === "cargo test");
    expect(hit).toMatchObject({
      language: "rust",
      severity: "failure",
      filePath: "src/lib.rs",
      line: 20,
      expected: "3",
      received: "2",
    });
  });
});

describe("X9-B Java", () => {
  it("parses javac / Maven error lines with symbol", () => {
    const output = [
      "[ERROR] /workspace/src/main/java/App.java:12: error: cannot find symbol",
      "[ERROR]   symbol:   method missing()",
      "[ERROR]   location: class App",
    ].join("\n");
    const parsed = parseVerificationDiagnostics(output, {
      workspaceRoot: "/workspace",
      languageHint: "java",
    });
    expect(parsed[0]).toMatchObject({
      language: "java",
      tool: "maven",
      severity: "error",
      filePath: "src/main/java/App.java",
      line: 12,
      symbol: "missing()",
    });
  });

  it("parses JUnit assertion failures from stack traces", () => {
    const output = [
      "AppTest.testAdd  Time elapsed: 0.01 s  <<< FAILURE!",
      "org.opentest4j.AssertionFailedError: expected: <3> but was: <2>",
      "\tat org.junit.jupiter.api.AssertEquals.fail(AssertEquals.java:1)",
      "\tat com.example.AppTest.testAdd(AppTest.java:18)",
    ].join("\n");
    const parsed = parseVerificationDiagnostics(output);
    expect(parsed.some((d) => d.tool === "junit")).toBe(true);
    const hit = parsed.find((d) => d.filePath === "AppTest.java");
    expect(hit).toMatchObject({
      language: "java",
      severity: "failure",
      line: 18,
    });
  });
});

describe("X9-B C and C++", () => {
  it("parses clang/gcc diagnostics with warning codes", () => {
    const c = parseVerificationDiagnostics(
      "src/main.c:10:5: error: expected ';' after expression",
      { languageHint: "c" },
    );
    expect(c[0]).toMatchObject({
      language: "c",
      tool: "gcc",
      severity: "error",
      filePath: "src/main.c",
      line: 10,
      column: 5,
    });

    const cpp = parseVerificationDiagnostics(
      "src/app.cpp:22:1: warning: control reaches end of non-void function [-Wreturn-type]",
      { languageHint: "cpp" },
    );
    expect(cpp[0]).toMatchObject({
      language: "cpp",
      severity: "warning",
      code: "-Wreturn-type",
      filePath: "src/app.cpp",
      line: 22,
    });
  });

  it("parses gtest and ctest failures", () => {
    const gtest = [
      "[ RUN      ] Math.Add",
      "src/math_test.cc:15: Failure",
      "Expected: 3",
      "  Actual: 2",
      "[  FAILED  ] Math.Add",
    ].join("\n");
    const parsed = parseVerificationDiagnostics(gtest);
    expect(parsed[0]).toMatchObject({
      tool: "gtest",
      severity: "failure",
      filePath: "src/math_test.cc",
      line: 15,
      expected: "3",
      received: "2",
      language: "cpp",
    });

    const ctest = parseVerificationDiagnostics(
      "1/1 Test #1: math_tests ................***Failed    0.01 sec",
    );
    expect(ctest[0]).toMatchObject({
      tool: "ctest",
      symbol: "math_tests",
      severity: "failure",
    });
  });
});

describe("X9-B C#", () => {
  it("parses dotnet build CS#### diagnostics", () => {
    const output =
      "Program.cs(12,17): error CS0103: The name 'foo' does not exist in the current context [/repo/App.csproj]";
    const parsed = parseVerificationDiagnostics(output, {
      languageHint: "csharp",
    });
    expect(parsed[0]).toMatchObject({
      language: "csharp",
      tool: "dotnet",
      severity: "error",
      filePath: "Program.cs",
      line: 12,
      column: 17,
      code: "CS0103",
    });
  });

  it("parses xUnit failures with stack location", () => {
    const output = [
      "  Failed App.Tests.AddTest [1 ms]",
      "  Error Message:",
      "   Assert.Equal() Failure: Values differ",
      "Expected: 3",
      "Actual:   2",
      "  Stack Trace:",
      "     at App.Tests.AddTest() in /repo/tests/AddTest.cs:line 14",
    ].join("\n");
    const parsed = parseVerificationDiagnostics(output, {
      workspaceRoot: "/repo",
    });
    expect(parsed[0]).toMatchObject({
      language: "csharp",
      tool: "xunit",
      severity: "failure",
      filePath: "tests/AddTest.cs",
      line: 14,
      expected: "3",
      received: "2",
    });
  });
});

describe("X9-B PHP", () => {
  it("parses php -l, PHPStan, and PHPUnit", () => {
    const lint = parseVerificationDiagnostics(
      "Parse error: syntax error, unexpected token \"}\" in src/App.php on line 20",
      { languageHint: "php" },
    );
    expect(lint[0]).toMatchObject({
      tool: "php -l",
      filePath: "src/App.php",
      line: 20,
      severity: "error",
      language: "php",
    });

    const stan = parseVerificationDiagnostics(
      [
        "Note: Using configuration file /repo/phpstan.neon.",
        "src/Service.php:33: Access to an undefined property App\\Service::$missing.",
        "PHPStan completed",
      ].join("\n"),
    );
    expect(stan[0]).toMatchObject({
      tool: "phpstan",
      filePath: "src/Service.php",
      line: 33,
    });

    const unit = [
      "PHPUnit 10.5.0 by Sebastian Bergmann and contributors.",
      "",
      "There was 1 failure:",
      "",
      "1) App\\Tests\\MathTest::testAdd",
      "Failed asserting that 2 matches expected 3.",
      "",
      "tests/MathTest.php:12",
      "",
      "FAILURES!",
    ].join("\n");
    const parsed = parseVerificationDiagnostics(unit);
    expect(parsed[0]).toMatchObject({
      tool: "phpunit",
      severity: "failure",
      filePath: "tests/MathTest.php",
      line: 12,
      language: "php",
    });
  });
});

describe("X9-B Swift", () => {
  it("parses swiftc errors and XCTest failures", () => {
    const build = parseVerificationDiagnostics(
      "Sources/App/Main.swift:8:5: error: cannot find 'foo' in scope",
      { languageHint: "swift" },
    );
    expect(build[0]).toMatchObject({
      language: "swift",
      tool: "swiftc",
      severity: "error",
      filePath: "Sources/App/Main.swift",
      line: 8,
      column: 5,
    });

    const test = [
      "Test Case '-[MathTests testAdd]' failed (0.001 seconds).",
      "Tests/MathTests.swift:15: error: MathTests.testAdd : XCTAssertEqual failed: (\"2\") is not equal to (\"3\")",
    ].join("\n");
    const parsed = parseVerificationDiagnostics(test);
    expect(parsed.some((d) => d.tool === "xctest" && d.severity === "failure")).toBe(
      true,
    );
    const hit = parsed.find((d) => d.filePath === "Tests/MathTests.swift");
    expect(hit).toMatchObject({
      line: 15,
      language: "swift",
    });
  });
});

describe("X9-B aggregation / summary", () => {
  it("deduplicates identical diagnostics", () => {
    const line =
      "src/a.ts(1,1): error TS2322: Type 'string' is not assignable to type 'number'.";
    const parsed = parseVerificationDiagnostics([line, line, line].join("\n"));
    expect(parsed).toHaveLength(1);
  });

  it("respects maxDiagnostics cap", () => {
    const lines = Array.from({ length: 20 }, (_, i) =>
      `src/f${i}.ts(${i + 1},1): error TS0001: message ${i}`,
    );
    const parsed = parseVerificationDiagnostics(lines.join("\n"), {
      maxDiagnostics: 5,
    });
    expect(parsed).toHaveLength(5);
  });

  it("formatDiagnosticsSummary is compact, capped, and counts severities", () => {
    const diagnostics = parseVerificationDiagnostics(
      [
        "src/a.ts(1,1): error TS2322: bad type",
        "src/b.ts(2,1): warning TS6133: unused",
        " FAIL  src/c.test.ts > x",
        "AssertionError: expected 1 to be 2",
        "Expected: 2",
        "Received: 1",
        " ❯ src/c.test.ts:3:1",
      ].join("\n"),
    );
    const summary = formatDiagnosticsSummary(diagnostics, { maxLines: 2 });
    expect(summary.total).toBeGreaterThanOrEqual(3);
    expect(summary.shown).toBe(2);
    expect(summary.truncated).toBe(true);
    expect(summary.text).toContain("diagnostics:");
    expect(summary.text).toContain("more diagnostic");
    expect(summary.errorCount + summary.warningCount + summary.failureCount).toBe(
      summary.total,
    );
  });

  it("handles mixed multi-language output in one pass", () => {
    const mixed = [
      "src/a.ts(1,1): error TS2322: bad",
      "error[E0308]: mismatched types",
      "  --> src/main.rs:4:5",
      "pkg/math.go:15:2: undefined: Addd",
      "src/main.c:10:5: error: expected ';' after expression",
    ].join("\n");
    const parsed = parseVerificationDiagnostics(mixed);
    const langs = new Set(parsed.map((d) => d.language));
    expect(langs.has("typescript")).toBe(true);
    expect(langs.has("rust")).toBe(true);
    expect(langs.has("go")).toBe(true);
    expect(langs.has("c")).toBe(true);
  });

  it("exports parseVerificationDiagnostics from the code-intel barrel", () => {
    expect(typeof parseVerificationDiagnostics).toBe("function");
    expect(typeof formatDiagnosticsSummary).toBe("function");
  });
});
