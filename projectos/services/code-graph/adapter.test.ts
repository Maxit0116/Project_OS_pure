import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { emptyCodeGraphStatus } from "../../contracts/code-graph.js";
import { hashFileContent } from "../code-file-understanding-service.js";
import { lookupSymbols, symbolsInFile, codeImpact } from "../code-intelligence/index.js";
import {
  graphContextMarkdown,
  graphFileFacts,
  graphScanEvidence,
  installCodeGraphTestBackend,
} from "./adapter.js";
import { isCodeGraphDirectoryName } from "./ignore.js";
import { startCodeGraphWorkspace } from "./lifecycle.js";

const PROJECT_ID = "project_code_graph";

afterEach(() => {
  installCodeGraphTestBackend(null);
});

describe("code graph adapter", () => {
  it("keeps legacy lookup when the graph is not ready", () => {
    const root = workspace({
      "lib/auth.ts": "export function getSession() {\n  return null;\n}\n",
    });
    const found = lookupSymbols({
      workspaceRoot: root,
      projectId: PROJECT_ID,
      name: "getSession",
    });
    expect(found.symbols.map((symbol) => symbol.path)).toEqual(["lib/auth.ts"]);
    expect(found.symbols[0]?.startLine).toBe(1);
  });

  it("maps graph hits, rehashes the current file, and ignores .codegraph", () => {
    const source = "export function getSession() {\n  return currentUser();\n}\nfunction currentUser() {\n  return null;\n}\nfunction guess() {\n  return getSession();\n}\n";
    const root = workspace({
      "lib/auth.ts": source,
      ".codegraph/codegraph.db": "not-source",
    });
    const hash = hashFileContent(source);
    installCodeGraphTestBackend({
      status: () => ({
        ...emptyCodeGraphStatus(null),
        available: true,
        backend: "codegraph",
        indexState: "complete",
        engineVersion: "1.6.7",
      }),
      query: (_workspace, method, params) => {
        if (method === "lookup" && params.name === "getSession") {
          return [{
            id: "node_getSession",
            kind: "function",
            name: "getSession",
            filePath: "lib/auth.ts",
            startLine: 1,
            endLine: 3,
            isExported: true,
          }];
        }
        if (method === "symbolsInFile") {
          return [
            {
              id: "node_getSession",
              kind: "function",
              name: "getSession",
              filePath: "lib/auth.ts",
              startLine: 1,
              isExported: true,
            },
            {
              id: "node_currentUser",
              kind: "function",
              name: "currentUser",
              filePath: "lib/auth.ts",
              startLine: 4,
              isExported: false,
            },
          ];
        }
        if (method === "fileFacts") {
          return {
            nodes: [{
              id: "node_getSession",
              kind: "function",
              name: "getSession",
              filePath: "lib/auth.ts",
              startLine: 1,
              isExported: true,
            }],
            callers: [{
              node: {
                id: "node_login",
                kind: "function",
                name: "login",
                filePath: "app/api/auth/route.ts",
                startLine: 2,
                isExported: true,
              },
              target: {
                id: "node_getSession",
                kind: "function",
                name: "getSession",
                filePath: "lib/auth.ts",
                startLine: 1,
                isExported: true,
              },
              edge: { kind: "calls", provenance: "tree-sitter", line: 3 },
            }, {
              node: {
                id: "node_guess",
                kind: "function",
                name: "guess",
                filePath: "lib/auth.ts",
                startLine: 6,
                isExported: false,
              },
              target: {
                id: "node_getSession",
                kind: "function",
                name: "getSession",
                filePath: "lib/auth.ts",
                startLine: 1,
                isExported: true,
              },
              edge: { kind: "calls", provenance: "heuristic", line: 7 },
            }],
            callees: [],
            unresolved: [],
            pending: false,
          };
        }
        return null;
      },
    });

    const found = lookupSymbols({
      workspaceRoot: root,
      projectId: PROJECT_ID,
      name: "getSession",
    });
    expect(found.symbols).toHaveLength(1);
    expect(found.symbols[0]?.contentHash).toBe(hash);
    expect(found.symbols[0]?.exported).toBe(true);

    const fileSymbols = symbolsInFile({
      workspaceRoot: root,
      projectId: PROJECT_ID,
      path: "lib/auth.ts",
    });
    expect(fileSymbols.symbols.map((symbol) => symbol.name)).toEqual(["getSession"]);

    const facts = graphFileFacts({ workspaceRoot: root, path: "lib/auth.ts" });
    expect(facts?.callers.some((call) => call.provenance === "heuristic")).toBe(true);
    expect(facts?.callers.some((call) => call.fromPath === "app/api/auth/route.ts")).toBe(true);

    const impact = codeImpact({
      workspaceRoot: root,
      projectId: PROJECT_ID,
      path: "lib/auth.ts",
      symbolName: "getSession",
    });
    expect(impact.files).toBeTruthy();
    expect(impact.callers?.some((call) => call.fromPath === "app/api/auth/route.ts")).toBe(true);
  });

  it("omits a graph hit after the file no longer contains the symbol on that line", () => {
    const root = workspace({
      "lib/auth.ts": "export function renamed() {\n  return null;\n}\n",
    });
    installCodeGraphTestBackend({
      status: () => ({
        ...emptyCodeGraphStatus(null),
        available: true,
        backend: "codegraph",
        indexState: "complete",
      }),
      query: () => [{
        id: "node_getSession",
        kind: "function",
        name: "getSession",
        filePath: "lib/auth.ts",
        startLine: 1,
        isExported: true,
      }],
    });
    const found = lookupSymbols({
      workspaceRoot: root,
      projectId: PROJECT_ID,
      name: "getSession",
    });
    expect(found.symbols).toEqual([]);
  });

  it("does not start a sidecar for mock workspaces", () => {
    const status = startCodeGraphWorkspace({ workspaceRoot: "mock://sample" });
    expect(status.available).toBe(false);
    expect(status.backend).toBe("legacy");
  });

  it("attaches scan evidence without inventing Function Map nodes", () => {
    const root = workspace({
      "lib/auth.ts": "export function getSession() {\n  return null;\n}\n",
    });
    installCodeGraphTestBackend({
      status: () => ({
        ...emptyCodeGraphStatus(null),
        available: true,
        backend: "codegraph",
        indexState: "complete",
      }),
      query: (_workspace, method) => {
        if (method !== "scanEvidence") return null;
        return {
          routes: [{
            url: "/api/auth",
            handler: "login",
            handlerFile: "app/api/auth/route.ts",
            handlerLine: 1,
            routeFile: "app/api/auth/route.ts",
          }],
          dependencies: [{ from: "app/api/auth/route.ts", to: "lib/auth.ts" }],
          widelyCalled: [
            { path: "lib/auth.ts", dependents: 4 },
            { path: "lib/orphan.ts", dependents: 3 },
          ],
          cycles: [["lib/a.ts", "lib/b.ts"]],
        };
      },
    });
    const evidence = graphScanEvidence({
      workspaceRoot: root,
      mappedPaths: ["lib/auth.ts"],
    });
    expect(evidence?.used).toEqual([
      "framework routes",
      "file dependency pairs",
      "unmapped widely called files",
      "import cycles",
    ]);
    expect(evidence?.markdown).toContain("lib/orphan.ts");
    expect(evidence?.markdown).not.toContain("- lib/auth.ts ·");
    expect(evidence?.markdown).toContain("Do not emit route or component nodes");
  });

  it("marks graph context truncated when the sidecar budget is exceeded", () => {
    const root = workspace({
      "lib/team.ts": "export function getTeamOverview() {\n  return [];\n}\n",
    });
    installCodeGraphTestBackend({
      status: () => ({
        ...emptyCodeGraphStatus(null),
        available: true,
        backend: "codegraph",
        indexState: "complete",
      }),
      query: () => ({
        nodes: [{
          id: "node_team",
          kind: "function",
          name: "getTeamOverview",
          filePath: "lib/team.ts",
          startLine: 1,
          isExported: true,
        }],
        truncated: true,
        confidence: "high",
      }),
    });
    const context = graphContextMarkdown({
      workspaceRoot: root,
      question: "getTeamOverview",
      allowedReadPaths: ["lib/team.ts"],
    });
    expect(context?.truncated).toBe(true);
  });

  it("recognizes CodeGraph directory names", () => {
    expect(isCodeGraphDirectoryName(".codegraph")).toBe(true);
    expect(isCodeGraphDirectoryName(".codegraph-tmp")).toBe(true);
    expect(isCodeGraphDirectoryName("src")).toBe(false);
  });
});

function workspace(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "projectos-code-graph-"));
  for (const [path, content] of Object.entries(files)) {
    const absolute = join(root, path);
    mkdirSync(join(absolute, ".."), { recursive: true });
    writeFileSync(absolute, content, "utf8");
  }
  mkdirSync(join(root, "app/api/auth"), { recursive: true });
  writeFileSync(join(root, "app/api/auth/route.ts"), "export function login() {\n  return getSession();\n}\n", "utf8");
  return root;
}
