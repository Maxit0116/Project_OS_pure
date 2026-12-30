import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  assertWorkspaceRelative,
  pathWithinAllowed,
  resolveWorkspaceFile,
  walkWorkspaceFiles,
} from "./path-safety.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe("path-safety", () => {
  it("rejects traversal and absolute paths", () => {
    expect(() => assertWorkspaceRelative("../x")).toThrow(/contained/u);
    expect(() => assertWorkspaceRelative("/etc/passwd")).toThrow(/contained/u);
    expect(() => assertWorkspaceRelative("a/../../b")).toThrow(/contained/u);
  });

  it("supports directory-prefix ACL checks", () => {
    expect(pathWithinAllowed("src/a.ts", ["src"])).toBe(true);
    expect(pathWithinAllowed("src", ["src"])).toBe(true);
    expect(pathWithinAllowed("lib/a.ts", ["src"])).toBe(false);
  });

  it("walks workspace files without escaping", () => {
    const root = mkdtempSync(join(tmpdir(), "atl-walk-"));
    roots.push(root);
    mkdirSync(join(root, "src"), { recursive: true });
    mkdirSync(join(root, "node_modules", "pkg"), { recursive: true });
    writeFileSync(join(root, "src/a.ts"), "a\n", "utf8");
    writeFileSync(join(root, "node_modules/pkg/x.js"), "x\n", "utf8");
    const files = walkWorkspaceFiles({ workspaceRoot: root });
    expect(files).toContain("src/a.ts");
    expect(files.some((file) => file.includes("node_modules"))).toBe(false);
    expect(resolveWorkspaceFile(root, "src/a.ts")).toBe(
      join(root, "src/a.ts"),
    );
  });
});
