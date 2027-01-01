/**
 * Milestone X11-B — Capability bridge delegates X10-B impact-cone /
 * signature lookup / IncrementalSymbolCache without breaking existing
 * bridge contracts. Also covers WorktreeOrchestrator X10-C wiring
 * (cache env, scavenger teardown, semantic additive resolve helper).
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createCapabilityBridge,
  type CapabilityBridge,
} from "../x3-capability-bridge.js";
import {
  DagWorktreeOrchestrator,
  trySemanticAdditiveMergeResolve,
  type DagNodeExecutor,
  type DagNodeSpec,
} from "../dag-worktree-orchestrator.js";
import { createRuntimeResourceScavenger } from "../runtime-resource-scavenger.js";

const roots: string[] = [];
const bridges: CapabilityBridge[] = [];

afterEach(async () => {
  while (bridges.length > 0) {
    const bridge = bridges.pop();
    if (!bridge) continue;
    try {
      await bridge.dispose();
    } catch {
      // ignore
    }
  }
  for (const root of roots.splice(0)) {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

function tempRoot(prefix = "pos-x11b-"): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function write(root: string, rel: string, content: string): void {
  const abs = join(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, "utf8");
}

function track(bridge: CapabilityBridge): CapabilityBridge {
  bridges.push(bridge);
  return bridge;
}

function runGit(
  cwd: string,
  args: readonly string[],
): { ok: boolean; stdout: string; stderr: string } {
  const result = spawnSync("git", [...args], {
    cwd,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  });
  return {
    ok: result.status === 0,
    stdout: (result.stdout ?? "").trim(),
    stderr: (result.stderr ?? "").trim(),
  };
}

function initGitRepo(contents: Record<string, string>): string {
  const root = tempRoot("pos-x11b-git-");
  runGit(root, ["init"]);
  runGit(root, ["config", "user.email", "x11b@example.com"]);
  runGit(root, ["config", "user.name", "X11B Test"]);
  runGit(root, ["checkout", "-b", "main"]);
  for (const [rel, body] of Object.entries(contents)) {
    write(root, rel, body);
    runGit(root, ["add", rel]);
  }
  runGit(root, ["commit", "-m", "init"]);
  return root;
}

function seedImpactRepo(root: string): void {
  write(
    root,
    "src/core/math.ts",
    [
      "export function add(a: number, b: number): number {",
      "  return a + b;",
      "}",
      "",
    ].join("\n"),
  );
  write(
    root,
    "src/core/math.test.ts",
    [
      'import { add } from "./math.js";',
      "export function testAdd(): void {",
      "  if (add(1, 2) !== 3) throw new Error('fail');",
      "}",
      "",
    ].join("\n"),
  );
  write(
    root,
    "src/app.ts",
    [
      'import { add } from "./core/math.js";',
      "export function run(): number { return add(2, 2); }",
      "",
    ].join("\n"),
  );
  write(
    root,
    "src/app.spec.ts",
    [
      'import { run } from "./app.js";',
      "export function testRun(): void {",
      "  if (run() !== 4) throw new Error('fail');",
      "}",
      "",
    ].join("\n"),
  );
  write(
    root,
    "src/unrelated.util.test.ts",
    "export function testUnrelated(): void {}\n",
  );
}

describe("X11-B capability bridge X10-B delegates", () => {
  it("selectImpactConeTests uses IncrementalSymbolCache and selects cone tests", () => {
    const root = tempRoot();
    seedImpactRepo(root);
    runGit(root, ["init"]);
    runGit(root, ["add", "."]);
    runGit(root, ["config", "user.email", "x11b@example.com"]);
    runGit(root, ["config", "user.name", "X11B"]);
    runGit(root, ["commit", "-m", "seed"]);

    const bridge = track(
      createCapabilityBridge({
        workspaceRoot: root,
        incrementalSymbolCachePath: join(
          root,
          ".projectos",
          "cache",
          "symbol-graph.v1.json",
        ),
      }),
    );

    const result = bridge.selectImpactConeTests(["src/core/math.ts"], {
      maxDepth: 3,
    });

    expect(result.usedIncrementalCache).toBe(true);
    expect(result.incrementalSync).not.toBeNull();
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    const paths = result.tests.map((t) => t.path);
    expect(paths).toContain("src/core/math.test.ts");
    expect(paths).toContain("src/app.spec.ts");
    expect(paths).not.toContain("src/unrelated.util.test.ts");

    const telemetry = bridge.getBridgeTelemetry();
    expect(telemetry.invocations.selectImpactConeTests).toBe(1);
    expect(telemetry.initialized.incrementalSymbolCache).toBe(true);
    expect(telemetry.latency.lastSelectImpactConeTestsMs).not.toBeNull();
  });

  it("lookupDependencySignature returns bounded snippets and records telemetry", () => {
    const root = tempRoot();
    mkdirSync(join(root, "node_modules", "demo-lib"), { recursive: true });
    writeFileSync(
      join(root, "node_modules", "demo-lib", "package.json"),
      JSON.stringify({
        name: "demo-lib",
        types: "index.d.ts",
      }),
      "utf8",
    );
    writeFileSync(
      join(root, "node_modules", "demo-lib", "index.d.ts"),
      [
        "export interface Options { verbose?: boolean; }",
        "export function compute(input: string, opts?: Options): number;",
        "",
      ].join("\n"),
      "utf8",
    );

    const bridge = track(createCapabilityBridge({ workspaceRoot: root }));
    const result = bridge.lookupDependencySignature({
      query: "demo-lib",
      diagnosticMessage: "Cannot find module 'demo-lib'",
      maxChars: 800,
      maxTokens: 160,
    });

    expect(result.query).toBe("demo-lib");
    expect(result.snippets.length).toBeGreaterThan(0);
    expect(result.usedChars).toBeLessThanOrEqual(800);
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);

    const telemetry = bridge.getBridgeTelemetry();
    expect(telemetry.invocations.lookupDependencySignature).toBe(1);
    expect(telemetry.latency.lastLookupDependencySignatureMs).not.toBeNull();
  });

  it("honors injectable hooks without breaking existing bridge methods", async () => {
    const root = tempRoot();
    write(root, "src/x.ts", "export const x = 1;\n");
    const selectHook = vi.fn(() => ({
      tests: [
        {
          path: "src/x.test.ts",
          distance: 0,
          symbolOverlap: 0,
          reasons: ["hook"],
        },
      ],
      fallback: false,
      scannedFiles: ["src/x.ts"],
      maxDepth: 1,
    }));
    const lookupHook = vi.fn(() => ({
      query: "hook-pkg",
      snippets: [
        {
          sourceKind: "diagnostic-parse" as const,
          text: "export function hook(): void;",
          approxTokens: 4,
        },
      ],
      truncated: false,
      usedChars: 28,
      usedTokens: 4,
      notes: ["hook"],
    }));

    const bridge = track(
      createCapabilityBridge({
        workspaceRoot: root,
        hooks: {
          selectImpactConeTests: selectHook,
          lookupDependencySignature: lookupHook,
          createIncrementalSymbolCache: (workspaceRoot, graph) => {
            return {
              getSymbolGraph: () => graph,
              getCachePath: () => join(workspaceRoot, "cache.json"),
              getLastHeadSha: () => null,
              sync: () => ({
                cacheHit: false,
                headSha: null,
                previousHeadSha: null,
                changedFiles: [],
                addedFiles: [],
                deletedFiles: [],
                dirtyFiles: [],
                indexStats: {
                  scanned: 0,
                  indexed: 0,
                  skippedUnchanged: 0,
                  pruned: 0,
                  errors: 0,
                },
                usedGitDiffTree: false,
                usedMtimeFallback: false,
                persistedPath: join(workspaceRoot, "cache.json"),
              }),
            } as never;
          },
        },
      }),
    );

    const cone = bridge.selectImpactConeTests(["src/x.ts"]);
    expect(cone.tests[0]?.path).toBe("src/x.test.ts");
    expect(selectHook).toHaveBeenCalledOnce();

    const sig = bridge.lookupDependencySignature({ query: "hook-pkg" });
    expect(sig.snippets[0]?.text).toContain("hook");
    expect(lookupHook).toHaveBeenCalledOnce();

    // Existing contract still works after X11-B methods.
    const card = bridge.getCompactPreferenceCard();
    expect(typeof card).toBe("string");
    await bridge.dispose();
    expect(() => bridge.selectImpactConeTests(["src/x.ts"])).toThrow(
      /disposed/i,
    );
  });
});

describe("X11-B WorktreeOrchestrator X10-C wiring", () => {
  it("passes buildWorktreeCacheEnv to executors and scavenges on teardown", async () => {
    const repo = initGitRepo({
      "README.md": "# fixture\n",
      "src/a.ts": "export const a = 1;\n",
    });
    const cacheHost = tempRoot("pos-x11b-cache-");
    let seenCacheEnv: Record<string, string> | undefined;
    const executor: DagNodeExecutor = {
      async execute(ctx) {
        seenCacheEnv = ctx.cacheEnv;
        // Orchestrator commits the dirty worktree — do not commit here.
        write(ctx.worktreePath, "src/a.ts", "export const a = 2;\n");
        return { notes: "ok" };
      },
    };

    const nodes: DagNodeSpec[] = [
      {
        id: "n1",
        title: "bump",
        prompt: "bump a",
        dependsOn: [],
        ownedPaths: ["src/a.ts"],
        verifyCommand: "node -e \"process.exit(0)\"",
      },
    ];

    const scavenger = createRuntimeResourceScavenger({ defaultGraceMs: 20 });
    const registerSpy = vi.spyOn(scavenger, "registerTempDir");
    const scavengeSpy = vi.spyOn(scavenger, "scavenge");

    const result = await new DagWorktreeOrchestrator().run({
      repoRoot: repo,
      nodes,
      executor,
      worktreeCacheHostRoot: cacheHost,
      createScavenger: () => scavenger,
      enableSemanticAdditiveMerge: false,
    });

    expect(result.error).toBeNull();
    expect(result.success).toBe(true);
    expect(seenCacheEnv).toBeDefined();
    expect(seenCacheEnv?.GOCACHE || seenCacheEnv?.npm_config_cache).toBeTruthy();
    expect(result.cacheNotes?.some((n) => n.includes("mode="))).toBe(true);
    expect(registerSpy).toHaveBeenCalled();
    expect(scavengeSpy).toHaveBeenCalled();
    expect(result.scavengerReport).not.toBeNull();
  });

  it("trySemanticAdditiveMergeResolve unions barrel index conflicts", () => {
    const repo = initGitRepo({
      "src/index.ts": "export { a } from './a.js';\n",
      "src/a.ts": "export const a = 1;\n",
      "src/b.ts": "export const b = 1;\n",
    });

    // Create a branch that adds export b, then conflict with another export.
    runGit(repo, ["checkout", "-b", "feature-b"]);
    write(repo, "src/index.ts", "export { a } from './a.js';\nexport { b } from './b.js';\n");
    runGit(repo, ["add", "src/index.ts"]);
    runGit(repo, ["commit", "-m", "export b"]);

    runGit(repo, ["checkout", "main"]);
    write(repo, "src/c.ts", "export const c = 1;\n");
    write(
      repo,
      "src/index.ts",
      "export { a } from './a.js';\nexport { c } from './c.js';\n",
    );
    runGit(repo, ["add", "."]);
    runGit(repo, ["commit", "-m", "export c"]);

    const merge = runGit(repo, ["merge", "--no-ff", "feature-b"]);
    expect(merge.ok).toBe(false);
    const conflicted = runGit(repo, [
      "diff",
      "--name-only",
      "--diff-filter=U",
    ])
      .stdout.split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    expect(conflicted).toContain("src/index.ts");

    const resolved = trySemanticAdditiveMergeResolve(
      repo,
      conflicted,
      "feature-b",
    );
    expect(resolved.ok).toBe(true);
    expect(resolved.resolvedFiles).toContain("src/index.ts");
    const body = spawnSync("cat", [join(repo, "src/index.ts")], {
      encoding: "utf8",
    }).stdout;
    expect(body).toContain("export { b }");
    expect(body).toContain("export { c }");
    expect(existsSync(join(repo, ".git", "MERGE_HEAD"))).toBe(true);
  });
});
