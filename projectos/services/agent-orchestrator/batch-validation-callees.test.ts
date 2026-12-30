import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import type { GeneratedDiff } from "../../contracts/diff.js";
import {
  attachCalledDefinitionsToBatchEvidence,
  batchValidationCalleePromptSuffix,
  calledDefinitionsForDiff,
} from "./batch-validation-callees.js";

function workspace(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "batch-callees-"));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

describe("batch validation callee definitions", () => {
  it("attaches callee signatures to each child evidence entry", () => {
    const root = workspace({
      "lib/math.ts": "export function add(a: number, b: number): number {\n  return a + b;\n}\n",
      "app/total.ts": "export function total(): number {\n  return 0;\n}\n",
    });
    const before = "export function total(): number {\n  return 0;\n}\n";
    const after = "import { add } from '../lib/math';\nexport function total(): number {\n  return add(1, 2);\n}\n";
    const diff: GeneratedDiff = {
      runId: "run_child",
      summary: "use add",
      files: [{ path: "app/total.ts", changeType: "modify", before, after }],
    };
    expect(calledDefinitionsForDiff({
      workspaceRoot: root,
      projectId: "p",
      diff,
    })?.callees.map((callee) => callee.name)).toEqual(["add"]);

    const evidence = attachCalledDefinitionsToBatchEvidence(
      [{ taskId: "t1", proposal: diffForModelShape(diff) }],
      {
        workspaceRoot: root,
        projectId: "p",
        diffFor: () => diff,
      },
    );
    expect(evidence[0]?.calledDefinitions?.callees[0]?.text).toContain("function add");
    expect(batchValidationCalleePromptSuffix(evidence)).toMatch(/calledDefinitions/);
    expect(batchValidationCalleePromptSuffix([{ proposal: diff }])).toBe("");
  });
});

function diffForModelShape(diff: GeneratedDiff): unknown {
  return { summary: diff.summary, files: diff.files };
}
