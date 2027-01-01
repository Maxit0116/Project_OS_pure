import { spawnSync } from "node:child_process";

import {
  emptyCodeGraphStatus,
  type CodeGraphStatus,
} from "../../contracts/code-graph.js";
import { installCodeGraphRuntimeBackend } from "./adapter.js";
import { codeGraphDisabledByEnv, codeGraphForcedInTest, codeGraphSidecarEnv } from "./env.js";
import {
  hostNodeSupportsSqlite,
  probeNodeBinary,
  resolveCodeGraphRuntime,
  resolveSidecarScript,
  resolveSyncBridgeWorker,
} from "./runtime.js";
import { CodeGraphSyncBridge } from "./sync-bridge.js";

interface Session {
  workspaceRoot: string;
  bridge: CodeGraphSyncBridge | null;
  status: CodeGraphStatus;
  enabled: boolean;
  restarts: number;
}

const sessions = new Map<string, Session>();
const MAX_RESTARTS = 2;

export function isMockWorkspace(workspaceRoot: string): boolean {
  return typeof workspaceRoot === "string" && workspaceRoot.startsWith("mock://");
}

export function shouldAutoStartCodeGraph(): boolean {
  if (codeGraphDisabledByEnv()) return false;
  if (process.env.VITEST && !codeGraphForcedInTest()) return false;
  return true;
}

export function startCodeGraphWorkspace(input: {
  workspaceRoot: string;
  enabled?: boolean;
}): CodeGraphStatus {
  if (isMockWorkspace(input.workspaceRoot)) {
    return emptyCodeGraphStatus("mock workspace");
  }
  const enabled = input.enabled !== false && !codeGraphDisabledByEnv();
  const existing = sessions.get(input.workspaceRoot);
  if (existing?.bridge?.ready) {
    existing.enabled = enabled;
    return refreshStatus(existing);
  }
  if (!enabled) {
    const status = { ...emptyCodeGraphStatus("disabled"), enabled: false };
    sessions.set(input.workspaceRoot, {
      workspaceRoot: input.workspaceRoot,
      bridge: null,
      status,
      enabled: false,
      restarts: 0,
    });
    return status;
  }
  return launchSession(input.workspaceRoot, existing?.restarts ?? 0);
}

export async function startCodeGraphWorkspaceAsync(input: {
  workspaceRoot: string;
  enabled?: boolean;
}): Promise<CodeGraphStatus> {
  if (isMockWorkspace(input.workspaceRoot)) {
    return emptyCodeGraphStatus("mock workspace");
  }
  const enabled = input.enabled !== false && !codeGraphDisabledByEnv();
  const existing = sessions.get(input.workspaceRoot);
  if (existing?.bridge?.ready) {
    existing.enabled = enabled;
    return refreshStatus(existing);
  }
  if (!enabled) {
    const status = { ...emptyCodeGraphStatus("disabled"), enabled: false };
    sessions.set(input.workspaceRoot, {
      workspaceRoot: input.workspaceRoot,
      bridge: null,
      status,
      enabled: false,
      restarts: 0,
    });
    return status;
  }
  return launchSessionAsync(input.workspaceRoot, existing?.restarts ?? 0);
}

export function stopCodeGraphWorkspace(workspaceRoot: string): void {
  const session = sessions.get(workspaceRoot);
  if (!session) return;
  session.bridge?.stop();
  sessions.delete(workspaceRoot);
}

export function stopAllCodeGraphWorkspaces(): void {
  for (const root of [...sessions.keys()]) stopCodeGraphWorkspace(root);
}

export function getCodeGraphSessionStatus(workspaceRoot: string): CodeGraphStatus {
  if (typeof workspaceRoot !== "string" || workspaceRoot.length === 0) {
    return emptyCodeGraphStatus(null);
  }
  if (isMockWorkspace(workspaceRoot)) return emptyCodeGraphStatus("mock workspace");
  const session = sessions.get(workspaceRoot);
  if (!session) return emptyCodeGraphStatus(null);
  return refreshStatus(session);
}

export function queryCodeGraph(
  workspaceRoot: string,
  method: string,
  params: Record<string, unknown> = {},
  timeoutMs = 2_000,
): unknown | null {
  const session = sessions.get(workspaceRoot);
  if (!session?.enabled || !session.bridge?.ready) return null;
  const response = session.bridge.call(method, params, timeoutMs);
  if (!response.ok) {
    if (response.code === "NOT_READY" || response.error === "indexing") return null;
    session.status = {
      ...session.status,
      available: false,
      backend: "legacy",
      failureReason: response.error ?? "query failed",
    };
    maybeRestart(session);
    return null;
  }
  return response.result ?? null;
}

