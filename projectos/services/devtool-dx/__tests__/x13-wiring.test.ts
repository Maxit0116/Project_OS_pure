/**
 * Milestone X13-D — prove multi-rules, Doctor, SpendLedger, and GitEtiquette
 * are reachable from backend entry points. Offline only.
 */

import { createServer, type Server } from "node:http";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { buildRepoBootstrapInjection } from "../../agent-tool-loop/x2-adoption.js";
import { assembleRunContext } from "../../context-assembly.js";
import { runDevtoolDxCli } from "../../../scripts/devtool-dx.js";
import {
  GitEtiquette,
  GIT_ETIQUETTE_LIVE_COMMIT_BOUNDARY,
  guardStagedPaths,
  type GitRunner,
} from "../git-etiquette.js";
import {
  DEVTOOL_DOCTOR_PATH,
  DEVTOOL_GIT_ETIQUETTE_PATH,
  DEVTOOL_GIT_GUARD_PATH,
  DEVTOOL_SPEND_PATH,
  registerDevtoolDxRoutes,
  type DevtoolDxRouteDeps,
} from "../local-api-routes.js";
import { budgetGateAbortsRun, recordLiveModelUsage } from "../spend-accounting.js";
import { SpendLedger } from "../spend-ledger.js";
import {
  LocalApiHttpRouter,
  createLocalApiHttpServer,
} from "../../project-os-local-api/router.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function tempDir(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function listen(
  deps: DevtoolDxRouteDeps = {},
): Promise<{ url: string; server: Server }> {
  const router = new LocalApiHttpRouter();
  registerDevtoolDxRoutes(router, deps);
  const server = createServer((req, res) => {
    void router.handle(req, res);
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        reject(new Error("no port"));
        return;
      }
      resolve({ url: `http://127.0.0.1:${address.port}`, server });
    });
  });
}

describe("X13-D multi-rules on Turn-1 bootstrap", () => {
  it("dedupes lean AGENTS/CLAUDE, caps the addendum, and stays byte-stable", () => {
    const root = tempDir("pos-x13-boot-");
    const home = tempDir("pos-x13-home-");
    mkdirSync(join(root, ".cursor", "rules"), { recursive: true });
    mkdirSync(join(root, ".github", "workflows"), { recursive: true });
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify({ name: "demo", scripts: { test: "vitest run" } }),
      "utf8",
    );
    writeFileSync(
      join(root, "AGENTS.md"),
      "# Agents\n\nUNIQUE_AGENTS_BODY_ONCE\n",
      "utf8",
    );
    writeFileSync(join(root, "CLAUDE.md"), "# Claude\n\nUse vitest.\n", "utf8");
    writeFileSync(
      join(root, "PROJECTOS.md"),
      "## Core\n\nUNIQUE_PROJECTOS_BODY\n",
      "utf8",
    );
    writeFileSync(
      join(root, ".cursorrules"),
      `HEAD_SENTINEL_SHOULD_BE_CUT\n${"x".repeat(8_000)}\n`,
      "utf8",
    );
    writeFileSync(
      join(root, ".cursor", "rules", "huge.mdc"),
      `${"noise".repeat(2_000)}\n`,
      "utf8",
    );
    writeFileSync(
      join(root, ".github", "workflows", "ci.yml"),
      "name: ci\njobs:\n  t:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm test\n",
      "utf8",
    );
    writeFileSync(join(root, "src", "AGENTS.md"), "# Near\n\nNEAR_ONLY_RULE\n", "utf8");

    const options = { homeDir: home, selectedFilePath: "src/main.ts" };
    const leanOnly = buildRepoBootstrapInjection(root, 180, {
      ...options,
      multiRulesMaxTokens: 0,
    });
    const first = buildRepoBootstrapInjection(root, 180, options);
    const second = buildRepoBootstrapInjection(root, 180, options);

    expect(leanOnly.estimatedTokens).toBeLessThanOrEqual(180);
    expect(leanOnly.block).toContain("UNIQUE_AGENTS_BODY_ONCE");
    expect(leanOnly.block).not.toContain("## Multi-rules compatibility");
    expect(first.block).toBe(second.block);
    expect(first.block.startsWith(leanOnly.block.trimEnd())).toBe(true);
    expect(first.block.split("UNIQUE_AGENTS_BODY_ONCE").length - 1).toBe(1);
    expect(first.block).toContain("UNIQUE_PROJECTOS_BODY");
    expect(first.block).toContain("NEAR_ONLY_RULE");
    expect(first.block).not.toContain("HEAD_SENTINEL_SHOULD_BE_CUT");
    expect(first.block).not.toContain("huge.mdc");
    expect(first.block).not.toMatch(/\.github\/workflows/);
    expect(first.result.cursorRules).toEqual([]);
    const multiAt = first.block.indexOf("## Multi-rules compatibility");
    expect(multiAt).toBeGreaterThan(0);
    const multi = first.block.slice(multiAt);
    expect(Math.ceil(multi.length / 4)).toBeLessThanOrEqual(96);
  });
});

