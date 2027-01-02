import type { AgentRun } from "../../contracts/agent-run.js";
import type {
  AgentAnswerResult,
  AgentAskRequest,
} from "../../contracts/agent-conversation.js";
import type { Disposable, ProjectOSApi } from "../../contracts/api.js";
import type { ContextPayload, CurrentWorkState } from "../../contracts/context.js";
import type { ApplyResult, GeneratedDiff, RestoreApplyResult } from "../../contracts/diff.js";
import type { VerificationRunResult } from "../../contracts/exec-command.js";
import type { VerificationCommandApprovalStatus } from "../../contracts/verification-command-approval.js";
import type { AgentRunEvent, AgentTransientTrace } from "../../contracts/events.js";
import type { StreamingDeltaEvent } from "../../contracts/run-state.js";
import type { ProjectGraph, StructureScanOptions } from "../../contracts/graph.js";
import type {
  StructureScanProgress,
  StructureScanProgressEvent,
} from "../../contracts/structure-scan-progress.js";
import type { HarnessRecord } from "../../contracts/harness.js";
import type {
  CreatePlanRequest,
  ImplementationPlan,
  UpdatePlanRequest,
} from "../../contracts/implementation-plan.js";
import type {
  DebugSession,
  StartDebugSessionRequest,
  SubmitDebugReproRequest,
} from "../../contracts/debug-session.js";
import type { ProjectOSProject } from "../../contracts/project.js";
import type { ProjectDescription } from "../../contracts/project-description.js";
import type {
  PromptRefineRequest,
  PromptRefinement,
} from "../../contracts/prompt-refinement.js";
import type {
  ConnectionTestResult,
  ModelOption,
  ProjectOSSettings,
  SettingsPatch,
} from "../../contracts/settings.js";
import type { SemanticTree } from "../../contracts/semantic-tree.js";
import type { WorkspaceDirectoryEntry } from "../../contracts/workspace-directory.js";
import type {
  FileTimelineEntry,
  FileTimelineSnapshotContent,
  SaveFileWithHistoryResult,
} from "../../contracts/file-timeline.js";
import type {
  ChatSessionHead,
  ChatSessionIndex,
  ChatSessionRecord,
} from "../../contracts/chat-session.js";
import type { ExecutorOption } from "../../contracts/executor-selection.js";
import type { ListSkillsResult, SkillContent } from "../../contracts/skills.js";
import type { AgentHarnessConfig } from "../../contracts/agent-harness-config.js";
import type {
  AgentMemoryDocument,
  MemoryAdmissionState,
  MemoryCandidate,
  MemorySettingsPatch,
} from "../../contracts/agent-memory.js";
import type {
  AgentWorktreeRecord,
  CreateAgentWorktreeOptions,
  MergeAgentWorktreeOptions,
} from "../../contracts/agent-worktree.js";
import type {
  LocationHint,
  ResolvedSpatialPin,
  SpatialPin,
  SpatialPinHead,
  SubmitSpatialPinResult,
} from "../../contracts/spatial-pin.js";
import type {
  CreateMapArtifactInput,
  MapArtifact,
  MapContentDocument,
  UpdateMapArtifactPatch,
} from "../../contracts/map-content.js";
import { ProjectOSError, type ProjectOSErrorCode } from "../../errors.js";
import { decodeIpcError, stripIpcWrapper } from "../../shared/ipc-error/index.js";
import type { ApiTransport } from "./ApiTransport.js";

interface SerializedProjectOSError {
  __projectOsError: true;
  code: ProjectOSErrorCode;
  message: string;
  details?: Record<string, unknown>;
}

function readSerializedProjectOSError(
  value: unknown,
): SerializedProjectOSError | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }

  const candidate = value as Partial<SerializedProjectOSError> & { message?: string };
  if (candidate.__projectOsError !== true || !candidate.code || !candidate.message) {
    return undefined;
  }

  return {
    __projectOsError: true,
    code: candidate.code,
    message: candidate.message,
    ...(candidate.details ? { details: candidate.details } : {}),
  };
}

function getBridge(): NonNullable<Window["projectOS"]> {
  if (typeof window === "undefined" || !window.projectOS) {
    throw new ProjectOSError(
      "transport_not_connected",
      "Desktop IPC bridge is not available",
    );
  }
  return window.projectOS;
}

export const DEFAULT_IPC_INVOKE_TIMEOUT_MS = 310_000;

export type AsyncIpcErrorHandler = (operation: string, error: unknown) => void;

function translateIpcError(error: unknown): unknown {
  const projectOsError = readSerializedProjectOSError(error);
  if (projectOsError) {
    return new ProjectOSError(
      projectOsError.code,
      projectOsError.message,
      projectOsError.details ? { details: projectOsError.details } : {},
    );
  }
  // Over real Electron IPC only the message arrives, with the structured error encoded in it.
  if (error instanceof Error) {
    const decoded = decodeIpcError(error.message);
    if (decoded) {
      return new ProjectOSError(
        decoded.code as ProjectOSErrorCode,
        decoded.message,
        decoded.details ? { details: decoded.details } : {},
      );
    }
    const readable = stripIpcWrapper(error.message);
    if (readable !== error.message) {
      const cleaned = new Error(readable);
      if (error.stack !== undefined) cleaned.stack = error.stack;
      return cleaned;
    }
  }
  return error;
}

function reportAsyncIpcError(operation: string, error: unknown): void {
  console.error(`[projectos] asynchronous IPC '${operation}' failed`, error);
}

async function invoke<T>(
  timeoutMs: number,
  method: string,
  ...args: unknown[]
): Promise<T> {
  if (typeof timeoutMs !== "number" || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error("IPC invoke timeout must be a positive finite number");
  }
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const response = getBridge().invoke(method, ...args);
    const deadline = new Promise<never>((_resolve, reject) => {
      timeout = setTimeout(() => {
        reject(new Error(`IPC request '${method}' timed out after ${timeoutMs}ms`));
      }, timeoutMs);
    });
    return (await Promise.race([response, deadline])) as T;
  } catch (error) {
    throw translateIpcError(error);
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }
}

export class IpcTransport implements ApiTransport {
  constructor(
    private readonly invokeTimeoutMs = DEFAULT_IPC_INVOKE_TIMEOUT_MS,
    private readonly onAsyncError: AsyncIpcErrorHandler = reportAsyncIpcError,
  ) {
    if (!Number.isFinite(invokeTimeoutMs) || invokeTimeoutMs <= 0) {
      throw new Error("IPC invoke timeout must be a positive finite number");
    }
  }

  private invoke<T>(method: string, ...args: unknown[]): Promise<T> {
    return invoke<T>(this.invokeTimeoutMs, method, ...args);
  }

  private handleAsyncError(operation: string, error: unknown): void {
    try {
      this.onAsyncError(operation, translateIpcError(error));
    } catch (reportingError) {
      reportAsyncIpcError(`${operation}:error-handler`, reportingError);
    }
  }

  openSampleWorkspace(): Promise<ProjectOSProject> {
    return this.invoke("openSampleWorkspace");
  }

  openWorkspace(path: string): Promise<ProjectOSProject> {
    return this.invoke("openWorkspace", path);
  }

  analyzeWorkspace(projectId: string, options?: StructureScanOptions): Promise<ProjectGraph> {
    return this.invoke("analyzeWorkspace", projectId, options ?? { mode: "regenerate" });
  }

  getStructureScanProgress(
    projectId: string,
  ): Promise<StructureScanProgress | null> {
    return this.invoke("getStructureScanProgress", projectId);
  }

  streamStructureScan(
    projectId: string,
    cb: (event: StructureScanProgressEvent) => void,
  ): Disposable {
    const bridge = getBridge();
    let disposed = false;

    const listener = (eventProjectId: string, event: StructureScanProgressEvent) => {
      if (!disposed && eventProjectId === projectId) {
        cb(event);
      }
    };

    const eventDisposable = bridge.onStructureScanEvent(listener);
    void bridge.structureScanSubscribe(projectId).catch((error: unknown) => {
      this.handleAsyncError("structureScanSubscribe", error);
    });

    const handleAsyncError = this.handleAsyncError.bind(this);

    return {
      dispose() {
        disposed = true;
        eventDisposable.dispose();
        void bridge.structureScanUnsubscribe(projectId).catch((error: unknown) => {
          handleAsyncError("structureScanUnsubscribe", error);
        });
      },
    };
  }

  cancelStructureScan(projectId: string): Promise<boolean> {
    return this.invoke("cancelStructureScan", projectId);
  }

  cancelAsk(projectId: string): Promise<boolean> {
    return this.invoke("cancelAsk", projectId);
  }

  getProjectGraph(projectId: string): Promise<ProjectGraph> {
    return this.invoke("getProjectGraph", projectId);
  }

  getSemanticTree(projectId: string): Promise<SemanticTree> {
    return this.invoke("getSemanticTree", projectId);
  }

  listWorkspaceDirectory(
    projectId: string,
    relativePath: string,
  ): Promise<WorkspaceDirectoryEntry[]> {
    return this.invoke("listWorkspaceDirectory", projectId, relativePath);
  }

  assignFileOwner(projectId: string, filePath: string, nodeId: string): Promise<ProjectGraph> {
    return this.invoke("assignFileOwner", projectId, filePath, nodeId);
  }

  getWorkspaceGitStatus(
    projectId: string,
  ): Promise<import("../../contracts/workspace-git.js").WorkspaceGitStatus> {
    return this.invoke("getWorkspaceGitStatus", projectId);
  }

  listWorkspaceGitBranches(
    projectId: string,
  ): Promise<import("../../contracts/workspace-git.js").WorkspaceGitBranchList> {
    return this.invoke("listWorkspaceGitBranches", projectId);
  }

  listWorkspaceGitCommits(
    projectId: string,
    input: { limit?: number; tips?: string[] } = {},
  ): Promise<import("../../contracts/workspace-git.js").WorkspaceGitCommitList> {
    return this.invoke("listWorkspaceGitCommits", projectId, input);
  }

  getWorkspaceGitCommit(
    projectId: string,
    sha: string,
    input: { includePatch?: boolean } = {},
  ): Promise<import("../../contracts/workspace-git.js").WorkspaceGitCommitDetail> {
    return this.invoke("getWorkspaceGitCommit", projectId, sha, input);
  }

  getGithubGraphStore(
    projectId: string,
  ): Promise<import("../../contracts/github-graph-store.js").GithubGraphStoreDocument> {
    return this.invoke("getGithubGraphStore", projectId);
  }

  upsertGithubGraphFeature(
    projectId: string,
    feature: import("../../contracts/github-domain.js").GithubFeature,
  ): Promise<import("../../contracts/github-graph-store.js").GithubGraphStoreDocument> {
    return this.invoke("upsertGithubGraphFeature", projectId, feature);
  }

  deleteGithubGraphFeature(
    projectId: string,
    featureId: string,
  ): Promise<import("../../contracts/github-graph-store.js").GithubGraphStoreDocument> {
    return this.invoke("deleteGithubGraphFeature", projectId, featureId);
  }

  upsertGithubGraphRelation(
    projectId: string,
    relation: import("../../contracts/github-domain.js").GithubRelation,
  ): Promise<import("../../contracts/github-graph-store.js").GithubGraphStoreDocument> {
    return this.invoke("upsertGithubGraphRelation", projectId, relation);
  }

  removeGithubGraphRelation(
    projectId: string,
    relationId: string,
  ): Promise<import("../../contracts/github-graph-store.js").GithubGraphStoreDocument> {
    return this.invoke("removeGithubGraphRelation", projectId, relationId);
  }

  checkoutWorkspaceBranch(
    projectId: string,
    branch: string,
  ): Promise<import("../../contracts/workspace-git.js").WorkspaceGitMutationResult> {
    return this.invoke("checkoutWorkspaceBranch", projectId, branch);
  }

  stashWorkspaceChanges(
    projectId: string,
    input: { message?: string } = {},
  ): Promise<import("../../contracts/workspace-git.js").WorkspaceGitMutationResult> {
    return this.invoke("stashWorkspaceChanges", projectId, input);
  }

  commitWorkspaceChanges(
    projectId: string,
    input: { message: string },
  ): Promise<import("../../contracts/workspace-git.js").WorkspaceGitMutationResult> {
    return this.invoke("commitWorkspaceChanges", projectId, input);
  }

  createWorkspaceBranch(
    projectId: string,
    input: {
      name: string;
      from?: string;
      checkout?: boolean;
      push?: boolean;
    },
  ): Promise<import("../../contracts/workspace-git.js").WorkspaceGitMutationResult> {
    return this.invoke("createWorkspaceBranch", projectId, input);
  }

  renameWorkspaceBranch(
    projectId: string,
    input: {
      from: string;
      to: string;
      push?: boolean;
      deleteRemoteOld?: boolean;
    },
  ): Promise<import("../../contracts/workspace-git.js").WorkspaceGitMutationResult> {
    return this.invoke("renameWorkspaceBranch", projectId, input);
  }

  deleteWorkspaceBranch(
    projectId: string,
    input: {
      name: string;
      remote?: boolean;
      force?: boolean;
    },
  ): Promise<import("../../contracts/workspace-git.js").WorkspaceGitMutationResult> {
    return this.invoke("deleteWorkspaceBranch", projectId, input);
  }

  rollbackWorkspaceBranch(
    projectId: string,
    input: {
      name: string;
      to?: string;
      mode?: "hard" | "mixed";
      push?: boolean;
    },
  ): Promise<import("../../contracts/workspace-git.js").WorkspaceGitMutationResult> {
    return this.invoke("rollbackWorkspaceBranch", projectId, input);
  }

  fetchWorkspaceGit(
    projectId: string,
  ): Promise<import("../../contracts/workspace-git.js").WorkspaceGitMutationResult> {
    return this.invoke("fetchWorkspaceGit", projectId);
  }