export function rebuildCodeGraphWorkspace(workspaceRoot: string): CodeGraphStatus {
  const session = sessions.get(workspaceRoot);
  if (!session?.bridge?.ready) {
    return startCodeGraphWorkspace({ workspaceRoot, enabled: true });
  }
  const response = session.bridge.call("rebuild", {}, 4_000);
  if (!response.ok) {
    session.status = {
      ...emptyCodeGraphStatus(response.error ?? "rebuild failed"),
      enabled: true,
      indexState: "failed",
    };
    return session.status;
  }
  return refreshStatus(session);
}

export function setCodeGraphWorkspaceEnabled(
  workspaceRoot: string,
  enabled: boolean,
): CodeGraphStatus {
  if (!enabled) {
    stopCodeGraphWorkspace(workspaceRoot);
    const status = { ...emptyCodeGraphStatus("disabled"), enabled: false };
    sessions.set(workspaceRoot, {
      workspaceRoot,
      bridge: null,
      status,
      enabled: false,
      restarts: 0,
    });
    return status;
  }
  return startCodeGraphWorkspace({ workspaceRoot, enabled: true });
}

function launchSession(workspaceRoot: string, restarts: number): CodeGraphStatus {
  const runtime = resolveCodeGraphRuntime();
  const sidecar = resolveSidecarScript();
  const worker = resolveSyncBridgeWorker();
  if (!runtime || !sidecar || !worker) {
    const status = emptyCodeGraphStatus("CodeGraph runtime is not installed");
    sessions.set(workspaceRoot, {
      workspaceRoot,
      bridge: null,
      status,
      enabled: true,
      restarts,
    });
    return status;
  }

  const nodePath = pickNodePath(runtime.nodePath);
  if (!nodePath) {
    const status = emptyCodeGraphStatus("CodeGraph runtime could not start");
    sessions.set(workspaceRoot, {
      workspaceRoot,
      bridge: null,
      status,
      enabled: true,
      restarts,
    });
    return status;
  }

  const bridge = new CodeGraphSyncBridge({
    workerPath: worker,
    command: nodePath,
    args: [
      "--liftoff-only",
      "--disable-warning=ExperimentalWarning",
      "--max-semi-space-size=16",
      sidecar,
    ],
    cwd: workspaceRoot,
    env: codeGraphSidecarEnv({
      ...process.env,
      PROJECTOS_CODEGRAPH_ROOT: workspaceRoot,
      PROJECTOS_CODEGRAPH_LIB: runtime.libraryPath,
    }),
  });
  if (!bridge.start()) {
    bridge.stop();
    const status = emptyCodeGraphStatus(bridge.lastError ?? "sidecar failed to start");
    sessions.set(workspaceRoot, {
      workspaceRoot,
      bridge: null,
      status,
      enabled: true,
      restarts,
    });
    return status;
  }
  const session: Session = {
    workspaceRoot,
    bridge,
    status: {
      ...emptyCodeGraphStatus(null),
      enabled: true,
      indexState: "indexing",
      engineVersion: "1.6.7",
    },
    enabled: true,
    restarts,
  };
  sessions.set(workspaceRoot, session);
  return refreshStatus(session);
}

async function launchSessionAsync(
  workspaceRoot: string,
  restarts: number,
): Promise<CodeGraphStatus> {
  const runtime = resolveCodeGraphRuntime();
  const sidecar = resolveSidecarScript();
  const worker = resolveSyncBridgeWorker();
  if (!runtime || !sidecar || !worker) {
    const status = emptyCodeGraphStatus("CodeGraph runtime is not installed");
    sessions.set(workspaceRoot, {
      workspaceRoot,
      bridge: null,
      status,
      enabled: true,
      restarts,
    });
    return status;
  }

  const nodePath = pickNodePath(runtime.nodePath);
  if (!nodePath) {
    const status = emptyCodeGraphStatus("CodeGraph runtime could not start");
    sessions.set(workspaceRoot, {
      workspaceRoot,
      bridge: null,
      status,
      enabled: true,
      restarts,
    });
    return status;
  }

  const bridge = new CodeGraphSyncBridge({
    workerPath: worker,
    command: nodePath,
    args: [
      "--liftoff-only",
      "--disable-warning=ExperimentalWarning",
      "--max-semi-space-size=16",
      sidecar,
    ],
    cwd: workspaceRoot,
    env: codeGraphSidecarEnv({
      ...process.env,
      PROJECTOS_CODEGRAPH_ROOT: workspaceRoot,
      PROJECTOS_CODEGRAPH_LIB: runtime.libraryPath,
    }),
  });
  if (!(await bridge.startAsync())) {
    bridge.stop();
    const status = emptyCodeGraphStatus(bridge.lastError ?? "sidecar failed to start");
    sessions.set(workspaceRoot, {
      workspaceRoot,
      bridge: null,
      status,
      enabled: true,
      restarts,
    });
    return status;
  }
  const session: Session = {
    workspaceRoot,
    bridge,
    status: {
      ...emptyCodeGraphStatus(null),
      enabled: true,
      indexState: "indexing",
      engineVersion: "1.6.7",
    },
    enabled: true,
    restarts,
  };
  sessions.set(workspaceRoot, session);
  return refreshStatus(session);
}

