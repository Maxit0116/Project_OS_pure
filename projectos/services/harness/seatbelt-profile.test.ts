import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { ShellSandboxConfigSchema } from "../../contracts/shell-sandbox.js";
import {
  escapeSeatbeltPath,
  ensureSeatbeltProfileFile,
  generateSeatbeltProfile,
  networkPolicyFromConfig,
  resetSandboxCapabilityCache,
  resolveSandboxCapability,
  seatbeltProfileDigest,
  wrapSpawnForSeatbelt,
  SANDBOX_EXEC_PATH,
  SYSTEM_READ_PREFIXES,
} from "./seatbelt-profile.js";

afterEach(() => {
  resetSandboxCapabilityCache();
});

describe("escapeSeatbeltPath", () => {
  it("escapes backslashes and double quotes", () => {
    expect(escapeSeatbeltPath('/tmp/odd"path')).toBe('/tmp/odd\\"path');
    expect(escapeSeatbeltPath("/tmp/odd\\path")).toBe("/tmp/odd\\\\path");
  });

  it("rejects empty, relative, nul, and control characters", () => {
    expect(() => escapeSeatbeltPath("")).toThrow(/seatbelt_path_empty/);
    expect(() => escapeSeatbeltPath("relative/path")).toThrow(/seatbelt_path_not_absolute/);
    expect(() => escapeSeatbeltPath("/tmp/\0evil")).toThrow(/seatbelt_path_nul/);
    expect(() => escapeSeatbeltPath("/tmp/\nevil")).toThrow(/seatbelt_path_control_chars/);
  });
});

describe("resolveSandboxCapability", () => {
  it("falls back to soft-policy on linux when bwrap is missing", () => {
    const linux = resolveSandboxCapability({
      platform: "linux",
      bwrapExists: false,
    });
    expect(linux).toEqual({
      softOnly: true,
      isolationMode: "soft-policy",
      fallbackReason: "bwrap_unavailable:binary_missing",
    });

    const win = resolveSandboxCapability({
      platform: "win32",
      sandboxExecExists: true,
    });
    expect(win.isolationMode).toBe("soft-policy");
    expect(win.fallbackReason).toBe("os_sandbox_unavailable:platform_win32");
  });

  it("reports linux-bwrap when bwrap is available", () => {
    const linux = resolveSandboxCapability({
      platform: "linux",
      bwrapExists: true,
      bwrapPath: "/usr/bin/bwrap",
    });
    expect(linux).toEqual({
      softOnly: false,
      isolationMode: "linux-bwrap",
      bwrapPath: "/usr/bin/bwrap",
    });
  });

  it("falls back when sandbox-exec is missing on darwin", () => {
    const missing = resolveSandboxCapability({
      platform: "darwin",
      sandboxExecExists: false,
    });
    expect(missing).toEqual({
      softOnly: true,
      isolationMode: "soft-policy",
      fallbackReason: "sandbox_exec_unavailable:binary_missing",
    });
  });

  it("reports macos-seatbelt when darwin and sandbox-exec exist", () => {
    const active = resolveSandboxCapability({
      platform: "darwin",
      sandboxExecExists: true,
      sandboxExecPath: "/usr/bin/sandbox-exec",
    });
    expect(active).toEqual({
      softOnly: false,
      isolationMode: "macos-seatbelt",
      sandboxExecPath: "/usr/bin/sandbox-exec",
    });
  });

  it("honors PROJECTOS_SANDBOX_FORCE_SOFT", () => {
    const forced = resolveSandboxCapability({
      platform: "darwin",
      sandboxExecExists: true,
      env: { PROJECTOS_SANDBOX_FORCE_SOFT: "1" },
    });
    expect(forced.isolationMode).toBe("soft-policy");
    expect(forced.fallbackReason).toContain("FORCE_SOFT");
  });
});

