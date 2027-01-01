/**
 * Durable external-CLI session resume store (Path C V10-3).
 *
 * Persists `{ adapter, workspaceRoot, externalSessionId, lastRunAt, lastStatus }`
 * under `<workspace>/.projectos/runtime-sessions.json` with an atomic replace so
 * interrupted Claude Code / Codex / ACP sessions can resume via `--resume` /
 * `session/load` after process restarts.
 */
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import {
  createDurableFilePersistencePrimitives,
  writeDurableTextReplacing,
} from "../../../persistence/durable-file.js";
import {
  ACP_RUNTIME_ID,
  CLAUDE_CODE_RUNTIME_ID,
  CODEX_RUNTIME_ID,
  GROK_BUILD_RUNTIME_ID,
  type CodingEngineId,
} from "./types.js";

export const RUNTIME_SESSIONS_SCHEMA_VERSION = 1 as const;
export const RUNTIME_SESSIONS_RELATIVE_PATH = join(
  ".projectos",
  "runtime-sessions.json",
);

/** Adapters that participate in durable external session resume. */
export type RuntimeSessionAdapterId =
  | typeof CLAUDE_CODE_RUNTIME_ID
  | typeof CODEX_RUNTIME_ID
  | typeof ACP_RUNTIME_ID
  | typeof GROK_BUILD_RUNTIME_ID;

export type RuntimeSessionStatus =
  | "ok"
  | "error"
  | "cancelled"
  | "timed_out"
  | "running";

/**
 * X8-B durable checkpoint cursor for disconnect-resume. Tracks how far the
 * normalized stream progressed so a retry can report diagnostics and keep
 * the same external session id.
 */
export interface RuntimeSessionCheckpoint {
  eventCount: number;
  sessionId?: string;
  lastToolCallId?: string;
  lastProgressMessage?: string;
  updatedAt: string;
}

export interface RuntimeSessionRecord {
  adapter: RuntimeSessionAdapterId;
  workspaceRoot: string;
  externalSessionId: string;
  lastRunAt: string;
  lastStatus: RuntimeSessionStatus;
  /** Optional X8-B stream checkpoint cursor. */
  checkpoint?: RuntimeSessionCheckpoint;
}

export interface RuntimeSessionStoreFile {
  version: typeof RUNTIME_SESSIONS_SCHEMA_VERSION;
  sessions: RuntimeSessionRecord[];
}

const persistence = createDurableFilePersistencePrimitives();

const SESSION_ADAPTER_IDS = new Set<string>([
  CLAUDE_CODE_RUNTIME_ID,
  CODEX_RUNTIME_ID,
  ACP_RUNTIME_ID,
  GROK_BUILD_RUNTIME_ID,
]);

export function isRuntimeSessionAdapterId(
  value: string,
): value is RuntimeSessionAdapterId {
  return SESSION_ADAPTER_IDS.has(value);
}

export function runtimeSessionsPath(workspaceRoot: string): string {
  return join(workspaceRoot, RUNTIME_SESSIONS_RELATIVE_PATH);
}

function emptyStore(): RuntimeSessionStoreFile {
  return { version: RUNTIME_SESSIONS_SCHEMA_VERSION, sessions: [] };
}

