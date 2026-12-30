import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  DEFAULT_SESSION_WORKSPACE_PREFS,
  SessionWorkspaceDocSchema,
  SessionWorkspacePrefsSchema,
  applySessionWorkspaceMutation,
  applySessionWorkspacePlan,
  buildSessionWorkspacePlan,
  emptySessionWorkspaceDoc,
  inheritForkIntoWorkspace,
  matchSessionToWorkspace,
  mergeSessionWorkspaceDocs,
  normalizeSessionWorkspacePrefs,
  pruneSessionFromWorkspaces,
  repairSessionWorkspaceDoc,
  sessionWorkspaceCacheMap,
  type SessionWorkspaceDoc,
  type SessionWorkspaceMutation,
  type SessionWorkspacePlan,
  type SessionWorkspacePlanItem,
  type SessionWorkspacePrefs,
} from "../contracts/session-workspace.js";
import {
  getChatSession,
  getChatSessionIndex,
  listChatSessionHeads,
  upsertChatSession,
} from "./chat-session-service.js";

const WORKSPACE_DIR = join(".projectos", "session-workspaces");
const PREFS_PATH = join(WORKSPACE_DIR, "prefs.json");

function docsDir(workspaceRoot: string): string {
  const dir = join(workspaceRoot, WORKSPACE_DIR);
  mkdirSync(dir, { recursive: true });
  return dir;
}

function docPath(workspaceRoot: string, graphId: string): string {
  return join(docsDir(workspaceRoot), `${graphId}.json`);
}

export function getSessionWorkspacePrefs(workspaceRoot: string): SessionWorkspacePrefs {
  const path = join(workspaceRoot, PREFS_PATH);
  if (!existsSync(path)) return { ...DEFAULT_SESSION_WORKSPACE_PREFS };
  try {
    return SessionWorkspacePrefsSchema.parse(
      normalizeSessionWorkspacePrefs(JSON.parse(readFileSync(path, "utf8"))),
    );
  } catch {
    return { ...DEFAULT_SESSION_WORKSPACE_PREFS };
  }
}

export function setSessionWorkspacePrefs(
  workspaceRoot: string,
  prefs: Partial<SessionWorkspacePrefs>,
): SessionWorkspacePrefs {
  const next = SessionWorkspacePrefsSchema.parse(
    normalizeSessionWorkspacePrefs({
      ...getSessionWorkspacePrefs(workspaceRoot),
      ...prefs,
    }),
  );
  docsDir(workspaceRoot);
  writeFileSync(join(workspaceRoot, PREFS_PATH), JSON.stringify(next, null, 2), "utf8");
  return next;
}

export function getSessionWorkspaceDoc(
  workspaceRoot: string,
  graphId: string,
): SessionWorkspaceDoc {
  const path = docPath(workspaceRoot, graphId);
  const heads = listChatSessionHeads(workspaceRoot);
  const prefs = getSessionWorkspacePrefs(workspaceRoot);
  if (!existsSync(path)) {
    return repairSessionWorkspaceDoc(emptySessionWorkspaceDoc(graphId), heads, prefs.maxNestDepth);
  }
  try {
    const parsed = SessionWorkspaceDocSchema.parse(JSON.parse(readFileSync(path, "utf8")));
    return repairSessionWorkspaceDoc({ ...parsed, graphId }, heads, prefs.maxNestDepth);
  } catch {
    return repairSessionWorkspaceDoc(emptySessionWorkspaceDoc(graphId), heads, prefs.maxNestDepth);
  }
}

export function listSessionWorkspaceDocs(workspaceRoot: string): SessionWorkspaceDoc[] {
  const heads = listChatSessionHeads(workspaceRoot);
  const graphIds = new Set(
    heads
      .map((head) => head.graphId?.trim())
      .filter((id): id is string => Boolean(id)),
  );
  try {
    for (const name of readdirSync(docsDir(workspaceRoot))) {
      if (!name.endsWith(".json") || name === "prefs.json") continue;
      graphIds.add(name.slice(0, -".json".length));
    }
  } catch {
    /* directory is created on write */
  }
  return [...graphIds].map((graphId) => getSessionWorkspaceDoc(workspaceRoot, graphId));
}

function writeDoc(workspaceRoot: string, doc: SessionWorkspaceDoc): SessionWorkspaceDoc {
  const parsed = SessionWorkspaceDocSchema.parse(doc);
  writeFileSync(docPath(workspaceRoot, parsed.graphId), JSON.stringify(parsed, null, 2), "utf8");
  syncWorkspaceCache(workspaceRoot, parsed);
  return parsed;
}

function syncWorkspaceCache(workspaceRoot: string, doc: SessionWorkspaceDoc): void {
  const cache = sessionWorkspaceCacheMap(doc);
  const index = getChatSessionIndex(workspaceRoot);
  for (const head of index.heads) {
    if ((head.graphId?.trim() || "") !== doc.graphId && head.workspaceId) {
      continue;
    }
    const nextId = cache[head.id];
    const current = head.workspaceId;
    if ((nextId ?? undefined) === (current ?? undefined)) continue;
    if (head.graphId?.trim() && head.graphId.trim() !== doc.graphId) continue;
    const record = getChatSession(workspaceRoot, head.id);
    if (!record) continue;
    const nextHead = { ...record.head };
    if (nextId) nextHead.workspaceId = nextId;
    else delete nextHead.workspaceId;
    upsertChatSession(workspaceRoot, { ...record, head: nextHead });
  }
}