  pushWorkspaceBranch(
    projectId: string,
    branch: string,
  ): Promise<import("../../contracts/workspace-git.js").WorkspaceGitMutationResult> {
    return this.invoke("pushWorkspaceBranch", projectId, branch);
  }

  pullWorkspaceBranch(
    projectId: string,
    branch: string,
  ): Promise<import("../../contracts/workspace-git.js").WorkspaceGitMutationResult> {
    return this.invoke("pullWorkspaceBranch", projectId, branch);
  }

  revertWorkspaceCommit(
    projectId: string,
    input: { sha: string; push?: boolean },
  ): Promise<import("../../contracts/workspace-git.js").WorkspaceGitMutationResult> {
    return this.invoke("revertWorkspaceCommit", projectId, input);
  }

  listWorkspacePullRequests(
    projectId: string,
  ): Promise<import("../../contracts/workspace-git.js").WorkspaceGitPullRequestList> {
    return this.invoke("listWorkspacePullRequests", projectId);
  }

  createWorkspacePullRequest(
    projectId: string,
    input: { title: string; head?: string; base?: string; body?: string },
  ): Promise<{ ok: boolean; url?: string; number?: number; message: string }> {
    return this.invoke("createWorkspacePullRequest", projectId, input);
  }

  mergeWorkspacePullRequest(
    projectId: string,
    input: {
      number: number;
      mergeMethod?: "merge" | "squash" | "rebase";
    },
  ): Promise<
    import("../../contracts/workspace-git.js").WorkspaceGitPullRequestMutationResult
  > {
    return this.invoke("mergeWorkspacePullRequest", projectId, input);
  }

  closeWorkspacePullRequest(
    projectId: string,
    input: { number: number },
  ): Promise<
    import("../../contracts/workspace-git.js").WorkspaceGitPullRequestMutationResult
  > {
    return this.invoke("closeWorkspacePullRequest", projectId, input);
  }

  listWorkspaceIssues(
    projectId: string,
  ): Promise<import("../../contracts/workspace-git.js").WorkspaceGitIssueList> {
    return this.invoke("listWorkspaceIssues", projectId);
  }

  createWorkspaceIssue(
    projectId: string,
    input: { title: string; body?: string },
  ): Promise<
    import("../../contracts/workspace-git.js").WorkspaceGitIssueMutationResult
  > {
    return this.invoke("createWorkspaceIssue", projectId, input);
  }

  listWorkspaceCommitCheckRuns(
    projectId: string,
    sha: string,
  ): Promise<import("../../contracts/workspace-git.js").WorkspaceGitCheckRunList> {
    return this.invoke("listWorkspaceCommitCheckRuns", projectId, sha);
  }

  getGitHubAuthStatus(): Promise<import("../../contracts/github-auth.js").GitHubAuthStatus> {
    return this.invoke("getGitHubAuthStatus");
  }

  beginGitHubOAuth(): Promise<import("../../contracts/github-auth.js").BeginGitHubOAuthResult> {
    return this.invoke("beginGitHubOAuth");
  }

  cancelGitHubOAuth(): Promise<import("../../contracts/github-auth.js").GitHubAuthStatus> {
    return this.invoke("cancelGitHubOAuth");
  }

  disconnectGitHub(): Promise<import("../../contracts/github-auth.js").GitHubAuthStatus> {
    return this.invoke("disconnectGitHub");
  }

  getAccountProfile(): Promise<import("../../contracts/github-auth.js").AccountProfile | null> {
    return this.invoke("getAccountProfile");
  }

  saveGitHubOAuthClientId(
    clientId: string,
  ): Promise<import("../../contracts/github-auth.js").GitHubAuthStatus> {
    return this.invoke("saveGitHubOAuthClientId", clientId);
  }

  importGitHubAuthFromGhCli(): Promise<
    import("../../contracts/github-auth.js").BeginGitHubOAuthResult
  > {
    return this.invoke("importGitHubAuthFromGhCli");
  }

  getUserAccountStatus(): Promise<import("../../contracts/user-account.js").UserAccountStatus> {
    return this.invoke("getUserAccountStatus");
  }

  getUserAccountProfile(): Promise<
    import("../../contracts/user-account.js").UserAccountProfile | null
  > {
    return this.invoke("getUserAccountProfile");
  }

  beginGoogleOAuth(): Promise<import("../../contracts/user-account.js").BeginGoogleOAuthResult> {
    return this.invoke("beginGoogleOAuth");
  }

  cancelGoogleOAuth(): Promise<import("../../contracts/user-account.js").UserAccountStatus> {
    return this.invoke("cancelGoogleOAuth");
  }

  activateUserAccountProvider(
    provider: import("../../contracts/user-account.js").UserAccountProvider,
  ): Promise<import("../../contracts/user-account.js").UserAccountStatus> {
    return this.invoke("activateUserAccountProvider", provider);
  }

  signOutUserAccount(): Promise<import("../../contracts/user-account.js").UserAccountStatus> {
    return this.invoke("signOutUserAccount");
  }

  getNodeContext(projectId: string, nodeId: string): Promise<ContextPayload> {
    return this.invoke("getNodeContext", projectId, nodeId);
  }

  getFileContext(projectId: string, path: string): Promise<ContextPayload> {
    return this.invoke("getFileContext", projectId, path);
  }

  getGlobalAgentContext(
    projectId: string,
    responseLanguage: string,
  ): Promise<import("../../contracts/local-context.js").GlobalContextBundle> {
    return this.invoke("getGlobalAgentContext", projectId, responseLanguage);
  }

  extractRequestIntent(
    request: import("../../contracts/request-intent.js").ExtractRequestIntentRequest,
  ): Promise<import("../../contracts/request-intent.js").RequestIntent> {
    return this.invoke("extractRequestIntent", request);
  }

  approveRequestIntent(
    projectId: string,
    intentId: string,
    expectedRevision: number,
    answers?: Array<{ questionId: string; answer: string; selectedOptionId?: string }>,
  ): Promise<import("../../contracts/request-intent.js").RequestIntent> {
    return this.invoke("approveRequestIntent", projectId, intentId, expectedRevision, answers);
  }

  prepareIntentExecution(
    projectId: string,
    intentId: string,
  ): Promise<PromptRefinement> {
    return this.invoke("prepareIntentExecution", projectId, intentId);
  }

  inspectAgentNode(
    projectId: string,
    nodeId: string,
    responseLanguage: string,
  ): Promise<import("../../contracts/local-context.js").NodeContextBundle> {
    return this.invoke("inspectAgentNode", projectId, nodeId, responseLanguage);
  }

  getFileContent(projectId: string, path: string): Promise<string> {
    return this.invoke("getFileContent", projectId, path);
  }

  getCodeGraphStatus(projectId: string): Promise<import("../../contracts/code-graph.js").CodeGraphStatus> {
    return this.invoke("getCodeGraphStatus", projectId);
  }

  getCodeGraphFileFacts(
    projectId: string,
    path: string,
  ): Promise<import("../../contracts/code-graph.js").CodeGraphFileFacts> {
    return this.invoke("getCodeGraphFileFacts", projectId, path);
  }

  rebuildCodeGraph(projectId: string): Promise<import("../../contracts/code-graph.js").CodeGraphStatus> {
    return this.invoke("rebuildCodeGraph", projectId);
  }

  getWorkspaceFileDataUrl(projectId: string, path: string): Promise<string> {
    return this.invoke("getWorkspaceFileDataUrl", projectId, path);
  }

  writeFileContent(projectId: string, path: string, content: string): Promise<void> {
    return this.invoke("writeFileContent", projectId, path, content);
  }

  saveFileWithHistory(
    projectId: string,
    path: string,
    content: string,
  ): Promise<SaveFileWithHistoryResult> {
    return this.invoke("saveFileWithHistory", projectId, path, content);
  }

  listFileTimeline(projectId: string, filePath: string): Promise<FileTimelineEntry[]> {
    return this.invoke("listFileTimeline", projectId, filePath);
  }

  getFileTimelineSnapshot(
    projectId: string,
    entryId: string,
  ): Promise<FileTimelineSnapshotContent> {
    return this.invoke("getFileTimelineSnapshot", projectId, entryId);
  }

  recordProposedFileTimeline(
    projectId: string,
    runId: string,
    files: Array<{ path: string; before?: string; after?: string }>,
  ): Promise<FileTimelineEntry[]> {
    return this.invoke("recordProposedFileTimeline", projectId, runId, files);
  }

  listChatSessionHeads(projectId: string): Promise<ChatSessionHead[]> {
    return this.invoke("listChatSessionHeads", projectId);
  }

  getChatSessionIndex(projectId: string): Promise<ChatSessionIndex> {
    return this.invoke("getChatSessionIndex", projectId);
  }

  getChatSession(projectId: string, sessionId: string): Promise<ChatSessionRecord | null> {
    return this.invoke("getChatSession", projectId, sessionId);
  }

  upsertChatSession(projectId: string, record: ChatSessionRecord): Promise<ChatSessionRecord> {
    return this.invoke("upsertChatSession", projectId, record);
  }

  setChatSessionArchived(
    projectId: string,
    sessionId: string,
    archived: boolean,
  ): Promise<ChatSessionHead | null> {
    return this.invoke("setChatSessionArchived", projectId, sessionId, archived);
  }

  setChatSessionPinned(
    projectId: string,
    sessionId: string,
    pinned: boolean,
  ): Promise<ChatSessionIndex> {
    return this.invoke("setChatSessionPinned", projectId, sessionId, pinned);
  }

  renameChatSession(
    projectId: string,
    sessionId: string,
    title: string,
  ): Promise<ChatSessionHead | null> {
    return this.invoke("renameChatSession", projectId, sessionId, title);
  }

  summarizeChatSessionTitle(
    projectId: string,
    sessionId: string,
  ): Promise<ChatSessionHead | null> {
    return this.invoke("summarizeChatSessionTitle", projectId, sessionId);
  }

  judgeSessionAffinityHygiene(
    projectId: string,
    request: import("../../contracts/session-affinity-llm.js").SessionAffinityHygieneJudgeRequest,
  ): Promise<import("../../contracts/session-affinity-llm.js").SessionAffinityHygieneJudgeResponse> {
    return this.invoke("judgeSessionAffinityHygiene", projectId, request);
  }

  judgeSessionAffinityRoute(
    projectId: string,
    request: import("../../contracts/session-affinity-llm.js").SessionAffinityRouteJudgeRequest,
  ): Promise<import("../../contracts/session-affinity-llm.js").SessionAffinityRouteJudgeResponse> {
    return this.invoke("judgeSessionAffinityRoute", projectId, request);
  }

  forkChatSession(
    projectId: string,
    parentSessionId: string,
    forkMessageId: string,
  ): Promise<ChatSessionRecord | null> {
    return this.invoke("forkChatSession", projectId, parentSessionId, forkMessageId);
  }

  setChatSessionClassification(
    projectId: string,
    sessionId: string,
    classification: "topic" | "misc",
  ): Promise<ChatSessionHead | null> {
    return this.invoke("setChatSessionClassification", projectId, sessionId, classification);
  }

  deleteChatSession(projectId: string, sessionId: string): Promise<boolean> {
    return this.invoke("deleteChatSession", projectId, sessionId);
  }

  setLastActiveChatSession(projectId: string, sessionId: string): Promise<void> {
    return this.invoke("setLastActiveChatSession", projectId, sessionId);
  }

  getSessionWorkspacePrefs(
    projectId: string,
  ): Promise<import("../../contracts/session-workspace.js").SessionWorkspacePrefs> {
    return this.invoke("getSessionWorkspacePrefs", projectId);
  }

  setSessionWorkspacePrefs(
    projectId: string,
    prefs: Partial<import("../../contracts/session-workspace.js").SessionWorkspacePrefs>,
  ): Promise<import("../../contracts/session-workspace.js").SessionWorkspacePrefs> {
    return this.invoke("setSessionWorkspacePrefs", projectId, prefs);
  }

  listSessionWorkspaceDocs(
    projectId: string,
  ): Promise<import("../../contracts/session-workspace.js").SessionWorkspaceDoc[]> {
    return this.invoke("listSessionWorkspaceDocs", projectId);
  }

  getSessionWorkspaceDoc(
    projectId: string,
    graphId: string,
  ): Promise<import("../../contracts/session-workspace.js").SessionWorkspaceDoc> {
    return this.invoke("getSessionWorkspaceDoc", projectId, graphId);
  }

  mutateSessionWorkspace(
    projectId: string,
    graphId: string,
    mutation: import("../../contracts/session-workspace.js").SessionWorkspaceMutation,
  ): Promise<import("../../contracts/session-workspace.js").SessionWorkspaceDoc> {
    return this.invoke("mutateSessionWorkspace", projectId, graphId, mutation);
  }

  mergeSessionWorkspaceGraphs(
    projectId: string,
    fromGraphId: string,
    toGraphId: string,
  ): Promise<import("../../contracts/session-workspace.js").SessionWorkspaceDoc> {
    return this.invoke("mergeSessionWorkspaceGraphs", projectId, fromGraphId, toGraphId);
  }

  suggestSessionWorkspaces(
    projectId: string,
    graphId: string,
  ): Promise<import("../../contracts/session-workspace.js").SessionWorkspacePlan> {
    return this.invoke("suggestSessionWorkspaces", projectId, graphId);
  }

  applySuggestedSessionWorkspaces(
    projectId: string,
    graphId: string,
    plan: import("../../contracts/session-workspace.js").SessionWorkspacePlan,
    acceptedIds: string[],
  ): Promise<import("../../contracts/session-workspace.js").SessionWorkspaceDoc> {
    return this.invoke(
      "applySuggestedSessionWorkspaces",
      projectId,
      graphId,
      plan,
      acceptedIds,
    );
  }