describe("generateSeatbeltProfile", () => {
  const workspace = "/Users/dev/project";
  const tempRoot = "/private/var/folders/xx/T";

  it("allowlists workspace writes and denies default (including out-of-workspace)", () => {
    const profile = generateSeatbeltProfile({
      workspaceRoot: workspace,
      writableRoots: [workspace, tempRoot],
      network: "deny-all",
      label: "unit",
      homeDir: "/Users/dev",
    });

    expect(profile.startsWith("(version 1)\n")).toBe(true);
    expect(profile).toContain("(deny default)");
    expect(profile).toContain(`(subpath "${workspace}")`);
    expect(profile).toContain(`(subpath "${tempRoot}")`);
    expect(profile).toContain("(allow file-write*");
    expect(profile).toContain("(deny network*)");
    // Home / ssh / etc. are not writable allow-listed (reads of /etc are OK for tools).
    const writeSection = profile.slice(profile.indexOf(";; Writes only"));
    expect(writeSection).toContain(`(subpath "${workspace}")`);
    expect(writeSection).not.toContain('(subpath "/etc")');
    expect(writeSection).not.toContain('(subpath "/Users/dev")');
    expect(writeSection).not.toContain("/.ssh");
    // Explicit credential read denies.
    expect(profile).toContain('(subpath "/Users/dev/.ssh")');
    expect(profile).toContain(String.raw`(regex #"(^|/)\.ssh(/|$)")`);
    // System tools remain readable.
    for (const prefix of ["/usr", "/bin", "/opt", "/opt/homebrew", "/etc"]) {
      expect(SYSTEM_READ_PREFIXES).toContain(prefix as (typeof SYSTEM_READ_PREFIXES)[number]);
      expect(profile).toContain(`(subpath "${prefix}")`);
    }
  });

  it("emits localhost-only network rules when configured", () => {
    const profile = generateSeatbeltProfile({
      workspaceRoot: workspace,
      writableRoots: [workspace],
      network: "allow-localhost",
    });
    expect(profile).toContain('(remote ip "127.0.0.1:*")');
    expect(profile).toContain('(remote ip "::1:*")');
    expect(profile).not.toContain("(deny network*)");
    expect(profile).not.toMatch(/^\(allow network-outbound\)$/mu);
  });

  it("emits full network allow when configured", () => {
    const profile = generateSeatbeltProfile({
      workspaceRoot: workspace,
      writableRoots: [workspace],
      network: "allow-all",
    });
    expect(profile).toContain("(allow network-outbound)");
    expect(profile).toContain("(allow network-inbound)");
  });

  it("allows extraReadOnlyRoots for host toolchain bins (V8-1)", () => {
    const hostBin = "/Users/dev/projectos/node_modules/.bin";
    const profile = generateSeatbeltProfile({
      workspaceRoot: workspace,
      writableRoots: [workspace, tempRoot],
      network: "deny-all",
      homeDir: "/Users/dev",
      extraReadOnlyRoots: [hostBin],
    });
    expect(profile).toContain(`(subpath "${hostBin}")`);
    const writeSection = profile.slice(profile.indexOf(";; Writes only"));
    expect(writeSection).not.toContain(`(subpath "${hostBin}")`);
  });

  it("is deterministic for the same inputs", () => {
    const a = generateSeatbeltProfile({
      workspaceRoot: workspace,
      writableRoots: [tempRoot, workspace],
      network: "deny-all",
    });
    const b = generateSeatbeltProfile({
      workspaceRoot: workspace,
      writableRoots: [workspace, tempRoot],
      network: "deny-all",
    });
    expect(a).toBe(b);
    expect(seatbeltProfileDigest(a)).toBe(seatbeltProfileDigest(b));
  });

  it("hardens path injection via quotes in writable roots", () => {
    const sneaky = '/tmp/evil") (allow file-write* (subpath "/Users/victim';
    expect(() =>
      generateSeatbeltProfile({
        workspaceRoot: workspace,
        writableRoots: [sneaky],
        network: "deny-all",
      }),
    ).not.toThrow();
    const profile = generateSeatbeltProfile({
      workspaceRoot: workspace,
      writableRoots: [sneaky],
      network: "deny-all",
    });
    // Escaped quote must appear; a raw breakout subpath for /Users/victim must not.
    expect(profile).toContain('\\"');
    expect(profile).not.toContain('(subpath "/Users/victim")');
  });

  it("expands macOS temp path aliases", () => {
    const profile = generateSeatbeltProfile({
      workspaceRoot: workspace,
      writableRoots: [workspace, "/tmp"],
      network: "deny-all",
    });
    expect(profile).toContain('(subpath "/tmp")');
    expect(profile).toContain('(subpath "/private/tmp")');
  });
});

describe("networkPolicyFromConfig", () => {
  it("maps config knobs to Seatbelt network policy", () => {
    expect(
      networkPolicyFromConfig(
        ShellSandboxConfigSchema.parse({ version: "0.1.0", networkAccess: true }),
      ),
    ).toBe("allow-all");
    expect(
      networkPolicyFromConfig(
        ShellSandboxConfigSchema.parse({
          version: "0.1.0",
          networkAccess: false,
          allowLocalhost: true,
        }),
      ),
    ).toBe("allow-localhost");
    expect(
      networkPolicyFromConfig(ShellSandboxConfigSchema.parse({ version: "0.1.0" })),
    ).toBe("deny-all");
  });
});

