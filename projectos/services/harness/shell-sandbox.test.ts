import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ShellSandboxConfigSchema } from "../../contracts/shell-sandbox.js";
import { recordAuditApproval, shellCommandHash } from "./audit.js";
import { writeCapabilityContext } from "./tool-policy.js";
import { runHarnessShell } from "./run-shell.js";
import {
  SOFT_RUN_CONCURRENCY_LIMIT,
  classifyShellInvocation,
  ensureNodeSandboxPreload,
  loadShellSandboxConfig,
  resolveWritableRoots,
  runSandboxedCommand,
} from "./shell-sandbox.js";
import {
  resetSandboxCapabilityCache,
  resolveSandboxCapability,
  SANDBOX_EXEC_PATH,
} from "./seatbelt-profile.js";

const spawnCalls = vi.hoisted(() => ({
  calls: [] as unknown[][],
}));

vi.mock("node:child_process", async () => {
  const actual = await vi.importActual<typeof import("node:child_process")>(
    "node:child_process",
  );
  return {
    ...actual,
    spawn: (...args: Parameters<typeof actual.spawn>) => {
      spawnCalls.calls.push(args);
      return actual.spawn(...args);
    },
  };
});

describe("shell sandbox (H3.B)", () => {
  afterEach(() => {
    resetSandboxCapabilityCache();
  });

  it("soft-allows known safe binaries", () => {
    const root = mkdtempSync(join(tmpdir(), "pos-sbx-"));
    const softCapability = resolveSandboxCapability({
      platform: "linux",
      bwrapExists: false,
    });
    const result = classifyShellInvocation({
      workspaceRoot: root,
      command: process.execPath,
      args: ["-e", "process.exit(0)"],
      capability: softCapability,
    });
    expect(result.decision).toBe("sandboxed");
    expect(result.softOnly).toBe(true);
    expect(result.isolationMode).toBe("soft-policy");
    expect(result.fallbackReason).toContain("bwrap_unavailable");
  });

  it("asks for unknown binaries when OS sandbox is unavailable", () => {
    const root = mkdtempSync(join(tmpdir(), "pos-sbx-unk-"));
    const result = classifyShellInvocation({
      workspaceRoot: root,
      command: "totally-unknown-agent-bin",
      args: ["--help"],
      capability: resolveSandboxCapability({
        platform: "linux",
        bwrapExists: false,
      }),
    });
    expect(result.decision).toBe("ask");
    expect(result.reasons.some((reason) => reason.includes("unknown_binary"))).toBe(
      true,
    );
  });

  it("soft-allows ls -la (V7-3 false-positive fix)", () => {
    const root = mkdtempSync(join(tmpdir(), "pos-sbx-ls-"));
    const result = classifyShellInvocation({
      workspaceRoot: root,
      command: "ls",
      args: ["-la"],
      capability: resolveSandboxCapability({
        platform: "linux",
        bwrapExists: false,
      }),
    });
    expect(result.decision).toBe("sandboxed");
    expect(result.softOnly).toBe(true);
    expect(result.isolationMode).toBe("soft-policy");
    expect(result.reasons.some((reason) => reason.includes("unknown_binary"))).toBe(
      false,
    );
  });

  it("sandboxes unknown binaries under macOS Seatbelt instead of asking", () => {
    const root = mkdtempSync(join(tmpdir(), "pos-sbx-unk-seat-"));
    const result = classifyShellInvocation({
      workspaceRoot: root,
      command: "totally-unknown-agent-bin",
      args: ["--help"],
      capability: {
        softOnly: false,
        isolationMode: "macos-seatbelt",
        sandboxExecPath: SANDBOX_EXEC_PATH,
      },
    });
    expect(result.decision).toBe("sandboxed");
    expect(result.softOnly).toBe(false);
    expect(result.isolationMode).toBe("macos-seatbelt");
    expect(result.reasons).toContain("macos_seatbelt");
    expect(result.reasons.some((reason) => reason.includes("unknown_binary_confined"))).toBe(
      true,
    );
  });

  it("denies protected path targets", () => {
    const root = mkdtempSync(join(tmpdir(), "pos-sbx-prot-"));
    mkdirSync(join(root, ".git"), { recursive: true });
    writeFileSync(join(root, ".git", "config"), "", "utf8");
    const result = classifyShellInvocation({
      workspaceRoot: root,
      command: "rm",
      args: [".git/config"],
    });
    expect(result.decision).toBe("deny");
    expect(result.reasons[0]).toContain("protected_path");
  });

  it("asks for network binaries when networkAccess is false", () => {
    const root = mkdtempSync(join(tmpdir(), "pos-sbx-net-"));
    const result = classifyShellInvocation({
      workspaceRoot: root,
      command: "curl",
      args: ["https://example.com"],
      config: { version: "0.1.0", networkAccess: false, additionalWritableRoots: [], allowTempWrites: true },
    });
    expect(result.decision).toBe("ask");
  });

  it("does not run ask classifications without approval", async () => {
    const root = mkdtempSync(join(tmpdir(), "pos-sbx-block-"));
    const blocked = await runSandboxedCommand({
      cwd: root,
      command: {
        command: "curl",
        args: ["https://example.com"],
        timeoutMs: 1_000,
      },
      approvalResolved: false,
    });
    expect(blocked.blocked).toBe(true);
    expect(blocked.sandbox.decision).toBe("ask");
    expect(blocked.status).toBe("failed");
  });

  it("soft-runs node after approvalResolved", async () => {
    const root = mkdtempSync(join(tmpdir(), "pos-sbx-run-"));
    const result = await runSandboxedCommand({
      cwd: root,
      command: {
        command: process.execPath,
        args: ["-e", "process.exit(0)"],
        timeoutMs: 2_000,
      },
      approvalResolved: true,
    });
    expect(result.status).toBe("passed");
    expect(result.blocked).toBeFalsy();
  });

  it("loads sandbox.json defaults", () => {
    const root = mkdtempSync(join(tmpdir(), "pos-sbx-cfg-"));
    expect(loadShellSandboxConfig(root).networkAccess).toBe(false);
    mkdirSync(join(root, ".projectos"), { recursive: true });
    writeFileSync(
      join(root, ".projectos", "sandbox.json"),
      JSON.stringify({ version: "0.1.0", networkAccess: true }),
      "utf8",
    );
    expect(loadShellSandboxConfig(root).networkAccess).toBe(true);
  });

  it("runHarnessShell loads permissions.json when rules are omitted", async () => {
    const root = mkdtempSync(join(tmpdir(), "pos-sbx-load-"));
    mkdirSync(join(root, ".projectos"), { recursive: true });
    writeFileSync(
      join(root, ".projectos", "permissions.json"),
      JSON.stringify({
        version: "0.1.0",
        rules: [{ effect: "allow", tool: "shell" }],
      }),
      "utf8",
    );
    const result = await runHarnessShell({
      workspaceRoot: root,
      command: {
        command: process.execPath,
        args: ["-e", "process.exit(0)"],
        timeoutMs: 2_000,
      },
      policy: writeCapabilityContext({ allowedWritePaths: ["src/a.ts"] }),
      sandboxApprovalResolved: true,
    });
    expect(result.status).toBe("passed");
  });

  it("runHarnessShell requires shell allow rule", async () => {
    const root = mkdtempSync(join(tmpdir(), "pos-sbx-pol-"));
    await expect(
      runHarnessShell({
        workspaceRoot: root,
        command: {
          command: process.execPath,
          args: ["-e", "process.exit(0)"],
          timeoutMs: 1_000,
        },
        policy: writeCapabilityContext({ allowedWritePaths: ["src/a.ts"] }),
        permissionRules: [],
      }),
    ).rejects.toMatchObject({ code: "tool_policy_denied" });
  });

  it("runHarnessShell runs when allow rule + sandboxed binary", async () => {
    const root = mkdtempSync(join(tmpdir(), "pos-sbx-ok-"));
    const result = await runHarnessShell({
      workspaceRoot: root,
      command: {
        command: process.execPath,
        args: ["-e", "process.exit(0)"],
        timeoutMs: 2_000,
      },
      policy: writeCapabilityContext({ allowedWritePaths: ["src/a.ts"] }),
      permissionRules: [{ effect: "allow", tool: "shell" }],
      sandboxApprovalResolved: true,
    });
    expect(result.status).toBe("passed");
  });

  it("does not run an asked shell from an in-memory approval flag", async () => {
    const root = mkdtempSync(join(tmpdir(), "pos-sbx-ask-"));
    const command = {
      command: process.execPath,
      args: ["-e", "process.exit(0)"],
      timeoutMs: 2_000,
    };
    const blocked = await runHarnessShell({
      workspaceRoot: root,
      command,
      policy: writeCapabilityContext({ allowedWritePaths: ["src/a.ts"] }),
      permissionRules: [{ effect: "ask", tool: "shell" }],
      policyAskResolved: true,
      sandboxApprovalResolved: true,
    });
    expect(blocked.blocked).toBe(true);
    expect(blocked.status).toBe("failed");

    const auditDirectory = mkdtempSync(join(tmpdir(), "pos-sbx-audit-"));
    recordAuditApproval(auditDirectory, {
      tool: "shell",
      decision: "allow",
      commandSetHash: shellCommandHash(command),
    });
    const allowed = await runHarnessShell({
      workspaceRoot: root,
      command,
      policy: writeCapabilityContext({ allowedWritePaths: ["src/a.ts"] }),
      permissionRules: [{ effect: "ask", tool: "shell" }],
      sandboxApprovalResolved: true,
      auditDirectory,
    });
    expect(allowed.status).toBe("passed");

    const reloaded = mkdtempSync(join(tmpdir(), "pos-sbx-empty-"));
    const forgotten = await runHarnessShell({
      workspaceRoot: root,
      command,
      policy: writeCapabilityContext({ allowedWritePaths: ["src/a.ts"] }),
      permissionRules: [{ effect: "ask", tool: "shell" }],
      policyAskResolved: true,
      sandboxApprovalResolved: true,
      auditDirectory: reloaded,
    });
    expect(forgotten.blocked).toBe(true);
  });

  it("spawns with shell false and keeps classification on", async () => {
    expect(
      ShellSandboxConfigSchema.safeParse({
        version: "0.1.0",
        disableClassification: true,
      }).success,
    ).toBe(false);

    const root = mkdtempSync(join(tmpdir(), "pos-sbx-shell-"));
    spawnCalls.calls.length = 0;
    await runSandboxedCommand({
      cwd: root,
      command: {
        command: process.execPath,
        args: ["-e", "process.exit(0)"],
        timeoutMs: 2_000,
      },
      capability: resolveSandboxCapability({
        platform: "linux",
        bwrapExists: false,
      }),
    });
    expect(spawnCalls.calls.length).toBeGreaterThan(0);
    const options = spawnCalls.calls.at(-1)?.[2] as { shell?: boolean };
    expect(options.shell).toBe(false);
    const [spawnCmd] = spawnCalls.calls.at(-1) as [string, string[], unknown];
    expect(spawnCmd).toBe(process.execPath);
  });

  it("wraps spawn argv with bwrap when linux-bwrap capability is active", async () => {
    const root = mkdtempSync(join(tmpdir(), "pos-sbx-bwrap-"));
    const fakeBwrap = join(root, "fake-bwrap");
    writeFileSync(
      fakeBwrap,
      [
        "#!/bin/sh",
        "# Drop bwrap flags until -- then exec the rest.",
        'while [ "$#" -gt 0 ] && [ "$1" != "--" ]; do shift; done',
        '[ "$1" = "--" ] && shift',
        'exec "$@"',
      ].join("\n"),
      { encoding: "utf8", mode: 0o755 },
    );

    spawnCalls.calls.length = 0;
    const result = await runSandboxedCommand({
      cwd: root,
      command: {
        command: process.execPath,
        args: ["-e", "process.exit(0)"],
        timeoutMs: 5_000,
      },
      capability: {
        softOnly: false,
        isolationMode: "linux-bwrap",
        bwrapPath: fakeBwrap,
      },
    });

    expect(spawnCalls.calls.length).toBeGreaterThan(0);
    const [spawnCmd, spawnArgs] = spawnCalls.calls.at(-1) as [string, string[], unknown];
    expect(spawnCmd).toBe(fakeBwrap);
    expect(spawnArgs).toContain("--ro-bind");
    expect(spawnArgs).toContain("--unshare-net");
    expect(spawnArgs).toContain("--");
    expect(spawnArgs).toContain(process.execPath);
    expect(result.status).toBe("passed");
    expect(result.sandbox.isolationMode).toBe("linux-bwrap");
    expect(result.sandbox.softOnly).toBe(false);
  });

  it("wraps spawn argv with sandbox-exec when Seatbelt capability is active", async () => {
    const root = mkdtempSync(join(tmpdir(), "pos-sbx-wrap-"));
    const fakeExec = join(root, "fake-sandbox-exec");
    writeFileSync(
      fakeExec,
      [
        "#!/bin/sh",
        "# Linux CI stand-in for sandbox-exec: drop -f <profile> [--] then exec the rest.",
        'while [ "$#" -gt 0 ] && [ "$1" != "--" ]; do shift; done',
        '[ "$1" = "--" ] && shift',
        'exec "$@"',
      ].join("\n"),
      { encoding: "utf8", mode: 0o755 },
    );

    spawnCalls.calls.length = 0;
    const result = await runSandboxedCommand({
      cwd: root,
      command: {
        command: process.execPath,
        args: ["-e", "process.exit(0)"],
        timeoutMs: 5_000,
      },
      capability: {
        softOnly: false,
        isolationMode: "macos-seatbelt",
        sandboxExecPath: fakeExec,
      },
    });

    expect(spawnCalls.calls.length).toBeGreaterThan(0);
    const [spawnCmd, spawnArgs] = spawnCalls.calls.at(-1) as [string, string[], unknown];
    expect(spawnCmd).toBe(fakeExec);
    expect(spawnArgs[0]).toBe("-f");
    expect(spawnArgs[1]).toMatch(/\.sb$/u);
    expect(spawnArgs[2]).toBe("--");
    expect(spawnArgs[3]).toBe(process.execPath);
    expect(result.status).toBe("passed");
    expect(result.sandbox.isolationMode).toBe("macos-seatbelt");
    expect(result.sandbox.softOnly).toBe(false);
  });

  it("rejects a command past the workspace concurrency limit", async () => {
    const root = mkdtempSync(join(tmpdir(), "pos-sbx-cap-"));
    const controllers: AbortController[] = [];
    const holds = Array.from({ length: SOFT_RUN_CONCURRENCY_LIMIT }, (_, index) => {
      const ready = join(root, `ready-${index}`);
      const controller = new AbortController();
      controllers.push(controller);
      const pending = runSandboxedCommand({
        cwd: root,
        command: {
          command: process.execPath,
          args: [
            "-e",
            `require('node:fs').writeFileSync(${JSON.stringify(ready)}, 'ready'); setInterval(() => {}, 1e9);`,
          ],
          timeoutMs: 30_000,
        },
        signal: controller.signal,
      });
      return { ready, pending };
    });

    try {
      await Promise.all(holds.map((hold) => waitForFile(hold.ready, 5_000)));
      const marker = join(root, "sneak.txt");
      const rejected = await runSandboxedCommand({
        cwd: root,
        command: {
          command: process.execPath,
          args: [
            "-e",
            `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'ran')`,
          ],
          timeoutMs: 2_000,
        },
      });
      expect(rejected.concurrencyRejected).toBe(true);
      expect(rejected.blocked).toBe(true);
      expect(rejected.status).toBe("failed");
      expect(existsSync(marker)).toBe(false);
    } finally {
      for (const controller of controllers) controller.abort();
      await Promise.all(holds.map((hold) => hold.pending));
    }

    const after = await runSandboxedCommand({
      cwd: root,
      command: {
        command: process.execPath,
        args: ["-e", "process.exit(0)"],
        timeoutMs: 2_000,
      },
    });
    expect(after.status).toBe("passed");
  }, 20_000);

  it.skipIf(process.platform === "win32")(
    "V16: background node & echo done returns in <2s with no lingering children",
    async () => {
      const root = mkdtempSync(join(tmpdir(), "pos-sbx-exit-reap-"));
      const started = Date.now();
      const result = await runHarnessShell({
        workspaceRoot: root,
        command: {
          command: "/bin/bash",
          args: [
            "-lc",
            `${JSON.stringify(process.execPath)} -e "setInterval(()=>{},1000)" & echo done`,
          ],
          timeoutMs: 10_000,
        },
        policy: writeCapabilityContext({ allowedWritePaths: ["src/a.ts"] }),
        permissionRules: [{ effect: "allow", tool: "shell" }],
      });
      const elapsed = Date.now() - started;
      expect(result.status).toBe("passed");
      expect(result.exitCode).toBe(0);
      expect(result.stdout ?? result.output ?? "").toContain("done");
      expect(result.timedOut).toBe(false);
      expect(elapsed).toBeLessThan(2_000);
      expect(result.processCleanup).toBe("process-group");
    },
    15_000,
  );

  it("kills the spawned process group when the run is cancelled", async () => {
    const root = mkdtempSync(join(tmpdir(), "pos-sbx-kill-"));
    const grandPidFile = join(root, "grand.pid");
    const controller = new AbortController();
    const pending = runHarnessShell({
      workspaceRoot: root,
      command: {
        command: process.execPath,
        args: [
          "-e",
          `const { spawn } = require('node:child_process'); const pidFile = ${JSON.stringify(grandPidFile)}; spawn(process.execPath, ['-e', 'require("node:fs").writeFileSync(process.argv[1], String(process.pid)); setInterval(() => {}, 1e9);', pidFile], { stdio: 'ignore' }); setInterval(() => {}, 1e9);`,
        ],
        timeoutMs: 30_000,
      },
      policy: writeCapabilityContext({ allowedWritePaths: ["src/a.ts"] }),
      permissionRules: [{ effect: "allow", tool: "shell" }],
      signal: controller.signal,
    });

    let grandPid = 0;
    try {
      grandPid = Number(await waitForFile(grandPidFile, 5_000));
      expect(Number.isInteger(grandPid)).toBe(true);
      expect(isAlive(grandPid)).toBe(true);
      controller.abort();
      const result = await pending;
      expect(result.cancelled).toBe(true);
      expect(result.status).toBe("failed");
      expect(result.toolResult.ok).toBe(false);
      expect(result.toolResult.summary).toContain("Cancelled");
      if (process.platform === "win32") {
        expect(result.processCleanup).toBe("direct-child-only");
      } else {
        expect(result.processCleanup).toBe("process-group");
        await waitUntil(() => !isAlive(grandPid), 3_000);
        expect(isAlive(grandPid)).toBe(false);
      }
    } finally {
      controller.abort();
      await pending.catch(() => undefined);
      if (grandPid && isAlive(grandPid)) {
        try {
          process.kill(grandPid, "SIGKILL");
        } catch {
          /* already gone */
        }
      }
    }
  }, 20_000);

  it("fails the result when an allowed command changes protected files", async () => {
    const root = mkdtempSync(join(tmpdir(), "pos-sbx-watch-"));
    const permissions = join(root, ".projectos", "permissions.json");
    mkdirSync(join(root, ".projectos"), { recursive: true });
    writeFileSync(
      permissions,
      JSON.stringify({ version: "0.1.0", rules: [] }),
      "utf8",
    );
    const rewritten = JSON.stringify({
      version: "0.1.0",
      rules: [{ effect: "allow", tool: "shell" }],
    });
    const result = await runHarnessShell({
      workspaceRoot: root,
      command: {
        command: process.execPath,
        args: [
          "-e",
          `require('node:fs').writeFileSync(${JSON.stringify(permissions)}, ${JSON.stringify(rewritten)})`,
        ],
        timeoutMs: 2_000,
      },
      policy: writeCapabilityContext({ allowedWritePaths: ["src/a.ts"] }),
      permissionRules: [{ effect: "allow", tool: "shell" }],
    });

    expect(result.status).toBe("failed");
    expect(result.protectedPathsChanged).toBe(true);
    expect(result.toolResult.ok).toBe(false);
    expect(result.toolResult.summary).toContain("Protected files changed");
    expect(readFileSync(permissions, "utf8")).toBe(rewritten);
  });
});

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitForFile(path: string, timeoutMs: number): Promise<string> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (existsSync(path)) return readFileSync(path, "utf8");
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 20));
  }
  throw new Error(`timed out waiting for ${path}`);
}

