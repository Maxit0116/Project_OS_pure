/**
 * X11-A — Dynamic Task-Scoped Prompt & Tool Pruning + live loop wiring.
 *
 * Covers: domain classifier, char savings on pure backend/TS, prefix
 * stability across turns, browser guidance retention for web/UI, live
 * post-green guard + onImportOrSymbolDiagnostic hook.
 */

import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";

import { writeCapabilityContext } from "../../harness/tool-policy.js";
import { DEFAULT_CODING_SYSTEM_PROMPT } from "../coding-discipline/system-prompt.js";
import { runAgentToolLoop } from "../loop-engine.js";
import {
  POST_GREEN_STOP_MARKER,
  POST_GREEN_STOP_WARNING,
} from "../post-green-stop-guard.js";
import {
  IMPORT_SYMBOL_DIAG_HINT_MARKER,
  classifyTaskDomain,
  collectWorkspaceDomainSignals,
  extractImportOrSymbolDiagnostics,
  formatFullDomainGuidanceBlock,
  isImportOrSymbolDiagnostic,
  prunePromptForTaskDomain,
} from "../prompt-domain-pruner.js";
import type {
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentToolLoopModel,
} from "../types.js";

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

function tempRoot(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function writeBackendTsWorkspace(): string {
  const root = tempRoot("pos-x11a-be-");
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify(
      {
        name: "backend-cli",
        scripts: { test: "vitest run", typecheck: "tsc -p ." },
        devDependencies: { typescript: "5.6.0", vitest: "2.0.0" },
      },
      null,
      2,
    ),
    "utf8",
  );
  writeFileSync(
    join(root, "tsconfig.json"),
    JSON.stringify({ compilerOptions: { strict: true } }),
    "utf8",
  );
  writeFileSync(
    join(root, "src/server.ts"),
    "export function boot() { return 1; }\n",
    "utf8",
  );
  return root;
}

function writeWebUiWorkspace(): string {
  const root = tempRoot("pos-x11a-web-");
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify(
      {
        name: "web-app",
        scripts: { test: "vitest run", e2e: "playwright test", dev: "vite" },
        dependencies: { react: "18.3.1", "react-dom": "18.3.1" },
        devDependencies: {
          typescript: "5.6.0",
          vite: "5.4.0",
          "@playwright/test": "1.48.0",
        },
      },
      null,
      2,
    ),
    "utf8",
  );
  writeFileSync(
    join(root, "tsconfig.json"),
    JSON.stringify({ compilerOptions: { jsx: "react-jsx" } }),
    "utf8",
  );
  writeFileSync(
    join(root, "vite.config.ts"),
    "export default { root: '.' };\n",
    "utf8",
  );
  writeFileSync(
    join(root, "src/App.tsx"),
    "export function App() { return <div data-testid='app' />; }\n",
    "utf8",
  );
  return root;
}

function gitInit(root: string): void {
  spawnSync("git", ["init"], { cwd: root, encoding: "utf8" });
  spawnSync("git", ["config", "user.email", "x11a@test"], {
    cwd: root,
    encoding: "utf8",
  });
  spawnSync("git", ["config", "user.name", "x11a"], {
    cwd: root,
    encoding: "utf8",
  });
  spawnSync("git", ["add", "."], { cwd: root, encoding: "utf8" });
  spawnSync("git", ["commit", "-m", "init"], { cwd: root, encoding: "utf8" });
}

class ScriptedModel implements AgentToolLoopModel {
  private index = 0;
  readonly requests: AgentModelTurnRequest[] = [];
  constructor(private readonly responses: AgentModelTurnResponse[]) {}
  async completeTurn(
    request: AgentModelTurnRequest,
  ): Promise<AgentModelTurnResponse> {
    this.requests.push(request);
    return (
      this.responses[Math.min(this.index++, this.responses.length - 1)] ?? {
        output: "done",
        finishReason: "stop",
      }
    );
  }
}

