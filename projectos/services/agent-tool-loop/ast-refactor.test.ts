import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { writeCapabilityContext } from "../harness/tool-policy.js";
import {
  renameSymbolAcrossFiles,
  renameSymbolInSource,
  updateImportsInFile,
  updateImportsInSource,
} from "./ast-refactor.js";
import { createBuiltinTools } from "./builtins.js";
import { refactorSymbolTool } from "./tools/refactor-symbol.js";
import type { AgentToolExecutionContext } from "./types.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function tempWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "atl-ast-"));
  roots.push(root);
  mkdirSync(join(root, ".projectos"), { recursive: true });
  mkdirSync(join(root, "src"), { recursive: true });
  return root;
}

function ctxFor(root: string): AgentToolExecutionContext {
  return {
    workspaceRoot: root,
    projectId: "proj_test",
    runId: `run_${Math.random().toString(16).slice(2)}`,
    nodeId: "node_1",
    projectOSRoot: join(root, ".projectos"),
    policy: {
      ...writeCapabilityContext({
        mode: "change",
        allowedWritePaths: ["src"],
      }),
      allowedReadPaths: ["src"],
    },
    permissionRules: [],
  };
}

describe("renameSymbolInSource", () => {
  it("renames declarations and references but not strings, comments, or property names", () => {
    const source = [
      "/** greet helper */",
      "export function greet(name: string): string {",
      '  return "greet:" + name;',
      "}",
      "const obj = { greet: 1 };",
      "obj.greet;",
      "greet('world');",
      "",
    ].join("\n");

    const result = renameSymbolInSource("src/greet.ts", source, "greet", "hello");
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.next).toContain("export function hello(");
    expect(result.next).toContain("hello('world')");
    // String literal preserved
    expect(result.next).toContain('"greet:"');
    // Comment preserved
    expect(result.next).toContain("/** greet helper */");
    // Property name / property access preserved
    expect(result.next).toContain("{ greet: 1 }");
    expect(result.next).toContain("obj.greet");
    expect(result.renameCount).toBeGreaterThanOrEqual(2);
  });

  it("renames import and export bindings", () => {
    const source = [
      'import { greet, other } from "./greet.js";',
      "export { greet };",
      "export const value = greet;",
      "",
    ].join("\n");

    const result = renameSymbolInSource("src/use.ts", source, "greet", "hello");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.next).toContain("import { hello, other }");
    expect(result.next).toContain("export { hello }");
    expect(result.next).toContain("hello");
    // Module specifier string must stay untouched.
    expect(result.next).toContain('from "./greet.js"');
    expect(result.next).not.toMatch(/\bgreet\b(?!\.js)/u);
  });
});

describe("renameSymbolAcrossFiles", () => {
  it("renames a symbol across multiple .ts files atomically", async () => {
    const root = tempWorkspace();
    writeFileSync(
      join(root, "src/math.ts"),
      "export function add(a: number, b: number): number {\n  return a + b;\n}\n",
      "utf8",
    );
    writeFileSync(
      join(root, "src/main.ts"),
      'import { add } from "./math.js";\nexport const total = add(1, 2);\n',
      "utf8",
    );
    writeFileSync(
      join(root, "src/other.ts"),
      'import { add as sum } from "./math.js";\nexport const n = sum(3, 4);\n',
      "utf8",
    );

    const result = await renameSymbolAcrossFiles({
      workspaceRoot: root,
      projectId: "proj_test",
      runId: "run_rename",
      nodeId: "node_1",
      projectOSRoot: join(root, ".projectos"),
      oldName: "add",
      newName: "sumNumbers",
      files: ["src/math.ts", "src/main.ts", "src/other.ts"],
    });

    expect(result.ok).toBe(true);
    const math = readFileSync(join(root, "src/math.ts"), "utf8");
    const main = readFileSync(join(root, "src/main.ts"), "utf8");
    const other = readFileSync(join(root, "src/other.ts"), "utf8");

    expect(math).toContain("function sumNumbers(");
    expect(main).toContain("import { sumNumbers }");
    expect(main).toContain("sumNumbers(1, 2)");
    // Aliased local binding `sum` stays; imported name `add` becomes sumNumbers.
    expect(other).toMatch(/import \{ sumNumbers as sum \}/u);
    expect(other).toContain("sum(3, 4)");
    expect(result.renameCounts?.["src/math.ts"]).toBeGreaterThan(0);
    expect(result.renameCounts?.["src/main.ts"]).toBeGreaterThan(0);
  });

  it("does not partially write when a scoped path escapes the workspace", async () => {
    const root = tempWorkspace();
    writeFileSync(
      join(root, "src/math.ts"),
      "export function add(a: number, b: number): number { return a + b; }\n",
      "utf8",
    );

    const result = await renameSymbolAcrossFiles({
      workspaceRoot: root,
      projectId: "proj_test",
      runId: "run_escape",
      nodeId: "node_1",
      projectOSRoot: join(root, ".projectos"),
      oldName: "add",
      newName: "plus",
      files: ["src/math.ts", "../outside.ts"],
    });

    expect(result.ok).toBe(false);
    expect(readFileSync(join(root, "src/math.ts"), "utf8")).toContain(
      "function add(",
    );
  });
});

