import {
  DEFAULT_SESSION_WORKSPACE_PREFS,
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
import { cloneJson } from "../utils/json.js";
import {
  mockGetChatSession,
  mockListChatSessionHeads,
  mockUpsertChatSession,
} from "./mock-chat-session-store.js";

interface ProjectWorkspaceStore {
  prefs: SessionWorkspacePrefs;
  docs: Map<string, SessionWorkspaceDoc>;
}

const stores = new Map<string, ProjectWorkspaceStore>();

function getStore(projectId: string): ProjectWorkspaceStore {
  let store = stores.get(projectId);
  if (!store) {
    store = { prefs: { ...DEFAULT_SESSION_WORKSPACE_PREFS }, docs: new Map() };
    stores.set(projectId, store);
  }
  return store;
}

function heads(projectId: string) {
  return mockListChatSessionHeads(projectId);
}

function records(projectId: string) {
  return heads(projectId)
    .map((head) => mockGetChatSession(projectId, head.id))
    .filter((record): record is NonNullable<typeof record> => Boolean(record));
}

function syncCache(projectId: string, doc: SessionWorkspaceDoc): void {
  const cache = sessionWorkspaceCacheMap(doc);
  for (const head of heads(projectId)) {
    if (head.graphId?.trim() && head.graphId.trim() !== doc.graphId) continue;
    const nextId = cache[head.id];
    if ((nextId ?? undefined) === (head.workspaceId ?? undefined)) continue;
    const record = mockGetChatSession(projectId, head.id);
    if (!record) continue;
    const nextHead = { ...record.head };
    if (nextId) nextHead.workspaceId = nextId;
    else delete nextHead.workspaceId;
    mockUpsertChatSession(projectId, { ...record, head: nextHead });
  }
}

function writeDoc(projectId: string, doc: SessionWorkspaceDoc): SessionWorkspaceDoc {
  const store = getStore(projectId);
  const repaired = repairSessionWorkspaceDoc(doc, heads(projectId), store.prefs.maxNestDepth);
  store.docs.set(repaired.graphId, cloneJson(repaired));
  syncCache(projectId, repaired);
  return cloneJson(repaired);
}

export function mockGetSessionWorkspacePrefs(projectId: string): SessionWorkspacePrefs {
  return cloneJson(getStore(projectId).prefs);
}

export function mockSetSessionWorkspacePrefs(
  projectId: string,
  prefs: Partial<SessionWorkspacePrefs>,
): SessionWorkspacePrefs {
  const store = getStore(projectId);
  store.prefs = normalizeSessionWorkspacePrefs({ ...store.prefs, ...prefs });
  return cloneJson(store.prefs);
}

export function mockGetSessionWorkspaceDoc(
  projectId: string,
  graphId: string,
): SessionWorkspaceDoc {
  const store = getStore(projectId);
  const existing = store.docs.get(graphId) ?? emptySessionWorkspaceDoc(graphId);
  return writeDoc(projectId, existing);
}

export function mockListSessionWorkspaceDocs(projectId: string): SessionWorkspaceDoc[] {
  const graphIds = new Set(
    heads(projectId)
      .map((head) => head.graphId?.trim())
      .filter((id): id is string => Boolean(id)),
  );
  return [...graphIds].map((graphId) => mockGetSessionWorkspaceDoc(projectId, graphId));
}

export function mockMutateSessionWorkspace(
  projectId: string,
  graphId: string,
  mutation: SessionWorkspaceMutation,
): SessionWorkspaceDoc {
  const store = getStore(projectId);
  const next = applySessionWorkspaceMutation(
    mockGetSessionWorkspaceDoc(projectId, graphId),
    mutation,
    heads(projectId),
    { maxNestDepth: store.prefs.maxNestDepth },
  );
  return writeDoc(projectId, next);
}

export function mockMergeSessionWorkspaceGraphs(
  projectId: string,
  fromGraphId: string,
  toGraphId: string,
): SessionWorkspaceDoc {
  const store = getStore(projectId);
  const merged = mergeSessionWorkspaceDocs(
    mockGetSessionWorkspaceDoc(projectId, fromGraphId),
    mockGetSessionWorkspaceDoc(projectId, toGraphId),
    heads(projectId),
    { maxNestDepth: store.prefs.maxNestDepth },
  );
  writeDoc(projectId, emptySessionWorkspaceDoc(fromGraphId));
  return writeDoc(projectId, merged);
}

export function mockSuggestSessionWorkspaces(
  projectId: string,
  graphId: string,
): SessionWorkspacePlan {
  return buildSessionWorkspacePlan(
    records(projectId),
    mockGetSessionWorkspaceDoc(projectId, graphId),
  );
}

export function mockApplySuggestedSessionWorkspaces(
  projectId: string,
  graphId: string,
  plan: SessionWorkspacePlan,
  acceptedIds: string[],
): SessionWorkspaceDoc {
  const store = getStore(projectId);
  const next = applySessionWorkspacePlan(
    mockGetSessionWorkspaceDoc(projectId, graphId),
    plan,
    acceptedIds,
    heads(projectId),
    { maxNestDepth: store.prefs.maxNestDepth },
  );
  return writeDoc(projectId, next);
}

export function mockMatchChatSessionToWorkspace(
  projectId: string,
  sessionId: string,
): SessionWorkspacePlanItem | null {
  const record = mockGetChatSession(projectId, sessionId);
  const graphId = record?.head.graphId?.trim();
  if (!record || !graphId) return null;
  return matchSessionToWorkspace(
    record,
    records(projectId),
    mockGetSessionWorkspaceDoc(projectId, graphId),
  );
}

export function mockInheritSessionWorkspaceFork(
  projectId: string,
  parentSessionId: string,
  childSessionId: string,
): void {
  const child = mockGetChatSession(projectId, childSessionId);
  const parent = mockGetChatSession(projectId, parentSessionId);
  const graphId = child?.head.graphId?.trim() || parent?.head.graphId?.trim();
  if (!graphId) return;
  const store = getStore(projectId);
  const next = inheritForkIntoWorkspace(
    mockGetSessionWorkspaceDoc(projectId, graphId),
    parentSessionId,
    childSessionId,
    heads(projectId),
    { maxNestDepth: store.prefs.maxNestDepth },
  );
  writeDoc(projectId, next);
}

export function mockPruneSessionWorkspacesForSession(
  projectId: string,
  sessionId: string,
): void {
  const store = getStore(projectId);
  for (const doc of mockListSessionWorkspaceDocs(projectId)) {
    writeDoc(
      projectId,
      pruneSessionFromWorkspaces(doc, sessionId, heads(projectId), {
        maxNestDepth: store.prefs.maxNestDepth,
      }),
    );
  }
}