  matchChatSessionToWorkspace(
    projectId: string,
    sessionId: string,
  ): Promise<import("../../contracts/session-workspace.js").SessionWorkspacePlanItem | null> {
    return this.invoke("matchChatSessionToWorkspace", projectId, sessionId);
  }

  getCurrentWork(projectId: string): Promise<CurrentWorkState> {
    return this.invoke("getCurrentWork", projectId);
  }

  getProjectDescription(projectId: string): Promise<ProjectDescription> {
    return this.invoke("getProjectDescription", projectId);
  }

  updateProjectDescription(
    projectId: string,
    conciseDescription: string,
  ): Promise<ProjectDescription> {
    return this.invoke("updateProjectDescription", projectId, conciseDescription);
  }

  ensureCodeFileUnderstanding(
    projectId: string,
    path: string,
  ): Promise<import("../../contracts/code-file-understanding.js").CodeFileUnderstandingEntry> {
    return this.invoke("ensureCodeFileUnderstanding", projectId, path);
  }

  askAgent(request: AgentAskRequest): Promise<AgentAnswerResult> {
    return this.invoke("askAgent", request);
  }

  runDesktopComputerUse(
    request: import("../../contracts/desktop-computer-use.js").DesktopComputerUseRequest,
  ): Promise<import("../../contracts/desktop-computer-use.js").DesktopComputerUseResult> {
    return this.invoke("runDesktopComputerUse", request);
  }

  getDesktopComputerUseProgress(
    projectId: string,
  ): Promise<import("../../contracts/desktop-computer-use.js").DesktopComputerUseProgress> {
    return this.invoke("getDesktopComputerUseProgress", projectId);
  }

  listSkills(projectId: string): Promise<ListSkillsResult> {
    return this.invoke("listSkills", projectId);
  }

  listAssetPacks(projectId: string) {
    return this.invoke<import("../../contracts/asset-library.js").AssetPackManifest[]>(
      "listAssetPacks",
      projectId,
    );
  }

  searchAssets(
    projectId: string,
    query: Partial<import("../../contracts/asset-library.js").AssetSearchQuery>,
  ) {
    return this.invoke<import("../../contracts/asset-library.js").AssetSearchResult>(
      "searchAssets",
      projectId,
      query,
    );
  }

  getAssetItem(projectId: string, itemId: string) {
    return this.invoke<import("../../contracts/asset-library.js").AssetItemDetail | null>(
      "getAssetItem",
      projectId,
      itemId,
    );
  }

  installAsset(
    projectId: string,
    request: import("../../contracts/asset-library.js").InstallAssetRequest,
  ) {
    return this.invoke<import("../../contracts/asset-library.js").InstallAssetResult>(
      "installAsset",
      projectId,
      request,
    );
  }

  capturePrivateAsset(
    projectId: string,
    request: import("../../contracts/asset-library.js").CapturePrivateAssetRequest,
  ) {
    return this.invoke<import("../../contracts/asset-library.js").AssetItemDetail>(
      "capturePrivateAsset",
      projectId,
      request,
    );
  }

  updatePrivateAsset(
    projectId: string,
    request: import("../../contracts/asset-library.js").UpdatePrivateAssetRequest,
  ) {
    return this.invoke<import("../../contracts/asset-library.js").AssetItemDetail | null>(
      "updatePrivateAsset",
      projectId,
      request,
    );
  }

  deletePrivateAsset(projectId: string, itemId: string) {
    return this.invoke<boolean>("deletePrivateAsset", projectId, itemId);
  }

  scanRepoAssets(projectId: string) {
    return this.invoke<import("../../contracts/asset-library.js").RepoAssetScanCandidate[]>(
      "scanRepoAssets",
      projectId,
    );
  }

  promoteAssetToPersonal(
    projectId: string,
    request: import("../../contracts/asset-library.js").PromoteAssetRequest,
  ) {
    return this.invoke<import("../../contracts/asset-library.js").AssetItemDetail>(
      "promoteAssetToPersonal",
      projectId,
      request,
    );
  }

  deletePersonalAsset(projectId: string, itemId: string) {
    return this.invoke<boolean>("deletePersonalAsset", projectId, itemId);
  }

  listAssetProviders(projectId: string) {
    return this.invoke<import("../../contracts/asset-library.js").AssetProviderDescriptor[]>(
      "listAssetProviders",
      projectId,
    );
  }

  getAssetCacheStats(projectId: string) {
    return this.invoke<import("../../contracts/asset-library.js").AssetCacheStats>(
      "getAssetCacheStats",
      projectId,
    );
  }

  clearAssetCache(projectId: string) {
    return this.invoke<void>("clearAssetCache", projectId);
  }

  generateAssetCredits(projectId: string) {
    return this.invoke<string>("generateAssetCredits", projectId);
  }

  listExecutors(projectId: string): Promise<ExecutorOption[]> {
    return this.invoke("listExecutors", projectId);
  }

  probeAvailableRuntimes(
    projectId: string,
  ): Promise<import("../../contracts/coding-runtime.js").CodingRuntimeProbeSnapshot> {
    return this.invoke("probeAvailableRuntimes", projectId);
  }

  resolveCodingApproval(
    projectId: string,
    input: import("../../contracts/coding-runtime.js").ResolveCodingApprovalRequest,
  ): Promise<import("../../contracts/coding-runtime.js").ResolveCodingApprovalResult> {
    return this.invoke("resolveCodingApproval", projectId, input);
  }

  getComposerMentions(
    projectId: string,
    query: string,
  ): Promise<{ files: string[]; rules: Array<{ path: string; description: string }> }> {
    return this.invoke("getComposerMentions", projectId, query);
  }

  getSkill(projectId: string, skillId: string): Promise<SkillContent | null> {
    return this.invoke("getSkill", projectId, skillId);
  }

  listAgentWorktrees(projectId: string): Promise<AgentWorktreeRecord[]> {
    return this.invoke("listAgentWorktrees", projectId);
  }

  createAgentWorktree(
    projectId: string,
    options: CreateAgentWorktreeOptions = {},
  ): Promise<AgentWorktreeRecord> {
    return this.invoke("createAgentWorktree", projectId, options ?? {});
  }

  mergeAgentWorktree(
    projectId: string,
    options: MergeAgentWorktreeOptions,
  ): Promise<AgentWorktreeRecord> {
    return this.invoke("mergeAgentWorktree", projectId, options);
  }

  removeAgentWorktree(
    projectId: string,
    worktreeId: string,
    options: { deleteBranch?: boolean } = {},
  ): Promise<AgentWorktreeRecord> {
    return this.invoke(
      "removeAgentWorktree",
      projectId,
      worktreeId,
      options ?? {},
    );
  }

  getAgentWorktreeDiff(projectId: string, worktreeId: string): Promise<string> {
    return this.invoke("getAgentWorktreeDiff", projectId, worktreeId);
  }

  getAgentHarnessConfig(projectId: string): Promise<AgentHarnessConfig> {
    return this.invoke("getAgentHarnessConfig", projectId);
  }

  saveAgentHarnessConfig(
    projectId: string,
    config: AgentHarnessConfig,
  ): Promise<AgentHarnessConfig> {
    return this.invoke("saveAgentHarnessConfig", projectId, config);
  }

  getAgentMemory(projectId: string): Promise<AgentMemoryDocument> {
    return this.invoke("getAgentMemory", projectId);
  }

  getAgentMemoryTopic(projectId: string, topicFile: string): Promise<string> {
    return this.invoke("getAgentMemoryTopic", projectId, topicFile);
  }

  saveAgentMemorySettings(
    projectId: string,
    patch: MemorySettingsPatch,
  ): Promise<AgentMemoryDocument> {
    return this.invoke("saveAgentMemorySettings", projectId, patch);
  }

  submitAgentMemory(
    projectId: string,
    candidate: MemoryCandidate,
  ): Promise<AgentMemoryDocument> {
    return this.invoke("submitAgentMemory", projectId, candidate);
  }

  setAgentMemoryEntryState(
    projectId: string,
    text: string,
    state: MemoryAdmissionState,
  ): Promise<AgentMemoryDocument> {
    return this.invoke("setAgentMemoryEntryState", projectId, text, state);
  }

  deleteAgentMemoryEntry(
    projectId: string,
    text: string,
  ): Promise<AgentMemoryDocument> {
    return this.invoke("deleteAgentMemoryEntry", projectId, text);
  }

  consolidateAgentMemory(projectId: string): Promise<AgentMemoryDocument> {
    return this.invoke("consolidateAgentMemory", projectId);
  }

  createPlan(request: CreatePlanRequest): Promise<ImplementationPlan> {
    return this.invoke("createPlan", request);
  }

  updatePlan(request: UpdatePlanRequest): Promise<ImplementationPlan> {
    return this.invoke("updatePlan", request);
  }

  savePlanToWorkspace(planId: string): Promise<{ path: string }> {
    return this.invoke("savePlanToWorkspace", planId);
  }

  listWorkspacePlans(projectId: string): Promise<import("../../contracts/implementation-plan.js").WorkspacePlanSummary[]> {
    return this.invoke("listWorkspacePlans", projectId);
  }

  loadPlanFromWorkspace(projectId: string, planId: string): Promise<ImplementationPlan> {
    return this.invoke("loadPlanFromWorkspace", projectId, planId);
  }

  buildPlan(planId: string): Promise<PromptRefinement> {
    return this.invoke("buildPlan", planId);
  }

  refinePrompt(request: PromptRefineRequest): Promise<PromptRefinement> {
    return this.invoke("refinePrompt", request);
  }

  confirmAlignment(request: import("../../contracts/alignment-contract.js").ConfirmAlignmentRequest): Promise<PromptRefinement> {
    return this.invoke("confirmAlignment", request);
  }

  confirmExecution(refinementId: string): Promise<AgentRun> {
    return this.invoke("confirmExecution", refinementId);
  }

  cancelAgentRun(runId: string): Promise<AgentRun> {
    return this.invoke("cancelAgentRun", runId);
  }

  pauseAgentRun(runId: string): Promise<AgentRun> {
    return this.invoke("pauseAgentRun", runId);
  }

  continueAgentRun(runId: string): Promise<AgentRun> {
    return this.invoke("continueAgentRun", runId);
  }

  getAgentRun(runId: string): Promise<AgentRun> {
    return this.invoke("getAgentRun", runId);
  }

  listRunDecisions(
    projectId: string,
    rootRunId: string,
  ): Promise<import("../../contracts/run-state.js").RunDecision[]> {
    return this.invoke("listRunDecisions", projectId, rootRunId);
  }

  listRestoredPendingDecisions(
    projectId: string,
    rootRunId: string,
  ): Promise<import("../../contracts/run-state.js").RestoredPendingDecisions> {
    return this.invoke("listRestoredPendingDecisions", projectId, rootRunId);
  }

  resolveRunDecision(
    projectId: string,
    decisionId: string,
    expectedRevision: number,
    answer: { optionId: string; text?: string },
    status?: "resolved" | "declined",
  ): Promise<import("../../contracts/run-state.js").RunDecision> {
    return this.invoke(
      "resolveRunDecision",
      projectId,
      decisionId,
      expectedRevision,
      answer,
      status,
    );
  }

  getDelegateLiveWaitSnapshot(
    parentRunId: string,
  ): Promise<import("../../contracts/delegate-live-wait.js").DelegateLiveWaitSnapshot | null> {
    return this.invoke("getDelegateLiveWaitSnapshot", parentRunId);
  }

  getRunCheckpoint(
    projectId: string,
    checkpointId: string,
  ): Promise<import("../../contracts/run-state.js").RunCheckpoint | null> {
    return this.invoke("getRunCheckpoint", projectId, checkpointId);
  }

  getAgentRunEvents(runId: string): Promise<AgentRunEvent[]> {
    return this.invoke("getAgentRunEvents", runId);
  }

  getAgentRunEventSnapshot(
    runId: string,
  ): Promise<import("../../contracts/agent-pool-trace.js").AgentRunEventSnapshot> {
    return this.invoke("getAgentRunEventSnapshot", runId) as Promise<
      import("../../contracts/agent-pool-trace.js").AgentRunEventSnapshot
    >;
  }

  ensureAgentPoolRun(
    request: import("../../contracts/agent-pool-trace.js").EnsureAgentPoolRunRequest,
  ): Promise<import("../../contracts/agent-pool-trace.js").AgentPoolRun> {
    return this.invoke("ensureAgentPoolRun", request) as Promise<
      import("../../contracts/agent-pool-trace.js").AgentPoolRun
    >;
  }

  getAgentPoolRun(
    poolRunId: string,
  ): Promise<import("../../contracts/agent-pool-trace.js").AgentPoolRun> {
    return this.invoke("getAgentPoolRun", poolRunId) as Promise<
      import("../../contracts/agent-pool-trace.js").AgentPoolRun
    >;
  }

  listAgentRunsByDefinition(
    request: import("../../contracts/agent-pool-trace.js").ListAgentRunsByDefinitionRequest,
  ): Promise<import("../../contracts/agent-pool-trace.js").AgentRunIndexEntry[]> {
    return this.invoke("listAgentRunsByDefinition", request) as Promise<
      import("../../contracts/agent-pool-trace.js").AgentRunIndexEntry[]
    >;
  }

  setAgentRunAcceptance(
    request: import("../../contracts/agent-pool-trace.js").SetAgentRunAcceptanceRequest,
  ): Promise<import("../../contracts/agent-pool-trace.js").AgentRunIndexEntry> {
    return this.invoke("setAgentRunAcceptance", request) as Promise<
      import("../../contracts/agent-pool-trace.js").AgentRunIndexEntry
    >;
  }