describe("updateImportsInSource", () => {
  it("adds named imports without duplicating existing ones", () => {
    const source = 'import { a } from "./mod.js";\nexport const x = a;\n';
    const result = updateImportsInSource("src/file.ts", source, {
      add: [{ module: "./mod.js", names: ["a", "b"] }],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.changed).toBe(true);
    // `a` not duplicated; `b` added.
    const importLine = result.next.split("\n").find((l) => l.includes("import"));
    expect(importLine).toMatch(/\{[^}]*\ba\b[^}]*\}/u);
    expect(importLine).toMatch(/\{[^}]*\bb\b[^}]*\}/u);
    expect(importLine?.match(/\ba\b/g)?.length).toBe(1);
  });

  it("removes named imports and drops empty declarations", () => {
    const source =
      'import { a, b } from "./mod.js";\nimport { c } from "./other.js";\nexport const x = b;\n';
    const result = updateImportsInSource("src/file.ts", source, {
      remove: [{ module: "./mod.js", names: ["a", "b"] }],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.next).not.toContain("./mod.js");
    expect(result.next).toContain("./other.js");
  });

  it("rewrites module specifiers", () => {
    const source = 'import { a } from "./old.js";\nexport const x = a;\n';
    const result = updateImportsInSource("src/file.ts", source, {
      rewrite: [{ from: "./old.js", to: "./new.js" }],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.next).toContain('from "./new.js"');
    expect(result.next).not.toContain("./old.js");
  });

  it("creates a new import declaration when module is absent", () => {
    const source = "export const x = 1;\n";
    const result = updateImportsInSource("src/file.ts", source, {
      add: [{ module: "react", names: ["useState"] }],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.next).toMatch(/import\s*\{\s*useState\s*\}\s*from\s*"react"/u);
  });
});

describe("updateImportsInFile + refactor_symbol tool", () => {
  it("commits update_imports through the transactional layer", async () => {
    const root = tempWorkspace();
    writeFileSync(
      join(root, "src/app.ts"),
      'import { a } from "./mod.js";\nexport const x = a;\n',
      "utf8",
    );

    const result = await updateImportsInFile({
      workspaceRoot: root,
      projectId: "proj_test",
      runId: "run_imp",
      nodeId: "node_1",
      projectOSRoot: join(root, ".projectos"),
      path: "src/app.ts",
      add: [{ module: "./mod.js", names: ["b"] }],
      remove: [{ module: "./mod.js", names: ["a"] }],
    });

    expect(result.ok).toBe(true);
    const next = readFileSync(join(root, "src/app.ts"), "utf8");
    expect(next).toMatch(/import\s*\{\s*b\s*\}/u);
    expect(next).not.toMatch(/\{\s*a\s*\}/u);
  });

  it("exposes refactor_symbol in builtins and renames via the tool", async () => {
    expect(
      createBuiltinTools()
        .map((t) => t.name)
        .includes("refactor_symbol"),
    ).toBe(true);

    const root = tempWorkspace();
    writeFileSync(
      join(root, "src/util.ts"),
      "export function clamp(n: number): number { return n; }\n",
      "utf8",
    );
    writeFileSync(
      join(root, "src/use.ts"),
      'import { clamp } from "./util.js";\nexport const v = clamp(1);\n',
      "utf8",
    );

    const result = await refactorSymbolTool.execute(
      {
        operation: "rename_symbol",
        old_name: "clamp",
        new_name: "bound",
        files: ["src/util.ts", "src/use.ts"],
      },
      ctxFor(root),
    );

    expect(result.ok).toBe(true);
    expect(readFileSync(join(root, "src/util.ts"), "utf8")).toContain(
      "function bound(",
    );
    expect(readFileSync(join(root, "src/use.ts"), "utf8")).toContain(
      "import { bound }",
    );
  });

  it("runs update_imports via the tool", async () => {
    const root = tempWorkspace();
    writeFileSync(
      join(root, "src/app.ts"),
      'import { a } from "./mod.js";\nexport const x = a;\n',
      "utf8",
    );

    const result = await refactorSymbolTool.execute(
      {
        operation: "update_imports",
        path: "src/app.ts",
        add: [{ module: "./mod.js", names: ["c"] }],
        rewrite: [{ from: "./mod.js", to: "./mod2.js" }],
      },
      ctxFor(root),
    );

    expect(result.ok).toBe(true);
    const next = readFileSync(join(root, "src/app.ts"), "utf8");
    expect(next).toContain("./mod2.js");
    expect(next).toMatch(/\bc\b/u);
  });
});
