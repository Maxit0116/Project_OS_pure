import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { isPackagedCodeGraphHost, platformTarget, resolveCodeGraphRuntime } from "./runtime.js";

const proc = process as NodeJS.Process & { resourcesPath?: string };
const originalResourcesPath = proc.resourcesPath;
const originalRuntime = process.env.PROJECTOS_CODEGRAPH_RUNTIME;
const temps: string[] = [];

afterEach(() => {
  if (originalResourcesPath === undefined) Reflect.deleteProperty(proc, "resourcesPath");
  else proc.resourcesPath = originalResourcesPath;
  if (originalRuntime === undefined) Reflect.deleteProperty(process.env, "PROJECTOS_CODEGRAPH_RUNTIME");
  else process.env.PROJECTOS_CODEGRAPH_RUNTIME = originalRuntime;
  for (const root of temps.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("code graph runtime", () => {
  it("names the current platform bundle", () => {
    expect(platformTarget("darwin", "arm64")).toBe("darwin-arm64");
    expect(platformTarget("darwin", "x64")).toBe("darwin-x64");
  });

  it("resolves the installed host runtime or returns null without throwing", () => {
    const runtime = resolveCodeGraphRuntime();
    if (!runtime) {
      expect(runtime).toBeNull();
      return;
    }
    expect(runtime.nodePath.length).toBeGreaterThan(0);
    expect(runtime.libraryPath).toContain("lib/dist/index.js");
  });

  it("does not walk host node_modules when a packaged app is missing its runtime", () => {
    const resources = fakePackagedResources();
    proc.resourcesPath = resources;
    delete process.env.PROJECTOS_CODEGRAPH_RUNTIME;
    expect(isPackagedCodeGraphHost()).toBe(true);
    expect(resolveCodeGraphRuntime()).toBeNull();
  });

  it("uses the packaged runtime when it is present", () => {
    const resources = fakePackagedResources();
    const runtimeRoot = join(resources, "codegraph-runtime");
    mkdirSync(join(runtimeRoot, "lib", "dist"), { recursive: true });
    writeFileSync(join(runtimeRoot, process.platform === "win32" ? "node.exe" : "node"), "");
    writeFileSync(join(runtimeRoot, "lib", "dist", "index.js"), "export {}\n");
    proc.resourcesPath = resources;
    delete process.env.PROJECTOS_CODEGRAPH_RUNTIME;
    const runtime = resolveCodeGraphRuntime();
    expect(runtime?.source).toBe("resources");
    expect(runtime?.bundleRoot).toBe(runtimeRoot);
  });
});

function fakePackagedResources(): string {
  const root = mkdtempSync(join(tmpdir(), "projectos-packaged-runtime-"));
  temps.push(root);
  mkdirSync(join(root, "code-graph"), { recursive: true });
  writeFileSync(join(root, "app.asar"), "");
  writeFileSync(join(root, "code-graph", "sidecar.cjs"), "");
  return root;
}