  listWorkforceAgents(
    request: import("../../contracts/agent-workforce.js").ListWorkforceAgentsRequest,
  ): Promise<import("../../contracts/agent-workforce.js").ListWorkforceAgentsResult> {
    return this.invoke("listWorkforceAgents", request) as Promise<
      import("../../contracts/agent-workforce.js").ListWorkforceAgentsResult
    >;
  }

  listDomainPlaybooks(
    request: import("../../contracts/domain-playbook.js").ListDomainPlaybooksRequest,
  ): Promise<import("../../contracts/domain-playbook.js").ListDomainPlaybooksResult> {
    return this.invoke("listDomainPlaybooks", request) as Promise<
      import("../../contracts/domain-playbook.js").ListDomainPlaybooksResult
    >;
  }

  getSpecialistState(
    request: import("../../contracts/domain-playbook.js").GetSpecialistStateRequest,
  ): Promise<import("../../contracts/domain-playbook.js").SpecialistState> {
    return this.invoke("getSpecialistState", request) as Promise<
      import("../../contracts/domain-playbook.js").SpecialistState
    >;
  }

  resolveSpecialistProposal(
    request: import("../../contracts/domain-playbook.js").ResolveSpecialistProposalRequest,
  ): Promise<import("../../contracts/domain-playbook.js").SpecialistState> {
    return this.invoke("resolveSpecialistProposal", request) as Promise<
      import("../../contracts/domain-playbook.js").SpecialistState
    >;
  }

  updateSpecialistSettings(
    request: import("../../contracts/domain-playbook.js").UpdateSpecialistSettingsRequest,
  ): Promise<import("../../contracts/domain-playbook.js").UpdateSpecialistSettingsResult> {
    return this.invoke("updateSpecialistSettings", request) as Promise<
      import("../../contracts/domain-playbook.js").UpdateSpecialistSettingsResult
    >;
  }

  draftWorkforceAgent(
    request: import("../../contracts/agent-workforce.js").DraftWorkforceAgentRequest,
  ): Promise<import("../../contracts/agent-workforce.js").DraftWorkforceAgentResult> {
    return this.invoke("draftWorkforceAgent", request) as Promise<
      import("../../contracts/agent-workforce.js").DraftWorkforceAgentResult
    >;
  }

  assembleWorkforceAgent(
    request: import("../../contracts/agent-assembly.js").AssembleWorkforceAgentRequest,
  ): Promise<import("../../contracts/agent-assembly.js").AssembleWorkforceAgentResult> {
    return this.invoke("assembleWorkforceAgent", request) as Promise<
      import("../../contracts/agent-assembly.js").AssembleWorkforceAgentResult
    >;
  }

  createWorkforceAgent(
    request: import("../../contracts/agent-workforce.js").CreateWorkforceAgentRequest,
  ): Promise<import("../../contracts/agent-pool-trace.js").AgentDefinition> {
    return this.invoke("createWorkforceAgent", request) as Promise<
      import("../../contracts/agent-pool-trace.js").AgentDefinition
    >;
  }

  updateWorkforceAgent(
    request: import("../../contracts/agent-workforce.js").UpdateWorkforceAgentRequest,
  ): Promise<import("../../contracts/agent-pool-trace.js").AgentDefinition> {
    return this.invoke("updateWorkforceAgent", request) as Promise<
      import("../../contracts/agent-pool-trace.js").AgentDefinition
    >;
  }

  getWorkforceAgent(
    projectId: string,
    definitionId: string,
  ): Promise<import("../../contracts/agent-pool-trace.js").AgentDefinition> {
    return this.invoke("getWorkforceAgent", projectId, definitionId) as Promise<
      import("../../contracts/agent-pool-trace.js").AgentDefinition
    >;
  }

  getOrganizationV2(
    projectId: string,
  ): Promise<import("../../contracts/organization-v2.js").Organization> {
    return this.invoke("getOrganizationV2", projectId) as Promise<
      import("../../contracts/organization-v2.js").Organization
    >;
  }

  getOrganizationV2Snapshot(projectId: string): Promise<unknown> {
    return this.invoke("getOrganizationV2Snapshot", projectId);
  }

  listOrganizationV2Pods(
    projectId: string,
  ): Promise<import("../../contracts/organization-v2.js").DepartmentPod[]> {
    return this.invoke("listOrganizationV2Pods", projectId) as Promise<
      import("../../contracts/organization-v2.js").DepartmentPod[]
    >;
  }

  listOrganizationV2Blueprints(
    projectId: string,
  ): Promise<import("../../contracts/organization-v2.js").NextGenBotBlueprint[]> {
    return this.invoke("listOrganizationV2Blueprints", projectId) as Promise<
      import("../../contracts/organization-v2.js").NextGenBotBlueprint[]
    >;
  }

  listOrganizationV2Clones(
    request: Parameters<ProjectOSApi["listOrganizationV2Clones"]>[0],
  ): Promise<import("../../contracts/organization-v2.js").MissionClone[]> {
    return this.invoke("listOrganizationV2Clones", request) as Promise<
      import("../../contracts/organization-v2.js").MissionClone[]
    >;
  }

  createOrganizationV2Clone(
    request: Parameters<ProjectOSApi["createOrganizationV2Clone"]>[0],
  ): ReturnType<ProjectOSApi["createOrganizationV2Clone"]> {
    return this.invoke("createOrganizationV2Clone", request) as ReturnType<
      ProjectOSApi["createOrganizationV2Clone"]
    >;
  }

  previewOrganizationV2Clone(
    request: Parameters<ProjectOSApi["previewOrganizationV2Clone"]>[0],
  ): Promise<unknown> {
    return this.invoke("previewOrganizationV2Clone", request);
  }

  launchOrganizationV2CloneFromPreview(
    request: Parameters<ProjectOSApi["launchOrganizationV2CloneFromPreview"]>[0],
  ): ReturnType<ProjectOSApi["launchOrganizationV2CloneFromPreview"]> {
    return this.invoke(
      "launchOrganizationV2CloneFromPreview",
      request,
    ) as ReturnType<ProjectOSApi["launchOrganizationV2CloneFromPreview"]>;
  }

  forkOrganizationV2Clone(
    request: Parameters<ProjectOSApi["forkOrganizationV2Clone"]>[0],
  ): Promise<import("../../contracts/organization-v2.js").MissionClone> {
    return this.invoke("forkOrganizationV2Clone", request) as Promise<
      import("../../contracts/organization-v2.js").MissionClone
    >;
  }

  proposeOrganizationV2RulePromotion(
    request: Parameters<ProjectOSApi["proposeOrganizationV2RulePromotion"]>[0],
  ): Promise<import("../../contracts/organization-v2.js").DecisionCard> {
    return this.invoke("proposeOrganizationV2RulePromotion", request) as Promise<
      import("../../contracts/organization-v2.js").DecisionCard
    >;
  }

  completeOrganizationV2CloneVerified(
    request: Parameters<ProjectOSApi["completeOrganizationV2CloneVerified"]>[0],
  ): Promise<unknown> {
    return this.invoke("completeOrganizationV2CloneVerified", request);
  }

  resolveOrganizationV2Charter(
    projectId: string,
    cloneId: import("../../contracts/organization-v2.js").CloneId,
  ): Promise<import("../../contracts/organization-v2.js").ResolvedCharter> {
    return this.invoke(
      "resolveOrganizationV2Charter",
      projectId,
      cloneId,
    ) as Promise<import("../../contracts/organization-v2.js").ResolvedCharter>;
  }

  steerOrganizationV2Clone(
    request: Parameters<ProjectOSApi["steerOrganizationV2Clone"]>[0],
  ): Promise<import("../../contracts/organization-v2.js").SteeringAck> {
    return this.invoke("steerOrganizationV2Clone", request) as Promise<
      import("../../contracts/organization-v2.js").SteeringAck
    >;
  }

  listOrganizationV2DecisionCards(
    request: Parameters<ProjectOSApi["listOrganizationV2DecisionCards"]>[0],
  ): Promise<import("../../contracts/organization-v2.js").DecisionCard[]> {
    return this.invoke("listOrganizationV2DecisionCards", request) as Promise<
      import("../../contracts/organization-v2.js").DecisionCard[]
    >;
  }

  resolveOrganizationV2DecisionCard(
    request: Parameters<ProjectOSApi["resolveOrganizationV2DecisionCard"]>[0],
  ): Promise<import("../../contracts/organization-v2.js").DecisionCard> {
    return this.invoke("resolveOrganizationV2DecisionCard", request) as Promise<
      import("../../contracts/organization-v2.js").DecisionCard
    >;
  }

  publishOrganizationV2Blackboard(
    request: Parameters<ProjectOSApi["publishOrganizationV2Blackboard"]>[0],
  ): Promise<import("../../contracts/organization-v2.js").BlackboardEntry> {
    return this.invoke("publishOrganizationV2Blackboard", request) as Promise<
      import("../../contracts/organization-v2.js").BlackboardEntry
    >;
  }

  deliverOrganizationV2Artifact(
    request: Parameters<ProjectOSApi["deliverOrganizationV2Artifact"]>[0],
  ): Promise<{ ok: boolean; failedChecks: string[] }> {
    return this.invoke("deliverOrganizationV2Artifact", request) as Promise<{
      ok: boolean;
      failedChecks: string[];
    }>;
  }

  runOrganizationV2VerificationGate(
    request: Parameters<ProjectOSApi["runOrganizationV2VerificationGate"]>[0],
  ): Promise<import("../../contracts/organization-v2.js").VerificationGate> {
    return this.invoke(
      "runOrganizationV2VerificationGate",
      request,
    ) as Promise<import("../../contracts/organization-v2.js").VerificationGate>;
  }

  createOrganizationV2WarRoom(
    request: Parameters<ProjectOSApi["createOrganizationV2WarRoom"]>[0],
  ): Promise<import("../../contracts/organization-v2.js").EphemeralWarRoom> {
    return this.invoke("createOrganizationV2WarRoom", request) as Promise<
      import("../../contracts/organization-v2.js").EphemeralWarRoom
    >;
  }

  archiveOrganizationV2WarRoom(
    request: Parameters<ProjectOSApi["archiveOrganizationV2WarRoom"]>[0],
  ): Promise<import("../../contracts/organization-v2.js").EphemeralWarRoom> {
    return this.invoke("archiveOrganizationV2WarRoom", request) as Promise<
      import("../../contracts/organization-v2.js").EphemeralWarRoom
    >;
  }

  recordOrganizationV2BudgetUsage(
    request: Parameters<ProjectOSApi["recordOrganizationV2BudgetUsage"]>[0],
  ): ReturnType<ProjectOSApi["recordOrganizationV2BudgetUsage"]> {
    return this.invoke("recordOrganizationV2BudgetUsage", request) as ReturnType<
      ProjectOSApi["recordOrganizationV2BudgetUsage"]
    >;
  }

  getOrganizationV2ExecutiveBriefing(
    request: Parameters<ProjectOSApi["getOrganizationV2ExecutiveBriefing"]>[0],
  ): ReturnType<ProjectOSApi["getOrganizationV2ExecutiveBriefing"]> {
    return this.invoke(
      "getOrganizationV2ExecutiveBriefing",
      request,
    ) as ReturnType<ProjectOSApi["getOrganizationV2ExecutiveBriefing"]>;
  }

  streamOrganizationV2Events(
    projectId: string,
    cb: (event: import("../../contracts/organization-v2.js").OrgV2PushEvent) => void,
  ): Disposable {
    const bridge = getBridge();
    let disposed = false;
    const listener = (
      eventProjectId: string,
      event: import("../../contracts/organization-v2.js").OrgV2PushEvent,
    ) => {
      if (!disposed && eventProjectId === projectId) {
        cb(event);
      }
    };
    const eventDisposable = bridge.onOrganizationV2Event(listener);
    void bridge.organizationV2EventsSubscribe(projectId).catch((error: unknown) => {
      this.handleAsyncError("organizationV2EventsSubscribe", error);
    });
    const handleAsyncError = this.handleAsyncError.bind(this);
    return {
      dispose() {
        disposed = true;
        eventDisposable.dispose();
        void bridge.organizationV2EventsUnsubscribe(projectId).catch((error: unknown) => {
          handleAsyncError("organizationV2EventsUnsubscribe", error);
        });
      },
    };
  }

  streamAgentRun(
    runId: string,
    cb: (event: AgentRunEvent | StreamingDeltaEvent) => void,
    transientCb?: (trace: AgentTransientTrace) => void,
  ): Disposable {
    const bridge = getBridge();
    let disposed = false;

    const listener = (eventRunId: string, event: AgentRunEvent | StreamingDeltaEvent) => {
      if (!disposed && eventRunId === runId) {
        cb(event);
      }
    };

    const runEventDisposable = bridge.onRunEvent(listener);
    const transientDisposable = transientCb
      ? bridge.onRunTransientTrace((eventRunId, trace) => {
          if (!disposed && eventRunId === runId) transientCb(trace);
        })
      : undefined;
    void bridge.streamSubscribe(runId).catch((error: unknown) => {
      this.handleAsyncError("streamSubscribe", error);
    });

    const handleAsyncError = this.handleAsyncError.bind(this);

    return {
      dispose() {
        disposed = true;
        runEventDisposable.dispose();
        transientDisposable?.dispose();
        void bridge.streamUnsubscribe(runId).catch((error: unknown) => {
          handleAsyncError("streamUnsubscribe", error);
        });
      },
    };
  }

  getDiff(runId: string): Promise<GeneratedDiff> {
    return this.invoke("getDiff", runId);
  }

  applyDespiteUnmetRequirements(runId: string): Promise<ApplyResult> {
    return this.invoke("applyDespiteUnmetRequirements", runId);
  }

