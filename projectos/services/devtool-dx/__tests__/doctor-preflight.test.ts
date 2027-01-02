import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { runDoctorPreflight } from "../doctor-preflight.js";

describe("runDoctorPreflight", () => {
  it("returns a structured green report under injected healthy probes", () => {
    const root = mkdtempSync(join(tmpdir(), "pos-doctor-ok-"));
    mkdirSync(join(root, ".projectos"), { recursive: true });
    let t = 1_000;
    const report = runDoctorPreflight({
      workspaceRoot: root,
      now: () => {
        t += 5;
        return t;
      },
      env: { PATH: "/usr/bin" },
      platform: "linux",
      probes: {
        nodeVersion: () => "20.11.0",
        binaries: {
          which: (bin) =>
            bin === "git" || bin === "rg" || bin === "bwrap"
              ? `/usr/bin/${bin}`
              : undefined,
        },
        gitState: () => ({
          binaryPath: "/usr/bin/git",
          isRepo: true,
          dirty: false,
          head: "main",
          detail: "clean worktree",
        }),
        disk: {
          freeBytes: () => 10 * 1024 * 1024 * 1024,
        },
        sandbox: () => ({
          ready: true,
          binary: "/usr/bin/bwrap",
          isolationMode: "linux-bwrap",
          detail: "bwrap ready",
        }),
        providerReachability: () => ({
          ok: true,
          detail: "provider ok",
          latencyMs: 12,
        }),
      },
    });

    expect(report.overall).toBe("green");
    expect(report.elapsedMs).toBeGreaterThan(0);
    expect(report.elapsedMs).toBeLessThan(3000);
    expect(report.checks.map((c) => c.id)).toEqual([
      "node",
      "git",
      "rg",
      "sandbox",
      "disk-workspace",
      "disk-projectos",
      "proxy",
      "provider",
    ]);
    expect(report.checks.every((c) => c.status === "green")).toBe(true);
  });

  it("marks node red and attaches a one-line fix command", () => {
    const root = mkdtempSync(join(tmpdir(), "pos-doctor-node-"));
    mkdirSync(join(root, ".projectos"), { recursive: true });
    const report = runDoctorPreflight({
      workspaceRoot: root,
      minNodeMajor: 18,
      probes: {
        nodeVersion: () => "16.20.0",
        binaries: { which: () => undefined },
        gitState: () => ({ isRepo: false, detail: "git binary not found on PATH" }),
        disk: { freeBytes: () => 5 * 1024 * 1024 * 1024 },
        sandbox: () => ({
          ready: false,
          isolationMode: "soft-policy",
          detail: "bwrap missing",
        }),
      },
      platform: "linux",
      env: {},
    });
    const node = report.checks.find((c) => c.id === "node");
    expect(node?.status).toBe("red");
    expect(node?.fixCommand).toContain("nvm install 18");
    expect(report.overall).toBe("red");
  });

  it("flags malformed proxy env as yellow with a fix command", () => {
    const root = mkdtempSync(join(tmpdir(), "pos-doctor-proxy-"));
    mkdirSync(join(root, ".projectos"), { recursive: true });
    const report = runDoctorPreflight({
      workspaceRoot: root,
      env: {
        HTTPS_PROXY: "127.0.0.1:7890",
        PATH: "/usr/bin",
      },
      platform: "linux",
      probes: {
        nodeVersion: () => "22.0.0",
        binaries: {
          which: (bin) => (bin === "git" || bin === "rg" ? `/bin/${bin}` : undefined),
        },
        gitState: () => ({
          binaryPath: "/bin/git",
          isRepo: true,
          dirty: false,
        }),
        disk: { freeBytes: () => 8 * 1024 * 1024 * 1024 },
        sandbox: () => ({
          ready: true,
          isolationMode: "linux-bwrap",
          detail: "ok",
        }),
      },
    });
    const proxy = report.checks.find((c) => c.id === "proxy");
    expect(proxy?.status).toBe("yellow");
    expect(proxy?.detail).toMatch(/scheme/i);
    expect(proxy?.fixCommand).toBeTruthy();
    expect(report.overall).toBe("yellow");
  });

  it("warns on low disk and missing .projectos", () => {
    const root = mkdtempSync(join(tmpdir(), "pos-doctor-disk-"));
    const report = runDoctorPreflight({
      workspaceRoot: root,
      diskWarnBytes: 2 * 1024 * 1024 * 1024,
      diskFailBytes: 100 * 1024 * 1024,
      platform: "darwin",
      probes: {
        nodeVersion: () => "20.0.0",
        binaries: { which: (bin) => `/usr/bin/${bin}` },
        gitState: () => ({
          binaryPath: "/usr/bin/git",
          isRepo: true,
          dirty: true,
          detail: "worktree has uncommitted changes",
        }),
        disk: {
          freeBytes: () => 500 * 1024 * 1024,
        },
        sandbox: () => ({
          ready: false,
          isolationMode: "soft-policy",
          detail: "sandbox-exec missing",
        }),
      },
      env: {},
    });
    expect(report.checks.find((c) => c.id === "disk-workspace")?.status).toBe(
      "yellow",
    );
    expect(report.checks.find((c) => c.id === "disk-projectos")?.status).toBe(
      "yellow",
    );
    expect(report.checks.find((c) => c.id === "sandbox")?.status).toBe("red");
    expect(report.checks.find((c) => c.id === "sandbox")?.fixCommand).toContain(
      "sandbox-exec",
    );
    expect(report.overall).toBe("red");
  });

  it("invokes the injectable provider hook and surfaces failure", () => {
    const root = mkdtempSync(join(tmpdir(), "pos-doctor-prov-"));
    mkdirSync(join(root, ".projectos"), { recursive: true });
    writeFileSync(join(root, ".projectos", "keep"), "x", "utf8");
    const report = runDoctorPreflight({
      workspaceRoot: root,
      probes: {
        nodeVersion: () => "20.0.0",
        binaries: { which: () => "/usr/bin/x" },
        gitState: () => ({ binaryPath: "/usr/bin/git", isRepo: true }),
        disk: { freeBytes: () => 9 * 1024 * 1024 * 1024 },
        sandbox: () => ({
          ready: true,
          isolationMode: "linux-bwrap",
          detail: "ok",
        }),
        providerReachability: () => ({
          ok: false,
          detail: "connection refused",
        }),
      },
      platform: "linux",
      env: {},
    });
    const provider = report.checks.find((c) => c.id === "provider");
    expect(provider?.status).toBe("red");
    expect(provider?.fixCommand).toBeTruthy();
    expect(report.overall).toBe("red");
  });
});
