import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

import { CODE_GRAPH_ENGINE_VERSION } from "../../contracts/code-graph.js";

export interface CodeGraphRuntime {
  nodePath: string;
  libraryPath: string;
  bundleRoot: string;
  source: "env" | "resources" | "node_modules" | "cache" | "host";
}

const require = createRequire(import.meta.url);

export function platformTarget(
  platform = process.platform,
  arch = process.arch,
): string {
  return `${platform}-${arch}`;
}

export function resolveCodeGraphRuntime(): CodeGraphRuntime | null {
  const target = platformTarget();
  const candidates = runtimeBundleCandidates(target);
  for (const candidate of candidates) {
    const runtime = runtimeFromBundle(candidate.root, candidate.source);
    if (runtime) return runtime;
  }
  if (isPackagedCodeGraphHost()) return null;
  const libraryPath = resolveLibraryPath(target);
  if (libraryPath && hostNodeSupportsSqlite()) {
    return {
      nodePath: process.execPath.includes("Electron") || process.versions.electron
        ? "node"
        : process.execPath,
      libraryPath,
      bundleRoot: dirname(dirname(dirname(libraryPath))),
      source: "host",
    };
  }
  return null;
}

export function resolveSidecarScript(): string | null {
  return firstExisting(sidecarCandidates("sidecar.cjs"));
}

export function resolveSyncBridgeWorker(): string | null {
  return firstExisting(sidecarCandidates("sync-bridge-worker.cjs"));
}

export function hostNodeSupportsSqlite(): boolean {
  const version = process.versions.node;
  const [major, minor] = version.split(".").map((part) => Number(part));
  if (!major || major < 22) return false;
  if (major === 22 && (minor ?? 0) < 5) return false;
  return true;
}

function runtimeBundleCandidates(target: string): Array<{ root: string; source: CodeGraphRuntime["source"] }> {
  const roots: Array<{ root: string; source: CodeGraphRuntime["source"] }> = [];
  if (process.env.PROJECTOS_CODEGRAPH_RUNTIME) {
    roots.push({ root: process.env.PROJECTOS_CODEGRAPH_RUNTIME, source: "env" });
  }
  const resourcesPath = electronResourcesPath();
  if (resourcesPath) {
    roots.push({ root: join(resourcesPath, `codegraph-runtime-${target}`), source: "resources" });
    roots.push({ root: join(resourcesPath, "codegraph-runtime"), source: "resources" });
  }
  if (isPackagedCodeGraphHost()) return roots;
  const pkg = `@colbymchenry/codegraph-${target}`;
  try {
    roots.push({ root: dirname(require.resolve(`${pkg}/package.json`)), source: "node_modules" });
  } catch {
    /* optional platform package may be absent */
  }
  for (const start of searchStarts()) {
    roots.push({
      root: join(start, "node_modules", "@colbymchenry", `codegraph-${target}`),
      source: "node_modules",
    });
  }
  roots.push({
    root: join(
      process.env.CODEGRAPH_INSTALL_DIR || join(homedir(), ".codegraph"),
      "bundles",
      `${target}-${CODE_GRAPH_ENGINE_VERSION}`,
    ),
    source: "cache",
  });
  return roots;
}

/** Packaged apps ship sidecar scripts next to app.asar. Dev Electron does not. */
export function isPackagedCodeGraphHost(): boolean {
  const resourcesPath = electronResourcesPath();
  if (!resourcesPath) return false;
  return existsSync(join(resourcesPath, "app.asar"))
    && existsSync(join(resourcesPath, "code-graph", "sidecar.cjs"));
}

function runtimeFromBundle(
  root: string,
  source: CodeGraphRuntime["source"],
): CodeGraphRuntime | null {
  const nodeName = process.platform === "win32" ? "node.exe" : "node";
  const nodePath = join(root, nodeName);
  const libraryPath = join(root, "lib", "dist", "index.js");
  if (!existsSync(nodePath) || !existsSync(libraryPath)) return null;
  return { nodePath, libraryPath, bundleRoot: root, source };
}

function resolveLibraryPath(target: string): string | null {
  try {
    return require.resolve(`@colbymchenry/codegraph-${target}/lib/dist/index.js`);
  } catch {
    /* fall through */
  }
  for (const candidate of runtimeBundleCandidates(target)) {
    const libraryPath = join(candidate.root, "lib", "dist", "index.js");
    if (existsSync(libraryPath)) return libraryPath;
  }
  return null;
}

function sidecarCandidates(fileName: string): string[] {
  const candidates: string[] = [];
  if (fileName === "sidecar.cjs" && process.env.PROJECTOS_CODEGRAPH_SIDECAR) {
    candidates.push(process.env.PROJECTOS_CODEGRAPH_SIDECAR);
  }
  try {
    candidates.push(fileURLToPath(new URL(`./${fileName}`, import.meta.url)));
  } catch {
    /* bundled environments may not support import.meta.url */
  }
  const resourcesPath = electronResourcesPath();
  if (resourcesPath) {
    candidates.push(join(resourcesPath, "code-graph", fileName));
  }
  for (const start of searchStarts()) {
    candidates.push(join(start, "services", "code-graph", fileName));
    candidates.push(join(start, "code-graph", fileName));
  }
  return candidates;
}

function searchStarts(): string[] {
  const starts = [process.cwd()];
  let current = process.cwd();
  for (let i = 0; i < 5; i += 1) {
    current = dirname(current);
    starts.push(current);
  }
  try {
    starts.push(dirname(fileURLToPath(import.meta.url)));
  } catch {
    /* ignore */
  }
  return starts;
}

function electronResourcesPath(): string | null {
  const value = (process as NodeJS.Process & { resourcesPath?: unknown }).resourcesPath;
  return typeof value === "string" && value.length > 0 ? value : null;
}

function firstExisting(paths: readonly string[]): string | null {
  for (const path of paths) {
    if (path && existsSync(path)) return path;
  }
  return null;
}

export function probeNodeBinary(nodePath: string): { ok: boolean; reason: string | null } {
  const result = spawnSync(nodePath, ["--version"], {
    encoding: "utf8",
    timeout: 4_000,
  });
  if (result.error) return { ok: false, reason: result.error.message };
  if (result.status !== 0) {
    return { ok: false, reason: `node exited ${result.status ?? result.signal ?? "unknown"}` };
  }
  return { ok: true, reason: null };
}
