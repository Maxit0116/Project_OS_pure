/**
 * X4-A Fix 3 — Protected-file guard on edit_file / write_file.
 *
 * Prompt phrases like "do not modify package.json" (plus optional
 * protectedPaths config) must refuse mutations with [PROTECTED_FILE].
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
import { afterEach, describe, expect, it } from "vitest";

import { writeCapabilityContext } from "../../harness/tool-policy.js";
import {
  extractProtectedPathsFromPrompt,
  formatProtectedFileError,
  isProtectedPath,
  PROTECTED_FILE_MARKER,
  resolveProtectedPaths,
} from "../protected-files.js";
import { editFileTool } from "../tools/edit-file.js";
import { writeFileTool } from "../tools/write-file.js";
import type { AgentToolExecutionContext } from "../types.js";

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

function tempWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "pos-x4a-prot-"));
  roots.push(root);
  mkdirSync(join(root, ".projectos"), { recursive: true });
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({ name: "invoice", version: "1.0.0" }, null, 2) + "\n",
    "utf8",
  );
  writeFileSync(
    join(root, "src/invoice.ts"),
    "export function total(a: number, b: number) { return a + b; }\n",
    "utf8",
  );
  return root;
}

function ctxFor(
  root: string,
  protectedPaths: string[],
): AgentToolExecutionContext {
  return {
    workspaceRoot: root,
    projectId: "proj",
    runId: "run_x4a_prot",
    nodeId: "node",
    projectOSRoot: join(root, ".projectos"),
    policy: {
      ...writeCapabilityContext({
        mode: "change",
        allowedWritePaths: ["src", ".", "package.json"],
      }),
      allowedReadPaths: ["src", ".", "package.json"],
    },
    permissionRules: [{ effect: "allow", tool: "*" }],
    protectedPaths,
  };
}

describe("X4-A extractProtectedPathsFromPrompt", () => {
  it("extracts do-not-modify and protected-files phrases", () => {
    expect(
      extractProtectedPathsFromPrompt(
        "Fix the invoice total. Do not modify package.json.",
      ),
    ).toContain("package.json");

    expect(
      extractProtectedPathsFromPrompt(
        "Protected files: package.json, tsconfig.json\nEdit src/invoice.ts only.",
      ),
    ).toEqual(["package.json", "tsconfig.json"]);

    expect(
      extractProtectedPathsFromPrompt("Don't touch README.md please."),
    ).toContain("README.md");
  });

  it("does not treat a later write target as protected after 'do not modify it'", () => {
    expect(
      extractProtectedPathsFromPrompt(
        "Read input.json (do not modify it) and write output.json with { name, score } extracted from the nested payload.",
      ),
    ).toEqual([]);
    expect(
      extractProtectedPathsFromPrompt(
        "Fix the import in src/app.js so the app works. Do not modify src/lib.js.",
      ),
    ).toEqual(["src/lib.js"]);
  });

  it("merges prompt paths with explicit config overrides", () => {
    const resolved = resolveProtectedPaths({
      userPrompt: "do not modify package.json",
      protectedPaths: ["lock.json"],
    });
    expect(resolved).toContain("package.json");
    expect(resolved).toContain("lock.json");
  });
});

describe("X4-A isProtectedPath / formatProtectedFileError", () => {
  it("matches basename-only protected entries", () => {
    expect(isProtectedPath("package.json", ["package.json"])).toBe(true);
    expect(isProtectedPath("./package.json", ["package.json"])).toBe(true);
    expect(isProtectedPath("src/invoice.ts", ["package.json"])).toBe(false);
  });

  it("formats an actionable PROTECTED_FILE error", () => {
    const msg = formatProtectedFileError("package.json");
    expect(msg).toContain(PROTECTED_FILE_MARKER);
    expect(msg).toContain("package.json");
  });
});

describe("X4-A edit_file / write_file refuse protected paths", () => {
  it("refuses edit_file on package.json while allowing source edits", async () => {
    const root = tempWorkspace();
    const protectedPaths = resolveProtectedPaths({
      userPrompt:
        "Fix typescript-invoice-total. Do not modify package.json.",
    });
    expect(protectedPaths).toContain("package.json");
    const ctx = ctxFor(root, protectedPaths);

    const blocked = await editFileTool.execute(
      {
        path: "package.json",
        old_string: '"version": "1.0.0"',
        new_string: '"version": "1.0.1"',
      },
      ctx,
    );
    expect(blocked.ok).toBe(false);
    expect(blocked.isError).toBe(true);
    expect(blocked.content).toContain(PROTECTED_FILE_MARKER);
    expect(readFileSync(join(root, "package.json"), "utf8")).toContain(
      '"1.0.0"',
    );

    const allowed = await editFileTool.execute(
      {
        path: "src/invoice.ts",
        old_string: "return a + b;",
        new_string: "return a + b + 0;",
      },
      ctx,
    );
    expect(allowed.ok).toBe(true);
    expect(allowed.isError).not.toBe(true);
  });

  it("refuses write_file on a config-protected path", async () => {
    const root = tempWorkspace();
    const ctx = ctxFor(root, ["package.json"]);
    const blocked = await writeFileTool.execute(
      {
        path: "package.json",
        contents: '{"name":"hacked"}\n',
      },
      ctx,
    );
    expect(blocked.ok).toBe(false);
    expect(blocked.content).toContain(PROTECTED_FILE_MARKER);
    expect(readFileSync(join(root, "package.json"), "utf8")).toContain(
      "invoice",
    );
  });
});