describe("X13-D multi-rules in instruction assembly", () => {
  it("loads a capped block and dedupes walked AGENTS.md, byte-stable", () => {
    const root = tempDir("pos-x13-asm-");
    const home = tempDir("pos-x13-asm-home-");
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(join(root, "AGENTS.md"), "## Style\n\nWALKED_AGENTS_BODY\n", "utf8");
    writeFileSync(
      join(root, "PROJECTOS.md"),
      "## Core\n\nASSEMBLY_PROJECTOS\n",
      "utf8",
    );
    writeFileSync(join(root, "src", "CLAUDE.md"), "## Near\n\nASSEMBLY_NEAR\n", "utf8");
    const walkMarkdown = [
      "## Walked instructions",
      "",
      "### AGENTS.md",
      "",
      "## Style",
      "",
      "WALKED_AGENTS_BODY",
    ].join("\n");
    const harness = {
      baseSystemPrompt: "You are the change agent.",
      mode: "change" as const,
      walkMarkdown,
    };
    const input = {
      harness,
      workspaceRoot: root,
      selectedFilePath: "src/app.ts",
      multiRulesHomeDir: home,
    };
    const first = assembleRunContext(input);
    const second = assembleRunContext(input);
    expect(first.instructions).toBe(second.instructions);
    expect(first.assembly.contentHash).toBe(second.assembly.contentHash);
    expect(first.instructions).toContain("ASSEMBLY_PROJECTOS");
    expect(first.instructions).toContain("ASSEMBLY_NEAR");
    expect(first.instructions.split("WALKED_AGENTS_BODY").length - 1).toBe(1);
    expect(first.instructions.indexOf("## Multi-rules compatibility")).toBeGreaterThan(
      first.instructions.indexOf("## Walked instructions"),
    );

    const supplied = assembleRunContext({
      ...input,
      harness: { ...harness, multiRulesMarkdown: "CALLER_MULTI_SENTINEL" },
    });
    expect(supplied.instructions).toContain("CALLER_MULTI_SENTINEL");
    expect(supplied.instructions).not.toContain("ASSEMBLY_PROJECTOS");
  });
});