function normalizeWorkspaceRoot(workspaceRoot: string): string {
  return workspaceRoot.replace(/[/\\]+$/u, "") || workspaceRoot;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function parseRecord(raw: unknown): RuntimeSessionRecord | undefined {
  const row = asRecord(raw);
  if (!row) return undefined;
  const adapter = typeof row.adapter === "string" ? row.adapter : "";
  if (!isRuntimeSessionAdapterId(adapter)) return undefined;
  const workspaceRoot =
    typeof row.workspaceRoot === "string" ? row.workspaceRoot.trim() : "";
  const externalSessionId =
    typeof row.externalSessionId === "string"
      ? row.externalSessionId.trim()
      : "";
  const lastRunAt =
    typeof row.lastRunAt === "string" ? row.lastRunAt : new Date(0).toISOString();
  const lastStatus =
    typeof row.lastStatus === "string" ? row.lastStatus : "error";
  if (!workspaceRoot || !externalSessionId) return undefined;
  if (
    lastStatus !== "ok" &&
    lastStatus !== "error" &&
    lastStatus !== "cancelled" &&
    lastStatus !== "timed_out" &&
    lastStatus !== "running"
  ) {
    return undefined;
  }
  const checkpointRaw = asRecord(row.checkpoint);
  let checkpoint: RuntimeSessionCheckpoint | undefined;
  if (checkpointRaw) {
    const eventCount = asNumber(checkpointRaw.eventCount) ?? 0;
    const updatedAt =
      typeof checkpointRaw.updatedAt === "string"
        ? checkpointRaw.updatedAt
        : new Date(0).toISOString();
    const sessionId =
      typeof checkpointRaw.sessionId === "string"
        ? checkpointRaw.sessionId.trim()
        : undefined;
    const lastToolCallId =
      typeof checkpointRaw.lastToolCallId === "string"
        ? checkpointRaw.lastToolCallId.trim()
        : undefined;
    const lastProgressMessage =
      typeof checkpointRaw.lastProgressMessage === "string"
        ? checkpointRaw.lastProgressMessage
        : undefined;
    checkpoint = {
      eventCount,
      updatedAt,
      ...(sessionId ? { sessionId } : {}),
      ...(lastToolCallId ? { lastToolCallId } : {}),
      ...(lastProgressMessage ? { lastProgressMessage } : {}),
    };
  }
  return {
    adapter,
    workspaceRoot: normalizeWorkspaceRoot(workspaceRoot),
    externalSessionId,
    lastRunAt,
    lastStatus,
    ...(checkpoint ? { checkpoint } : {}),
  };
}

function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function loadRuntimeSessionStore(
  workspaceRoot: string,
): RuntimeSessionStoreFile {
  const path = runtimeSessionsPath(workspaceRoot);
  if (!existsSync(path)) return emptyStore();
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
    const doc = asRecord(raw);
    if (!doc) return emptyStore();
    const sessions = Array.isArray(doc.sessions)
      ? doc.sessions
          .map(parseRecord)
          .filter((row): row is RuntimeSessionRecord => row !== undefined)
      : [];
    return { version: RUNTIME_SESSIONS_SCHEMA_VERSION, sessions };
  } catch {
    return emptyStore();
  }
}

export function saveRuntimeSessionStore(
  workspaceRoot: string,
  store: RuntimeSessionStoreFile,
): void {
  const root = normalizeWorkspaceRoot(workspaceRoot);
  const dir = join(root, ".projectos");
  mkdirSync(dir, { recursive: true });
  const normalized: RuntimeSessionStoreFile = {
    version: RUNTIME_SESSIONS_SCHEMA_VERSION,
    sessions: store.sessions.map((row) => ({
      ...row,
      workspaceRoot: normalizeWorkspaceRoot(row.workspaceRoot),
    })),
  };
  writeDurableTextReplacing(
    runtimeSessionsPath(root),
    `${JSON.stringify(normalized, null, 2)}\n`,
    persistence,
  );
}

export function lookupRuntimeSession(
  workspaceRoot: string,
  adapter: RuntimeSessionAdapterId | CodingEngineId,
): RuntimeSessionRecord | undefined {
  if (!isRuntimeSessionAdapterId(adapter)) return undefined;
  const root = normalizeWorkspaceRoot(workspaceRoot);
  const store = loadRuntimeSessionStore(root);
  return store.sessions.find(
    (row) =>
      row.adapter === adapter &&
      normalizeWorkspaceRoot(row.workspaceRoot) === root,
  );
}

export function upsertRuntimeSession(
  workspaceRoot: string,
  record: RuntimeSessionRecord,
): RuntimeSessionRecord {
  const root = normalizeWorkspaceRoot(workspaceRoot);
  const next: RuntimeSessionRecord = {
    ...record,
    workspaceRoot: root,
    externalSessionId: record.externalSessionId.trim(),
  };
  if (!next.externalSessionId) {
    throw new Error("Runtime session resume requires a non-empty externalSessionId");
  }
  const store = loadRuntimeSessionStore(root);
  const idx = store.sessions.findIndex(
    (row) =>
      row.adapter === next.adapter &&
      normalizeWorkspaceRoot(row.workspaceRoot) === root,
  );
  if (idx >= 0) store.sessions[idx] = next;
  else store.sessions.push(next);
  saveRuntimeSessionStore(root, store);
  return next;
}