  applyDiff(runId: string): Promise<ApplyResult> {
    return this.invoke("applyDiff", runId);
  }

  runVerification(runId: string): Promise<VerificationRunResult> {
    return this.invoke("runVerification", runId);
  }

  getVerificationCommandApproval(
    projectId: string,
  ): Promise<VerificationCommandApprovalStatus> {
    return this.invoke("getVerificationCommandApproval", projectId);
  }

  approveVerificationCommands(
    projectId: string,
    commandSetHash: string,
  ): Promise<VerificationCommandApprovalStatus> {
    return this.invoke("approveVerificationCommands", projectId, commandSetHash);
  }

  restoreApplyBackup(projectId: string, backupId: string): Promise<RestoreApplyResult> {
    return this.invoke("restoreApplyBackup", projectId, backupId);
  }

  undoGreenfieldInitialization(projectId: string, runId: string): Promise<RestoreApplyResult> {
    return this.invoke("undoGreenfieldInitialization", projectId, runId);
  }

  reportError(projectId: string, rawError: string): Promise<HarnessRecord> {
    return this.invoke("reportError", projectId, rawError);
  }

  startHarnessFix(errorId: string): Promise<AgentRun> {
    return this.invoke("startHarnessFix", errorId);
  }

  startDebugSession(request: StartDebugSessionRequest): Promise<DebugSession> {
    return this.invoke("startDebugSession", request);
  }

  submitDebugRepro(request: SubmitDebugReproRequest): Promise<DebugSession> {
    return this.invoke("submitDebugRepro", request);
  }

  proposeDebugFix(sessionId: string): Promise<DebugSession> {
    return this.invoke("proposeDebugFix", sessionId);
  }

  confirmDebugFix(sessionId: string): Promise<AgentRun> {
    return this.invoke("confirmDebugFix", sessionId);
  }

  cleanupDebugInstrumentation(sessionId: string): Promise<void> {
    return this.invoke("cleanupDebugInstrumentation", sessionId);
  }

  confirmBugAlignment(
    request: import("../../contracts/alignment-contract.js").ConfirmBugAlignmentRequest,
  ): Promise<import("../../contracts/debug-session.js").DebugSession> {
    return this.invoke("confirmBugAlignment", request);
  }

  markBugFixed(
    request: import("../../contracts/alignment-contract.js").MarkBugFixedRequest,
  ): Promise<import("../../contracts/debug-session.js").DebugSession> {
    return this.invoke("markBugFixed", request);
  }

  getDebugLogPort(): Promise<number> {
    return this.invoke("getDebugLogPort");
  }


  getSettings(projectId: string): Promise<ProjectOSSettings> {
    return this.invoke("getSettings", projectId);
  }

  updateSettings(
    projectId: string,
    patch: SettingsPatch,
  ): Promise<ProjectOSSettings> {
    return this.invoke("updateSettings", projectId, patch);
  }

  testModelConnection(
    projectId: string,
    profileId: string,
  ): Promise<ConnectionTestResult> {
    return this.invoke("testModelConnection", projectId, profileId);
  }

  listAvailableModels(
    projectId: string,
    profileId: string,
  ): Promise<ModelOption[]> {
    return this.invoke("listAvailableModels", projectId, profileId);
  }

  listMcpServers(projectId: string): Promise<import("../../contracts/settings.js").McpServerConfig[]> {
    return this.invoke("listMcpServers", projectId);
  }

  saveMcpServer(
    projectId: string,
    input: {
      config: import("../../contracts/settings.js").McpServerConfig;
      authToken?: string;
    },
  ): Promise<ProjectOSSettings> {
    return this.invoke("saveMcpServer", projectId, input);
  }

  deleteMcpServer(
    projectId: string,
    serverId: string,
  ): Promise<ProjectOSSettings> {
    return this.invoke("deleteMcpServer", projectId, serverId);
  }

  testMcpServer(
    projectId: string,
    serverId: string,
  ): Promise<ConnectionTestResult> {
    return this.invoke("testMcpServer", projectId, serverId);
  }

  refreshMcpTools(
    projectId: string,
    serverId: string,
  ): Promise<import("../../contracts/settings.js").McpToolDescriptor[]> {
    return this.invoke("refreshMcpTools", projectId, serverId);
  }

  listMcpCatalog(
    projectId: string,
    options?: { forceRefresh?: boolean },
  ): Promise<import("../../contracts/mcp-catalog.js").McpCatalogView> {
    return this.invoke("listMcpCatalog", projectId, options ?? {});
  }

  refreshMcpCatalog(
    projectId: string,
  ): Promise<import("../../contracts/mcp-catalog.js").McpCatalogView> {
    return this.invoke("refreshMcpCatalog", projectId);
  }

  installMcpFromCatalog(
    projectId: string,
    input: import("../../contracts/mcp-catalog.js").InstallMcpFromCatalogInput,
  ): Promise<ProjectOSSettings> {
    return this.invoke("installMcpFromCatalog", projectId, input);
  }

  disableMcpCatalogListing(
    projectId: string,
    listingId: string,
  ): Promise<ProjectOSSettings> {
    return this.invoke("disableMcpCatalogListing", projectId, listingId);
  }

  reportMcpCatalogListing(
    projectId: string,
    input: { listingId: string; note?: string },
  ): Promise<ProjectOSSettings> {
    return this.invoke("reportMcpCatalogListing", projectId, input);
  }

  listSkillCatalog(
    projectId: string,
    options?: { forceRefresh?: boolean },
  ): Promise<import("../../contracts/skill-marketplace.js").SkillCatalogView> {
    return this.invoke("listSkillCatalog", projectId, options ?? {});
  }

  refreshSkillCatalog(
    projectId: string,
  ): Promise<import("../../contracts/skill-marketplace.js").SkillCatalogView> {
    return this.invoke("refreshSkillCatalog", projectId);
  }

  installSkillFromCatalog(
    projectId: string,
    input: import("../../contracts/skill-marketplace.js").InstallSkillFromCatalogInput,
  ): Promise<import("../../contracts/skills.js").SkillDescriptor> {
    return this.invoke("installSkillFromCatalog", projectId, input);
  }

  uninstallSkillFromCatalog(
    projectId: string,
    input: import("../../contracts/skill-marketplace.js").UninstallSkillFromCatalogInput,
  ): Promise<void> {
    return this.invoke("uninstallSkillFromCatalog", projectId, input);
  }

  disableSkillCatalogListing(
    projectId: string,
    listingId: string,
  ): Promise<ProjectOSSettings> {
    return this.invoke("disableSkillCatalogListing", projectId, listingId);
  }

  reportSkillCatalogListing(
    projectId: string,
    input: { listingId: string; note?: string },
  ): Promise<ProjectOSSettings> {
    return this.invoke("reportSkillCatalogListing", projectId, input);
  }

  listRulesCatalog(
    projectId: string,
    options?: { forceRefresh?: boolean },
  ): Promise<import("../../contracts/rules-marketplace.js").RulesCatalogView> {
    return this.invoke("listRulesCatalog", projectId, options ?? {});
  }

  refreshRulesCatalog(
    projectId: string,
  ): Promise<import("../../contracts/rules-marketplace.js").RulesCatalogView> {
    return this.invoke("refreshRulesCatalog", projectId);
  }

  installRulesFromCatalog(
    projectId: string,
    input: import("../../contracts/rules-marketplace.js").InstallRulesFromCatalogInput,
  ): Promise<{ packId: string; relativeRoot: string }> {
    return this.invoke("installRulesFromCatalog", projectId, input);
  }

  uninstallRulesFromCatalog(
    projectId: string,
    input: import("../../contracts/rules-marketplace.js").UninstallRulesFromCatalogInput,
  ): Promise<void> {
    return this.invoke("uninstallRulesFromCatalog", projectId, input);
  }

  disableRulesCatalogListing(
    projectId: string,
    listingId: string,
  ): Promise<ProjectOSSettings> {
    return this.invoke("disableRulesCatalogListing", projectId, listingId);
  }

  reportRulesCatalogListing(
    projectId: string,
    input: { listingId: string; note?: string },
  ): Promise<ProjectOSSettings> {
    return this.invoke("reportRulesCatalogListing", projectId, input);
  }

  listInstalledRulesPackIds(projectId: string): Promise<string[]> {
    return this.invoke("listInstalledRulesPackIds", projectId);
  }

  listAgentCatalog(
    projectId: string,
    options?: { forceRefresh?: boolean },
  ): Promise<import("../../contracts/agent-marketplace.js").AgentCatalogView> {
    return this.invoke("listAgentCatalog", projectId, options ?? {});
  }

  refreshAgentCatalog(
    projectId: string,
  ): Promise<import("../../contracts/agent-marketplace.js").AgentCatalogView> {
    return this.invoke("refreshAgentCatalog", projectId);
  }

  installAgentFromCatalog(
    projectId: string,
    input: import("../../contracts/agent-marketplace.js").InstallAgentFromCatalogInput,
  ): Promise<import("../../contracts/agent-marketplace.js").InstallAgentFromCatalogResult> {
    return this.invoke("installAgentFromCatalog", projectId, input);
  }

  uninstallAgentFromCatalog(
    projectId: string,
    input: import("../../contracts/agent-marketplace.js").UninstallAgentFromCatalogInput,
  ): Promise<void> {
    return this.invoke("uninstallAgentFromCatalog", projectId, input);
  }

  disableAgentCatalogListing(
    projectId: string,
    listingId: string,
  ): Promise<ProjectOSSettings> {
    return this.invoke("disableAgentCatalogListing", projectId, listingId);
  }

  reportAgentCatalogListing(
    projectId: string,
    input: { listingId: string; note?: string },
  ): Promise<ProjectOSSettings> {
    return this.invoke("reportAgentCatalogListing", projectId, input);
  }

  listInstalledMarketplaceAgentListingIds(projectId: string): Promise<string[]> {
    return this.invoke("listInstalledMarketplaceAgentListingIds", projectId);
  }

  exportCapabilityPack(
    projectId: string,
    input: import("../../contracts/agent-marketplace.js").ExportCapabilityPackInput,
  ): Promise<import("../../contracts/agent-marketplace.js").ExportCapabilityPackResult> {
    return this.invoke("exportCapabilityPack", projectId, input);
  }

  installAgentFromExportPack(
    projectId: string,
    input: import("../../contracts/agent-marketplace.js").InstallAgentFromExportPackInput,
  ): Promise<import("../../contracts/agent-pool-trace.js").AgentDefinition> {
    return this.invoke("installAgentFromExportPack", projectId, input);
  }

  installRulesFromExportPack(
    projectId: string,
    input: import("../../contracts/agent-marketplace.js").InstallRulesFromExportPackInput,
  ): Promise<{ packId: string; relativeRoot: string }> {
    return this.invoke("installRulesFromExportPack", projectId, input);
  }

  listWorkflowCatalog(
    projectId: string,
    options?: { forceRefresh?: boolean },
  ): Promise<import("../../contracts/workflow-marketplace.js").WorkflowCatalogView> {
    return this.invoke("listWorkflowCatalog", projectId, options ?? {});
  }

  refreshWorkflowCatalog(
    projectId: string,
  ): Promise<import("../../contracts/workflow-marketplace.js").WorkflowCatalogView> {
    return this.invoke("refreshWorkflowCatalog", projectId);
  }

  installWorkflowFromCatalog(
    projectId: string,
    input: import("../../contracts/workflow-marketplace.js").InstallWorkflowFromCatalogInput,
  ): Promise<import("../../contracts/loop-presets.js").LoopGraphPreset> {
    return this.invoke("installWorkflowFromCatalog", projectId, input);
  }

  uninstallWorkflowFromCatalog(
    projectId: string,
    input: import("../../contracts/workflow-marketplace.js").UninstallWorkflowFromCatalogInput,
  ): Promise<void> {
    return this.invoke("uninstallWorkflowFromCatalog", projectId, input);
  }

  disableWorkflowCatalogListing(
    projectId: string,
    listingId: string,
  ): Promise<ProjectOSSettings> {
    return this.invoke("disableWorkflowCatalogListing", projectId, listingId);
  }

  reportWorkflowCatalogListing(
    projectId: string,
    input: { listingId: string; note?: string },
  ): Promise<ProjectOSSettings> {
    return this.invoke("reportWorkflowCatalogListing", projectId, input);
  }

  listInstalledWorkflowListingIds(projectId: string): Promise<string[]> {
    return this.invoke("listInstalledWorkflowListingIds", projectId);
  }

  listLoopGraphPresets(projectId: string): Promise<{
    builtins: import("../../contracts/loop-presets.js").LoopGraphPreset[];
    user: import("../../contracts/loop-presets.js").LoopGraphPreset[];
  }> {
    return this.invoke("listLoopGraphPresets", projectId);
  }

  resolveLoopGraphPreset(
    projectId: string,
    presetId: string,
  ): Promise<import("../../contracts/loop-presets.js").LoopGraphPreset | null> {
    return this.invoke("resolveLoopGraphPreset", projectId, presetId);
  }

  installWorkflowFromExportPack(
    projectId: string,
    input: import("../../contracts/workflow-marketplace.js").InstallWorkflowFromExportPackInput,
  ): Promise<import("../../contracts/loop-presets.js").LoopGraphPreset> {
    return this.invoke("installWorkflowFromExportPack", projectId, input);
  }

  listStencilCatalog(
    projectId: string,
    options?: { forceRefresh?: boolean },
  ): Promise<import("../../contracts/stencil-marketplace.js").StencilCatalogView> {
    return this.invoke("listStencilCatalog", projectId, options ?? {});
  }

  refreshStencilCatalog(
    projectId: string,
  ): Promise<import("../../contracts/stencil-marketplace.js").StencilCatalogView> {
    return this.invoke("refreshStencilCatalog", projectId);
  }