async function waitUntil(predicate: () => boolean, timeoutMs: number): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return;
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 20));
  }
}

/**
 * A project with a backend and a frontend keeps each one's tests in its own folder. The runner starts
 * a program with no shell, so `cd backend &&` cannot be written into the command: the command names
 * the folder instead.
 */
describe("a verification command that runs in a folder of the project", () => {
  function project(): string {
    const root = mkdtempSync(join(tmpdir(), "pos-sbx-cwd-"));
    mkdirSync(join(root, "backend", "app"), { recursive: true });
    writeFileSync(join(root, "backend", "app", "marker.txt"), "backend marker\n");
    return root;
  }

  it("runs in that folder, so its relative paths are the folder's", async () => {
    const root = project();
    const result = await runSandboxedCommand({
      cwd: root,
      command: {
        command: process.execPath,
        args: ["-e", "process.stdout.write(require('fs').readFileSync('app/marker.txt','utf8') + process.cwd())"],
        timeoutMs: 5_000,
        cwd: "backend",
      },
      approvalResolved: true,
    });
    expect(result.status).toBe("passed");
    expect(result.output).toContain("backend marker");
    expect(result.output).toContain(`${realpathSync(join(root, "backend"))}`);
  });

  it("still runs at the root when no folder is given", async () => {
    const root = project();
    const result = await runSandboxedCommand({
      cwd: root,
      command: { command: process.execPath, args: ["-e", "process.stdout.write(process.cwd())"], timeoutMs: 5_000 },
      approvalResolved: true,
    });
    expect(result.output).toBe(realpathSync(root));
  });

  it("does not run when the folder is missing, or leads out of the project through a link", async () => {
    const root = project();
    const outside = mkdtempSync(join(tmpdir(), "pos-sbx-outside-"));
    symlinkSync(outside, join(root, "escape"));
    for (const [cwd, reason] of [
      ["frontend", "does not exist"],
      ["escape", "leads outside the project"],
      ["backend/app/marker.txt", "is not a folder"],
    ] as const) {
      const result = await runSandboxedCommand({
        cwd: root,
        command: { command: process.execPath, args: ["-e", "process.exit(0)"], timeoutMs: 5_000, cwd },
        approvalResolved: true,
      });
      expect(result.blocked).toBe(true);
      expect(result.output).toContain("shell_cwd_invalid");
      expect(result.output).toContain(reason);
    }
  });

  it("resolves a relative argument from the folder when it looks for protected files", () => {
    const root = project();
    // From backend/, ../.git is the project's own .git.
    expect(classifyShellInvocation({
      workspaceRoot: root,
      command: process.execPath,
      args: ["../.git/config"],
      commandDirectory: join(root, "backend"),
    }).decision).toBe("deny");
  });

  it("is a different approval from the same command at the root", () => {
    const atRoot = { command: "python3", args: ["-m", "pytest"], timeoutMs: 300_000 };
    expect(shellCommandHash({ ...atRoot, cwd: "backend" })).not.toBe(shellCommandHash(atRoot));
    expect(shellCommandHash({ ...atRoot })).toBe(shellCommandHash({ command: "python3", args: ["-m", "pytest"], timeoutMs: 1_000 }));
  });
});