function refreshStatus(session: Session): CodeGraphStatus {
  if (!session.enabled) {
    session.status = { ...emptyCodeGraphStatus("disabled"), enabled: false };
    return session.status;
  }
  if (!session.bridge?.ready) return session.status;
  const response = session.bridge.call("status", {}, 1_500);
  if (!response.ok || !response.result || typeof response.result !== "object") {
    session.status = {
      ...session.status,
      available: false,
      backend: "legacy",
      failureReason: response.error ?? session.status.failureReason,
    };
    return session.status;
  }
  const raw = response.result as Record<string, unknown>;
  const indexState = raw.indexState;
  const ready = raw.available === true && (indexState === "complete" || indexState === "partial");
  session.status = {
    available: ready,
    enabled: true,
    backend: ready ? "codegraph" : "legacy",
    indexState: isIndexState(indexState) ? indexState : "indexing",
    pendingPaths: Array.isArray(raw.pendingPaths)
      ? raw.pendingPaths.filter((item): item is string => typeof item === "string").slice(0, 20_000)
      : [],
    engineVersion: typeof raw.engineVersion === "string" ? raw.engineVersion : "1.6.7",
    extractionVersion: typeof raw.extractionVersion === "number" ? raw.extractionVersion : null,
    rebuildRecommended: raw.rebuildRecommended === true,
    fileCount: typeof raw.fileCount === "number" ? raw.fileCount : 0,
    symbolCount: typeof raw.symbolCount === "number" ? raw.symbolCount : 0,
    edgeCount: typeof raw.edgeCount === "number" ? raw.edgeCount : 0,
    failureReason: typeof raw.failureReason === "string" ? raw.failureReason : null,
    omissions: [],
  };
  return session.status;
}

function maybeRestart(session: Session): void {
  if (session.restarts >= MAX_RESTARTS) return;
  session.bridge?.stop();
  session.bridge = null;
  launchSession(session.workspaceRoot, session.restarts + 1);
}

function pickNodePath(bundledNode: string): string | null {
  const bundled = probeNodeBinary(bundledNode);
  if (bundled.ok) return bundledNode;
  if (process.platform === "darwin") {
    spawnSync("codesign", ["--force", "--sign", "-", bundledNode], { timeout: 8_000 });
    spawnSync("xattr", ["-dr", "com.apple.quarantine", bundledNode], { timeout: 4_000 });
    if (probeNodeBinary(bundledNode).ok) return bundledNode;
  }
  if (hostNodeSupportsSqlite()) {
    const host = process.versions.electron ? "node" : process.execPath;
    if (probeNodeBinary(host).ok) return host;
  }
  return null;
}

function isIndexState(value: unknown): value is CodeGraphStatus["indexState"] {
  return value === "indexing" || value === "complete" || value === "partial" || value === "failed" || value === "absent";
}

let exitHooked = false;
export function hookCodeGraphProcessExit(): void {
  if (exitHooked) return;
  exitHooked = true;
  process.once("exit", () => {
    stopAllCodeGraphWorkspaces();
  });
}

installCodeGraphRuntimeBackend({
  status: getCodeGraphSessionStatus,
  query: (workspaceRoot, method, params) => {
    const timeoutMs = typeof params.timeoutMs === "number" ? params.timeoutMs : undefined;
    const rest = { ...params };
    delete rest.timeoutMs;
    return queryCodeGraph(workspaceRoot, method, rest, timeoutMs);
  },
});
