import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { estimateTokensFromText } from "../compaction/token-budget.js";
import { buildRepoMap, DEFAULT_REPO_MAP_MAX_TOKENS } from "./repo-map.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function tempWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "atl-repo-map-"));
  roots.push(root);
  mkdirSync(join(root, "src"), { recursive: true });
  mkdirSync(join(root, "lib"), { recursive: true });
  mkdirSync(join(root, "nested/deep/module"), { recursive: true });
  return root;
}

describe("buildRepoMap", () => {
  it("summarizes directory structure and exported symbols under a token budget", () => {
    const root = tempWorkspace();
    writeFileSync(
      join(root, "src/math.ts"),
      "export function add(a: number, b: number) {\n  return a + b;\n}\n" +
        "export const VERSION = '1';\n",
      "utf8",
    );
    writeFileSync(
      join(root, "src/index.ts"),
      "export { add, VERSION } from './math.js';\nexport class Calculator {}\n",
      "utf8",
    );
    writeFileSync(
      join(root, "lib/util.ts"),
      "export function clamp(n: number) { return n; }\n",
      "utf8",
    );
    writeFileSync(
      join(root, "nested/deep/module/hidden.ts"),
      "export function hidden() { return 1; }\n",
      "utf8",
    );
    writeFileSync(join(root, "README.md"), "# Fixture\n", "utf8");

    const maxTokens = 180;
    const map = buildRepoMap({
      workspaceRoot: root,
      maxTokens,
      focusPaths: ["src"],
      maxDetailFiles: 20,
    });

    expect(map.estimatedTokens).toBeLessThanOrEqual(maxTokens);
    expect(estimateTokensFromText(map.markdown)).toBe(map.estimatedTokens);
    expect(map.markdown).toContain("## Repo Map");
    expect(map.markdown).toContain("### Directory structure");
    expect(map.markdown).toContain("src/");
    expect(map.files.some((f) => f.path === "src/math.ts")).toBe(true);
    expect(
      map.files.find((f) => f.path === "src/math.ts")?.exports,
    ).toEqual(expect.arrayContaining(["add", "VERSION"]));
    expect(map.fileCount).toBeGreaterThanOrEqual(4);
  });

  it("respects a strict token budget by truncating detail", () => {
    const root = tempWorkspace();
    for (let i = 0; i < 40; i += 1) {
      writeFileSync(
        join(root, `src/mod_${i}.ts`),
        `export function fn${i}() { return ${i}; }\nexport const C${i} = ${i};\n`,
        "utf8",
      );
    }

    const map = buildRepoMap({
      workspaceRoot: root,
      maxTokens: 120,
      maxDetailFiles: 40,
    });

    expect(map.estimatedTokens).toBeLessThanOrEqual(120);
    expect(map.truncated).toBe(true);
    expect(map.markdown.length).toBeGreaterThan(50);
  });

  it("uses the default budget when maxTokens is omitted", () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src/a.ts"), "export const a = 1;\n", "utf8");
    const map = buildRepoMap({ workspaceRoot: root });
    expect(map.estimatedTokens).toBeLessThanOrEqual(DEFAULT_REPO_MAP_MAX_TOKENS);
  });
});
