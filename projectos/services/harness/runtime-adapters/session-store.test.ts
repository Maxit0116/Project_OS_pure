import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { ClaudeCodeAdapter } from "./claude-code-adapter.js";
import type { SpawnImpl } from "./process-runner.js";
import {
  clearRuntimeSession,
  loadRuntimeSessionStore,
  lookupRuntimeSession,
  runtimeSessionsPath,
  upsertRuntimeSession,
} from "./session-store.js";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { vi } from "vitest";

class FakeChild extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  pid: number | undefined = undefined;
  kill = vi.fn((signal?: NodeJS.Signals) => {
    queueMicrotask(() =>
      this.emit("close", signal === "SIGKILL" ? null : 1, signal ?? null),
    );
    return true;
  });
}

function mockSpawn(
  script: (child: FakeChild, args: readonly string[]) => void,
): SpawnImpl {
  return (_command, args) => {
    const child = new FakeChild();
    queueMicrotask(() => script(child, args));
    return child as unknown as ReturnType<SpawnImpl>;
  };
}

const temps: string[] = [];

afterEach(() => {
  while (temps.length > 0) {
    const dir = temps.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function tempWorkspace(): string {
  const dir = mkdtempSync(join(tmpdir(), "pos-runtime-sess-"));
  temps.push(dir);
  return dir;
}

describe("runtime session store", () => {
  it("atomically persists and reloads session records", () => {
    const workspaceRoot = tempWorkspace();
    const saved = upsertRuntimeSession(workspaceRoot, {
      adapter: "claude-code",
      workspaceRoot,
      externalSessionId: "sess_atomic_1",
      lastRunAt: "2026-01-01T00:00:00.000Z",
      lastStatus: "ok",
    });
    expect(saved.externalSessionId).toBe("sess_atomic_1");
    const path = runtimeSessionsPath(workspaceRoot);
    const raw = JSON.parse(readFileSync(path, "utf8")) as {
      version: number;
      sessions: unknown[];
    };
    expect(raw.version).toBe(1);
    expect(raw.sessions).toHaveLength(1);
    expect(lookupRuntimeSession(workspaceRoot, "claude-code")?.externalSessionId).toBe(
      "sess_atomic_1",
    );
    expect(loadRuntimeSessionStore(workspaceRoot).sessions[0]?.lastStatus).toBe("ok");
    expect(clearRuntimeSession(workspaceRoot, "claude-code")).toBe(true);
    expect(lookupRuntimeSession(workspaceRoot, "claude-code")).toBeUndefined();
  });

  it("auto-resumes Claude Code across two adapter invocations via the store", async () => {
    const workspaceRoot = tempWorkspace();
    let call = 0;
    const argvByCall: string[][] = [];
    const spawnImpl = mockSpawn((child, args) => {
      call += 1;
      argvByCall.push([...args]);
      if (call === 1) {
        child.stdout.write(
          [
            '{"type":"system","subtype":"init","session_id":"sess_persist_9"}',
            '{"type":"assistant","message":{"content":[{"type":"text","text":"first"}]}}',
            '{"type":"result","subtype":"success","result":"first","session_id":"sess_persist_9"}',
            "",
          ].join("\n"),
        );
        child.emit("close", 0, null);
        return;
      }
      child.stdout.write(
        [
          '{"type":"system","subtype":"init","session_id":"sess_tag_ignore"}',
          '{"type":"assistant","message":{"content":[{"type":"text","text":"second"}]}}',
          '{"type":"result","subtype":"success","result":"second"}',
          "",
        ].join("\n"),
      );
      child.emit("close", 0, null);
    });

    const firstAdapter = new ClaudeCodeAdapter({
      which: () => "/bin/claude",
      spawnImpl,
      persistSessions: true,
    });
    const first = await firstAdapter.run({
      cwd: workspaceRoot,
      prompt: "start",
    });
    expect(first.ok).toBe(true);
    expect(first.sessionId).toBe("sess_persist_9");
    expect(
      lookupRuntimeSession(workspaceRoot, "claude-code")?.externalSessionId,
    ).toBe("sess_persist_9");

    // Simulate process restart: new adapter instance, no explicit sessionId.
    const secondAdapter = new ClaudeCodeAdapter({
      which: () => "/bin/claude",
      spawnImpl,
      persistSessions: true,
    });
    const second = await secondAdapter.run({
      cwd: workspaceRoot,
      prompt: "continue",
    });
    expect(second.ok).toBe(true);
    expect(second.sessionId).toBe("sess_persist_9");
    expect(argvByCall[1]).toContain("--resume");
    expect(argvByCall[1]).toContain("sess_persist_9");
    expect(argvByCall[1]).not.toContain("sess_tag_ignore");
  });
});
