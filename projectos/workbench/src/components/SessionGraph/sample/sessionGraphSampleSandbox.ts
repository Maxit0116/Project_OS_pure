/**
 * DEV-ONLY in-memory sandbox for the Session Graph sample.
 * Delete with `sample/` before shipping.
 *
 * While the sample is on, session / workspace reads and writes stay in this
 * module so fork, Misc, tidy, and workspace review can run without touching
 * the real project.
 */
import type {
  ChatSessionHead,
  ChatSessionIndex,
  ChatSessionRecord,
  ProjectOSApi,
  SessionWorkspaceDoc,
  SessionWorkspaceMutation,
  SessionWorkspacePlan,
  SessionWorkspacePlanItem,
} from '@contracts/index'
import {
  applySessionWorkspaceMutation,
  buildForkedChatSession,
  buildSessionWorkspacePlan,
  chatSessionHasChildren,
  demoteChatSessionToMisc,
  deriveSessionContextDigest,
  emptySessionWorkspaceDoc,
  messagesThroughFork,
  resolveChatSessionClassification,
  resolveSessionGraphId,
  scoreSessionPair,
  withSessionGraphHeadProjection,
} from '@contracts/index'
import {
  deleteSampleSession,
  getSampleSession,
  isSessionGraphSampleActive,
  listSampleSessions,
  replaceSampleSessions,
  sampleSessionHeads,
  upsertSampleSession,
} from '../../../state/sampleSessionRegistry'
import { useChatSessionStore } from '../../../state/chatSessionStore'
import { useWorkbenchStore } from '../../../state/workbenchStore'

let originalClient: ProjectOSApi | null = null
let wrappedClient: ProjectOSApi | null = null
const workspaceDocs = new Map<string, SessionWorkspaceDoc>()
let lastActiveId: string | null = null

function publishHeads(): void {
  useChatSessionStore.setState({
    heads: sampleSessionHeads(),
    pinnedIds: [],
  })
}

function indexNow(): ChatSessionIndex {
  return {
    version: '0.2.0',
    pinnedIds: [],
    heads: sampleSessionHeads(),
    ...(lastActiveId ? { lastActiveId } : {}),
  }
}

function saveRecord(record: ChatSessionRecord): ChatSessionRecord {
  const saved = withSessionGraphHeadProjection(record)
  upsertSampleSession(saved)
  publishHeads()
  return saved
}

function docFor(graphId: string): SessionWorkspaceDoc {
  return workspaceDocs.get(graphId) ?? emptySessionWorkspaceDoc(graphId)
}

function writeDoc(doc: SessionWorkspaceDoc): SessionWorkspaceDoc {
  workspaceDocs.set(doc.graphId, doc)
  const membership = new Map<string, string>()
  for (const workspace of doc.workspaces) {
    for (const sessionId of workspace.memberSessionIds) {
      membership.set(sessionId, workspace.id)
    }
  }
  for (const record of listSampleSessions()) {
    if (resolveSessionGraphId(record.head) !== doc.graphId) continue
    const nextId = membership.get(record.head.id)
    const head = { ...record.head }
    if (nextId) head.workspaceId = nextId
    else delete head.workspaceId
    upsertSampleSession({ ...record, head })
  }
  publishHeads()
  return doc
}

export function seedSessionGraphSampleSandbox(input: {
  records: ChatSessionRecord[]
  workspaceDocs: SessionWorkspaceDoc[]
  lastActiveId?: string | null
}): void {
  replaceSampleSessions(input.records.map((record) => withSessionGraphHeadProjection(record)))
  workspaceDocs.clear()
  for (const doc of input.workspaceDocs) workspaceDocs.set(doc.graphId, doc)
  lastActiveId = input.lastActiveId ?? null
  publishHeads()
}

export function updateSessionGraphSampleStatuses(
  changes: ReadonlyArray<{ id: string; status: ChatSessionHead['status'] }>,
): void {
  if (!isSessionGraphSampleActive()) return
  for (const change of changes) {
    const record = getSampleSession(change.id)
    if (!record) continue
    upsertSampleSession({
      ...record,
      head: { ...record.head, status: change.status },
    })
  }
  publishHeads()
}

