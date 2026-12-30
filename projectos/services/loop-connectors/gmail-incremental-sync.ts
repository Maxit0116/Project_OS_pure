/**
 * Product path: persist Gmail incremental-sync cursor + invoke `gmailIncrementalSync`.
 *
 * Online-only; NOT a 24/7 poller. LocalApi wires this for manual triggers and
 * scheduled Loop runs. Unit tests inject scripted transport — no live Google
 * credentials required.
 */
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import type { ConnectorDedupState } from "../loop-connector-recover-dedup.js";
import type { ConnectorDispatchContext } from "./dispatch.js";
import type { LoopCredentialRef } from "./types.js";
import { gmailIncrementalSync } from "./adapters/gmail.js";

export const GMAIL_SYNC_STATE_RELATIVE_PATH = join(
  ".projectos",
  "loop-gmail-sync-state.json",
);

export type GmailSyncStateFile = {
  version: 1;
  /** Per credentialRefId sync cursor / seen ids. */
  byCredential: Record<
    string,
    {
      seenIds: string[];
      cursor?: string;
      updatedAt: string;
      lastMode?: "history" | "full_resync";
      lastNovelCount?: number;
    }
  >;
};

function emptyState(): GmailSyncStateFile {
  return { version: 1, byCredential: {} };
}

function statePath(workspaceRoot: string): string {
  return join(workspaceRoot, GMAIL_SYNC_STATE_RELATIVE_PATH);
}

export function loadGmailSyncState(workspaceRoot: string): GmailSyncStateFile {
  const path = statePath(workspaceRoot);
  if (!existsSync(path)) return emptyState();
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as GmailSyncStateFile;
    if (raw?.version !== 1 || !raw.byCredential || typeof raw.byCredential !== "object") {
      return emptyState();
    }
    return { version: 1, byCredential: raw.byCredential };
  } catch {
    return emptyState();
  }
}

export function saveGmailSyncState(
  workspaceRoot: string,
  state: GmailSyncStateFile,
): void {
  const path = statePath(workspaceRoot);
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, "utf8");
  renameSync(tmp, path);
}

export function readGmailSyncCursor(
  workspaceRoot: string,
  credentialRefId: string,
): ConnectorDedupState {
  const entry = loadGmailSyncState(workspaceRoot).byCredential[credentialRefId];
  if (!entry) return { seenIds: [] };
  return {
    seenIds: Array.isArray(entry.seenIds) ? entry.seenIds.filter((id) => typeof id === "string") : [],
    ...(typeof entry.cursor === "string" && entry.cursor
      ? { cursor: entry.cursor }
      : {}),
  };
}

export function writeGmailSyncCursor(
  workspaceRoot: string,
  credentialRefId: string,
  dedup: ConnectorDedupState,
  meta?: { mode?: "history" | "full_resync"; novelCount?: number },
): GmailSyncStateFile {
  const state = loadGmailSyncState(workspaceRoot);
  state.byCredential[credentialRefId] = {
    seenIds: dedup.seenIds.slice(-5_000),
    ...(dedup.cursor ? { cursor: dedup.cursor } : {}),
    updatedAt: new Date().toISOString(),
    ...(meta?.mode ? { lastMode: meta.mode } : {}),
    ...(meta?.novelCount != null ? { lastNovelCount: meta.novelCount } : {}),
  };
  saveGmailSyncState(workspaceRoot, state);
  return state;
}

export type RunGmailIncrementalSyncInput = {
  workspaceRoot: string;
  credential: LoopCredentialRef;
  idempotencyKey: string;
  /** Optional override; defaults to persisted cursor for credential. */
  startHistoryId?: string;
  accessToken?: string;
  signal?: AbortSignal;
  resyncQuery?: string;
  maxResults?: number;
  /**
   * When false, do not read/write `.projectos/loop-gmail-sync-state.json`
   * (caller supplies / receives dedup only). Default true.
   */
  persistCursor?: boolean;
  /** Seed dedup when persistCursor is false or for tests. */
  dedup?: ConnectorDedupState;
};

/**
 * Run product incremental sync and persist the updated cursor when enabled.
 * Transport comes from ConnectorDispatchContext (scripted in unit tests).
 */
export async function runGmailIncrementalSync(
  input: RunGmailIncrementalSyncInput,
  ctx: ConnectorDispatchContext,
): Promise<
  Awaited<ReturnType<typeof gmailIncrementalSync>> & {
    persisted?: { cursor?: string; seenCount: number };
  }
> {
  const persist = input.persistCursor !== false;
  const credentialId = input.credential.credentialId;
  const loaded = persist
    ? readGmailSyncCursor(input.workspaceRoot, credentialId)
    : (input.dedup ?? { seenIds: [] });
  const dedup: ConnectorDedupState = input.dedup
    ? {
        seenIds: input.dedup.seenIds,
        ...(input.dedup.cursor ? { cursor: input.dedup.cursor } : {}),
      }
    : loaded;
  const startHistoryId =
    input.startHistoryId?.trim() ||
    dedup.cursor?.trim() ||
    undefined;

  const result = await gmailIncrementalSync(
    {
      ...(startHistoryId ? { startHistoryId } : {}),
      credential: input.credential,
      idempotencyKey: input.idempotencyKey,
      ...(input.accessToken ? { accessToken: input.accessToken } : {}),
      ...(input.signal ? { signal: input.signal } : {}),
      dedup,
      ...(input.resyncQuery ? { resyncQuery: input.resyncQuery } : {}),
      ...(input.maxResults != null ? { maxResults: input.maxResults } : {}),
    },
    ctx,
  );

  if (!result.ok) return result;

  if (persist) {
    writeGmailSyncCursor(input.workspaceRoot, credentialId, result.data.dedup, {
      mode: result.data.mode,
      novelCount: result.data.novelMessageIds.length,
    });
  }

  return {
    ...result,
    persisted: {
      ...(result.data.dedup.cursor ? { cursor: result.data.dedup.cursor } : {}),
      seenCount: result.data.dedup.seenIds.length,
    },
  };
}
