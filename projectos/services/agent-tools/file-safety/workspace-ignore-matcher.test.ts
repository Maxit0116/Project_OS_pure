import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  DEFAULT_IGNORE_PATTERNS,
  WorkspaceIgnoreMatcher,
  parseIgnoreLine,
} from "./workspace-ignore-matcher.js";

const tempRoots: string[] = [];

afterEach(() => {
  while (tempRoots.length > 0) {
    const root = tempRoots.pop();
    if (root) rmSync(root, { recursive: true, force: true });
  }
});

function tempWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "pos-ignore-"));
  tempRoots.push(root);
  return root;
}

describe("WorkspaceIgnoreMatcher", () => {
  it("applies default secret/noise exclusions", () => {
    const matcher = WorkspaceIgnoreMatcher.fromPatterns([]);
    expect(matcher.isIgnored(".env")).toBe(true);
    expect(matcher.isIgnored(".env.local")).toBe(true);
    expect(matcher.isIgnored("certs/server.pem")).toBe(true);
    expect(matcher.isIgnored("keys/app.key")).toBe(true);
    expect(matcher.isIgnored("id_rsa")).toBe(true);
    expect(matcher.isIgnored("id_rsa.pub")).toBe(true);
    expect(matcher.isIgnored(".git/config", { isDirectory: false })).toBe(true);
    expect(matcher.isIgnored("src/app.ts")).toBe(false);
    expect(DEFAULT_IGNORE_PATTERNS.length).toBeGreaterThan(0);
  });

  it("parses comments, negation, globs, and directory trailing slash", () => {
    const matcher = WorkspaceIgnoreMatcher.fromPatterns(
      [
        "# noise",
        "*.log",
        "!keep.log",
        "build/",
        "/rooted-only.txt",
        "tmp/**/*.cache",
      ],
      { includeDefaults: false },
    );

    expect(parseIgnoreLine("# hi")).toBeNull();
    expect(matcher.isIgnored("a.log")).toBe(true);
    expect(matcher.isIgnored("keep.log")).toBe(false);
    expect(matcher.isIgnored("build", { isDirectory: true })).toBe(true);
    expect(matcher.isIgnored("build/out.js")).toBe(true);
    expect(matcher.isIgnored("nested/build/x.js")).toBe(true);
    expect(matcher.isIgnored("rooted-only.txt")).toBe(true);
    expect(matcher.isIgnored("sub/rooted-only.txt")).toBe(false);
    expect(matcher.isIgnored("tmp/a/b.cache")).toBe(true);
  });

  it("loads .gitignore and .projectosignore from workspace", () => {
    const root = tempWorkspace();
    writeFileSync(join(root, ".gitignore"), "dist/\n*.tmp\n", "utf8");
    writeFileSync(join(root, ".projectosignore"), "!keep.tmp\nsecret/\n", "utf8");
    mkdirSync(join(root, "dist"), { recursive: true });

    const matcher = WorkspaceIgnoreMatcher.fromWorkspaceRoot(root);
    expect(matcher.isIgnored("dist/a.js")).toBe(true);
    expect(matcher.isIgnored("foo.tmp")).toBe(true);
    // Later .projectosignore negation wins for keep.tmp
    expect(matcher.isIgnored("keep.tmp")).toBe(false);
    expect(matcher.isIgnored("secret/token", { isDirectory: false })).toBe(true);
    // Defaults still apply
    expect(matcher.isIgnored(".env")).toBe(true);
  });

  it("supports disabled opt-out for explicit test fixtures", () => {
    const matcher = WorkspaceIgnoreMatcher.disabled();
    expect(matcher.isIgnored(".env")).toBe(false);
    expect(matcher.isIgnored("id_rsa")).toBe(false);
    expect(matcher.filter([".env", "src/a.ts"])).toEqual([".env", "src/a.ts"]);
  });

  it("filter drops ignored paths", () => {
    const matcher = WorkspaceIgnoreMatcher.fromPatterns(["*.log"], {
      includeDefaults: false,
    });
    expect(matcher.filter(["a.ts", "b.log", "c.md"])).toEqual(["a.ts", "c.md"]);
  });
});