export function clearRuntimeSession(
  workspaceRoot: string,
  adapter: RuntimeSessionAdapterId,
): boolean {
  const root = normalizeWorkspaceRoot(workspaceRoot);
  const store = loadRuntimeSessionStore(root);
  const before = store.sessions.length;
  store.sessions = store.sessions.filter(
    (row) =>
      !(
        row.adapter === adapter &&
        normalizeWorkspaceRoot(row.workspaceRoot) === root
      ),
  );
  if (store.sessions.length === before) return false;
  saveRuntimeSessionStore(root, store);
  return true;
}

export function statusFromRunFlags(flags: {
  ok: boolean;
  cancelled: boolean;
  timedOut: boolean;
}): RuntimeSessionStatus {
  if (flags.timedOut) return "timed_out";
  if (flags.cancelled) return "cancelled";
  if (flags.ok) return "ok";
  return "error";
}

/**
 * Resolve a resume id: explicit input wins; otherwise load the durable store.
 */
export function resolvePersistedSessionId(input: {
  workspaceRoot: string;
  adapter: RuntimeSessionAdapterId;
  sessionId?: string;
  persistSessions?: boolean;
}): string | undefined {
  const explicit = input.sessionId?.trim();
  if (explicit) return explicit;
  if (input.persistSessions === false) return undefined;
  return lookupRuntimeSession(input.workspaceRoot, input.adapter)
    ?.externalSessionId;
}

/**
 * Persist a completed run's external session id (no-op when disabled / missing).
 */
export function persistCompletedSession(input: {
  workspaceRoot: string;
  adapter: RuntimeSessionAdapterId;
  sessionId?: string;
  ok: boolean;
  cancelled: boolean;
  timedOut: boolean;
  persistSessions?: boolean;
  checkpoint?: RuntimeSessionCheckpoint;
}): RuntimeSessionRecord | undefined {
  if (input.persistSessions === false) return undefined;
  const externalSessionId = input.sessionId?.trim();
  if (!externalSessionId) return undefined;
  const existing = lookupRuntimeSession(input.workspaceRoot, input.adapter);
  return upsertRuntimeSession(input.workspaceRoot, {
    adapter: input.adapter,
    workspaceRoot: input.workspaceRoot,
    externalSessionId,
    lastRunAt: new Date().toISOString(),
    lastStatus: statusFromRunFlags(input),
    ...(input.checkpoint
      ? { checkpoint: input.checkpoint }
      : existing?.checkpoint
        ? { checkpoint: existing.checkpoint }
        : {}),
  });
}

/**
 * Upsert only the checkpoint cursor (keeps externalSessionId / status).
 * Creates a `running` row when none exists yet.
 */
export function persistCheckpointCursor(input: {
  workspaceRoot: string;
  adapter: RuntimeSessionAdapterId;
  sessionId: string;
  checkpoint: RuntimeSessionCheckpoint;
  status?: RuntimeSessionStatus;
  persistSessions?: boolean;
}): RuntimeSessionRecord | undefined {
  if (input.persistSessions === false) return undefined;
  const externalSessionId = input.sessionId.trim();
  if (!externalSessionId) return undefined;
  const existing = lookupRuntimeSession(input.workspaceRoot, input.adapter);
  return upsertRuntimeSession(input.workspaceRoot, {
    adapter: input.adapter,
    workspaceRoot: input.workspaceRoot,
    externalSessionId,
    lastRunAt: new Date().toISOString(),
    lastStatus: input.status ?? existing?.lastStatus ?? "running",
    checkpoint: {
      ...input.checkpoint,
      sessionId: input.checkpoint.sessionId ?? externalSessionId,
      updatedAt: input.checkpoint.updatedAt || new Date().toISOString(),
    },
  });
}