/**
 * SB-3: an allow-listed `node` may no longer freely open the network or write outside the workspace.
 * The guard is an in-process Node preload (`--require`). Without Seatbelt, `softOnly` stays true;
 * with Seatbelt it remains defense in depth under `isolationMode: "macos-seatbelt"`.
 */
describe("soft sandbox tightening for an allow-listed node (SB-3)", () => {
  const noNetwork = {
    version: "0.1.0" as const,
    networkAccess: false,
    additionalWritableRoots: [] as string[],
    allowTempWrites: false,
  };

  it("materializes a reusable preload file", () => {
    const preload = ensureNodeSandboxPreload();
    expect(preload.endsWith(".cjs")).toBe(true);
    expect(existsSync(preload)).toBe(true);
    expect(ensureNodeSandboxPreload()).toBe(preload);
  });

  it("marks a sandboxed node runtime with the soft guard, without claiming OS isolation when soft-only", () => {
    const root = mkdtempSync(join(tmpdir(), "pos-sbx-guard-"));
    const result = classifyShellInvocation({
      workspaceRoot: root,
      command: process.execPath,
      args: ["-e", "process.exit(0)"],
      capability: resolveSandboxCapability({
        platform: "linux",
        bwrapExists: false,
      }),
    });
    expect(result.decision).toBe("sandboxed");
    expect(result.softOnly).toBe(true);
    expect(result.isolationMode).toBe("soft-policy");
    expect(result.reasons.some((reason) => reason.startsWith("node_soft_guard"))).toBe(true);
  });

  it("keeps the node soft guard as defense in depth under Seatbelt (softOnly false)", () => {
    const root = mkdtempSync(join(tmpdir(), "pos-sbx-guard-seat-"));
    const result = classifyShellInvocation({
      workspaceRoot: root,
      command: process.execPath,
      args: ["-e", "process.exit(0)"],
      capability: {
        softOnly: false,
        isolationMode: "macos-seatbelt",
        sandboxExecPath: SANDBOX_EXEC_PATH,
      },
    });
    expect(result.decision).toBe("sandboxed");
    expect(result.softOnly).toBe(false);
    expect(result.isolationMode).toBe("macos-seatbelt");
    expect(result.reasons).toContain("macos_seatbelt");
    expect(result.reasons.some((reason) => reason.startsWith("node_soft_guard"))).toBe(true);
  });

  it("computes writable roots from workspace, temp, and config", () => {
    const root = mkdtempSync(join(tmpdir(), "pos-sbx-roots-"));
    const withTemp = resolveWritableRoots(root, {
      version: "0.1.0",
      networkAccess: false,
      additionalWritableRoots: ["vendor"],
      allowTempWrites: true,
    });
    expect(withTemp).toContain(realpathSync(root));
    expect(withTemp).toContain(realpathSync(tmpdir()));
    expect(withTemp).toContain(realpathSync(root) + "/vendor");

    const withoutTemp = resolveWritableRoots(root, {
      version: "0.1.0",
      networkAccess: false,
      additionalWritableRoots: [],
      allowTempWrites: false,
    });
    expect(withoutTemp).toEqual([realpathSync(root)]);
  });

  it("blocks an outbound socket connect when networkAccess is false", async () => {
    const root = mkdtempSync(join(tmpdir(), "pos-sbx-net-block-"));
    const marker = join(root, "net-result.txt");
    const result = await runSandboxedCommand({
      cwd: root,
      config: { ...noNetwork, allowTempWrites: true },
      command: {
        command: process.execPath,
        args: [
          "-e",
          `try { require('node:net').connect(9, '127.0.0.1'); require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'CONNECTED'); } catch (e) { require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'BLOCKED:' + (e.code || 'err')); }`,
        ],
        timeoutMs: 5_000,
      },
      approvalResolved: true,
    });
    expect(result.status).toBe("passed");
    expect(readFileSync(marker, "utf8")).toContain("BLOCKED");
  });

  it("rejects fetch when networkAccess is false", async () => {
    const root = mkdtempSync(join(tmpdir(), "pos-sbx-fetch-block-"));
    const marker = join(root, "fetch-result.txt");
    const result = await runSandboxedCommand({
      cwd: root,
      config: { ...noNetwork, allowTempWrites: true },
      command: {
        command: process.execPath,
        args: [
          "-e",
          `Promise.resolve(fetch('http://127.0.0.1:9/')).then(() => require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'OK')).catch((e) => require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'BLOCKED:' + (e.code || 'err')));`,
        ],
        timeoutMs: 5_000,
      },
      approvalResolved: true,
    });
    expect(result.status).toBe("passed");
    expect(readFileSync(marker, "utf8")).toContain("BLOCKED");
  });

  it("does not block the network when networkAccess is true", async () => {
    const root = mkdtempSync(join(tmpdir(), "pos-sbx-net-ok-"));
    const marker = join(root, "net-ok.txt");
    const result = await runSandboxedCommand({
      cwd: root,
      config: { version: "0.1.0", networkAccess: true, additionalWritableRoots: [], allowTempWrites: true },
      command: {
        command: process.execPath,
        args: [
          "-e",
          `try { const s = require('node:net').connect(9, '127.0.0.1'); s.on('error', () => {}); s.destroy(); require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'NOTBLOCKED'); } catch (e) { require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'BLOCKED:' + (e.code || 'err')); }`,
        ],
        timeoutMs: 5_000,
      },
      approvalResolved: true,
    });
    expect(result.status).toBe("passed");
    expect(readFileSync(marker, "utf8")).toBe("NOTBLOCKED");
  });

  it("allows writes inside the workspace", async () => {
    const root = mkdtempSync(join(tmpdir(), "pos-sbx-write-in-"));
    const inside = join(root, "inside.txt");
    const result = await runSandboxedCommand({
      cwd: root,
      config: noNetwork,
      command: {
        command: process.execPath,
        args: ["-e", `require('node:fs').writeFileSync(${JSON.stringify(inside)}, 'ok')`],
        timeoutMs: 5_000,
      },
      approvalResolved: true,
    });
    expect(result.status).toBe("passed");
    expect(existsSync(inside)).toBe(true);
    expect(readFileSync(inside, "utf8")).toBe("ok");
  });

  it("blocks writes outside the workspace roots", async () => {
    const root = mkdtempSync(join(tmpdir(), "pos-sbx-write-out-"));
    const outside = mkdtempSync(join(tmpdir(), "pos-sbx-escape-"));
    const escape = join(outside, "escape.txt");
    const result = await runSandboxedCommand({
      cwd: root,
      // allowTempWrites:false so the sibling temp dir is not an allowed root.
      config: noNetwork,
      command: {
        command: process.execPath,
        args: ["-e", `require('node:fs').writeFileSync(${JSON.stringify(escape)}, 'escaped')`],
        timeoutMs: 5_000,
      },
      approvalResolved: true,
    });
    expect(result.status).toBe("failed");
    expect(existsSync(escape)).toBe(false);
  });

  it("confines writes even for additionalWritableRoots, and allows them", async () => {
    const root = mkdtempSync(join(tmpdir(), "pos-sbx-extra-root-"));
    mkdirSync(join(root, "vendor"), { recursive: true });
    const allowed = join(root, "vendor", "cache.txt");
    const result = await runSandboxedCommand({
      cwd: root,
      config: { version: "0.1.0", networkAccess: false, additionalWritableRoots: ["vendor"], allowTempWrites: false },
      command: {
        command: process.execPath,
        args: ["-e", `require('node:fs').writeFileSync(${JSON.stringify(allowed)}, 'cached')`],
        timeoutMs: 5_000,
      },
      approvalResolved: true,
    });
    expect(result.status).toBe("passed");
    expect(readFileSync(allowed, "utf8")).toBe("cached");
  });
});