describe("X13-D Doctor, spend, and git guard entry points", () => {
  it("serves doctor JSON from the CLI and the local API", async () => {
    const root = tempDir("pos-x13-doctor-");
    const injected = runDevtoolDxCli(["doctor", "--workspace", root], {
      now: () => 50,
      runDoctor: () => ({
        overall: "green",
        checks: [
          {
            id: "node",
            title: "Node.js version",
            status: "green",
            detail: "Node test",
          },
        ],
        elapsedMs: 4,
      }),
    });
    expect(injected.exitCode).toBe(0);
    expect(JSON.parse(injected.stdout).overall).toBe("green");

    const real = runDevtoolDxCli(["doctor", "--workspace", root], {
      now: () => 80,
      env: { PATH: process.env.PATH ?? "" },
    });
    expect(real.exitCode).toBe(0);
    const report = JSON.parse(real.stdout) as { overall: string; checks: { id: string }[]; elapsedMs: number };
    expect(report.checks.some((check) => check.id === "node")).toBe(true);
    expect(report.elapsedMs).toBe(0);
    expect(report.overall === "green" || report.overall === "yellow" || report.overall === "red").toBe(true);

    const missing = runDevtoolDxCli(["doctor"]);
    expect(missing.exitCode).toBe(2);

    const server = await listen({
      now: () => 10,
      runDoctor: (options) => ({
        overall: "yellow",
        checks: [
          {
            id: "workspace",
            title: "Workspace",
            status: "yellow",
            detail: options.workspaceRoot,
          },
        ],
        elapsedMs: 1,
      }),
    });
    try {
      const bad = await fetch(`${server.url}${DEVTOOL_DOCTOR_PATH}`);
      expect(bad.status).toBe(400);
      const ok = await fetch(
        `${server.url}${DEVTOOL_DOCTOR_PATH}?workspaceRoot=${encodeURIComponent(root)}`,
      );
      expect(ok.status).toBe(200);
      expect(ok.headers.get("content-type")).toContain("application/json");
      const body = (await ok.json()) as { overall: string; checks: { detail: string }[] };
      expect(body.overall).toBe("yellow");
      expect(body.checks[0]?.detail).toBe(root);
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });

  it("records spend without aborting eval runs and exposes a read API", async () => {
    const now = () => Date.UTC(2026, 5, 1);
    const ledger = new SpendLedger({ hardLimitUsd: 0.01, now });
    const usage = {
      sessionId: "eval-session",
      modelId: "gpt-4o",
      inputTokens: 2_000_000,
      outputTokens: 0,
    };
    const evalGate = recordLiveModelUsage(usage, {
      ledger,
      env: {
        PROJECTOS_EVAL: "1",
        PROJECTOS_SPEND_ABORT_ON_HARD_PAUSE: "1",
      },
    });
    expect(evalGate.budget.status).toBe("hard_pause");
    expect(evalGate.abort).toBe(false);
    expect(
      budgetGateAbortsRun(evalGate.budget, {
        PROJECTOS_EVAL_TOOL_LOOP_MODEL: "live",
        PROJECTOS_SPEND_ABORT_ON_HARD_PAUSE: "1",
      }),
    ).toBe(false);

    const fresh = new SpendLedger({ hardLimitUsd: 0.01, now });
    expect(
      recordLiveModelUsage(usage, { ledger: fresh, env: {} }).abort,
    ).toBe(false);
    expect(
      recordLiveModelUsage(
        { ...usage, sessionId: "opt-in" },
        {
          ledger: fresh,
          env: { PROJECTOS_SPEND_ABORT_ON_HARD_PAUSE: "1" },
        },
      ).abort,
    ).toBe(true);

    const apiLedger = new SpendLedger({ hardLimitUsd: 1, now });
    const server = await listen({ ledger: apiLedger, now, env: { PROJECTOS_EVAL: "1" } });
    try {
      const posted = await fetch(`${server.url}${DEVTOOL_SPEND_PATH}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sessionId: "api-session",
          modelId: "gpt-4o-mini",
          inputTokens: 1000,
          outputTokens: 20,
          cachedInputTokens: 400,
        }),
      });
      expect(posted.status).toBe(200);
      const postedBody = (await posted.json()) as { abort: boolean; entry: { sessionId: string } };
      expect(postedBody.abort).toBe(false);
      expect(postedBody.entry.sessionId).toBe("api-session");
      const read = await fetch(
        `${server.url}${DEVTOOL_SPEND_PATH}?sessionId=api-session`,
      );
      expect(read.status).toBe(200);
      const readBody = (await read.json()) as {
        abort: boolean;
        entries: { sessionId: string }[];
        session: { entries: number };
      };
      expect(readBody.abort).toBe(false);
      expect(readBody.entries).toHaveLength(1);
      expect(readBody.session.entries).toBe(1);
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.server.close((err) => (err ? reject(err) : resolve()));
      });
    }

    const cliLedger = new SpendLedger({ now });
    const recorded = runDevtoolDxCli(
      [
        "spend",
        "record",
        "--session",
        "cli-session",
        "--model",
        "gpt-4o-mini",
        "--input",
        "10",
        "--output",
        "4",
      ],
      { ledger: cliLedger, now, env: {} },
    );
    expect(recorded.exitCode).toBe(0);
    expect(JSON.parse(recorded.stdout).abort).toBe(false);
    const listed = runDevtoolDxCli(["spend", "--session", "cli-session"], {
      ledger: cliLedger,
      now,
      env: {},
    });
    expect(listed.exitCode).toBe(0);
    expect(JSON.parse(listed.stdout).entries).toHaveLength(1);
  });

  it("guards staged paths without committing and documents the live commit boundary", async () => {
    const calls: string[][] = [];
    const gitRunner: GitRunner = (args) => {
      calls.push([...args]);
      if (args[0] === "diff") {
        return { status: 0, stdout: "staged.ts\0", stderr: "" };
      }
      return { status: 0, stdout: "", stderr: "" };
    };
    const etiquette = new GitEtiquette({ gitRunner, now: () => 1 });
    const guard = guardStagedPaths(etiquette, "/repo", ["staged.ts", "other.ts"], "block");
    expect(guard.blocked).toBe(true);
    expect(guard.conflictingPaths).toEqual(["staged.ts"]);
    expect(calls.some((args) => args.includes("commit"))).toBe(false);
    expect(GIT_ETIQUETTE_LIVE_COMMIT_BOUNDARY.appliedToLiveCommitPath).toBe(false);

    const server = await listen({ gitRunner, now: () => 2 });
    try {
      const boundary = await fetch(`${server.url}${DEVTOOL_GIT_ETIQUETTE_PATH}`);
      expect(boundary.status).toBe(200);
      const boundaryBody = (await boundary.json()) as { appliedToLiveCommitPath: boolean };
      expect(boundaryBody.appliedToLiveCommitPath).toBe(false);
      const posted = await fetch(`${server.url}${DEVTOOL_GIT_GUARD_PATH}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          cwd: "/repo",
          intendedPaths: ["staged.ts"],
          mode: "warn",
        }),
      });
      expect(posted.status).toBe(200);
      const body = (await posted.json()) as {
        guard: { blocked: boolean; conflictingPaths: string[] };
        liveCommit: { appliedToLiveCommitPath: boolean };
      };
      expect(body.guard.blocked).toBe(false);
      expect(body.guard.conflictingPaths).toEqual(["staged.ts"]);
      expect(body.liveCommit.appliedToLiveCommitPath).toBe(false);
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.server.close((err) => (err ? reject(err) : resolve()));
      });
    }
    expect(calls.some((args) => args.includes("commit"))).toBe(false);

    const cliCalls: string[][] = [];
    const cli = runDevtoolDxCli(
      ["git-guard", "--cwd", "/repo", "--paths", "staged.ts,other.ts", "--mode", "block"],
      {
        now: () => 3,
        gitRunner: (args) => {
          cliCalls.push([...args]);
          if (args[0] === "diff") return { status: 0, stdout: "staged.ts\0", stderr: "" };
          return { status: 0, stdout: "", stderr: "" };
        },
      },
    );
    expect(cli.exitCode).toBe(0);
    const cliBody = JSON.parse(cli.stdout) as {
      guard: { blocked: boolean };
      liveCommit: { appliedToLiveCommitPath: boolean };
    };
    expect(cliBody.guard.blocked).toBe(true);
    expect(cliBody.liveCommit.appliedToLiveCommitPath).toBe(false);
    expect(cliCalls.some((args) => args.includes("commit"))).toBe(false);
  });

  it("registers the JSON routes on the local API server", async () => {
    const handle = await createLocalApiHttpServer({
      registerHarnessRoutes: false,
      registerNextGenRoutes: false,
      devtoolDx: { ledger: new SpendLedger({ now: () => 1 }) },
    });
    try {
      expect(handle.router.has("GET", DEVTOOL_DOCTOR_PATH)).toBe(true);
      expect(handle.router.has("GET", DEVTOOL_SPEND_PATH)).toBe(true);
      expect(handle.router.has("POST", DEVTOOL_SPEND_PATH)).toBe(true);
      expect(handle.router.has("GET", DEVTOOL_GIT_ETIQUETTE_PATH)).toBe(true);
      expect(handle.router.has("POST", DEVTOOL_GIT_GUARD_PATH)).toBe(true);
    } finally {
      await handle.stop();
    }
  });
});