describe("X11-A classifyTaskDomain", () => {
  it("classifies pure TS/Node workspaces as backend-ts", () => {
    const root = writeBackendTsWorkspace();
    const classification = classifyTaskDomain({
      workspaceRoot: root,
      userPrompt: "Fix the CLI NDJSON parser so npm test passes.",
    });
    expect(classification.domain).toBe("backend-ts");
    expect(classification.signals.hasPackageJson).toBe(true);
    expect(classification.signals.hasTsconfig).toBe(true);
  });

  it("classifies React/Playwright workspaces as web-ui", () => {
    const root = writeWebUiWorkspace();
    const classification = classifyTaskDomain({
      workspaceRoot: root,
      userPrompt: "Fix the React preview journey with Playwright DOM asserts.",
    });
    expect(classification.domain).toBe("web-ui");
    expect(classification.signals.hasPlaywrightOrBrowserDeps).toBe(true);
    expect(classification.signals.hasReactOrVueOrSvelte).toBe(true);
  });

  it("classifies Makefile/C++ workspaces as polyglot-compiled", () => {
    const root = tempRoot("pos-x11a-poly-");
    writeFileSync(
      join(root, "Makefile"),
      "test:\n\t$(CXX) main.cpp -o main && ./main\n",
      "utf8",
    );
    writeFileSync(join(root, "main.cpp"), "int main(){return 0;}\n", "utf8");
    const classification = classifyTaskDomain({
      workspaceRoot: root,
      userPrompt: "Fix the C++ Makefile test target.",
    });
    expect(classification.domain).toBe("polyglot-compiled");
  });
});

describe("X11-A prunePromptForTaskDomain", () => {
  it("saves chars on pure backend/TS by omitting browser + polyglot packs", () => {
    const root = writeBackendTsWorkspace();
    const pruned = prunePromptForTaskDomain({
      workspaceRoot: root,
      userPrompt: "Implement the TypeScript CLI server and pass vitest.",
      systemPrompt: DEFAULT_CODING_SYSTEM_PROMPT,
    });
    expect(pruned.domain).toBe("backend-ts");
    expect(pruned.prunedPromptCharsSaved).toBeGreaterThan(0);
    expect(pruned.systemPrompt).not.toMatch(/Playwright/i);
    expect(pruned.systemPrompt).not.toMatch(/C\/C\+\+\/Java/i);
    expect(pruned.systemPrompt).toMatch(/TypeScript \/ Node backend/i);
    expect(pruned.omittedSectionIds).toContain("browser-playwright-dom");
    expect(pruned.omittedSectionIds).toContain("polyglot-makefile-compiled");
    expect(pruned.fullSystemPrompt.length).toBeGreaterThan(
      pruned.systemPrompt.length,
    );
  });

  it("keeps Playwright/browser guidance when web/UI signals exist", () => {
    const root = writeWebUiWorkspace();
    const pruned = prunePromptForTaskDomain({
      workspaceRoot: root,
      userPrompt: "Repair the UI journey and Playwright DOM assertions.",
      systemPrompt: DEFAULT_CODING_SYSTEM_PROMPT,
    });
    expect(pruned.domain).toBe("web-ui");
    expect(pruned.systemPrompt).toMatch(/Playwright/i);
    expect(pruned.systemPrompt).toMatch(/DOM/i);
    expect(pruned.keptSectionIds).toContain("browser-playwright-dom");
    expect(pruned.omittedSectionIds).toContain("polyglot-makefile-compiled");
  });

  it("full catalog is larger than any pruned domain catalog", () => {
    const full = formatFullDomainGuidanceBlock();
    expect(full.length).toBeGreaterThan(200);
    for (const domain of [
      "web-ui",
      "backend-ts",
      "polyglot-compiled",
    ] as const) {
      const pruned = prunePromptForTaskDomain({
        workspaceRoot: tempRoot("pos-x11a-empty-"),
        userPrompt: "noop",
        systemPrompt: "BASE",
        domain,
      });
      expect(pruned.prunedPromptCharsSaved).toBeGreaterThan(0);
    }
  });
});

describe("X11-A import/symbol diagnostic helpers", () => {
  it("detects TS2307 / property / AttributeError diagnostics", () => {
    expect(
      isImportOrSymbolDiagnostic(
        "src/a.ts:1:1 TS2307: Cannot find module 'demo-lib'",
      ),
    ).toBe(true);
    expect(
      isImportOrSymbolDiagnostic(
        "Property 'foo' does not exist on type 'Bar'.",
      ),
    ).toBe(true);
    expect(
      isImportOrSymbolDiagnostic(
        "AttributeError: module 'demo' has no attribute 'run'",
      ),
    ).toBe(true);
    expect(isImportOrSymbolDiagnostic("all good")).toBe(false);
  });

  it("extracts diagnostics from [TS Diagnostics] tool content", () => {
    const content =
      "[TS Diagnostics]\n" +
      "src/a.ts:2:10 TS2307: Cannot find module 'missing-pkg'\n" +
      "src/a.ts:3:1 TS6133: 'x' is declared but never used.\n";
    const diags = extractImportOrSymbolDiagnostics({ content });
    expect(diags.some((d) => /Cannot find module/u.test(d))).toBe(true);
    expect(diags.every((d) => !/TS6133/u.test(d))).toBe(true);
  });
});