export function upsertSessionWorkspaceDoc(
  workspaceRoot: string,
  doc: SessionWorkspaceDoc,
): SessionWorkspaceDoc {
  const prefs = getSessionWorkspacePrefs(workspaceRoot);
  const repaired = repairSessionWorkspaceDoc(
    SessionWorkspaceDocSchema.parse(doc),
    listChatSessionHeads(workspaceRoot),
    prefs.maxNestDepth,
  );
  return writeDoc(workspaceRoot, repaired);
}

export function mutateSessionWorkspace(
  workspaceRoot: string,
  graphId: string,
  mutation: SessionWorkspaceMutation,
): SessionWorkspaceDoc {
  const prefs = getSessionWorkspacePrefs(workspaceRoot);
  const next = applySessionWorkspaceMutation(
    getSessionWorkspaceDoc(workspaceRoot, graphId),
    mutation,
    listChatSessionHeads(workspaceRoot),
    { maxNestDepth: prefs.maxNestDepth },
  );
  return writeDoc(workspaceRoot, next);
}

export function pruneSessionWorkspacesForSession(
  workspaceRoot: string,
  sessionId: string,
): void {
  const heads = listChatSessionHeads(workspaceRoot);
  const prefs = getSessionWorkspacePrefs(workspaceRoot);
  for (const doc of listSessionWorkspaceDocs(workspaceRoot)) {
    const next = pruneSessionFromWorkspaces(doc, sessionId, heads, {
      maxNestDepth: prefs.maxNestDepth,
    });
    writeDoc(workspaceRoot, next);
  }
}

export function inheritSessionWorkspaceFork(
  workspaceRoot: string,
  parentSessionId: string,
  childSessionId: string,
): void {
  const parent = getChatSession(workspaceRoot, parentSessionId);
  const child = getChatSession(workspaceRoot, childSessionId);
  if (!parent || !child) return;
  const graphId = child.head.graphId?.trim() || parent.head.graphId?.trim();
  if (!graphId) return;
  const prefs = getSessionWorkspacePrefs(workspaceRoot);
  const next = inheritForkIntoWorkspace(
    getSessionWorkspaceDoc(workspaceRoot, graphId),
    parentSessionId,
    childSessionId,
    listChatSessionHeads(workspaceRoot),
    { maxNestDepth: prefs.maxNestDepth },
  );
  writeDoc(workspaceRoot, next);
}

export function mergeSessionWorkspaceGraphs(
  workspaceRoot: string,
  fromGraphId: string,
  toGraphId: string,
): SessionWorkspaceDoc {
  const prefs = getSessionWorkspacePrefs(workspaceRoot);
  const merged = mergeSessionWorkspaceDocs(
    getSessionWorkspaceDoc(workspaceRoot, fromGraphId),
    getSessionWorkspaceDoc(workspaceRoot, toGraphId),
    listChatSessionHeads(workspaceRoot),
    { maxNestDepth: prefs.maxNestDepth },
  );
  writeDoc(workspaceRoot, merged);
  writeDoc(workspaceRoot, emptySessionWorkspaceDoc(fromGraphId));
  return merged;
}

export function suggestSessionWorkspaces(
  workspaceRoot: string,
  graphId: string,
): SessionWorkspacePlan {
  const heads = listChatSessionHeads(workspaceRoot);
  const records = heads
    .map((head) => getChatSession(workspaceRoot, head.id))
    .filter((record): record is NonNullable<typeof record> => Boolean(record));
  return buildSessionWorkspacePlan(records, getSessionWorkspaceDoc(workspaceRoot, graphId));
}

export function applySuggestedSessionWorkspaces(
  workspaceRoot: string,
  graphId: string,
  plan: SessionWorkspacePlan,
  acceptedIds: string[],
): SessionWorkspaceDoc {
  const prefs = getSessionWorkspacePrefs(workspaceRoot);
  const next = applySessionWorkspacePlan(
    getSessionWorkspaceDoc(workspaceRoot, graphId),
    plan,
    acceptedIds,
    listChatSessionHeads(workspaceRoot),
    { maxNestDepth: prefs.maxNestDepth },
  );
  return writeDoc(workspaceRoot, next);
}

export function matchChatSessionToWorkspace(
  workspaceRoot: string,
  sessionId: string,
): SessionWorkspacePlanItem | null {
  const record = getChatSession(workspaceRoot, sessionId);
  if (!record) return null;
  const graphId = record.head.graphId?.trim();
  if (!graphId) return null;
  const heads = listChatSessionHeads(workspaceRoot);
  const records = heads
    .map((head) => getChatSession(workspaceRoot, head.id))
    .filter((item): item is NonNullable<typeof item> => Boolean(item));
  return matchSessionToWorkspace(record, records, getSessionWorkspaceDoc(workspaceRoot, graphId));
}

export function repairAllSessionWorkspaces(workspaceRoot: string): void {
  for (const doc of listSessionWorkspaceDocs(workspaceRoot)) {
    writeDoc(workspaceRoot, doc);
  }
}