  installStencilFromCatalog(
    projectId: string,
    input: import("../../contracts/stencil-marketplace.js").InstallStencilFromCatalogInput,
  ): Promise<import("../../contracts/ui-stencil.js").StencilDefinition[]> {
    return this.invoke("installStencilFromCatalog", projectId, input);
  }

  uninstallStencilFromCatalog(
    projectId: string,
    input: import("../../contracts/stencil-marketplace.js").UninstallStencilFromCatalogInput,
  ): Promise<void> {
    return this.invoke("uninstallStencilFromCatalog", projectId, input);
  }

  disableStencilCatalogListing(
    projectId: string,
    listingId: string,
  ): Promise<ProjectOSSettings> {
    return this.invoke("disableStencilCatalogListing", projectId, listingId);
  }

  reportStencilCatalogListing(
    projectId: string,
    input: { listingId: string; note?: string },
  ): Promise<ProjectOSSettings> {
    return this.invoke("reportStencilCatalogListing", projectId, input);
  }

  listInstalledStencilListingIds(projectId: string): Promise<string[]> {
    return this.invoke("listInstalledStencilListingIds", projectId);
  }

  listMergedStencilDefinitions(
    projectId: string,
  ): Promise<import("../../contracts/ui-stencil.js").StencilDefinition[]> {
    return this.invoke("listMergedStencilDefinitions", projectId);
  }

  installStencilFromExportPack(
    projectId: string,
    input: import("../../contracts/stencil-marketplace.js").InstallStencilFromExportPackInput,
  ): Promise<import("../../contracts/ui-stencil.js").StencilDefinition[]> {
    return this.invoke("installStencilFromExportPack", projectId, input);
  }

  installFromGitUrl(
    projectId: string,
    input: import("../../contracts/marketplace-git-install.js").InstallFromGitUrlInput,
  ): Promise<import("../../contracts/marketplace-git-install.js").InstallFromGitUrlResult> {
    return this.invoke("installFromGitUrl", projectId, input);
  }

  setSecret(ref: string, value: string): Promise<void> {
    return this.invoke("setSecret", ref, value);
  }

  deleteSecret(ref: string): Promise<void> {
    return this.invoke("deleteSecret", ref);
  }

  listLoopConnectorCredentials(): Promise<
    Array<{
      credentialRefId: string;
      vendorId: string;
      displayName: string;
      configured: boolean;
      updatedAt?: string;
    }>
  > {
    return this.invoke("listLoopConnectorCredentials");
  }

  setLoopConnectorCredential(
    credentialRefId: string,
    secret: string,
  ): Promise<{
    credentialRefId: string;
    configured: true;
    updatedAt: string;
  }> {
    return this.invoke("setLoopConnectorCredential", credentialRefId, secret);
  }

  deleteLoopConnectorCredential(
    credentialRefId: string,
  ): Promise<{ credentialRefId: string; configured: false }> {
    return this.invoke("deleteLoopConnectorCredential", credentialRefId);
  }

  consumeFallbackNotice(projectId: string): Promise<string | undefined> {
    return this.invoke("consumeFallbackNotice", projectId);
  }

  getMapContent(projectId: string): Promise<MapContentDocument> {
    return this.invoke("getMapContent", projectId);
  }

  createMapArtifact(
    projectId: string,
    input: CreateMapArtifactInput,
  ): Promise<MapArtifact> {
    return this.invoke("createMapArtifact", projectId, input);
  }

  createMapImageArtifact(
    projectId: string,
    input: import("../../contracts/map-content.js").CreateMapImageArtifactInput,
  ): Promise<MapArtifact> {
    return this.invoke("createMapImageArtifact", projectId, input);
  }

  getMapAssetDataUrl(projectId: string, assetPath: string): Promise<string> {
    return this.invoke("getMapAssetDataUrl", projectId, assetPath);
  }

  updateMapArtifact(
    projectId: string,
    artifactId: string,
    patch: UpdateMapArtifactPatch,
  ): Promise<MapArtifact> {
    return this.invoke("updateMapArtifact", projectId, artifactId, patch);
  }

  deleteMapArtifact(projectId: string, artifactId: string): Promise<void> {
    return this.invoke("deleteMapArtifact", projectId, artifactId);
  }

  listSpatialPins(projectId: string): Promise<SpatialPinHead[]> {
    return this.invoke("listSpatialPins", projectId);
  }

  getSpatialPin(projectId: string, pinId: string): Promise<SpatialPin | null> {
    return this.invoke("getSpatialPin", projectId, pinId);
  }

  upsertSpatialPin(projectId: string, pin: SpatialPin): Promise<SpatialPin> {
    return this.invoke("upsertSpatialPin", projectId, pin);
  }

  deleteSpatialPin(projectId: string, pinId: string): Promise<boolean> {
    return this.invoke("deleteSpatialPin", projectId, pinId);
  }

  resolveSpatialPins(
    projectId: string,
    locationHint: LocationHint,
  ): Promise<ResolvedSpatialPin[]> {
    return this.invoke("resolveSpatialPins", projectId, locationHint);
  }

  submitSpatialPin(
    projectId: string,
    pinId: string,
  ): Promise<SubmitSpatialPinResult> {
    return this.invoke("submitSpatialPin", projectId, pinId);
  }

  saveSpatialPinSnapshot(
    projectId: string,
    pinId: string,
    pngBase64: string,
  ): Promise<{ snapshotAssetPath: string }> {
    return this.invoke("saveSpatialPinSnapshot", projectId, pinId, pngBase64);
  }

  getRepoDesignSystem(
    projectId: string,
  ): Promise<import("../../contracts/repo-design-system.js").RepoDesignSystemSnapshot> {
    return this.invoke("getRepoDesignSystem", projectId);
  }

  listSpatialCaptureSessions(
    projectId: string,
  ): Promise<
    import("../../contracts/spatial-capture-session.js").SpatialCaptureSessionHead[]
  > {
    return this.invoke("listSpatialCaptureSessions", projectId);
  }

  getSpatialCaptureSession(
    projectId: string,
    sessionId: string,
  ): Promise<
    import("../../contracts/spatial-capture-session.js").SpatialCaptureSession | null
  > {
    return this.invoke("getSpatialCaptureSession", projectId, sessionId);
  }

  upsertSpatialCaptureSession(
    projectId: string,
    session: import("../../contracts/spatial-capture-session.js").SpatialCaptureSession,
  ): Promise<
    import("../../contracts/spatial-capture-session.js").SpatialCaptureSession
  > {
    return this.invoke("upsertSpatialCaptureSession", projectId, session);
  }

  deleteSpatialCaptureSession(
    projectId: string,
    sessionId: string,
  ): Promise<boolean> {
    return this.invoke("deleteSpatialCaptureSession", projectId, sessionId);
  }

  listSpatialCaptureFolders(
    projectId: string,
  ): Promise<
    import("../../contracts/spatial-capture-session.js").SpatialCaptureFolder[]
  > {
    return this.invoke("listSpatialCaptureFolders", projectId);
  }

  placeSpatialCaptureSession(
    projectId: string,
    sessionId: string,
    placement: import("../../contracts/spatial-capture-session.js").SpatialCapturePlacement,
  ): Promise<
    import("../../contracts/spatial-capture-session.js").SpatialCaptureSession
  > {
    return this.invoke(
      "placeSpatialCaptureSession",
      projectId,
      sessionId,
      placement,
    );
  }

  createSpatialCaptureFolder(
    projectId: string,
    name: string,
  ): Promise<
    import("../../contracts/spatial-capture-session.js").SpatialCaptureFolder
  > {
    return this.invoke("createSpatialCaptureFolder", projectId, name);
  }

  renameSpatialCaptureFolder(
    projectId: string,
    folderId: string,
    name: string,
  ): Promise<
    import("../../contracts/spatial-capture-session.js").SpatialCaptureFolder
  > {
    return this.invoke(
      "renameSpatialCaptureFolder",
      projectId,
      folderId,
      name,
    );
  }

  deleteSpatialCaptureFolder(
    projectId: string,
    folderId: string,
    options: import("../../contracts/spatial-capture-session.js").DeleteSpatialCaptureFolderOptions = {
      cascade: false,
    },
  ): Promise<boolean> {
    return this.invoke(
      "deleteSpatialCaptureFolder",
      projectId,
      folderId,
      options,
    );
  }

  mergeSpatialCaptureFolders(
    projectId: string,
    sourceFolderId: string,
    targetFolderId: string,
    options: import("../../contracts/spatial-capture-session.js").MergeSpatialCaptureFoldersOptions = {},
  ): Promise<
    import("../../contracts/spatial-capture-session.js").SpatialCaptureFolder
  > {
    return this.invoke(
      "mergeSpatialCaptureFolders",
      projectId,
      sourceFolderId,
      targetFolderId,
      options,
    );
  }

  suggestCaptureVersionTitle(
    projectId: string,
    target: { folderId: string } | { folderName: string },
  ): Promise<string> {
    return this.invoke("suggestCaptureVersionTitle", projectId, target);
  }

  saveSpatialCaptureBackdrop(
    projectId: string,
    sessionId: string,
    pngBase64: string,
  ): Promise<{ backdropAssetPath: string }> {
    return this.invoke(
      "saveSpatialCaptureBackdrop",
      projectId,
      sessionId,
      pngBase64,
    );
  }

  readProjectAssetBase64(
    projectId: string,
    relativePath: string,
  ): Promise<{ base64: string; mimeType: string } | null> {
    return this.invoke("readProjectAssetBase64", projectId, relativePath);
  }

  listLoopGraphs(projectId: string): Promise<import("../../contracts/loop-graph.js").LoopGraphHead[]> {
    return this.invoke("listLoopGraphs", projectId);
  }

  getLoopGraphIndex(projectId: string): Promise<import("../../contracts/loop-graph.js").LoopGraphIndex> {
    return this.invoke("getLoopGraphIndex", projectId);
  }