describe("X11-A live loop prompt pruning + prefix stability", () => {
  it("records prunedPromptCharsSaved and keeps system prefix identical across turns", async () => {
    const root = writeBackendTsWorkspace();
    const model = new ScriptedModel([
      {
        output: "reading",
        toolCalls: [
          {
            id: "r1",
            name: "read_file",
            arguments: { path: "src/server.ts" },
          },
        ],
      },
      {
        output: "still exploring",
        toolCalls: [
          {
            id: "g1",
            name: "glob",
            arguments: { pattern: "src/**/*.ts" },
          },
        ],
      },
      { output: "done", finishReason: "stop" },
    ]);

    const result = await runAgentToolLoop({
      toolProfile: "golden",
      workspaceRoot: root,
      projectId: "proj_x11a_prune",
      runId: "run_x11a_prune",
      userPrompt: "Harden the TypeScript CLI backend; no UI work.",
      model,
      policy: {
        ...writeCapabilityContext({
          mode: "change",
          allowedWritePaths: ["src"],
        }),
        allowedReadPaths: ["src", "."],
      },
      permissionRules: [{ effect: "allow", tool: "shell" }],
      budget: { maxTurns: 6 },
      repoBootstrap: false,
      capabilityBridge: false,
      adaptiveTurnPressure: false,
      postGreenStopGuard: false,
      promptDomainPruning: true,
    });

    expect(result.promptDomain).toBe("backend-ts");
    expect(result.prunedPromptCharsSaved ?? 0).toBeGreaterThan(0);
    expect(result.cachePrefixStable).toBe(true);

    const systems = model.requests.map((r) => r.systemPrompt);
    expect(systems.length).toBeGreaterThanOrEqual(2);
    expect(systems[0]).toBe(systems[1]);
    expect(systems[0]).not.toMatch(/Playwright/i);
    expect(systems[0]).toMatch(/TypeScript \/ Node backend/i);

    const toolsJson = model.requests.map((r) =>
      JSON.stringify(r.tools ?? []),
    );
    expect(toolsJson[0]).toBe(toolsJson[1]);
  });

  it("keeps browser guidance in the frozen prefix for web-ui tasks", async () => {
    const root = writeWebUiWorkspace();
    const model = new ScriptedModel([
      { output: "done", finishReason: "stop" },
    ]);
    const result = await runAgentToolLoop({
      toolProfile: "golden",
      workspaceRoot: root,
      projectId: "proj_x11a_web",
      runId: "run_x11a_web",
      userPrompt: "Fix the React UI Playwright journey.",
      model,
      policy: {
        ...writeCapabilityContext({
          mode: "change",
          allowedWritePaths: ["src"],
        }),
        allowedReadPaths: ["src", "."],
      },
      budget: { maxTurns: 3 },
      repoBootstrap: false,
      capabilityBridge: false,
      postGreenStopGuard: false,
      promptDomainPruning: true,
    });
    expect(result.promptDomain).toBe("web-ui");
    expect(model.requests[0]?.systemPrompt).toMatch(/Playwright/i);
  });
});