describe("wrapSpawnForSeatbelt", () => {
  it("leaves argv unchanged in soft-policy mode", () => {
    const result = wrapSpawnForSeatbelt({
      command: "python3",
      args: ["-c", "print(1)"],
      capability: {
        softOnly: true,
        isolationMode: "soft-policy",
        fallbackReason: "bwrap_unavailable:binary_missing",
      },
      profilePath: "/tmp/profile.sb",
    });
    expect(result).toEqual({
      command: "python3",
      args: ["-c", "print(1)"],
      wrapped: false,
    });
  });

  it("wraps every command under sandbox-exec when Seatbelt is active", () => {
    const result = wrapSpawnForSeatbelt({
      command: "cargo",
      args: ["test"],
      capability: {
        softOnly: false,
        isolationMode: "macos-seatbelt",
        sandboxExecPath: SANDBOX_EXEC_PATH,
      },
      profilePath: "/tmp/projectos-seatbelt/profile-abc.sb",
    });
    expect(result.wrapped).toBe(true);
    expect(result.command).toBe(SANDBOX_EXEC_PATH);
    expect(result.args).toEqual([
      "-f",
      "/tmp/projectos-seatbelt/profile-abc.sb",
      "--",
      "cargo",
      "test",
    ]);
  });

  it("wraps shell scripts and absolute node paths the same way", () => {
    for (const command of ["/bin/bash", "/usr/local/bin/node", "go"]) {
      const result = wrapSpawnForSeatbelt({
        command,
        args: ["script.sh"],
        capability: {
          softOnly: false,
          isolationMode: "macos-seatbelt",
          sandboxExecPath: SANDBOX_EXEC_PATH,
        },
        profilePath: "/tmp/p.sb",
      });
      expect(result.args.slice(0, 4)).toEqual(["-f", "/tmp/p.sb", "--", command]);
    }
  });
});

describe("ensureSeatbeltProfileFile", () => {
  it("writes a reusable .sb file keyed by content digest", () => {
    const profilePath = ensureSeatbeltProfileFile({
      workspaceRoot: "/Users/dev/ws",
      writableRoots: ["/Users/dev/ws", "/tmp"],
      network: "deny-all",
    });
    expect(profilePath.endsWith(".sb")).toBe(true);
    expect(existsSync(profilePath)).toBe(true);
    const again = ensureSeatbeltProfileFile({
      workspaceRoot: "/Users/dev/ws",
      writableRoots: ["/Users/dev/ws", "/tmp"],
      network: "deny-all",
    });
    expect(again).toBe(profilePath);
    const body = readFileSync(profilePath, "utf8");
    expect(body).toContain("(deny default)");
  });
});

describe("macos seatbelt runtime (integration)", () => {
  it("runs under sandbox-exec when available, otherwise skips cleanly", async () => {
    const capability = resolveSandboxCapability();
    if (capability.isolationMode !== "macos-seatbelt" || !capability.sandboxExecPath) {
      // Linux may still have bwrap (softOnly false); only soft-policy requires a reason.
      if (capability.isolationMode === "soft-policy" || capability.isolationMode === "soft") {
        expect(capability.softOnly).toBe(true);
        expect(capability.fallbackReason).toBeTruthy();
      } else {
        expect(capability.isolationMode).toBe("linux-bwrap");
        expect(capability.softOnly).toBe(false);
      }
      return;
    }

    const { spawnSync } = await import("node:child_process");
    const root = mkdtempSync(join(tmpdir(), "pos-seatbelt-int-"));
    try {
      const profilePath = ensureSeatbeltProfileFile({
        workspaceRoot: root,
        writableRoots: [root],
        network: "deny-all",
      });
      const inside = join(root, "ok.txt");
      const allowed = spawnSync(
        capability.sandboxExecPath,
        ["-f", profilePath, "--", "sh", "-c", `echo ok > "${inside}"`],
        { encoding: "utf8" },
      );
      expect(allowed.status).toBe(0);
      expect(readFileSync(inside, "utf8").trim()).toBe("ok");

      const outside = join(tmpdir(), `pos-seatbelt-escape-${Date.now()}.txt`);
      const denied = spawnSync(
        capability.sandboxExecPath,
        ["-f", profilePath, "--", "sh", "-c", `echo escaped > "${outside}"`],
        { encoding: "utf8" },
      );
      expect(denied.status).not.toBe(0);
      expect(existsSync(outside)).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
