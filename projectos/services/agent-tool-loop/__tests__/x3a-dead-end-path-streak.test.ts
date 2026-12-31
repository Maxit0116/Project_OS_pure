/**
 * X3-A Fix 2 — Hard dead-end breaker pivot: cap consecutive repeating/no-op
 * streak at 3 per (tool, path), with a 40-line slice at strike 2.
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

import { createDeadEndCircuitBreaker } from "../watchdog/dead-end-circuit-breaker.js";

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
  const root = mkdtempSync(join(tmpdir(), "pos-x3a-streak-"));
  roots.push(root);
  mkdirSync(join(root, "src"), { recursive: true });
  // Build a file long enough for a 40-line slice.
  const lines = Array.from({ length: 80 }, (_, i) => `export const L${i} = ${i};`);
  lines[40] = "export const target = 'original';";
  writeFileSync(join(root, "src/lock.ts"), `${lines.join("\n")}\n`, "utf8");
  return root;
}

describe("X3-A path-keyed no-op streak (cap 3)", () => {
  it("injects a ~40-line slice on strike 2 and hard-blocks at strike 3", () => {
    const root = tempWorkspace();
    const breaker = createDeadEndCircuitBreaker();

    const args1 = {
      path: "src/lock.ts",
      old_string: "export const target = 'missing';",
      new_string: "export const target = 'v1';",
    };
    const args2 = {
      path: "src/lock.ts",
      old_string: "export const target = 'still-missing';",
      new_string: "export const target = 'v2';",
    };
    const args3 = {
      path: "src/lock.ts",
      old_string: "export const target = 'also-missing';",
      new_string: "export const target = 'v3';",
    };

    // Strike 1 — failing/no-op edit (slightly different args each time).
    expect(
      breaker.maybeBlockEdit({
        toolName: "edit_file",
        arguments: args1,
        workspaceRoot: root,
      }),
    ).toBeNull();
    const warn1 = breaker.observeEditResult({
      toolName: "edit_file",
      arguments: args1,
      ok: false,
      noOp: true,
      workspaceRoot: root,
    });
    expect(warn1).toBeNull();
    expect(breaker.getPathEditStreak()).toBe(1);

    // Strike 2 — must surface a 40-line slice, not hard-block yet.
    expect(
      breaker.maybeBlockEdit({
        toolName: "edit_file",
        arguments: args2,
        workspaceRoot: root,
      }),
    ).toBeNull();
    const warn2 = breaker.observeEditResult({
      toolName: "edit_file",
      arguments: args2,
      ok: false,
      noOp: true,
      workspaceRoot: root,
    });
    expect(warn2).not.toBeNull();
    expect(warn2!.kind).toBe("file_slice");
    expect(warn2!.streak).toBe(2);
    expect(warn2!.content).toMatch(/40-line slice|Current file snippet/i);
    // Slice is centered on the file middle / target region and includes it.
    expect(warn2!.content).toMatch(/export const target = 'original'/);
    // Snippet should cover a substantial window (≈40 lines).
    const numbered = warn2!.content.match(/^\s*\d+\|/gm) ?? [];
    expect(numbered.length).toBeGreaterThanOrEqual(30);
    expect(numbered.length).toBeLessThanOrEqual(40);

    // Strike 3 — hard-block this (tool, path); never allow streak > 3.
    const block = breaker.maybeBlockEdit({
      toolName: "edit_file",
      arguments: args3,
      workspaceRoot: root,
    });
    expect(block).not.toBeNull();
    expect(block!.blocked).toBe(true);
    expect(block!.streak).toBeGreaterThanOrEqual(3);
    expect(block!.content).toMatch(/STRATEGY PIVOT REQUIRED/i);
    expect(block!.content).toMatch(/src\/lock\.ts/);
    expect(breaker.isPathBlocked("edit_file", "src/lock.ts")).toBe(true);

    // Further attempts stay blocked (streak cannot climb unbounded).
    const blockAgain = breaker.maybeBlockEdit({
      toolName: "edit_file",
      arguments: {
        path: "src/lock.ts",
        old_string: "x",
        new_string: "y",
      },
      workspaceRoot: root,
    });
    expect(blockAgain).not.toBeNull();
    expect(blockAgain!.blocked).toBe(true);
  });

  it("clears the path block after a successful non-noop edit", () => {
    const root = tempWorkspace();
    const breaker = createDeadEndCircuitBreaker({
      identicalEditThreshold: 3,
    });
    const failArgs = {
      path: "src/lock.ts",
      old_string: "nope",
      new_string: "still-nope",
    };
    for (let i = 0; i < 2; i += 1) {
      breaker.observeEditResult({
        toolName: "edit_file",
        arguments: failArgs,
        ok: false,
        noOp: true,
        workspaceRoot: root,
      });
    }
    const block = breaker.maybeBlockEdit({
      toolName: "edit_file",
      arguments: failArgs,
      workspaceRoot: root,
    });
    expect(block).not.toBeNull();

    // Successful edit on the same path clears the block.
    breaker.observeEditResult({
      toolName: "edit_file",
      arguments: {
        path: "src/lock.ts",
        old_string: "export const target = 'original';",
        new_string: "export const target = 'fixed';",
      },
      ok: true,
      workspaceRoot: root,
    });
    expect(breaker.isPathBlocked("edit_file", "src/lock.ts")).toBe(false);
    expect(
      breaker.maybeBlockEdit({
        toolName: "edit_file",
        arguments: {
          path: "src/lock.ts",
          old_string: "a",
          new_string: "b",
        },
        workspaceRoot: root,
      }),
    ).toBeNull();
  });
});
