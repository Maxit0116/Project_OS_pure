/**
 * V28 Track C — HarnessEngineDispatcher integration tests.
 *
 * Covers:
 * 1. native-loop dispatch (injected AgentToolLoop runner)
 * 2. dag-worktree dispatch (real git temp repo + deterministic worker)
 * 3. claude-code / codex-cli / acp via injected fake CodingRuntimeSession
 * 4. auto / fallbackToNativeLoop when CLI binary is missing
 * 5. AbortSignal propagation to the active backend
 *
 * 100% offline / deterministic — no API keys, no network, no real CLI binaries.
 */
import {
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
  HarnessEngineDispatcher,
  createHarnessEngineDispatcher,
  normalizeDagRuntimeEvent,
  normalizeRuntimeStreamEvent,
  type EngineCapabilityProber,
  type EngineDispatchResult,
  type UnifiedEngineEvent,
} from "../engine-dispatcher.js";
import type { DagNodeSpec } from "../dag-worktree-orchestrator.js";
import type { DagRuntimeWorker } from "../dag-worktree-runtime.js";
import type {
  CodingRuntimeRunInput,
  CodingRuntimeSession,
  RuntimeProbeResult,
  RuntimeRunResult,
  RuntimeStreamEvent,
} from "../runtime-adapters/types.js";

const tempRoots: string[] = [];

function trackTemp(root: string): string {
  tempRoots.push(root);
  return root;
}

