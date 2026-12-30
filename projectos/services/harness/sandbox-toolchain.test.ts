import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  buildSandboxToolchainEnv,
  discoverToolchainBinDirs,
  isUnderSystemBinPrefix,
  offlineNpmEnvVars,
  resolveProjectOsPackageRoot,
  toolchainDirsNeedingRoBind,
} from "./sandbox-toolchain.js";

describe("sandbox-toolchain (V8-1)", () => {
  it("discovers extra + workspace bin dirs when they exist", () => {
    const root = mkdtempSync(join(tmpdir(), "pos-tc-disc-"));
    const workspaceBin = join(root, "node_modules", ".bin");
    mkdirSync(workspaceBin, { recursive: true });
    const host = mkdtempSync(join(tmpdir(), "pos-tc-host-"));
    const hostBin = join(host, "node_modules", ".bin");
    mkdirSync(hostBin, { recursive: true });

    const dirs = discoverToolchainBinDirs({
      workspaceRoot: root,
      extraReadOnlyBinDirs: [hostBin],
      includeProjectOsToolchain: false,
      searchRoots: [],
    });
    expect(dirs).toContain(workspaceBin);
    expect(dirs).toContain(hostBin);
  });

  it("resolves the projectos package root from this module", () => {
    const root = resolveProjectOsPackageRoot();
    expect(root).toBeTruthy();
    expect(root!.endsWith("projectos") || root!.includes("projectos")).toBe(
      true,
    );
  });

  it("builds PATH prepend + offline npm env when network denied", () => {
    const env = buildSandboxToolchainEnv({
      allowNetwork: false,
      binDirs: ["/host/projectos/node_modules/.bin"],
      baseEnv: { PATH: "/usr/bin", HOME: "/home/dev" },
    });
    expect(env.PATH?.startsWith("/host/projectos/node_modules/.bin")).toBe(
      true,
    );
    expect(env.PATH).toContain("/usr/bin");
    expect(env.npm_config_offline).toBe("true");
    expect(env.npm_config_update_notifier).toBe("false");
    expect(env.npm_config_audit).toBe("false");
    expect(env.npm_config_fund).toBe("false");
    expect(env.HOME).toBe("/home/dev");
  });

  it("omits offline npm knobs when network is allowed", () => {
    const env = buildSandboxToolchainEnv({
      allowNetwork: true,
      binDirs: ["/host/bin"],
      baseEnv: { PATH: "/usr/bin" },
    });
    expect(env.npm_config_offline).toBeUndefined();
    expect(Object.keys(offlineNpmEnvVars()).length).toBe(4);
  });

  it("flags non-system toolchain dirs for explicit --ro-bind", () => {
    const root = mkdtempSync(join(tmpdir(), "pos-tc-ro-"));
    const bin = join(root, "node_modules", ".bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, "tsc"), "#!/bin/sh\necho ok\n", { mode: 0o755 });

    expect(isUnderSystemBinPrefix("/usr/bin")).toBe(true);
    expect(isUnderSystemBinPrefix(bin)).toBe(false);
    expect(toolchainDirsNeedingRoBind([bin, "/usr/bin"])).toEqual([bin]);
  });
});
