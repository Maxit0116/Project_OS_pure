/**
 * X3-A Fix 3 — Turn-1 repoBootstrap ultra-lean (default maxTokens: 180).
 */

import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  DEFAULT_REPO_BOOTSTRAP_MAX_TOKENS,
  buildRepoBootstrapInjection,
  resolveRepoBootstrapHook,
} from "../x2-adoption.js";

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
  const root = mkdtempSync(join(tmpdir(), "pos-x3a-boot-"));
  roots.push(root);
  mkdirSync(join(root, ".cursor", "rules"), { recursive: true });
  mkdirSync(join(root, ".github", "workflows"), { recursive: true });
  return root;
}

describe("X3-A lean repoBootstrap", () => {
  it("defaults maxTokens to 180", () => {
    expect(DEFAULT_REPO_BOOTSTRAP_MAX_TOKENS).toBe(180);
    expect(resolveRepoBootstrapHook(undefined, true).maxTokens).toBe(180);
    expect(resolveRepoBootstrapHook(true, true).maxTokens).toBe(180);
  });

  it("emits only canonical commands + AGENTS/CLAUDE, skipping noisy rules/CI", () => {
    const root = tempWorkspace();
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify(
        {
          name: "demo",
          scripts: {
            test: "vitest run",
            typecheck: "tsc --noEmit",
            build: "tsc -p tsconfig.build.json",
            "postinstall:noise": "echo noise",
          },
        },
        null,
        2,
      ),
      "utf8",
    );
    writeFileSync(
      join(root, "AGENTS.md"),
      "# Agents\n\nPrefer npm test. Keep diffs small.\n",
      "utf8",
    );
    writeFileSync(
      join(root, "CLAUDE.md"),
      "# Claude\n\nUse vitest.\n",
      "utf8",
    );
    // Noisy content that must be stripped from the lean Turn-1 block.
    writeFileSync(
      join(root, ".cursor", "rules", "huge.mdc"),
      `${"x".repeat(4_000)}\n`,
      "utf8",
    );
    writeFileSync(
      join(root, ".github", "workflows", "ci.yml"),
      "name: ci\njobs:\n  t:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm test\n",
      "utf8",
    );

    const injection = buildRepoBootstrapInjection(root);
    expect(injection.estimatedTokens).toBeLessThanOrEqual(180);
    expect(injection.block).toContain("npm run test");
    expect(injection.block).toMatch(/AGENTS\.md/);
    expect(injection.block).not.toContain("huge.mdc");
    expect(injection.block).not.toMatch(/\.github\/workflows/);
    expect(injection.result.cursorRules).toEqual([]);
    expect(injection.result.ciCommands).toEqual([]);
  });
});
