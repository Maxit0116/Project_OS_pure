import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import type { ExecutorTask } from "../../../contracts/executor-adapter.js";
import type { HarnessHost } from "../executor-adapter.js";
import { ExternalCliExecutorAdapter } from "./external-cli-executor.js";
import type { RuntimeAdapter, RuntimeRunResult } from "./types.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function taskFor(path: string): ExecutorTask {
  return {
    taskId: "task_1",
    runId: "run_1",
    rootRunId: "run_1",
    projectId: "project_1",
    executorBindingId: "runtime:claude-code",
    scope: { kind: "leaf-file", nodeId: "n1", filePath: path },
    mode: "change",
    role: "leaf",
    objective: "Add a marker comment",
    dependencyTaskIds: [],
    acceptanceCriteria: ["The file contains the marker"],
    interfaceContractIds: [],
    interfaceContracts: [],
    contextBundleHash: "sha256:context",
    allowedReadPaths: [path],
    allowedWritePaths: [path],
  };
}

describe("ExternalCliExecutorAdapter mediation", () => {
  it("restores disk and stages a proposal from before/after content", async () => {
    const root = mkdtempSync(join(tmpdir(), "pos-cli-exec-"));
    roots.push(root);
    const relative = "note.txt";
    const absolute = join(root, relative);
    writeFileSync(absolute, "before\n", "utf8");

    const runtime: RuntimeAdapter = {
      id: "claude-code",
      label: "Claude Code CLI",
      command: "claude",
      buildArgv: () => ["-p", "x"],
      probe: async () => ({ id: "claude-code", available: true, command: "claude" }),
      run: async () => {
        writeFileSync(absolute, "after\n", "utf8");
        const result: RuntimeRunResult = {
          ok: true,
          cancelled: false,
          timedOut: false,
          exitCode: 0,
          resultText: "done",
          events: [{ type: "done", result: "done" }],
        };
        return result;
      },
    };

    let staged: unknown;
    const host: HarnessHost = {
      async inspectNode() { throw new Error("unused"); },
      async listChildren() { return { nodeIds: [], totalCount: 0 }; },
      async readSource({ path }) {
        return {
          path,
          sha256: "sha256:before",
          content: readFileSync(join(root, path), "utf8") === "after\n"
            ? "after\n"
            : "before\n",
        };
      },
      async consultNode() { throw new Error("unused"); },
      async delegate() { return []; },
      async submitProposal(proposal) {
        staged = proposal;
        return { accepted: true };
      },
      async requestDecision() { return { decisionId: "d1" }; },
    };

    // First readSource happens before the CLI run — return the original snapshot.
    let reads = 0;
    host.readSource = async ({ path }) => {
      reads += 1;
      return {
        path,
        sha256: "sha256:before",
        content: "before\n",
      };
    };

    const adapter = new ExternalCliExecutorAdapter(runtime, {
      resolveWorkspaceRoot: () => root,
    });
    const handle = await adapter.start(taskFor(relative), host);
    const result = await handle.result;
    expect(result.outcome).toBe("completed");
    expect(reads).toBe(1);
    expect(readFileSync(absolute, "utf8")).toBe("before\n");
    expect(staged).toMatchObject({
      taskId: "task_1",
      diff: {
        files: [{ path: relative, changeType: "modify", before: "before\n", after: "after\n" }],
      },
    });
  });
});