afterEach(() => {
  while (tempRoots.length > 0) {
    const root = tempRoots.pop()!;
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

function runGit(
  cwd: string,
  args: readonly string[],
): { ok: boolean; stdout: string; stderr: string } {
  const result = spawnSync("git", [...args], {
    cwd,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: "0",
      GIT_EDITOR: "true",
    },
  });
  return {
    ok: result.status === 0,
    stdout: (result.stdout ?? "").trim(),
    stderr: (result.stderr ?? "").trim(),
  };
}

function initGitRepo(
  contents: Record<string, string> = {
    "README.md": "# fixture\n",
    "src/a.ts": "export const a = 1;\n",
  },
): string {
  const root = trackTemp(mkdtempSync(join(tmpdir(), "pos-eng-disp-")));
  runGit(root, ["init"]);
  runGit(root, ["config", "user.email", "dispatcher@example.com"]);
  runGit(root, ["config", "user.name", "Dispatcher Test"]);
  runGit(root, ["checkout", "-b", "main"]);
  for (const [rel, body] of Object.entries(contents)) {
    const abs = join(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, body, "utf8");
    runGit(root, ["add", rel]);
  }
  runGit(root, ["commit", "-m", "init"]);
  return root;
}

function eventTypes(events: readonly UnifiedEngineEvent[]): string[] {
  return events.map((e) => e.type);
}

function fakeSession(opts: {
  engineId: "claude-code" | "codex" | "acp" | "builtin-tool-loop";
  label: string;
  command: string;
  runImpl?: (
    input: CodingRuntimeRunInput,
  ) => Promise<RuntimeRunResult> | RuntimeRunResult;
}): CodingRuntimeSession {
  return {
    engineId: opts.engineId,
    label: opts.label,
    command: opts.command,
    async probe(): Promise<RuntimeProbeResult> {
      return {
        id: opts.engineId,
        available: true,
        command: opts.command,
      };
    },
    async run(input: CodingRuntimeRunInput): Promise<RuntimeRunResult> {
      if (opts.runImpl) return opts.runImpl(input);
      const events: RuntimeStreamEvent[] = [];
      const emit = (event: RuntimeStreamEvent): void => {
        events.push(event);
        input.onEvent?.(event);
      };
      if (input.signal?.aborted) {
        emit({ type: "error", message: "cancelled", fatal: true });
        emit({ type: "done", exitCode: null });
        return {
          ok: false,
          cancelled: true,
          timedOut: false,
          exitCode: null,
          events,
          errorMessage: "cancelled",
        };
      }
      emit({ type: "session_id", sessionId: "sess_fake_1" });
      emit({
        type: "tool_start",
        toolCallId: "t1",
        name: "Read",
        input: { path: "README.md" },
      });
      emit({
        type: "tool_result",
        toolCallId: "t1",
        name: "Read",
        output: "# fixture",
      });
      emit({ type: "text_delta", text: `ok:${input.prompt}` });
      if (input.onPermissionRequest) {
        emit({
          type: "approval_request",
          requestId: "perm_1",
          toolName: "Bash",
          input: { command: "echo hi" },
        });
        await input.onPermissionRequest({
          requestId: "perm_1",
          toolName: "Bash",
          input: { command: "echo hi" },
        });
      }
      emit({
        type: "done",
        result: `ok:${input.prompt}`,
        sessionId: "sess_fake_1",
        exitCode: 0,
      });
      return {
        ok: true,
        cancelled: false,
        timedOut: false,
        exitCode: 0,
        resultText: `ok:${input.prompt}`,
        sessionId: "sess_fake_1",
        events,
      };
    },
    async resumeSession(sessionId, followUpPrompt, input) {
      if (!input) throw new Error("resume requires worktree");
      return this.run({
        ...input,
        prompt: followUpPrompt,
        sessionId,
      });
    },
  };
}

function missingCliProber(
  missing: ReadonlySet<string>,
): EngineCapabilityProber {
  return (engine) => {
    if (engine === "native-loop" || engine === "dag-worktree") {
      return { engine, available: true, command: engine };
    }
    const available = !missing.has(engine);
    return {
      engine,
      available,
      command: engine,
      ...(available ? {} : { detail: `'${engine}' was not found on PATH` }),
    };
  };
}

describe("normalizeRuntimeStreamEvent / normalizeDagRuntimeEvent", () => {
  it("maps tool + permission + progress runtime events", () => {
    expect(
      normalizeRuntimeStreamEvent({
        type: "tool_start",
        toolCallId: "1",
        name: "Edit",
      })?.type,
    ).toBe("tool_event");
    expect(
      normalizeRuntimeStreamEvent({
        type: "approval_request",
        requestId: "r",
        toolName: "Bash",
      })?.type,
    ).toBe("permission_request");
    expect(
      normalizeRuntimeStreamEvent({ type: "text_delta", text: "hi" })?.type,
    ).toBe("progress");
  });

  it("maps DAG lifecycle events to progress", () => {
    const ev = normalizeDagRuntimeEvent({
      type: "node_started",
      timestamp: 1,
      nodeId: "A",
      worktreePath: "/tmp/wt",
    });
    expect(ev.type).toBe("progress");
    if (ev.type === "progress") {
      expect(ev.phase).toBe("node_started");
      expect(ev.nodeId).toBe("A");
    }
  });
});

describe("HarnessEngineDispatcher — native-loop", () => {
  it("dispatches to injected AgentToolLoop runner and streams unified events", async () => {
    const events: UnifiedEngineEvent[] = [];
    const runner = vi.fn(async (input: { prompt: string; cwd: string }) => ({
      ok: true as const,
      resultText: `native:${input.prompt}`,
      sessionId: "sess_native_1",
    }));

    const dispatcher = createHarnessEngineDispatcher({
      nativeLoop: runner,
      prober: missingCliProber(new Set(["claude-code", "codex-cli", "acp"])),
    });

    const workspace = trackTemp(mkdtempSync(join(tmpdir(), "pos-native-")));
    const result = await dispatcher.dispatch({
      engine: "native-loop",
      workspaceRoot: workspace,
      prompt: "hello native",
      onEvent: (e) => events.push(e),
    });

    expect(result.ok).toBe(true);
    expect(result.engine).toBe("native-loop");
    expect(result.fellBack).toBe(false);
    expect(result.resultText).toBe("native:hello native");
    expect(result.sessionId).toBe("sess_native_1");
    expect(eventTypes(events)).toContain("engine_selected");
    expect(eventTypes(events)).toContain("completed");
    expect(events.find((e) => e.type === "engine_selected")).toMatchObject({
      engine: "native-loop",
      requestedEngine: "native-loop",
    });
    expect(runner).toHaveBeenCalledOnce();
  });
});

describe("HarnessEngineDispatcher — dag-worktree (real git)", () => {
  it("runs a two-node DAG in real worktrees and normalizes progress events", async () => {
    const repo = initGitRepo();
    const events: UnifiedEngineEvent[] = [];
    const seenSignals: AbortSignal[] = [];

    const worker: DagRuntimeWorker = async (node, worktreePath, signal) => {
      if (signal) seenSignals.push(signal);
      const rel = node.id === "A" ? "src/a.ts" : "src/b.ts";
      writeFileSync(
        join(worktreePath, rel),
        `export const ${node.id.toLowerCase()} = 2;\n`,
        "utf8",
      );
      return { notes: `${node.id} done` };
    };

    const nodes: DagNodeSpec[] = [
      {
        id: "A",
        title: "Edit A",
        prompt: "edit a",
        dependsOn: [],
        ownedPaths: ["src/a.ts"],
      },
      {
        id: "B",
        title: "Edit B",
        prompt: "edit b",
        dependsOn: ["A"],
        ownedPaths: ["src/b.ts"],
      },
    ];

    const dispatcher = new HarnessEngineDispatcher({ dagWorker: worker });
    const result = await dispatcher.dispatch({
      engine: "dag-worktree",
      workspaceRoot: repo,
      dagNodes: nodes,
      onEvent: (e) => events.push(e),
    });

    expect(result.ok).toBe(true);
    expect(result.engine).toBe("dag-worktree");
    expect(result.dagResult?.success).toBe(true);
    expect(result.dagResult?.rolledBack).toBe(false);
    expect(eventTypes(events)[0]).toBe("engine_selected");
    expect(eventTypes(events)).toContain("progress");
    expect(eventTypes(events)).toContain("completed");
    expect(
      events.some(
        (e) => e.type === "progress" && e.phase === "dag_started",
      ),
    ).toBe(true);
    expect(
      events.some(
        (e) => e.type === "progress" && e.phase === "node_started" && e.nodeId === "A",
      ),
    ).toBe(true);
    expect(seenSignals.length).toBeGreaterThan(0);

    // Files landed on integration branch
    const aBody = spawnSync("git", ["show", "HEAD:src/a.ts"], {
      cwd: repo,
      encoding: "utf8",
    }).stdout;
    expect(aBody).toContain("a = 2");
  });
});

describe("HarnessEngineDispatcher — injected CLI / ACP adapters", () => {
  it.each([
    ["claude-code", "claude-code", "claude"] as const,
    ["codex-cli", "codex", "codex"] as const,
    ["acp", "acp", "acp-agent"] as const,
  ])(
    "dispatches to injected %s adapter and normalizes tool events",
    async (engine, runtimeId, command) => {
      const events: UnifiedEngineEvent[] = [];
      const session = fakeSession({
        engineId: runtimeId,
        label: `${engine} fake`,
        command,
      });
      const dispatcher = createHarnessEngineDispatcher({
        adapters: { [engine]: session },
        prober: (id) => ({
          engine: id,
          available: true,
          command: id,
        }),
      });
      const workspace = trackTemp(mkdtempSync(join(tmpdir(), `pos-${engine}-`)));
      const result = await dispatcher.dispatch({
        engine,
        workspaceRoot: workspace,
        prompt: `run ${engine}`,
        worktreePath: workspace,
        onEvent: (e) => events.push(e),
        onPermissionRequest: async () => ({ approved: true }),
      });

      expect(result.ok).toBe(true);
      expect(result.engine).toBe(engine);
      expect(result.resultText).toBe(`ok:run ${engine}`);
      expect(eventTypes(events)).toEqual(
        expect.arrayContaining([
          "engine_selected",
          "tool_event",
          "permission_request",
          "progress",
          "completed",
        ]),
      );
      expect(
        events.filter((e) => e.type === "tool_event").map((e) => {
          if (e.type !== "tool_event") return null;
          return e.phase;
        }),
      ).toEqual(expect.arrayContaining(["start", "result"]));
    },
  );
});

describe("HarnessEngineDispatcher — auto / fallback", () => {
  it("falls back to native-loop with engine_fallback when CLI is missing (auto)", async () => {
    const events: UnifiedEngineEvent[] = [];
    const dispatcher = createHarnessEngineDispatcher({
      prober: missingCliProber(new Set(["claude-code", "codex-cli", "acp"])),
      nativeLoop: async (input) => ({
        ok: true,
        resultText: `fallback:${input.prompt}`,
        sessionId: "sess_fb",
      }),
    });
    const workspace = trackTemp(mkdtempSync(join(tmpdir(), "pos-auto-")));
    const result = await dispatcher.dispatch({
      engine: "auto",
      workspaceRoot: workspace,
      prompt: "auto please",
      onEvent: (e) => events.push(e),
    });

    expect(result.ok).toBe(true);
    expect(result.engine).toBe("native-loop");
    expect(result.fellBack).toBe(true);
    expect(result.resultText).toBe("fallback:auto please");
    expect(eventTypes(events)).toContain("engine_fallback");
    expect(eventTypes(events)).toContain("engine_selected");
    const fb = events.find((e) => e.type === "engine_fallback");
    expect(fb).toMatchObject({
      type: "engine_fallback",
      from: "auto",
      to: "native-loop",
    });
  });

  it("falls back when explicit claude-code is missing and fallbackToNativeLoop=true", async () => {
    const events: UnifiedEngineEvent[] = [];
    const dispatcher = createHarnessEngineDispatcher({
      prober: missingCliProber(new Set(["claude-code", "codex-cli", "acp"])),
      nativeLoop: async () => ({
        ok: true,
        resultText: "native-after-fallback",
      }),
    });
    const workspace = trackTemp(mkdtempSync(join(tmpdir(), "pos-fb-flag-")));
    const result = await dispatcher.dispatch({
      engine: "claude-code",
      fallbackToNativeLoop: true,
      workspaceRoot: workspace,
      prompt: "need claude",
      onEvent: (e) => events.push(e),
    });

    expect(result.ok).toBe(true);
    expect(result.engine).toBe("native-loop");
    expect(result.fellBack).toBe(true);
    expect(events.find((e) => e.type === "engine_fallback")).toMatchObject({
      from: "claude-code",
      to: "native-loop",
    });
  });

  it("fails cleanly (no throw) when CLI is missing and fallback is disabled", async () => {
    const events: UnifiedEngineEvent[] = [];
    const dispatcher = createHarnessEngineDispatcher({
      prober: missingCliProber(new Set(["claude-code"])),
    });
    const workspace = trackTemp(mkdtempSync(join(tmpdir(), "pos-nofb-")));
    const result = await dispatcher.dispatch({
      engine: "claude-code",
      fallbackToNativeLoop: false,
      workspaceRoot: workspace,
      prompt: "need claude",
      onEvent: (e) => events.push(e),
    });

    expect(result.ok).toBe(false);
    expect(result.engine).toBe("claude-code");
    expect(result.fellBack).toBe(false);
    expect(result.errorMessage).toMatch(/not found|unavailable/i);
    expect(eventTypes(events)).toContain("failed");
    expect(eventTypes(events)).not.toContain("engine_fallback");
  });

  it("auto prefers an available injected CLI over native-loop", async () => {
    const events: UnifiedEngineEvent[] = [];
    const session = fakeSession({
      engineId: "claude-code",
      label: "claude",
      command: "claude",
    });
    const nativeRunner = vi.fn(async () => ({
      ok: true as const,
      resultText: "should-not-run",
    }));
    const dispatcher = createHarnessEngineDispatcher({
      adapters: { "claude-code": session },
      nativeLoop: nativeRunner,
      prober: (engine) => ({
        engine,
        available: engine === "claude-code" || engine === "native-loop" || engine === "dag-worktree",
        command: String(engine),
      }),
    });
    const workspace = trackTemp(mkdtempSync(join(tmpdir(), "pos-auto-cli-")));
    const result = await dispatcher.dispatch({
      engine: "auto",
      workspaceRoot: workspace,
      prompt: "prefer claude",
      onEvent: (e) => events.push(e),
    });

    expect(result.ok).toBe(true);
    expect(result.engine).toBe("claude-code");
    expect(result.fellBack).toBe(false);
    expect(nativeRunner).not.toHaveBeenCalled();
    expect(eventTypes(events)).not.toContain("engine_fallback");
  });
});

describe("HarnessEngineDispatcher — AbortSignal", () => {
  it("propagates AbortSignal to native-loop runner", async () => {
    const controller = new AbortController();
    let sawSignal: AbortSignal | undefined;
    const dispatcher = createHarnessEngineDispatcher({
      nativeLoop: async (input) => {
        sawSignal = input.signal;
        expect(input.signal).toBeDefined();
        // Abort mid-run so the runner observes the live signal.
        controller.abort();
        if (input.signal?.aborted) {
          return { ok: false, cancelled: true, errorMessage: "aborted" };
        }
        return { ok: true, resultText: "too-late" };
      },
    });
    const workspace = trackTemp(mkdtempSync(join(tmpdir(), "pos-abort-native-")));
    const result = await dispatcher.dispatch({
      engine: "native-loop",
      workspaceRoot: workspace,
      prompt: "cancel me",
      signal: controller.signal,
    });

    expect(result.ok).toBe(false);
    expect(result.cancelled).toBe(true);
    expect(sawSignal?.aborted).toBe(true);
  });

  it("short-circuits cleanly when AbortSignal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const runner = vi.fn(async () => ({ ok: true as const, resultText: "nope" }));
    const dispatcher = createHarnessEngineDispatcher({ nativeLoop: runner });
    const workspace = trackTemp(mkdtempSync(join(tmpdir(), "pos-abort-early-")));
    const result = await dispatcher.dispatch({
      engine: "native-loop",
      workspaceRoot: workspace,
      prompt: "already cancelled",
      signal: controller.signal,
    });
    expect(result.ok).toBe(false);
    expect(result.cancelled).toBe(true);
    expect(runner).not.toHaveBeenCalled();
  });

  it("propagates AbortSignal to injected CLI adapter", async () => {
    const controller = new AbortController();
    let sawSignal: AbortSignal | undefined;
    const session = fakeSession({
      engineId: "codex",
      label: "codex",
      command: "codex",
      runImpl: async (input) => {
        sawSignal = input.signal;
        expect(input.signal).toBe(controller.signal);
        // Abort while the adapter is active — mirrors real mid-run cancel.
        controller.abort();
        expect(input.signal?.aborted).toBe(true);
        input.onEvent?.({ type: "error", message: "cancelled", fatal: true });
        return {
          ok: false,
          cancelled: true,
          timedOut: false,
          exitCode: null,
          events: [],
          errorMessage: "cancelled",
        };
      },
    });
    const dispatcher = createHarnessEngineDispatcher({
      adapters: { "codex-cli": session },
      prober: () => ({ engine: "codex-cli", available: true, command: "codex" }),
    });
    const workspace = trackTemp(mkdtempSync(join(tmpdir(), "pos-abort-cli-")));
    const result = await dispatcher.dispatch({
      engine: "codex-cli",
      workspaceRoot: workspace,
      prompt: "cancel cli",
      signal: controller.signal,
    });

    expect(result.ok).toBe(false);
    expect(result.cancelled).toBe(true);
    expect(sawSignal?.aborted).toBe(true);
  });

  it("propagates AbortSignal into DagWorktreeRuntime workers", async () => {
    const repo = initGitRepo();
    const controller = new AbortController();
    const worker: DagRuntimeWorker = async (_node, _wt, signal) => {
      expect(signal).toBeDefined();
      // Abort after the worker starts so the runtime observes cancellation.
      controller.abort();
      await new Promise((r) => setTimeout(r, 20));
      if (signal?.aborted) {
        throw new Error("worker aborted");
      }
      return { notes: "should not finish cleanly" };
    };

    const dispatcher = new HarnessEngineDispatcher({ dagWorker: worker });
    const resultPromise = dispatcher.dispatch({
      engine: "dag-worktree",
      workspaceRoot: repo,
      dagNodes: [
        {
          id: "A",
          title: "Slow",
          prompt: "slow",
          dependsOn: [],
        },
      ],
      signal: controller.signal,
    });

    const result: EngineDispatchResult = await resultPromise;
    expect(result.ok).toBe(false);
    expect(result.engine).toBe("dag-worktree");
    // Either cancelled flag or explicit failure from abort path
    expect(result.cancelled || result.dagResult?.success === false).toBe(true);
  });
});
