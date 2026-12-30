import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { emptyCodeGraphStatus } from "../../../contracts/code-graph.js";
import { writeCapabilityContext } from "../../harness/tool-policy.js";
import { installCodeGraphTestBackend } from "../../code-graph/adapter.js";
import {
  createCodeGraphContextTools,
  type ImpactSubgraphResult,
  type SymbolReferencesResult,
} from "./code-graph-tools.js";
import type { AgentToolExecutionContext } from "../types.js";

const roots: string[] = [];

afterEach(() => {
  installCodeGraphTestBackend(null);
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function tempWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "atl-cg-tools-"));
  roots.push(root);
  mkdirSync(join(root, ".projectos"), { recursive: true });
  mkdirSync(join(root, "src"), { recursive: true });
  return root;
}

function multiFileFixture(root: string): void {
  writeFileSync(
    join(root, "src/math.ts"),
    "export function add(a: number, b: number) {\n  return a + b;\n}\n" +
      "export function mul(a: number, b: number) {\n  return a * b;\n}\n",
    "utf8",
  );
  writeFileSync(
    join(root, "src/calc.ts"),
    "import { add } from './math.js';\n" +
      "export function sum3(a: number, b: number, c: number) {\n" +
      "  return add(add(a, b), c);\n" +
      "}\n",
    "utf8",
  );
  writeFileSync(
    join(root, "src/app.ts"),
    "import { sum3 } from './calc.js';\n" +
      "import { mul } from './math.js';\n" +
      "export function run() {\n" +
      "  return sum3(1, 2, mul(3, 4));\n" +
      "}\n",
    "utf8",
  );
}

function ctxFor(root: string): AgentToolExecutionContext {
  return {
    workspaceRoot: root,
    projectId: "p_test",
    runId: "run_test",
    nodeId: "n1",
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

describe("createCodeGraphContextTools", () => {
  it("resolves get_symbol_references across a multi-file fixture (heuristic)", async () => {
    const root = tempWorkspace();
    multiFileFixture(root);
    const [refsTool] = createCodeGraphContextTools();
    expect(refsTool?.name).toBe("get_symbol_references");

    const result = await refsTool!.execute(
      { symbol: "add", path: "src/math.ts", limit: 20 },
      ctxFor(root),
    );
    expect(result.ok).toBe(true);
    const payload = result.data?.result as SymbolReferencesResult;
    expect(payload.symbol).toBe("add");
    expect(payload.definitions.some((d) => d.path === "src/math.ts")).toBe(
      true,
    );
    expect(
      payload.references.some(
        (r) => r.path === "src/calc.ts" || r.path === "src/app.ts",
      ),
    ).toBe(true);
    expect(payload.source).toBe("heuristic");
  });

  it("resolves get_impact_subgraph blast radius in one call (heuristic)", async () => {
    const root = tempWorkspace();
    multiFileFixture(root);
    const tools = createCodeGraphContextTools();
    const impactTool = tools.find((t) => t.name === "get_impact_subgraph");
    expect(impactTool).toBeTruthy();

    const result = await impactTool!.execute(
      { path: "src/math.ts", symbolName: "add", limit: 32 },
      ctxFor(root),
    );
    expect(result.ok).toBe(true);
    const payload = result.data?.result as ImpactSubgraphResult;
    expect(payload.targetPath).toBe("src/math.ts");
    expect(payload.impactFiles.length).toBeGreaterThan(0);
    expect(
      payload.nodes.some((n) => n.path === "src/calc.ts") ||
        payload.impactFiles.includes("src/calc.ts"),
    ).toBe(true);
    expect(payload.edges.length).toBeGreaterThan(0);
  });

  it("prefers Code Graph backend when installed", async () => {
    const root = tempWorkspace();
    multiFileFixture(root);
    installCodeGraphTestBackend({
      status: () => ({
        ...emptyCodeGraphStatus(null),
        available: true,
        backend: "codegraph",
        indexState: "complete",
        engineVersion: "1.6.7",
      }),
      query: (_workspace, method, params) => {
        if (method === "lookup" && params.name === "add") {
          return [
            {
              id: "node_add",
              kind: "function",
              name: "add",
              filePath: "src/math.ts",
              startLine: 1,
              isExported: true,
            },
          ];
        }
        if (method === "fileFacts") {
          return {
            nodes: [
              {
                id: "node_add",
                kind: "function",
                name: "add",
                filePath: "src/math.ts",
                startLine: 1,
                isExported: true,
              },
            ],
            callers: [
              {
                node: {
                  id: "node_sum3",
                  kind: "function",
                  name: "sum3",
                  filePath: "src/calc.ts",
                  startLine: 2,
                  isExported: true,
                },
                target: {
                  id: "node_add",
                  kind: "function",
                  name: "add",
                  filePath: "src/math.ts",
                  startLine: 1,
                  isExported: true,
                },
                edge: { kind: "calls", provenance: "tree-sitter", line: 3 },
              },
            ],
            callees: [],
          };
        }
        return null;
      },
    });

    const [refsTool, impactTool] = createCodeGraphContextTools();
    const refs = await refsTool!.execute(
      { symbol: "add", path: "src/math.ts" },
      ctxFor(root),
    );
    const refsPayload = refs.data?.result as SymbolReferencesResult;
    expect(refsPayload.source).toBe("codegraph");
    expect(refsPayload.references.some((r) => r.path === "src/calc.ts")).toBe(
      true,
    );

    const impact = await impactTool!.execute(
      { path: "src/math.ts", symbolName: "add" },
      ctxFor(root),
    );
    const impactPayload = impact.data?.result as ImpactSubgraphResult;
    expect(impactPayload.source).toBe("codegraph");
    expect(impactPayload.impactFiles).toContain("src/calc.ts");
  });
});