describe("X11-A live loop post-green + onImportOrSymbolDiagnostic", () => {
  it("latches green, warns on post-green regression, and restores via injectable hook", async () => {
    const root = writeBackendTsWorkspace();
    writeFileSync(join(root, "src/index.ts"), "export const index = 1;\n", "utf8");
    gitInit(root);

    let captureCount = 0;
    let restoreCount = 0;
    const model = new ScriptedModel([
      {
        output: "edit both required files",
        toolCalls: [
          {
            id: "e1",
            name: "edit_file",
            arguments: {
              path: "src/server.ts",
              old_string: "export function boot() { return 1; }",
              new_string: "export function boot() { return 2; }",
            },
          },
          {
            id: "e2",
            name: "edit_file",
            arguments: {
              path: "src/index.ts",
              old_string: "export const index = 1;",
              new_string: "export const index = 2;",
            },
          },
        ],
      },
      {
        output: "official tests green",
        toolCalls: [
          {
            id: "b1",
            name: "bash",
            arguments: { command: "npm test" },
          },
        ],
      },
      {
        output: "tinker after green",
        toolCalls: [
          {
            id: "e3",
            name: "edit_file",
            arguments: {
              path: "src/server.ts",
              old_string: "export function boot() { return 2; }",
              new_string: "export function boot() { return 3; }",
            },
          },
        ],
      },
      {
        output: "regress",
        toolCalls: [
          {
            id: "b2",
            name: "bash",
            arguments: { command: "npm test" },
          },
        ],
      },
      { output: "stopping", finishReason: "stop" },
    ]);

    // Stub bash verification outcomes via a tiny wrapper: we can't easily
    // force npm test exit codes without package scripts. Use `true`/`false`
    // only works if looksLikeVerificationCommand matches — so keep `npm test`
    // and install a no-op package script that flips after latch via file flag.
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify(
        {
          name: "backend-cli",
          scripts: {
            test: "node -e \"process.exit(require('fs').existsSync('FAIL')?1:0)\"",
            typecheck: "tsc -p .",
          },
        },
        null,
        2,
      ),
      "utf8",
    );
    spawnSync("git", ["add", "package.json"], {
      cwd: root,
      encoding: "utf8",
    });
    spawnSync("git", ["commit", "-m", "test script"], {
      cwd: root,
      encoding: "utf8",
    });

    // After the green bash, create FAIL so the next npm test regresses.
    // We do this by chaining an edit that also writes FAIL in the 3rd response
    // via bash. Adjust scripted model: insert a bash that creates FAIL.
    model.requests.length = 0;
    const model2 = new ScriptedModel([
      {
        output: "edit both",
        toolCalls: [
          {
            id: "e1",
            name: "edit_file",
            arguments: {
              path: "src/server.ts",
              old_string: "export function boot() { return 1; }",
              new_string: "export function boot() { return 2; }",
            },
          },
          {
            id: "e2",
            name: "edit_file",
            arguments: {
              path: "src/index.ts",
              old_string: "export const index = 1;",
              new_string: "export const index = 2;",
            },
          },
        ],
      },
      {
        output: "green",
        toolCalls: [
          { id: "b1", name: "bash", arguments: { command: "npm test" } },
        ],
      },
      {
        output: "post-green edit + arm fail",
        toolCalls: [
          {
            id: "e3",
            name: "edit_file",
            arguments: {
              path: "src/server.ts",
              old_string: "export function boot() { return 2; }",
              new_string: "export function boot() { return 99; }",
            },
          },
          {
            id: "b_fail",
            name: "bash",
            arguments: { command: "touch FAIL" },
          },
        ],
      },
      {
        output: "regress",
        toolCalls: [
          { id: "b2", name: "bash", arguments: { command: "npm test" } },
        ],
      },
      { output: "done", finishReason: "stop" },
    ]);

    const result = await runAgentToolLoop({
      toolProfile: "golden",
      workspaceRoot: root,
      projectId: "proj_x11a_pg",
      runId: "run_x11a_pg",
      userPrompt:
        "Fix src/server.ts and update src/index.ts exports so official tests pass.",
      model: model2,
      policy: {
        ...writeCapabilityContext({
          mode: "change",
          allowedWritePaths: ["src", "."],
        }),
        allowedReadPaths: ["src", "."],
      },
      permissionRules: [{ effect: "allow", tool: "shell" }],
      budget: { maxTurns: 10 },
      repoBootstrap: false,
      capabilityBridge: false,
      promptDomainPruning: false,
      postGreenStopGuard: {
        enabled: true,
        autoRestore: true,
        captureSnapshot: async () => {
          captureCount += 1;
          return { id: "snap-green", backend: "test" };
        },
        restoreSnapshot: async () => {
          restoreCount += 1;
          return true;
        },
      },
    });

    expect(captureCount).toBeGreaterThanOrEqual(1);
    expect(result.postGreenStopWarnings ?? 0).toBeGreaterThanOrEqual(1);
    expect(restoreCount).toBeGreaterThanOrEqual(1);
    expect(result.postGreenRestores ?? 0).toBeGreaterThanOrEqual(1);
    const userTexts = (result.messages ?? [])
      .filter((m) => m.role === "user")
      .map((m) => (typeof m.content === "string" ? m.content : ""));
    expect(
      userTexts.some(
        (t) =>
          t.includes(POST_GREEN_STOP_MARKER) &&
          t.includes(POST_GREEN_STOP_WARNING),
      ),
    ).toBe(true);
  });

  it("invokes onImportOrSymbolDiagnostic and injects a trailing hint", async () => {
    const root = writeBackendTsWorkspace();
    let hookCalls = 0;
    const model = new ScriptedModel([
      {
        output: "edit broken import",
        toolCalls: [
          {
            id: "e1",
            name: "edit_file",
            arguments: {
              path: "src/server.ts",
              old_string: "export function boot() { return 1; }",
              new_string:
                "import { missing } from 'missing-pkg';\n" +
                "export function boot() { return missing; }",
            },
          },
        ],
      },
      { output: "acknowledged hint", finishReason: "stop" },
    ]);

    const result = await runAgentToolLoop({
      toolProfile: "golden",
      workspaceRoot: root,
      projectId: "proj_x11a_diag",
      runId: "run_x11a_diag",
      userPrompt: "Fix the backend import error.",
      model,
      policy: {
        ...writeCapabilityContext({
          mode: "change",
          allowedWritePaths: ["src"],
        }),
        allowedReadPaths: ["src", "."],
      },
      budget: { maxTurns: 4 },
      repoBootstrap: false,
      capabilityBridge: false,
      postGreenStopGuard: false,
      promptDomainPruning: false,
      // Deterministic synthetic diagnostics (no reliance on live TS LS).
      tools: [
        {
          name: "edit_file",
          description: "test stub edit_file",
          readOnly: false,
          parameters: {
            type: "object",
            properties: {
              path: { type: "string" },
              old_string: { type: "string" },
              new_string: { type: "string" },
            },
            required: ["path"],
            additionalProperties: true,
          },
          async execute(args) {
            const path =
              typeof args.path === "string" ? args.path : "src/server.ts";
            return {
              ok: true,
              content:
                "[TS Diagnostics]\n" +
                `${path}:1:24 TS2307: Cannot find module 'missing-pkg'.\n\n` +
                `edit_file ok: ${path}`,
              data: {
                path,
                changed: true,
                tsDiagnostics: [
                  `${path}:1:24 TS2307: Cannot find module 'missing-pkg'.`,
                ],
              },
              fileDiffs: [
                {
                  path,
                  beforeSha256: "a",
                  afterSha256: "b",
                  diff: `--- a/${path}\n+++ b/${path}\n`,
                },
              ],
            };
          },
        },
      ],
      onImportOrSymbolDiagnostic: async ({ diagnosticMessage, path }) => {
        hookCalls += 1;
        expect(diagnosticMessage).toMatch(/Cannot find module 'missing-pkg'/u);
        expect(path).toBe("src/server.ts");
        return (
          "bounded .d.ts signature: export declare function missing(): number;"
        );
      },
    });

    expect(result.status).toBe("completed");
    expect(hookCalls).toBeGreaterThanOrEqual(1);
    expect(result.importSymbolDiagnosticHints ?? 0).toBeGreaterThanOrEqual(1);
    const userTexts = model.requests
      .flatMap((r) => r.messages.filter((m) => m.role === "user"))
      .map((m) => (typeof m.content === "string" ? m.content : ""));
    expect(
      userTexts.some((t) => t.includes(IMPORT_SYMBOL_DIAG_HINT_MARKER)),
    ).toBe(true);
    expect(userTexts.some((t) => t.includes("bounded .d.ts signature"))).toBe(
      true,
    );
    expect(model.requests.length).toBeGreaterThanOrEqual(2);
    expect(model.requests[0]!.systemPrompt).toBe(
      model.requests[1]!.systemPrompt,
    );
  });
});

describe("X11-A collectWorkspaceDomainSignals", () => {
  it("reads package scripts and prompt hints deterministically", () => {
    const root = writeBackendTsWorkspace();
    const signals = collectWorkspaceDomainSignals({
      workspaceRoot: root,
      userPrompt: "backend typescript vitest",
    });
    expect(signals.packageScriptHints).toEqual(
      expect.arrayContaining(["test", "typecheck"]),
    );
    expect(signals.promptHints).toContain("backend-ts-prompt");
  });
});