export function listSessionGraphSampleWorkspaceDocs(): SessionWorkspaceDoc[] {
  return [...workspaceDocs.values()]
}

export function clearSessionGraphSampleSandbox(): void {
  workspaceDocs.clear()
  lastActiveId = null
}

function sandboxOverrides(): Partial<ProjectOSApi> {
  return {
    getChatSession: async (_projectId, sessionId) => getSampleSession(sessionId),
    getChatSessionIndex: async () => indexNow(),
    upsertChatSession: async (_projectId, record) => saveRecord(record),
    deleteChatSession: async (_projectId, sessionId) => {
      const heads = sampleSessionHeads()
      if (chatSessionHasChildren(heads, sessionId)) return false
      const deleted = deleteSampleSession(sessionId)
      if (deleted) {
        for (const doc of [...workspaceDocs.values()]) {
          writeDoc({
            ...doc,
            workspaces: doc.workspaces.map((workspace) => ({
              ...workspace,
              memberSessionIds: workspace.memberSessionIds.filter((id) => id !== sessionId),
            })),
          })
        }
        publishHeads()
      }
      return deleted
    },
    forkChatSession: async (_projectId, parentSessionId, forkMessageId) => {
      const parent = getSampleSession(parentSessionId)
      if (!parent) return null
      const forkId = forkMessageId.trim() || undefined
      const slice = messagesThroughFork(parent.messages, forkId)
      if (!slice) return null
      const inherited = deriveSessionContextDigest(slice) ?? parent.contextDigest ?? null
      const child = buildForkedChatSession(parent, inherited, forkId)
      const sampleChild: ChatSessionRecord = {
        ...child,
        head: {
          ...child.head,
          id: `sample_session_graph_fork_${crypto.randomUUID()}`,
        },
      }
      return saveRecord(sampleChild)
    },
    setChatSessionClassification: async (_projectId, sessionId, classification) => {
      const record = getSampleSession(sessionId)
      if (!record) return null
      const head =
        classification === 'misc'
          ? demoteChatSessionToMisc(record.head)
          : { ...record.head, classification, classificationSource: 'manual' as const }
      return saveRecord({ ...record, head }).head
    },
    renameChatSession: async (_projectId, sessionId, title) => {
      const record = getSampleSession(sessionId)
      if (!record) return null
      return saveRecord({
        ...record,
        head: { ...record.head, title, titleSource: 'manual' },
      }).head
    },
    summarizeChatSessionTitle: async (_projectId, sessionId) => {
      return getSampleSession(sessionId)?.head ?? null
    },
    setLastActiveChatSession: async (_projectId, sessionId) => {
      lastActiveId = sessionId
    },
    setChatSessionArchived: async (_projectId, sessionId, archived) => {
      const record = getSampleSession(sessionId)
      if (!record) return null
      return saveRecord({
        ...record,
        head: { ...record.head, isArchived: archived },
      }).head
    },
    setChatSessionPinned: async () => indexNow(),
    listRunDecisions: async () => [],
    listSessionWorkspaceDocs: async () => [...workspaceDocs.values()],
    getSessionWorkspaceDoc: async (_projectId, graphId) => docFor(graphId),
    mutateSessionWorkspace: async (_projectId, graphId, mutation: SessionWorkspaceMutation) => {
      const prefs = useWorkbenchStore.getState()
      void prefs
      return writeDoc(
        applySessionWorkspaceMutation(docFor(graphId), mutation, sampleSessionHeads()),
      )
    },
    mergeSessionWorkspaceGraphs: async (_projectId, fromGraphId, toGraphId) => {
      const from = docFor(fromGraphId)
      const to = docFor(toGraphId)
      workspaceDocs.delete(fromGraphId)
      return writeDoc({
        ...to,
        workspaces: [...to.workspaces, ...from.workspaces.map((workspace) => ({ ...workspace, graphId: toGraphId }))],
        links: [...to.links, ...from.links],
        workspaceSeq: to.workspaceSeq + from.workspaceSeq,
      })
    },
    suggestSessionWorkspaces: async (_projectId, graphId) => {
      const records = listSampleSessions()
      return buildSessionWorkspacePlan(records, docFor(graphId))
    },
    applySuggestedSessionWorkspaces: async (_projectId, graphId, plan: SessionWorkspacePlan, acceptedIds) => {
      let doc = docFor(graphId)
      const accepted = new Set(acceptedIds)
      for (const item of plan.items) {
        if (!accepted.has(item.id)) continue
        if (item.action === 'create') {
          doc = applySessionWorkspaceMutation(
            doc,
            { op: 'create', title: item.title, sessionIds: item.sessionIds },
            sampleSessionHeads(),
          )
        } else if (item.action === 'attach' && item.targetWorkspaceId) {
          doc = applySessionWorkspaceMutation(
            doc,
            { op: 'moveMembers', sessionIds: item.sessionIds, toWorkspaceId: item.targetWorkspaceId },
            sampleSessionHeads(),
          )
        } else if (item.action === 'nest' && item.workspaceId) {
          doc = applySessionWorkspaceMutation(
            doc,
            {
              op: 'nest',
              workspaceId: item.workspaceId,
              parentWorkspaceId: item.parentWorkspaceId ?? item.targetWorkspaceId ?? null,
            },
            sampleSessionHeads(),
          )
        } else if (item.action === 'link' && item.workspaceId && item.targetWorkspaceId) {
          doc = applySessionWorkspaceMutation(
            doc,
            {
              op: 'link',
              fromWorkspaceId: item.workspaceId,
              toWorkspaceId: item.targetWorkspaceId,
              kind: item.linkKind ?? 'depends_on',
            },
            sampleSessionHeads(),
          )
        }
      }
      return writeDoc(doc)
    },
    matchChatSessionToWorkspace: async (_projectId, sessionId) => {
      const record = getSampleSession(sessionId)
      if (!record) return null
      if (record.head.workspaceId || resolveChatSessionClassification(record.head) === 'misc') {
        return null
      }
      const graphId = resolveSessionGraphId(record.head)
      if (!graphId) return null
      const doc = docFor(graphId)
      let best: { workspaceId: string; title: string; score: number } | null = null
      for (const workspace of doc.workspaces) {
        const members = listSampleSessions().filter((item) =>
          workspace.memberSessionIds.includes(item.head.id),
        )
        if (members.length === 0) continue
        const score =
          members.reduce((sum, member) => sum + scoreSessionPair(record, member).score, 0) /
          members.length
        if (!best || score > best.score) {
          best = { workspaceId: workspace.id, title: workspace.title, score }
        }
      }
      if (!best || best.score < 0.28) return null
      const item: SessionWorkspacePlanItem = {
        id: `match_${sessionId}`,
        action: 'attach',
        title: best.title,
        sessionIds: [sessionId],
        targetWorkspaceId: best.workspaceId,
        reasons: ['same_responsibility'],
        confidence: best.score >= 0.5 ? 'high' : 'medium',
        defaultChecked: true,
      }
      return item
    },
    judgeSessionAffinityHygiene: async () => ({
      tidyJudgments: {},
      sweepJudgments: {},
      calls: 0,
    }),
  }
}

function wrapClient(client: ProjectOSApi): ProjectOSApi {
  const overrides = sandboxOverrides()
  return new Proxy(client, {
    get(target, prop, receiver) {
      if (isSessionGraphSampleActive() && typeof prop === 'string' && prop in overrides) {
        const override = overrides[prop as keyof ProjectOSApi]
        if (typeof override === 'function') return override
      }
      const value = Reflect.get(target, prop, receiver)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

export function installSessionGraphSampleClient(): void {
  const current = useWorkbenchStore.getState().client
  if (!originalClient) originalClient = current
  if (!wrappedClient) wrappedClient = wrapClient(originalClient)
  if (useWorkbenchStore.getState().client !== wrappedClient) {
    useWorkbenchStore.setState({ client: wrappedClient })
  }
}

export function uninstallSessionGraphSampleClient(): void {
  if (originalClient) {
    useWorkbenchStore.setState({ client: originalClient })
  }
  originalClient = null
  wrappedClient = null
}

export function sampleHeadsOrNull(): ChatSessionHead[] | null {
  if (!isSessionGraphSampleActive()) return null
  return sampleSessionHeads()
}