  getLoopGraph(
    projectId: string,
    loopId: string,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument | null> {
    return this.invoke("getLoopGraph", projectId, loopId);
  }

  upsertLoopGraph(
    projectId: string,
    document: import("../../contracts/loop-graph.js").LoopGraphDocument,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return this.invoke("upsertLoopGraph", projectId, document);
  }

  createLoopGraph(
    projectId: string,
    title?: string,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return this.invoke<import("../../contracts/loop-graph.js").LoopGraphDocument>(
      "createLoopGraph",
      projectId,
    ).then(async (doc) => {
      if (!title?.trim()) return doc;
      return this.upsertLoopGraph(projectId, { ...doc, title: title.trim() });
    });
  }

  deleteLoopGraph(projectId: string, loopId: string): Promise<boolean> {
    return this.invoke("deleteLoopGraph", projectId, loopId);
  }

  setLastActiveLoopGraph(projectId: string, loopId: string): Promise<void> {
    return this.invoke("setLastActiveLoopGraph", projectId, loopId);
  }

  linkLoopGraphToSession(
    projectId: string,
    loopId: string,
    sessionId: string,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument | null> {
    return this.invoke("linkLoopGraphToSession", projectId, loopId, sessionId);
  }

  unlinkLoopGraphFromSession(
    projectId: string,
    loopId: string,
    sessionId: string,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument | null> {
    return this.invoke("unlinkLoopGraphFromSession", projectId, loopId, sessionId);
  }

  compileLoopGraph(
    projectId: string,
    loopId: string,
  ): Promise<import("../../contracts/loop-graph.js").LoopCompileResult> {
    return this.invoke("compileLoopGraph", projectId, loopId);
  }

  approveLoopSpec(
    projectId: string,
    loopId: string,
    spec: import("../../contracts/loop-graph.js").LoopSpec,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return this.invoke("approveLoopSpec", projectId, loopId, spec);
  }

  preflightLoopRun(
    projectId: string,
    loopId: string,
    options?: {
      specVersion?: string;
      branch?: string;
      materials?: import("../../contracts/loop-task-materials.js").LoopTaskMaterial[];
    },
  ): Promise<{
    ok: boolean;
    canStart: boolean;
    items: Array<{
      id: string;
      severity: "blocker" | "warning" | "info";
      code: string;
      message: string;
      nodeId?: string;
      materialId?: string;
    }>;
  }> {
    return this.invoke("preflightLoopRun", projectId, loopId, options ?? {});
  }

  ingestLoopTaskMaterial(
    projectId: string,
    input: {
      fileName: string;
      mimeType?: string;
      bytesBase64: string;
      materialId?: string;
      xlsxSelection?: {
        sheet?: string;
        cellRange?: string;
        role?: "requirement" | "test" | "business";
      };
      pdfSelection?: { pageStart?: number; pageEnd?: number };
    },
  ): Promise<{
    ok: boolean;
    error?: string;
    material?: import("../../contracts/loop-task-materials.js").LoopTaskMaterial;
  }> {
    return this.invoke("ingestLoopTaskMaterial", projectId, input);
  }

  ingestLoopUrlMaterial(
    projectId: string,
    input: {
      url: string;
      materialId?: string;
      title?: string;
    },
  ): Promise<{
    ok: boolean;
    error?: string;
    material?: import("../../contracts/loop-task-materials.js").LoopTaskMaterial;
  }> {
    return this.invoke("ingestLoopUrlMaterial", projectId, input);
  }

  startLoopInstance(
    projectId: string,
    loopId: string,
    specVersion?: string,
    featureNodeId?: string,
    options?: {
      branch?: string;
      materials?: import("../../contracts/loop-task-materials.js").LoopTaskMaterial[];
      skipPreflight?: boolean;
    },
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return this.invoke(
      "startLoopInstance",
      projectId,
      loopId,
      specVersion ?? "",
      featureNodeId ?? "",
      options ?? {},
    );
  }

  startLoopInstanceWithParams(
    projectId: string,
    loopId: string,
    params: Record<string, unknown>,
    options?: { specVersion?: string; idempotencyKey?: string },
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return this.invoke(
      "startLoopInstanceWithParams",
      projectId,
      loopId,
      params,
      options ?? {},
    );
  }

  startLoopInstanceFromEvent(
    projectId: string,
    loopId: string,
    event: { eventId: string; eventType: string; payload?: Record<string, unknown> },
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return this.invoke("startLoopInstanceFromEvent", projectId, loopId, event);
  }

  enqueueOfflineLoopEvent(
    projectId: string,
    loopId: string,
    event: { eventId: string; eventType: string; payload?: Record<string, unknown> },
  ): Promise<{
    outcome: "queued" | "dropped_duplicate";
    dedupeKey: string;
    queuedCount: number;
  }> {
    return this.invoke("enqueueOfflineLoopEvent", projectId, loopId, event);
  }

  listOfflineLoopEventQueue(projectId: string): Promise<
    Array<{
      dedupeKey: string;
      loopId: string;
      eventId: string;
      eventType: string;
      status: string;
      enqueuedAt: string;
      lastError?: string;
    }>
  > {
    return this.invoke("listOfflineLoopEventQueue", projectId);
  }

  drainOfflineLoopEventQueue(
    projectId: string,
    options?: { max?: number },
  ): Promise<{ drained: number; failed: number; queuedRemaining: number }> {
    return this.invoke("drainOfflineLoopEventQueue", projectId, options ?? {});
  }

  listPendingLoopConnectorOps(
    projectId: string,
    loopId: string,
  ): Promise<
    Array<{
      instanceId: string;
      nodeId: string;
      vendorId: string;
      displayName: string;
      capabilityId: string;
      queuedAt: string;
      dispatchState?: string;
      implStatus: string;
      liveStatus: string;
      risk?: string;
    }>
  > {
    return this.invoke("listPendingLoopConnectorOps", projectId, loopId);
  }

  settleLoopConnectorOp(
    projectId: string,
    loopId: string,
    instanceId: string,
  ): Promise<{
    ok: boolean;
    vendorId: string;
    capabilityId: string;
    code?: string;
    message: string;
    pendingRemaining: number;
  }> {
    return this.invoke(
      "settleLoopConnectorOp",
      projectId,
      loopId,
      instanceId,
    );
  }

  recoverAndSettleLoopOfflineQueue(
    projectId: string,
    options?: {
      maxEvents?: number;
      maxConnectorSettles?: number;
      maxEventDrainPasses?: number;
      trigger?: "startup" | "reopen" | "manual";
      forceConnectorSettle?: boolean;
    },
  ): Promise<import("../../contracts/api.js").LoopOfflineAutoSettleSummary> {
    return this.invoke(
      "recoverAndSettleLoopOfflineQueue",
      projectId,
      options ?? {},
    );
  }

  getLastLoopOfflineAutoSettleSummary(
    projectId: string,
  ): Promise<import("../../contracts/api.js").LoopOfflineAutoSettleSummary | null> {
    return this.invoke("getLastLoopOfflineAutoSettleSummary", projectId);
  }

  restoreLoopInstanceFromCheckpoint(
    projectId: string,
    loopId: string,
    instanceId: string,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return this.invoke(
      "restoreLoopInstanceFromCheckpoint",
      projectId,
      loopId,
      instanceId,
    );
  }

  listLoopRunHistory(
    projectId: string,
    loopId: string,
  ): Promise<
    Array<{
      id: string;
      status: string;
      specVersion: string;
      startedAt: string;
      completedAt?: string;
      round: number;
      errorMessage?: string;
    }>
  > {
    return this.invoke("listLoopRunHistory", projectId, loopId);
  }

  deriveDraftFromLoopInstance(
    projectId: string,
    loopId: string,
    instanceId: string,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return this.invoke("deriveDraftFromLoopInstance", projectId, loopId, instanceId);
  }

  pauseLoopInstance(
    projectId: string,
    loopId: string,
    instanceId: string,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return this.invoke("pauseLoopInstance", projectId, loopId, instanceId);
  }

  cancelLoopInstance(
    projectId: string,
    loopId: string,
    instanceId: string,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return this.invoke("cancelLoopInstance", projectId, loopId, instanceId);
  }

  resumeLoopInstance(
    projectId: string,
    loopId: string,
    instanceId: string,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return this.invoke("resumeLoopInstance", projectId, loopId, instanceId);
  }

  resolveLoopHitl(
    projectId: string,
    loopId: string,
    instanceId: string,
    answers: import("../../contracts/loop-graph.js").LoopHitlAnswer[],
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return this.invoke("resolveLoopHitl", projectId, loopId, instanceId, answers);
  }

  patchLoopDutyProgress(
    projectId: string,
    loopId: string,
    instanceId: string,
    input: {
      nodeId: string;
      itemId: string;
      status: import("../../contracts/loop-graph.js").LoopDutyItemStatus;
    },
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return this.invoke(
      "patchLoopDutyProgress",
      projectId,
      loopId,
      instanceId,
      input,
    );
  }

  mutateLoopDutyChecklist(
    projectId: string,
    loopId: string,
    instanceId: string,
    input: {
      nodeId: string;
      mutate: import("../../contracts/loop-graph.js").LoopDutyChecklistMutateOp;
    },
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return this.invoke(
      "mutateLoopDutyChecklist",
      projectId,
      loopId,
      instanceId,
      input,
    );
  }

  getLoopInstanceEvents(
    projectId: string,
    loopId: string,
    instanceId: string,
  ): Promise<import("../../contracts/loop-graph.js").LoopInstanceEvent[]> {
    return this.invoke("getLoopInstanceEvents", projectId, loopId, instanceId);
  }

  advanceLoopInstance(
    projectId: string,
    loopId: string,
    instanceId: string,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return this.invoke("advanceLoopInstance", projectId, loopId, instanceId);
  }

  sendLoopAuthoringTurn(
    projectId: string,
    loopId: string,
    request: import("../../contracts/loop-graph.js").LoopAuthoringTurnRequest,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return this.invoke("sendLoopAuthoringTurn", projectId, loopId, request);
  }

  setLoopExecutionLoopbackMode(
    mode: "off" | "local_tools",
  ): Promise<{ mode: "off" | "local_tools"; live: false; label: string }> {
    return this.invoke("setLoopExecutionLoopbackMode", mode);
  }

  setLoopAuthoringLoopbackMode(
    mode: "off" | "demo_edit",
  ): Promise<{ mode: "off" | "demo_edit"; live: false }> {
    return this.invoke("setLoopAuthoringLoopbackMode", mode);
  }

  answerLoopGoalClarification(
    projectId: string,
    loopId: string,
    answers: import("../../contracts/loop-graph.js").LoopGoalClarificationAnswer[],
    options?: import("../../contracts/loop-graph.js").LoopGoalClarificationOptions,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return this.invoke(
      "answerLoopGoalClarification",
      projectId,
      loopId,
      answers,
      options ?? {},
    );
  }

  cancelLoopGoalClarification(
    projectId: string,
    loopId: string,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return this.invoke("cancelLoopGoalClarification", projectId, loopId);
  }

  confirmLoopGoalContext(
    projectId: string,
    loopId: string,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return this.invoke("confirmLoopGoalContext", projectId, loopId);
  }

  acceptLoopGraphEditOffer(
    projectId: string,
    loopId: string,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return this.invoke("acceptLoopGraphEditOffer", projectId, loopId);
  }

  dismissLoopGraphEditOffer(
    projectId: string,
    loopId: string,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return this.invoke("dismissLoopGraphEditOffer", projectId, loopId);
  }

  undoLoopDraft(
    projectId: string,
    loopId: string,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return this.invoke("undoLoopDraft", projectId, loopId);
  }

  redoLoopDraft(
    projectId: string,
    loopId: string,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return this.invoke("redoLoopDraft", projectId, loopId);
  }

  setLoopComposerMode(
    projectId: string,
    loopId: string,
    mode: import("../../contracts/loop-graph.js").LoopComposerMode,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return this.invoke("setLoopComposerMode", projectId, loopId, mode);
  }

  ensureDiagramDesignSkill(
    projectId: string,
  ): Promise<import("../../contracts/diagram-graph.js").EnsureDiagramDesignSkillResult> {
    return this.invoke("ensureDiagramDesignSkill", projectId);
  }

  getDiagramSkillPackStatus(
    projectId: string,
  ): Promise<import("../../contracts/diagram-graph.js").DiagramSkillPackStatus> {
    return this.invoke("getDiagramSkillPackStatus", projectId);
  }

  getDiagramIndex(
    projectId: string,
  ): Promise<import("../../contracts/diagram-graph.js").DiagramIndex> {
    return this.invoke("getDiagramIndex", projectId);
  }

  listDiagrams(
    projectId: string,
  ): Promise<import("../../contracts/diagram-graph.js").DiagramArtifactMeta[]> {
    return this.invoke("listDiagrams", projectId);
  }

  getDiagram(
    projectId: string,
    diagramId: string,
  ): Promise<import("../../contracts/diagram-graph.js").DiagramArtifact | null> {
    return this.invoke("getDiagram", projectId, diagramId);
  }

  deleteDiagram(projectId: string, diagramId: string): Promise<boolean> {
    return this.invoke("deleteDiagram", projectId, diagramId);
  }

  updateDiagramNotes(
    projectId: string,
    diagramId: string,
    input: import("../../contracts/diagram-graph.js").UpdateDiagramNotesInput,
  ): Promise<import("../../contracts/diagram-graph.js").DiagramNotesDocument> {
    return this.invoke("updateDiagramNotes", projectId, diagramId, input);
  }

  chooseDiagramStyle(
    projectId: string,
    input: import("../../contracts/diagram-graph.js").ChooseDiagramStyleInput,
  ): Promise<import("../../contracts/diagram-graph.js").DiagramIndex> {
    return this.invoke("chooseDiagramStyle", projectId, input);
  }

  generateDiagram(
    projectId: string,
    input: import("../../contracts/diagram-graph.js").GenerateDiagramInput,
  ): Promise<import("../../contracts/diagram-graph.js").DiagramArtifact> {
    return this.invoke("generateDiagram", projectId, input);
  }

  listWireframePacks(
    projectId: string,
  ): Promise<import("../../contracts/ui-wireframe-pack.js").WireframePackMeta[]> {
    return this.invoke("listWireframePacks", projectId);
  }

  getWireframePackIndex(
    projectId: string,
  ): Promise<import("../../contracts/ui-wireframe-pack.js").WireframePackIndex> {
    return this.invoke("getWireframePackIndex", projectId);
  }

  getWireframePack(
    projectId: string,
    packId: string,
  ): Promise<import("../../contracts/ui-wireframe-pack.js").WireframePack | null> {
    return this.invoke("getWireframePack", projectId, packId);
  }

  generateWireframePack(
    projectId: string,
    input: import("../../contracts/ui-wireframe-pack.js").GenerateWireframePackInput,
  ): Promise<import("../../contracts/ui-wireframe-pack.js").WireframePack> {
    return this.invoke("generateWireframePack", projectId, input);
  }

  updateWireframePackDraft(
    projectId: string,
    packId: string,
    input: import("../../contracts/ui-wireframe-pack.js").UpdateWireframePackDraftInput,
  ): Promise<import("../../contracts/ui-wireframe-pack.js").WireframePack> {
    return this.invoke("updateWireframePackDraft", projectId, packId, input);
  }

  deleteWireframeScreen(
    projectId: string,
    packId: string,
    screenId: string,
  ): Promise<import("../../contracts/ui-wireframe-pack.js").WireframePack> {
    return this.invoke("deleteWireframeScreen", projectId, packId, screenId);
  }

  freezeWireframePack(
    projectId: string,
    packId: string,
    input: import("../../contracts/ui-wireframe-pack.js").FreezeWireframePackInput = {},
  ): Promise<import("../../contracts/ui-wireframe-pack.js").WireframePack> {
    return this.invoke("freezeWireframePack", projectId, packId, input);
  }

  buildImplementAgainstPackBrief(
    projectId: string,
    packId: string,
  ): Promise<import("../../contracts/ui-wireframe-pack.js").ImplementAgainstPackBrief> {
    return this.invoke("buildImplementAgainstPackBrief", projectId, packId);
  }

  listWireframeGaps(
    projectId: string,
    packId: string,
  ): Promise<import("../../contracts/ui-wireframe-pack.js").WireframeGap[]> {
    return this.invoke("listWireframeGaps", projectId, packId);
  }

  upsertWireframeGap(
    projectId: string,
    packId: string,
    input: import("../../contracts/ui-wireframe-pack.js").UpsertWireframeGapInput,
  ): Promise<import("../../contracts/ui-wireframe-pack.js").WireframeGap> {
    return this.invoke("upsertWireframeGap", projectId, packId, input);
  }

  scanWireframeStructGaps(
    projectId: string,
    packId: string,
    input: import("../../contracts/ui-wireframe-pack.js").ScanWireframeStructGapsInput = {},
  ): Promise<import("../../contracts/ui-wireframe-pack.js").WireframeGap[]> {
    return this.invoke("scanWireframeStructGaps", projectId, packId, input);
  }

  bindWireframePackFeature(
    projectId: string,
    packId: string,
    featureId: string,
  ): Promise<import("../../contracts/ui-wireframe-pack.js").WireframePack> {
    return this.invoke("bindWireframePackFeature", projectId, packId, featureId);
  }

  markWireframePackRealized(
    projectId: string,
    packId: string,
  ): Promise<import("../../contracts/ui-wireframe-pack.js").WireframePack> {
    return this.invoke("markWireframePackRealized", projectId, packId);
  }

  deleteWireframePack(projectId: string, packId: string): Promise<boolean> {
    return this.invoke("deleteWireframePack", projectId, packId);
  }

  getLabState(
    projectId: string,
  ): Promise<import("../../contracts/product-lab.js").LabStateDocument> {
    return this.invoke("getLabState", projectId);
  }

  upsertLabState(
    projectId: string,
    document: import("../../contracts/product-lab.js").LabStateDocument,
  ): Promise<import("../../contracts/product-lab.js").LabStateDocument> {
    return this.invoke("upsertLabState", projectId, document);
  }

  getLabLaunchProfile(
    projectId: string,
  ): Promise<import("../../contracts/product-lab.js").LabLaunchProfile> {
    return this.invoke("getLabLaunchProfile", projectId);
  }

  listTheses(
    projectId: string,
  ): Promise<import("../../contracts/first-principles.js").ThesisIndex> {
    return this.invoke("listTheses", projectId);
  }

  getThesisSession(
    projectId: string,
    sessionId: string,
  ): Promise<import("../../contracts/first-principles.js").FirstPrinciplesSession | null> {
    return this.invoke("getThesisSession", projectId, sessionId);
  }

  upsertThesisSession(
    projectId: string,
    session: import("../../contracts/first-principles.js").FirstPrinciplesSession,
  ): Promise<import("../../contracts/first-principles.js").FirstPrinciplesSession> {
    return this.invoke("upsertThesisSession", projectId, session);
  }

  startFirstPrinciplesSession(
    request: import("../../contracts/first-principles.js").StartFirstPrinciplesRequest,
  ): Promise<import("../../contracts/first-principles.js").FirstPrinciplesSession> {
    return this.invoke("startFirstPrinciplesSession", request);
  }

  answerFirstPrinciplesTurn(
    request: import("../../contracts/first-principles.js").AnswerFirstPrinciplesRequest,
  ): Promise<import("../../contracts/first-principles.js").FirstPrinciplesSession> {
    return this.invoke("answerFirstPrinciplesTurn", request);
  }

  resolveFirstPrinciplesConflict(
    request: import("../../contracts/first-principles.js").ResolveFirstPrinciplesConflictRequest,
  ): Promise<import("../../contracts/first-principles.js").FirstPrinciplesSession> {
    return this.invoke("resolveFirstPrinciplesConflict", request);
  }

  writeFirstPrinciplesPlannedFeature(
    request: import("../../contracts/first-principles.js").WriteFirstPrinciplesFeatureRequest,
  ): Promise<import("../../contracts/first-principles.js").FirstPrinciplesFeatureWriteResult> {
    return this.invoke("writeFirstPrinciplesPlannedFeature", request);
  }

  getReminderTimeline(
    projectId: string,
  ): Promise<import("../../contracts/reminder-graph.js").ReminderTimelineDocument> {
    return this.invoke("getReminderTimeline", projectId);
  }

  syncReminderTimeline(
    projectId: string,
  ): Promise<import("../../contracts/reminder-graph.js").ReminderTimelineDocument> {
    return this.invoke("syncReminderTimeline", projectId);
  }

  reorderReminderItem(
    projectId: string,
    input: import("../../contracts/reminder-graph.js").ReminderReorderInput,
  ): Promise<import("../../contracts/reminder-graph.js").ReminderTimelineDocument> {
    return this.invoke("reorderReminderItem", projectId, input);
  }

  acceptReminderEditOffer(
    projectId: string,
  ): Promise<import("../../contracts/reminder-graph.js").ReminderTimelineDocument> {
    return this.invoke("acceptReminderEditOffer", projectId);
  }

  dismissReminderEditOffer(
    projectId: string,
  ): Promise<import("../../contracts/reminder-graph.js").ReminderTimelineDocument> {
    return this.invoke("dismissReminderEditOffer", projectId);
  }

  setReminderMilestoneStatus(
    projectId: string,
    input: import("../../contracts/reminder-graph.js").ReminderMilestoneCompleteInput,
  ): Promise<import("../../contracts/reminder-graph.js").ReminderTimelineDocument> {
    return this.invoke("setReminderMilestoneStatus", projectId, input);
  }

  sendReminderAuthoringTurn(
    projectId: string,
    request: import("../../contracts/reminder-graph.js").ReminderAuthoringTurnRequest,
  ): Promise<import("../../contracts/reminder-graph.js").ReminderAuthoringTurnResult> {
    return this.invoke("sendReminderAuthoringTurn", projectId, request);
  }

  setReminderComposerMode(
    projectId: string,
    mode: import("../../contracts/reminder-graph.js").ReminderComposerMode,
  ): Promise<import("../../contracts/reminder-graph.js").ReminderTimelineDocument> {
    return this.invoke("setReminderComposerMode", projectId, mode);
  }

  applyReminderDayMutation(
    projectId: string,
    mutation: import("../../contracts/reminder-graph.js").ReminderDayMutation,
  ): Promise<import("../../contracts/reminder-graph.js").ReminderTimelineDocument> {
    return this.invoke("applyReminderDayMutation", projectId, mutation);
  }

  getReminderSourceExcerpt(
    projectId: string,
    request: import("../../contracts/reminder-graph.js").ReminderSourceExcerptRequest,
  ): Promise<import("../../contracts/reminder-graph.js").ReminderSourceExcerptResult> {
    return this.invoke("getReminderSourceExcerpt", projectId, request);
  }

  getTeamBoard(
    projectId: string,
  ): Promise<import("../../contracts/team-board.js").TeamBoardDocument> {
    return this.invoke("getTeamBoard", projectId);
  }

  saveTeamBoard(
    projectId: string,
    document: import("../../contracts/team-board.js").TeamBoardDocument,
  ): Promise<import("../../contracts/team-board.js").TeamBoardDocument> {
    return this.invoke("saveTeamBoard", projectId, document);
  }

  runChatBoardDigest(
    projectId: string,
    request: import("../../contracts/team-board.js").RunChatBoardDigestRequest,
  ): Promise<import("../../contracts/team-board.js").RunChatBoardDigestResult> {
    return this.invoke("runChatBoardDigest", projectId, request);
  }

  getTeamSnapshot(
    projectId: string,
  ): Promise<import("../../contracts/team-cooperation.js").TeamSnapshot> {
    return this.invoke("getTeamSnapshot", projectId);
  }

  setActiveTeamPerson(
    projectId: string,
    personId: string,
  ): Promise<import("../../contracts/team-cooperation.js").TeamSnapshot> {
    return this.invoke("setActiveTeamPerson", projectId, personId);
  }

  upsertRosterPerson(
    projectId: string,
    input: import("../../contracts/team-cooperation.js").UpsertTeamPersonInput,
  ): Promise<import("../../contracts/team-cooperation.js").TeamSnapshot> {
    return this.invoke("upsertRosterPerson", projectId, input);
  }

  removeRosterPerson(
    projectId: string,
    personId: string,
  ): Promise<import("../../contracts/team-cooperation.js").TeamSnapshot> {
    return this.invoke("removeRosterPerson", projectId, personId);
  }

  claimNode(
    projectId: string,
    nodeId: string,
    _personId?: string,
  ): Promise<import("../../contracts/team-cooperation.js").TeamSnapshot> {
    // Active person is resolved server-side from the team snapshot.
    return this.invoke("claimNode", projectId, nodeId);
  }

  markNodePlanned(
    projectId: string,
    nodeId: string,
  ): Promise<import("../../contracts/team-cooperation.js").TeamSnapshot> {
    return this.invoke("markNodePlanned", projectId, nodeId);
  }

  completeFeature(
    projectId: string,
    nodeId: string,
  ): Promise<import("../../contracts/team-cooperation.js").TeamSnapshot> {
    return this.invoke("completeFeature", projectId, nodeId);
  }

  submitAcceptance(
    projectId: string,
    nodeId: string,
  ): Promise<import("../../contracts/team-cooperation.js").TeamSnapshot> {
    return this.invoke("submitAcceptance", projectId, nodeId);
  }

  resolveAcceptance(
    projectId: string,
    input: {
      acceptanceId?: string;
      nodeId?: string;
      action: "accept" | "reject";
      reviewerNote?: string;
      acceptWithGap?: boolean;
    },
  ): Promise<import("../../contracts/team-cooperation.js").TeamSnapshot> {
    return this.invoke("resolveAcceptance", projectId, input);
  }

  endWork(
    projectId: string,
    input?: import("../../contracts/team-cooperation.js").EndWorkInput,
  ): Promise<import("../../contracts/team-cooperation.js").TeamSnapshot> {
    return this.invoke("endWork", projectId, input ?? {});
  }

  continueHandoff(
    projectId: string,
    handoffId: string,
    confirmOverwrite?: boolean,
  ): Promise<import("../../contracts/team-cooperation.js").ContinueHandoffResult> {
    return this.invoke(
      "continueHandoff",
      projectId,
      handoffId,
      confirmOverwrite ?? false,
    );
  }

  saveDecision(
    projectId: string,
    input: import("../../contracts/team-cooperation.js").CreateDecisionInput,
  ): Promise<import("../../contracts/team-cooperation.js").TeamSnapshot> {
    return this.invoke("saveDecision", projectId, input);
  }

  updateDecision(
    projectId: string,
    input: import("../../contracts/team-cooperation.js").UpdateDecisionInput,
  ): Promise<import("../../contracts/team-cooperation.js").TeamSnapshot> {
    return this.invoke("updateDecision", projectId, input);
  }

  deleteDecision(
    projectId: string,
    decisionId: string,
  ): Promise<import("../../contracts/team-cooperation.js").TeamSnapshot> {
    return this.invoke("deleteDecision", projectId, decisionId);
  }

  createQuickIdea(
    projectId: string,
    input: import("../../contracts/team-cooperation.js").CreateIdeaInput,
  ): Promise<import("../../contracts/team-cooperation.js").TeamSnapshot> {
    const payload =
      typeof input === "string" ? { rawText: input } : input;
    return this.invoke("createQuickIdea", projectId, payload);
  }

  importMeetingNotes(
    projectId: string,
    title: string,
    text: string,
  ): Promise<import("../../contracts/team-cooperation.js").ImportMeetingNotesResult> {
    return this.invoke("importMeetingNotes", projectId, title, text);
  }

  applyMeetingDraft(
    projectId: string,
    meetingId: string,
    acceptDecisionIds: string[],
    acceptNodeTempRefs: string[],
  ): Promise<import("../../contracts/team-cooperation.js").TeamSnapshot> {
    return this.invoke(
      "applyMeetingDraft",
      projectId,
      meetingId,
      acceptDecisionIds,
      acceptNodeTempRefs,
    );
  }

  getCollaborationDirectory(
    projectId: string,
  ): Promise<import("../../contracts/team-cooperation.js").CollaborationDirectory> {
    return this.invoke("getCollaborationDirectory", projectId);
  }

  getCollaborationChat(
    projectId: string,
  ): Promise<import("../../contracts/team-cooperation.js").CollaborationChatDocument> {
    return this.invoke("getCollaborationChat", projectId);
  }

  saveCollaborationChat(
    projectId: string,
    document: import("../../contracts/team-cooperation.js").CollaborationChatDocument,
  ): Promise<import("../../contracts/team-cooperation.js").CollaborationChatDocument> {
    return this.invoke("saveCollaborationChat", projectId, document);
  }

  runCollaborationAgentTurn(
    request: import("../../contracts/team-cooperation.js").CollaborationAgentTurnRequest,
  ): Promise<import("../../contracts/team-cooperation.js").CollaborationAgentTurnResult> {
    return this.invoke("runCollaborationAgentTurn", request);
  }

  initMapArtifactStack(
    projectId: string,
    artifactId: string,
    stackId: string,
  ): Promise<MapArtifact> {
    return this.invoke("initMapArtifactStack", projectId, artifactId, stackId);
  }

  attachMapArtifactToStack(
    projectId: string,
    artifactId: string,
    input: import("../../contracts/map-content.js").AttachMapArtifactInput,
  ): Promise<MapArtifact> {
    return this.invoke("attachMapArtifactToStack", projectId, artifactId, input);
  }

  detachMapArtifactFromStack(
    projectId: string,
    artifactId: string,
    input: import("../../contracts/map-content.js").DetachMapArtifactInput,
  ): Promise<MapArtifact> {
    return this.invoke("detachMapArtifactFromStack", projectId, artifactId, input);
  }

  setMapArtifactStackActive(
    projectId: string,
    stackId: string,
    artifactId: string,
  ): Promise<MapArtifact> {
    return this.invoke("setMapArtifactStackActive", projectId, stackId, artifactId);
  }

  reorderMapArtifactStack(
    projectId: string,
    stackId: string,
    input: import("../../contracts/map-content.js").ReorderMapArtifactStackInput,
  ): Promise<MapArtifact> {
    return this.invoke("reorderMapArtifactStack", projectId, stackId, input);
  }

  applyMapWorkGroupMutation(
    projectId: string,
    input: import("../../contracts/map-work-group.js").MapWorkGroupMutationInput,
  ): Promise<MapContentDocument> {
    return this.invoke("applyMapWorkGroupMutation", projectId, input);
  }

  updateMapWorkGroup(
    projectId: string,
    workGroupId: string,
    patch: import("../../contracts/map-work-group.js").UpdateMapWorkGroupPatch,
  ): Promise<MapContentDocument> {
    return this.invoke("updateMapWorkGroup", projectId, workGroupId, patch);
  }

  transcribeAudio(
    request: import("../../contracts/voice-input.js").TranscribeAudioRequest,
  ): Promise<import("../../contracts/voice-input.js").TranscribeAudioResult> {
    return this.invoke("transcribeAudio", request);
  }
}
