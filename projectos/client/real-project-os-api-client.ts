import type { AgentRun } from "../contracts/agent-run.js";
import type {
  RestoredPendingDecisions,
  RunCheckpoint,
  RunDecision,
} from "../contracts/run-state.js";
import type { DelegateLiveWaitSnapshot } from "../contracts/delegate-live-wait.js";
import type { GlobalContextBundle, NodeContextBundle } from "../contracts/local-context.js";
import type {
  AgentAnswerResult,
  AgentAskRequest,
} from "../contracts/agent-conversation.js";
import type { Disposable, ProjectOSApi } from "../contracts/api.js";
import type { ContextPayload, CurrentWorkState } from "../contracts/context.js";
import type { ApplyResult, GeneratedDiff, RestoreApplyResult } from "../contracts/diff.js";
import type {
  FileTimelineEntry,
  FileTimelineSnapshotContent,
  SaveFileWithHistoryResult,
} from "../contracts/file-timeline.js";
import type {
  ChatSessionHead,
  ChatSessionIndex,
  ChatSessionRecord,
} from "../contracts/chat-session.js";
import type { VerificationRunResult } from "../contracts/exec-command.js";
import type { VerificationCommandApprovalStatus } from "../contracts/verification-command-approval.js";
import type { AgentRunEvent, AgentTransientTrace } from "../contracts/events.js";
import type { StreamingDeltaEvent } from "../contracts/run-state.js";
import type { ProjectGraph, StructureScanOptions } from "../contracts/graph.js";
import type {
  StructureScanProgress,
  StructureScanProgressEvent,
} from "../contracts/structure-scan-progress.js";
import type { HarnessRecord } from "../contracts/harness.js";
import type {
  CreatePlanRequest,
  ImplementationPlan,
  UpdatePlanRequest,
} from "../contracts/implementation-plan.js";
import type {
  DebugSession,
  StartDebugSessionRequest,
  SubmitDebugReproRequest,
} from "../contracts/debug-session.js";
import type { ProjectOSProject } from "../contracts/project.js";
import type { ProjectDescription } from "../contracts/project-description.js";
import type {
  PromptRefineRequest,
  PromptRefinement,
} from "../contracts/prompt-refinement.js";
import type { SemanticTree } from "../contracts/semantic-tree.js";
import type { WorkspaceDirectoryEntry } from "../contracts/workspace-directory.js";
import type {
  CreateMapArtifactInput,
  MapArtifact,
  MapContentDocument,
  UpdateMapArtifactPatch,
} from "../contracts/map-content.js";
import type { ExecutorOption } from "../contracts/executor-selection.js";
import type { ListSkillsResult, SkillContent } from "../contracts/skills.js";
import type { AgentHarnessConfig } from "../contracts/agent-harness-config.js";
import type {
  AgentMemoryDocument,
  MemoryAdmissionState,
  MemoryCandidate,
  MemorySettingsPatch,
} from "../contracts/agent-memory.js";
import type {
  AgentWorktreeRecord,
  CreateAgentWorktreeOptions,
  MergeAgentWorktreeOptions,
} from "../contracts/agent-worktree.js";
import type {
  LocationHint,
  ResolvedSpatialPin,
  SpatialPin,
  SpatialPinHead,
  SubmitSpatialPinResult,
} from "../contracts/spatial-pin.js";
import type { ApiTransport } from "./transport/ApiTransport.js";
import { NotConnectedTransport } from "./transport/NotConnectedTransport.js";

export interface RealProjectOSApiClientOptions {
  transport?: ApiTransport;
}

export class RealProjectOSApiClient implements ProjectOSApi {
  private readonly transport: ApiTransport;

  constructor(options: RealProjectOSApiClientOptions = {}) {
    this.transport = options.transport ?? new NotConnectedTransport();
  }

  openSampleWorkspace(): Promise<ProjectOSProject> {
    return this.transport.openSampleWorkspace();
  }

  openWorkspace(path: string): Promise<ProjectOSProject> {
    return this.transport.openWorkspace(path);
  }

  analyzeWorkspace(projectId: string, options?: StructureScanOptions): Promise<ProjectGraph> {
    return this.transport.analyzeWorkspace(projectId, options);
  }

  getStructureScanProgress(
    projectId: string,
  ): Promise<StructureScanProgress | null> {
    return this.transport.getStructureScanProgress(projectId);
  }

  streamStructureScan(
    projectId: string,
    cb: (event: StructureScanProgressEvent) => void,
  ): Disposable {
    return this.transport.streamStructureScan(projectId, cb);
  }

  cancelStructureScan(projectId: string): Promise<boolean> {
    return this.transport.cancelStructureScan(projectId);
  }

  cancelAsk(projectId: string): Promise<boolean> {
    return this.transport.cancelAsk(projectId);
  }

  getProjectGraph(projectId: string): Promise<ProjectGraph> {
    return this.transport.getProjectGraph(projectId);
  }

  getSemanticTree(projectId: string): Promise<SemanticTree> {
    return this.transport.getSemanticTree(projectId);
  }

  listWorkspaceDirectory(
    projectId: string,
    relativePath: string,
  ): Promise<WorkspaceDirectoryEntry[]> {
    return this.transport.listWorkspaceDirectory(projectId, relativePath);
  }

  assignFileOwner(projectId: string, filePath: string, nodeId: string): Promise<ProjectGraph> {
    return this.transport.assignFileOwner(projectId, filePath, nodeId);
  }

  getWorkspaceGitStatus(projectId: string) {
    return this.transport.getWorkspaceGitStatus(projectId);
  }

  listWorkspaceGitBranches(projectId: string) {
    return this.transport.listWorkspaceGitBranches(projectId);
  }

  listWorkspaceGitCommits(
    projectId: string,
    input: { limit?: number; tips?: string[] } = {},
  ) {
    return this.transport.listWorkspaceGitCommits(projectId, input);
  }

  getWorkspaceGitCommit(
    projectId: string,
    sha: string,
    input: { includePatch?: boolean } = {},
  ) {
    return this.transport.getWorkspaceGitCommit(projectId, sha, input);
  }

  getGithubGraphStore(projectId: string) {
    return this.transport.getGithubGraphStore(projectId);
  }

  upsertGithubGraphFeature(
    projectId: string,
    feature: import("../contracts/github-domain.js").GithubFeature,
  ) {
    return this.transport.upsertGithubGraphFeature(projectId, feature);
  }

  deleteGithubGraphFeature(projectId: string, featureId: string) {
    return this.transport.deleteGithubGraphFeature(projectId, featureId);
  }

  upsertGithubGraphRelation(
    projectId: string,
    relation: import("../contracts/github-domain.js").GithubRelation,
  ) {
    return this.transport.upsertGithubGraphRelation(projectId, relation);
  }

  removeGithubGraphRelation(projectId: string, relationId: string) {
    return this.transport.removeGithubGraphRelation(projectId, relationId);
  }

  checkoutWorkspaceBranch(projectId: string, branch: string) {
    return this.transport.checkoutWorkspaceBranch(projectId, branch);
  }

  stashWorkspaceChanges(
    projectId: string,
    input: { message?: string } = {},
  ) {
    return this.transport.stashWorkspaceChanges(projectId, input);
  }

  commitWorkspaceChanges(
    projectId: string,
    input: { message: string },
  ) {
    return this.transport.commitWorkspaceChanges(projectId, input);
  }

  createWorkspaceBranch(
    projectId: string,
    input: {
      name: string;
      from?: string;
      checkout?: boolean;
      push?: boolean;
    },
  ) {
    return this.transport.createWorkspaceBranch(projectId, input);
  }

  renameWorkspaceBranch(
    projectId: string,
    input: {
      from: string;
      to: string;
      push?: boolean;
      deleteRemoteOld?: boolean;
    },
  ) {
    return this.transport.renameWorkspaceBranch(projectId, input);
  }

  deleteWorkspaceBranch(
    projectId: string,
    input: {
      name: string;
      remote?: boolean;
      force?: boolean;
    },
  ) {
    return this.transport.deleteWorkspaceBranch(projectId, input);
  }

  rollbackWorkspaceBranch(
    projectId: string,
    input: {
      name: string;
      to?: string;
      mode?: "hard" | "mixed";
      push?: boolean;
    },
  ) {
    return this.transport.rollbackWorkspaceBranch(projectId, input);
  }

  fetchWorkspaceGit(projectId: string) {
    return this.transport.fetchWorkspaceGit(projectId);
  }

  pushWorkspaceBranch(projectId: string, branch: string) {
    return this.transport.pushWorkspaceBranch(projectId, branch);
  }

  pullWorkspaceBranch(projectId: string, branch: string) {
    return this.transport.pullWorkspaceBranch(projectId, branch);
  }

  revertWorkspaceCommit(
    projectId: string,
    input: { sha: string; push?: boolean },
  ) {
    return this.transport.revertWorkspaceCommit(projectId, input);
  }

  listWorkspacePullRequests(projectId: string) {
    return this.transport.listWorkspacePullRequests(projectId);
  }

  createWorkspacePullRequest(
    projectId: string,
    input: { title: string; head?: string; base?: string; body?: string },
  ) {
    return this.transport.createWorkspacePullRequest(projectId, input);
  }

  mergeWorkspacePullRequest(
    projectId: string,
    input: {
      number: number;
      mergeMethod?: "merge" | "squash" | "rebase";
    },
  ) {
    return this.transport.mergeWorkspacePullRequest(projectId, input);
  }

  closeWorkspacePullRequest(projectId: string, input: { number: number }) {
    return this.transport.closeWorkspacePullRequest(projectId, input);
  }

  listWorkspaceIssues(projectId: string) {
    return this.transport.listWorkspaceIssues(projectId);
  }

  createWorkspaceIssue(
    projectId: string,
    input: { title: string; body?: string },
  ) {
    return this.transport.createWorkspaceIssue(projectId, input);
  }

  listWorkspaceCommitCheckRuns(projectId: string, sha: string) {
    return this.transport.listWorkspaceCommitCheckRuns(projectId, sha);
  }

  getGitHubAuthStatus() {
    return this.transport.getGitHubAuthStatus();
  }

  beginGitHubOAuth() {
    return this.transport.beginGitHubOAuth();
  }

  cancelGitHubOAuth() {
    return this.transport.cancelGitHubOAuth();
  }

  disconnectGitHub() {
    return this.transport.disconnectGitHub();
  }

  getAccountProfile() {
    return this.transport.getAccountProfile();
  }

  saveGitHubOAuthClientId(clientId: string) {
    return this.transport.saveGitHubOAuthClientId(clientId);
  }

  importGitHubAuthFromGhCli() {
    return this.transport.importGitHubAuthFromGhCli();
  }

  getUserAccountStatus() {
    return this.transport.getUserAccountStatus();
  }

  getUserAccountProfile() {
    return this.transport.getUserAccountProfile();
  }

  beginGoogleOAuth() {
    return this.transport.beginGoogleOAuth();
  }

  cancelGoogleOAuth() {
    return this.transport.cancelGoogleOAuth();
  }

  activateUserAccountProvider(
    provider: import("../contracts/user-account.js").UserAccountProvider,
  ) {
    return this.transport.activateUserAccountProvider(provider);
  }

  signOutUserAccount() {
    return this.transport.signOutUserAccount();
  }

  getNodeContext(projectId: string, nodeId: string): Promise<ContextPayload> {
    return this.transport.getNodeContext(projectId, nodeId);
  }

  getFileContext(projectId: string, path: string): Promise<ContextPayload> {
    return this.transport.getFileContext(projectId, path);
  }

  getGlobalAgentContext(
    projectId: string,
    responseLanguage: string,
  ): Promise<GlobalContextBundle> {
    return this.transport.getGlobalAgentContext(projectId, responseLanguage);
  }

  extractRequestIntent(
    request: import("../contracts/request-intent.js").ExtractRequestIntentRequest,
  ): Promise<import("../contracts/request-intent.js").RequestIntent> {
    return this.transport.extractRequestIntent(request);
  }

  approveRequestIntent(
    projectId: string,
    intentId: string,
    expectedRevision: number,
    answers?: Array<{ questionId: string; answer: string; selectedOptionId?: string }>,
  ): Promise<import("../contracts/request-intent.js").RequestIntent> {
    return this.transport.approveRequestIntent(projectId, intentId, expectedRevision, answers);
  }

  prepareIntentExecution(
    projectId: string,
    intentId: string,
  ): Promise<PromptRefinement> {
    return this.transport.prepareIntentExecution(projectId, intentId);
  }

  inspectAgentNode(
    projectId: string,
    nodeId: string,
    responseLanguage: string,
  ): Promise<NodeContextBundle> {
    return this.transport.inspectAgentNode(projectId, nodeId, responseLanguage);
  }

  getFileContent(projectId: string, path: string): Promise<string> {
    return this.transport.getFileContent(projectId, path);
  }

  getCodeGraphStatus(projectId: string): Promise<import("../contracts/code-graph.js").CodeGraphStatus> {
    return this.transport.getCodeGraphStatus(projectId);
  }

  getCodeGraphFileFacts(
    projectId: string,
    path: string,
  ): Promise<import("../contracts/code-graph.js").CodeGraphFileFacts> {
    return this.transport.getCodeGraphFileFacts(projectId, path);
  }

  rebuildCodeGraph(projectId: string): Promise<import("../contracts/code-graph.js").CodeGraphStatus> {
    return this.transport.rebuildCodeGraph(projectId);
  }

  getWorkspaceFileDataUrl(projectId: string, path: string): Promise<string> {
    return this.transport.getWorkspaceFileDataUrl(projectId, path);
  }

  writeFileContent(projectId: string, path: string, content: string): Promise<void> {
    return this.transport.writeFileContent(projectId, path, content);
  }

  saveFileWithHistory(
    projectId: string,
    path: string,
    content: string,
  ): Promise<SaveFileWithHistoryResult> {
    return this.transport.saveFileWithHistory(projectId, path, content);
  }

  listFileTimeline(projectId: string, filePath: string): Promise<FileTimelineEntry[]> {
    return this.transport.listFileTimeline(projectId, filePath);
  }

  getFileTimelineSnapshot(
    projectId: string,
    entryId: string,
  ): Promise<FileTimelineSnapshotContent> {
    return this.transport.getFileTimelineSnapshot(projectId, entryId);
  }

  recordProposedFileTimeline(
    projectId: string,
    runId: string,
    files: Array<{ path: string; before?: string; after?: string }>,
  ): Promise<FileTimelineEntry[]> {
    return this.transport.recordProposedFileTimeline(projectId, runId, files);
  }

  listChatSessionHeads(projectId: string): Promise<ChatSessionHead[]> {
    return this.transport.listChatSessionHeads(projectId);
  }

  getChatSessionIndex(projectId: string): Promise<ChatSessionIndex> {
    return this.transport.getChatSessionIndex(projectId);
  }

  getChatSession(projectId: string, sessionId: string): Promise<ChatSessionRecord | null> {
    return this.transport.getChatSession(projectId, sessionId);
  }

  upsertChatSession(projectId: string, record: ChatSessionRecord): Promise<ChatSessionRecord> {
    return this.transport.upsertChatSession(projectId, record);
  }

  setChatSessionArchived(
    projectId: string,
    sessionId: string,
    archived: boolean,
  ): Promise<ChatSessionHead | null> {
    return this.transport.setChatSessionArchived(projectId, sessionId, archived);
  }

  setChatSessionPinned(
    projectId: string,
    sessionId: string,
    pinned: boolean,
  ): Promise<ChatSessionIndex> {
    return this.transport.setChatSessionPinned(projectId, sessionId, pinned);
  }

  renameChatSession(
    projectId: string,
    sessionId: string,
    title: string,
  ): Promise<ChatSessionHead | null> {
    return this.transport.renameChatSession(projectId, sessionId, title);
  }

  summarizeChatSessionTitle(
    projectId: string,
    sessionId: string,
  ): Promise<ChatSessionHead | null> {
    return this.transport.summarizeChatSessionTitle(projectId, sessionId);
  }

  judgeSessionAffinityHygiene(
    projectId: string,
    request: import("../contracts/session-affinity-llm.js").SessionAffinityHygieneJudgeRequest,
  ): Promise<import("../contracts/session-affinity-llm.js").SessionAffinityHygieneJudgeResponse> {
    return this.transport.judgeSessionAffinityHygiene(projectId, request);
  }

  judgeSessionAffinityRoute(
    projectId: string,
    request: import("../contracts/session-affinity-llm.js").SessionAffinityRouteJudgeRequest,
  ): Promise<import("../contracts/session-affinity-llm.js").SessionAffinityRouteJudgeResponse> {
    return this.transport.judgeSessionAffinityRoute(projectId, request);
  }

  forkChatSession(
    projectId: string,
    parentSessionId: string,
    forkMessageId: string,
  ): Promise<ChatSessionRecord | null> {
    return this.transport.forkChatSession(projectId, parentSessionId, forkMessageId);
  }

  setChatSessionClassification(
    projectId: string,
    sessionId: string,
    classification: "topic" | "misc",
  ): Promise<ChatSessionHead | null> {
    return this.transport.setChatSessionClassification(projectId, sessionId, classification);
  }

  deleteChatSession(projectId: string, sessionId: string): Promise<boolean> {
    return this.transport.deleteChatSession(projectId, sessionId);
  }

  getSessionWorkspacePrefs(
    projectId: string,
  ): Promise<import("../contracts/session-workspace.js").SessionWorkspacePrefs> {
    return this.transport.getSessionWorkspacePrefs(projectId);
  }

  setSessionWorkspacePrefs(
    projectId: string,
    prefs: Partial<import("../contracts/session-workspace.js").SessionWorkspacePrefs>,
  ): Promise<import("../contracts/session-workspace.js").SessionWorkspacePrefs> {
    return this.transport.setSessionWorkspacePrefs(projectId, prefs);
  }

  listSessionWorkspaceDocs(
    projectId: string,
  ): Promise<import("../contracts/session-workspace.js").SessionWorkspaceDoc[]> {
    return this.transport.listSessionWorkspaceDocs(projectId);
  }

  getSessionWorkspaceDoc(
    projectId: string,
    graphId: string,
  ): Promise<import("../contracts/session-workspace.js").SessionWorkspaceDoc> {
    return this.transport.getSessionWorkspaceDoc(projectId, graphId);
  }

  mutateSessionWorkspace(
    projectId: string,
    graphId: string,
    mutation: import("../contracts/session-workspace.js").SessionWorkspaceMutation,
  ): Promise<import("../contracts/session-workspace.js").SessionWorkspaceDoc> {
    return this.transport.mutateSessionWorkspace(projectId, graphId, mutation);
  }

  mergeSessionWorkspaceGraphs(
    projectId: string,
    fromGraphId: string,
    toGraphId: string,
  ): Promise<import("../contracts/session-workspace.js").SessionWorkspaceDoc> {
    return this.transport.mergeSessionWorkspaceGraphs(projectId, fromGraphId, toGraphId);
  }

  suggestSessionWorkspaces(
    projectId: string,
    graphId: string,
  ): Promise<import("../contracts/session-workspace.js").SessionWorkspacePlan> {
    return this.transport.suggestSessionWorkspaces(projectId, graphId);
  }

  applySuggestedSessionWorkspaces(
    projectId: string,
    graphId: string,
    plan: import("../contracts/session-workspace.js").SessionWorkspacePlan,
    acceptedIds: string[],
  ): Promise<import("../contracts/session-workspace.js").SessionWorkspaceDoc> {
    return this.transport.applySuggestedSessionWorkspaces(
      projectId,
      graphId,
      plan,
      acceptedIds,
    );
  }

  matchChatSessionToWorkspace(
    projectId: string,
    sessionId: string,
  ): Promise<import("../contracts/session-workspace.js").SessionWorkspacePlanItem | null> {
    return this.transport.matchChatSessionToWorkspace(projectId, sessionId);
  }

  setLastActiveChatSession(projectId: string, sessionId: string): Promise<void> {
    return this.transport.setLastActiveChatSession(projectId, sessionId);
  }

  getCurrentWork(projectId: string): Promise<CurrentWorkState> {
    return this.transport.getCurrentWork(projectId);
  }

  getProjectDescription(projectId: string): Promise<ProjectDescription> {
    return this.transport.getProjectDescription(projectId);
  }

  updateProjectDescription(
    projectId: string,
    conciseDescription: string,
  ): Promise<ProjectDescription> {
    return this.transport.updateProjectDescription(projectId, conciseDescription);
  }

  ensureCodeFileUnderstanding(
    projectId: string,
    path: string,
  ): Promise<import("../contracts/code-file-understanding.js").CodeFileUnderstandingEntry> {
    return this.transport.ensureCodeFileUnderstanding(projectId, path);
  }

  askAgent(request: AgentAskRequest): Promise<AgentAnswerResult> {
    return this.transport.askAgent(request);
  }

  runDesktopComputerUse(
    request: import("../contracts/desktop-computer-use.js").DesktopComputerUseRequest,
  ): Promise<import("../contracts/desktop-computer-use.js").DesktopComputerUseResult> {
    return this.transport.runDesktopComputerUse(request);
  }

  getDesktopComputerUseProgress(
    projectId: string,
  ): Promise<import("../contracts/desktop-computer-use.js").DesktopComputerUseProgress> {
    return this.transport.getDesktopComputerUseProgress(projectId);
  }

  listSkills(projectId: string): Promise<ListSkillsResult> {
    return this.transport.listSkills(projectId);
  }

  listAssetPacks(projectId: string) {
    if (!this.transport.listAssetPacks) {
      return Promise.resolve([]);
    }
    return this.transport.listAssetPacks(projectId);
  }

  searchAssets(
    projectId: string,
    query: Partial<import("../contracts/asset-library.js").AssetSearchQuery>,
  ) {
    if (!this.transport.searchAssets) {
      return Promise.resolve({
        items: [],
        total: 0,
        mode: "offline" as const,
        sourcesQueried: [],
        warnings: ["Asset library transport is not connected."],
      });
    }
    return this.transport.searchAssets(projectId, query);
  }

  getAssetItem(projectId: string, itemId: string) {
    if (!this.transport.getAssetItem) {
      return Promise.resolve(null);
    }
    return this.transport.getAssetItem(projectId, itemId);
  }

  installAsset(
    projectId: string,
    request: import("../contracts/asset-library.js").InstallAssetRequest,
  ) {
    if (!this.transport.installAsset) {
      return Promise.reject(new Error("Asset library transport is not connected."));
    }
    return this.transport.installAsset(projectId, request);
  }

  capturePrivateAsset(
    projectId: string,
    request: import("../contracts/asset-library.js").CapturePrivateAssetRequest,
  ) {
    if (!this.transport.capturePrivateAsset) {
      return Promise.reject(new Error("Asset library transport is not connected."));
    }
    return this.transport.capturePrivateAsset(projectId, request);
  }

  updatePrivateAsset(
    projectId: string,
    request: import("../contracts/asset-library.js").UpdatePrivateAssetRequest,
  ) {
    if (!this.transport.updatePrivateAsset) {
      return Promise.reject(new Error("Asset library transport is not connected."));
    }
    return this.transport.updatePrivateAsset(projectId, request);
  }

  deletePrivateAsset(projectId: string, itemId: string) {
    if (!this.transport.deletePrivateAsset) {
      return Promise.reject(new Error("Asset library transport is not connected."));
    }
    return this.transport.deletePrivateAsset(projectId, itemId);
  }

  scanRepoAssets(projectId: string) {
    if (!this.transport.scanRepoAssets) {
      return Promise.resolve([]);
    }
    return this.transport.scanRepoAssets(projectId);
  }

  promoteAssetToPersonal(
    projectId: string,
    request: import("../contracts/asset-library.js").PromoteAssetRequest,
  ) {
    if (!this.transport.promoteAssetToPersonal) {
      return Promise.reject(new Error("Asset library transport is not connected."));
    }
    return this.transport.promoteAssetToPersonal(projectId, request);
  }

  deletePersonalAsset(projectId: string, itemId: string) {
    if (!this.transport.deletePersonalAsset) {
      return Promise.reject(new Error("Asset library transport is not connected."));
    }
    return this.transport.deletePersonalAsset(projectId, itemId);
  }

  listAssetProviders(projectId: string) {
    if (!this.transport.listAssetProviders) {
      return Promise.resolve([]);
    }
    return this.transport.listAssetProviders(projectId);
  }

  getAssetCacheStats(projectId: string) {
    if (!this.transport.getAssetCacheStats) {
      return Promise.reject(new Error("Asset library transport is not connected."));
    }
    return this.transport.getAssetCacheStats(projectId);
  }

  clearAssetCache(projectId: string) {
    if (!this.transport.clearAssetCache) {
      return Promise.resolve();
    }
    return this.transport.clearAssetCache(projectId);
  }

  generateAssetCredits(projectId: string) {
    if (!this.transport.generateAssetCredits) {
      return Promise.resolve("");
    }
    return this.transport.generateAssetCredits(projectId);
  }

  listExecutors(projectId: string): Promise<ExecutorOption[]> {
    return this.transport.listExecutors(projectId);
  }

  probeAvailableRuntimes(
    projectId: string,
  ): Promise<import("../contracts/coding-runtime.js").CodingRuntimeProbeSnapshot> {
    return this.transport.probeAvailableRuntimes(projectId);
  }

  resolveCodingApproval(
    projectId: string,
    input: import("../contracts/coding-runtime.js").ResolveCodingApprovalRequest,
  ): Promise<import("../contracts/coding-runtime.js").ResolveCodingApprovalResult> {
    return this.transport.resolveCodingApproval(projectId, input);
  }

  getComposerMentions(
    projectId: string,
    query: string,
  ): Promise<{ files: string[]; rules: Array<{ path: string; description: string }> }> {
    return this.transport.getComposerMentions(projectId, query);
  }

  getSkill(projectId: string, skillId: string): Promise<SkillContent | null> {
    return this.transport.getSkill(projectId, skillId);
  }

  listAgentWorktrees(projectId: string): Promise<AgentWorktreeRecord[]> {
    return this.transport.listAgentWorktrees(projectId);
  }

  createAgentWorktree(
    projectId: string,
    options?: CreateAgentWorktreeOptions,
  ): Promise<AgentWorktreeRecord> {
    return this.transport.createAgentWorktree(projectId, options);
  }

  mergeAgentWorktree(
    projectId: string,
    options: MergeAgentWorktreeOptions,
  ): Promise<AgentWorktreeRecord> {
    return this.transport.mergeAgentWorktree(projectId, options);
  }

  removeAgentWorktree(
    projectId: string,
    worktreeId: string,
    options?: { deleteBranch?: boolean },
  ): Promise<AgentWorktreeRecord> {
    return this.transport.removeAgentWorktree(projectId, worktreeId, options);
  }

  getAgentWorktreeDiff(projectId: string, worktreeId: string): Promise<string> {
    return this.transport.getAgentWorktreeDiff(projectId, worktreeId);
  }

  getAgentHarnessConfig(projectId: string): Promise<AgentHarnessConfig> {
    return this.transport.getAgentHarnessConfig(projectId);
  }

  saveAgentHarnessConfig(
    projectId: string,
    config: AgentHarnessConfig,
  ): Promise<AgentHarnessConfig> {
    return this.transport.saveAgentHarnessConfig(projectId, config);
  }

  getAgentMemory(projectId: string): Promise<AgentMemoryDocument> {
    return this.transport.getAgentMemory(projectId);
  }

  getAgentMemoryTopic(projectId: string, topicFile: string): Promise<string> {
    return this.transport.getAgentMemoryTopic(projectId, topicFile);
  }

  saveAgentMemorySettings(
    projectId: string,
    patch: MemorySettingsPatch,
  ): Promise<AgentMemoryDocument> {
    return this.transport.saveAgentMemorySettings(projectId, patch);
  }

  submitAgentMemory(
    projectId: string,
    candidate: MemoryCandidate,
  ): Promise<AgentMemoryDocument> {
    return this.transport.submitAgentMemory(projectId, candidate);
  }

  setAgentMemoryEntryState(
    projectId: string,
    text: string,
    state: MemoryAdmissionState,
  ): Promise<AgentMemoryDocument> {
    return this.transport.setAgentMemoryEntryState(projectId, text, state);
  }

  deleteAgentMemoryEntry(
    projectId: string,
    text: string,
  ): Promise<AgentMemoryDocument> {
    return this.transport.deleteAgentMemoryEntry(projectId, text);
  }

  consolidateAgentMemory(projectId: string): Promise<AgentMemoryDocument> {
    return this.transport.consolidateAgentMemory(projectId);
  }

  createPlan(request: CreatePlanRequest): Promise<ImplementationPlan> {
    return this.transport.createPlan(request);
  }

  updatePlan(request: UpdatePlanRequest): Promise<ImplementationPlan> {
    return this.transport.updatePlan(request);
  }

  savePlanToWorkspace(planId: string): Promise<{ path: string }> {
    return this.transport.savePlanToWorkspace(planId);
  }

  listWorkspacePlans(projectId: string): Promise<import("../contracts/implementation-plan.js").WorkspacePlanSummary[]> {
    return this.transport.listWorkspacePlans(projectId);
  }

  loadPlanFromWorkspace(projectId: string, planId: string): Promise<ImplementationPlan> {
    return this.transport.loadPlanFromWorkspace(projectId, planId);
  }

  buildPlan(planId: string): Promise<PromptRefinement> {
    return this.transport.buildPlan(planId);
  }

  refinePrompt(request: PromptRefineRequest): Promise<PromptRefinement> {
    return this.transport.refinePrompt(request);
  }

  confirmAlignment(
    request: import("../contracts/alignment-contract.js").ConfirmAlignmentRequest,
  ): Promise<PromptRefinement> {
    return this.transport.confirmAlignment(request);
  }

  confirmExecution(refinementId: string): Promise<AgentRun> {
    return this.transport.confirmExecution(refinementId);
  }

  cancelAgentRun(runId: string): Promise<AgentRun> {
    return this.transport.cancelAgentRun(runId);
  }

  pauseAgentRun(runId: string): Promise<AgentRun> {
    return this.transport.pauseAgentRun(runId);
  }

  continueAgentRun(runId: string): Promise<AgentRun> {
    return this.transport.continueAgentRun(runId);
  }

  getAgentRun(runId: string): Promise<AgentRun> {
    return this.transport.getAgentRun(runId);
  }

  listRunDecisions(projectId: string, rootRunId: string): Promise<RunDecision[]> {
    return this.transport.listRunDecisions(projectId, rootRunId);
  }

  listRestoredPendingDecisions(
    projectId: string,
    rootRunId: string,
  ): Promise<RestoredPendingDecisions> {
    return this.transport.listRestoredPendingDecisions(projectId, rootRunId);
  }

  resolveRunDecision(
    projectId: string,
    decisionId: string,
    expectedRevision: number,
    answer: { optionId: string; text?: string },
    status?: "resolved" | "declined",
  ): Promise<RunDecision> {
    return this.transport.resolveRunDecision(
      projectId,
      decisionId,
      expectedRevision,
      answer,
      status,
    );
  }

  getDelegateLiveWaitSnapshot(
    parentRunId: string,
  ): Promise<DelegateLiveWaitSnapshot | null> {
    return this.transport.getDelegateLiveWaitSnapshot(parentRunId);
  }

  getRunCheckpoint(projectId: string, checkpointId: string): Promise<RunCheckpoint | null> {
    return this.transport.getRunCheckpoint(projectId, checkpointId);
  }

  getAgentRunEvents(runId: string): Promise<AgentRunEvent[]> {
    return this.transport.getAgentRunEvents(runId);
  }

  getAgentRunEventSnapshot(
    runId: string,
  ): Promise<import("../contracts/agent-pool-trace.js").AgentRunEventSnapshot> {
    return this.transport.getAgentRunEventSnapshot(runId);
  }

  ensureAgentPoolRun(
    request: import("../contracts/agent-pool-trace.js").EnsureAgentPoolRunRequest,
  ): Promise<import("../contracts/agent-pool-trace.js").AgentPoolRun> {
    return this.transport.ensureAgentPoolRun(request);
  }

  getAgentPoolRun(
    poolRunId: string,
  ): Promise<import("../contracts/agent-pool-trace.js").AgentPoolRun> {
    return this.transport.getAgentPoolRun(poolRunId);
  }

  listAgentRunsByDefinition(
    request: import("../contracts/agent-pool-trace.js").ListAgentRunsByDefinitionRequest,
  ): Promise<import("../contracts/agent-pool-trace.js").AgentRunIndexEntry[]> {
    return this.transport.listAgentRunsByDefinition(request);
  }

  setAgentRunAcceptance(
    request: import("../contracts/agent-pool-trace.js").SetAgentRunAcceptanceRequest,
  ): Promise<import("../contracts/agent-pool-trace.js").AgentRunIndexEntry> {
    return this.transport.setAgentRunAcceptance(request);
  }

  listWorkforceAgents(
    request: import("../contracts/agent-workforce.js").ListWorkforceAgentsRequest,
  ): Promise<import("../contracts/agent-workforce.js").ListWorkforceAgentsResult> {
    return this.transport.listWorkforceAgents(request);
  }

  listDomainPlaybooks(
    request: import("../contracts/domain-playbook.js").ListDomainPlaybooksRequest,
  ): Promise<import("../contracts/domain-playbook.js").ListDomainPlaybooksResult> {
    return this.transport.listDomainPlaybooks(request);
  }

  getSpecialistState(
    request: import("../contracts/domain-playbook.js").GetSpecialistStateRequest,
  ): Promise<import("../contracts/domain-playbook.js").SpecialistState> {
    return this.transport.getSpecialistState(request);
  }

  resolveSpecialistProposal(
    request: import("../contracts/domain-playbook.js").ResolveSpecialistProposalRequest,
  ): Promise<import("../contracts/domain-playbook.js").SpecialistState> {
    return this.transport.resolveSpecialistProposal(request);
  }

  updateSpecialistSettings(
    request: import("../contracts/domain-playbook.js").UpdateSpecialistSettingsRequest,
  ): Promise<import("../contracts/domain-playbook.js").UpdateSpecialistSettingsResult> {
    return this.transport.updateSpecialistSettings(request);
  }

  draftWorkforceAgent(
    request: import("../contracts/agent-workforce.js").DraftWorkforceAgentRequest,
  ): Promise<import("../contracts/agent-workforce.js").DraftWorkforceAgentResult> {
    return this.transport.draftWorkforceAgent(request);
  }

  assembleWorkforceAgent(
    request: import("../contracts/agent-assembly.js").AssembleWorkforceAgentRequest,
  ): Promise<import("../contracts/agent-assembly.js").AssembleWorkforceAgentResult> {
    return this.transport.assembleWorkforceAgent(request);
  }

  createWorkforceAgent(
    request: import("../contracts/agent-workforce.js").CreateWorkforceAgentRequest,
  ): Promise<import("../contracts/agent-pool-trace.js").AgentDefinition> {
    return this.transport.createWorkforceAgent(request);
  }

  updateWorkforceAgent(
    request: import("../contracts/agent-workforce.js").UpdateWorkforceAgentRequest,
  ): Promise<import("../contracts/agent-pool-trace.js").AgentDefinition> {
    return this.transport.updateWorkforceAgent(request);
  }

  getWorkforceAgent(
    projectId: string,
    definitionId: string,
  ): Promise<import("../contracts/agent-pool-trace.js").AgentDefinition> {
    return this.transport.getWorkforceAgent(projectId, definitionId);
  }

  getOrganizationV2(
    projectId: string,
  ): Promise<import("../contracts/organization-v2.js").Organization> {
    return this.transport.getOrganizationV2(projectId);
  }

  getOrganizationV2Snapshot(projectId: string): Promise<unknown> {
    return this.transport.getOrganizationV2Snapshot(projectId);
  }

  listOrganizationV2Pods(
    projectId: string,
  ): Promise<import("../contracts/organization-v2.js").DepartmentPod[]> {
    return this.transport.listOrganizationV2Pods(projectId);
  }

  listOrganizationV2Blueprints(
    projectId: string,
  ): Promise<import("../contracts/organization-v2.js").NextGenBotBlueprint[]> {
    return this.transport.listOrganizationV2Blueprints(projectId);
  }

  listOrganizationV2Clones(
    request: Parameters<ProjectOSApi["listOrganizationV2Clones"]>[0],
  ): Promise<import("../contracts/organization-v2.js").MissionClone[]> {
    return this.transport.listOrganizationV2Clones(request);
  }

  createOrganizationV2Clone(
    request: Parameters<ProjectOSApi["createOrganizationV2Clone"]>[0],
  ): ReturnType<ProjectOSApi["createOrganizationV2Clone"]> {
    return this.transport.createOrganizationV2Clone(request);
  }

  previewOrganizationV2Clone(
    request: Parameters<ProjectOSApi["previewOrganizationV2Clone"]>[0],
  ): Promise<unknown> {
    return this.transport.previewOrganizationV2Clone(request);
  }

  launchOrganizationV2CloneFromPreview(
    request: Parameters<ProjectOSApi["launchOrganizationV2CloneFromPreview"]>[0],
  ): ReturnType<ProjectOSApi["launchOrganizationV2CloneFromPreview"]> {
    return this.transport.launchOrganizationV2CloneFromPreview(request);
  }

  forkOrganizationV2Clone(
    request: Parameters<ProjectOSApi["forkOrganizationV2Clone"]>[0],
  ): Promise<import("../contracts/organization-v2.js").MissionClone> {
    return this.transport.forkOrganizationV2Clone(request);
  }

  proposeOrganizationV2RulePromotion(
    request: Parameters<ProjectOSApi["proposeOrganizationV2RulePromotion"]>[0],
  ): Promise<import("../contracts/organization-v2.js").DecisionCard> {
    return this.transport.proposeOrganizationV2RulePromotion(request);
  }

  completeOrganizationV2CloneVerified(
    request: Parameters<ProjectOSApi["completeOrganizationV2CloneVerified"]>[0],
  ): Promise<unknown> {
    return this.transport.completeOrganizationV2CloneVerified(request);
  }

  resolveOrganizationV2Charter(
    projectId: string,
    cloneId: import("../contracts/organization-v2.js").CloneId,
  ): Promise<import("../contracts/organization-v2.js").ResolvedCharter> {
    return this.transport.resolveOrganizationV2Charter(projectId, cloneId);
  }

  steerOrganizationV2Clone(
    request: Parameters<ProjectOSApi["steerOrganizationV2Clone"]>[0],
  ): Promise<import("../contracts/organization-v2.js").SteeringAck> {
    return this.transport.steerOrganizationV2Clone(request);
  }

  listOrganizationV2DecisionCards(
    request: Parameters<ProjectOSApi["listOrganizationV2DecisionCards"]>[0],
  ): Promise<import("../contracts/organization-v2.js").DecisionCard[]> {
    return this.transport.listOrganizationV2DecisionCards(request);
  }

  resolveOrganizationV2DecisionCard(
    request: Parameters<ProjectOSApi["resolveOrganizationV2DecisionCard"]>[0],
  ): Promise<import("../contracts/organization-v2.js").DecisionCard> {
    return this.transport.resolveOrganizationV2DecisionCard(request);
  }

  publishOrganizationV2Blackboard(
    request: Parameters<ProjectOSApi["publishOrganizationV2Blackboard"]>[0],
  ): Promise<import("../contracts/organization-v2.js").BlackboardEntry> {
    return this.transport.publishOrganizationV2Blackboard(request);
  }

  deliverOrganizationV2Artifact(
    request: Parameters<ProjectOSApi["deliverOrganizationV2Artifact"]>[0],
  ): Promise<{ ok: boolean; failedChecks: string[] }> {
    return this.transport.deliverOrganizationV2Artifact(request);
  }

  runOrganizationV2VerificationGate(
    request: Parameters<ProjectOSApi["runOrganizationV2VerificationGate"]>[0],
  ): Promise<import("../contracts/organization-v2.js").VerificationGate> {
    return this.transport.runOrganizationV2VerificationGate(request);
  }

  createOrganizationV2WarRoom(
    request: Parameters<ProjectOSApi["createOrganizationV2WarRoom"]>[0],
  ): Promise<import("../contracts/organization-v2.js").EphemeralWarRoom> {
    return this.transport.createOrganizationV2WarRoom(request);
  }

  archiveOrganizationV2WarRoom(
    request: Parameters<ProjectOSApi["archiveOrganizationV2WarRoom"]>[0],
  ): Promise<import("../contracts/organization-v2.js").EphemeralWarRoom> {
    return this.transport.archiveOrganizationV2WarRoom(request);
  }

  recordOrganizationV2BudgetUsage(
    request: Parameters<ProjectOSApi["recordOrganizationV2BudgetUsage"]>[0],
  ): ReturnType<ProjectOSApi["recordOrganizationV2BudgetUsage"]> {
    return this.transport.recordOrganizationV2BudgetUsage(request);
  }

  getOrganizationV2ExecutiveBriefing(
    request: Parameters<ProjectOSApi["getOrganizationV2ExecutiveBriefing"]>[0],
  ): ReturnType<ProjectOSApi["getOrganizationV2ExecutiveBriefing"]> {
    return this.transport.getOrganizationV2ExecutiveBriefing(request);
  }

  streamOrganizationV2Events(
    projectId: string,
    cb: (event: import("../contracts/organization-v2.js").OrgV2PushEvent) => void,
  ): Disposable {
    return this.transport.streamOrganizationV2Events(projectId, cb);
  }

  streamAgentRun(
    runId: string,
    cb: (event: AgentRunEvent | StreamingDeltaEvent) => void,
    transientCb?: (trace: AgentTransientTrace) => void,
  ): Disposable {
    return this.transport.streamAgentRun(runId, cb, transientCb);
  }

  getDiff(runId: string): Promise<GeneratedDiff> {
    return this.transport.getDiff(runId);
  }

  applyDespiteUnmetRequirements(runId: string): Promise<ApplyResult> {
    return this.transport.applyDespiteUnmetRequirements(runId);
  }

  applyDiff(runId: string): Promise<ApplyResult> {
    return this.transport.applyDiff(runId);
  }

  runVerification(runId: string): Promise<VerificationRunResult> {
    return this.transport.runVerification(runId);
  }

  getVerificationCommandApproval(
    projectId: string,
  ): Promise<VerificationCommandApprovalStatus> {
    return this.transport.getVerificationCommandApproval(projectId);
  }

  approveVerificationCommands(
    projectId: string,
    commandSetHash: string,
  ): Promise<VerificationCommandApprovalStatus> {
    return this.transport.approveVerificationCommands(projectId, commandSetHash);
  }

  restoreApplyBackup(projectId: string, backupId: string): Promise<RestoreApplyResult> {
    return this.transport.restoreApplyBackup(projectId, backupId);
  }

  undoGreenfieldInitialization(projectId: string, runId: string): Promise<RestoreApplyResult> {
    return this.transport.undoGreenfieldInitialization(projectId, runId);
  }

  reportError(projectId: string, rawError: string): Promise<HarnessRecord> {
    return this.transport.reportError(projectId, rawError);
  }

  startHarnessFix(errorId: string): Promise<AgentRun> {
    return this.transport.startHarnessFix(errorId);
  }

  startDebugSession(request: StartDebugSessionRequest): Promise<DebugSession> {
    return this.transport.startDebugSession(request);
  }

  submitDebugRepro(request: SubmitDebugReproRequest): Promise<DebugSession> {
    return this.transport.submitDebugRepro(request);
  }

  proposeDebugFix(sessionId: string): Promise<DebugSession> {
    return this.transport.proposeDebugFix(sessionId);
  }

  confirmDebugFix(sessionId: string): Promise<AgentRun> {
    return this.transport.confirmDebugFix(sessionId);
  }

  cleanupDebugInstrumentation(sessionId: string): Promise<void> {
    return this.transport.cleanupDebugInstrumentation(sessionId);
  }

  confirmBugAlignment(
    request: import("../contracts/alignment-contract.js").ConfirmBugAlignmentRequest,
  ): Promise<import("../contracts/debug-session.js").DebugSession> {
    return this.transport.confirmBugAlignment(request);
  }

  markBugFixed(
    request: import("../contracts/alignment-contract.js").MarkBugFixedRequest,
  ): Promise<import("../contracts/debug-session.js").DebugSession> {
    return this.transport.markBugFixed(request);
  }

  getDebugLogPort(): Promise<number> {
    return this.transport.getDebugLogPort();
  }


  getSettings(projectId: string): Promise<import("../contracts/settings.js").ProjectOSSettings> {
    return this.transport.getSettings(projectId);
  }

  updateSettings(
    projectId: string,
    patch: import("../contracts/settings.js").SettingsPatch,
  ): Promise<import("../contracts/settings.js").ProjectOSSettings> {
    return this.transport.updateSettings(projectId, patch);
  }

  testModelConnection(
    projectId: string,
    profileId: string,
  ): Promise<import("../contracts/settings.js").ConnectionTestResult> {
    return this.transport.testModelConnection(projectId, profileId);
  }

  listAvailableModels(
    projectId: string,
    profileId: string,
  ): Promise<import("../contracts/settings.js").ModelOption[]> {
    return this.transport.listAvailableModels(projectId, profileId);
  }

  listMcpServers(
    projectId: string,
  ): Promise<import("../contracts/settings.js").McpServerConfig[]> {
    return this.transport.listMcpServers(projectId);
  }

  saveMcpServer(
    projectId: string,
    input: {
      config: import("../contracts/settings.js").McpServerConfig;
      authToken?: string;
    },
  ): Promise<import("../contracts/settings.js").ProjectOSSettings> {
    return this.transport.saveMcpServer(projectId, input);
  }

  deleteMcpServer(
    projectId: string,
    serverId: string,
  ): Promise<import("../contracts/settings.js").ProjectOSSettings> {
    return this.transport.deleteMcpServer(projectId, serverId);
  }

  testMcpServer(
    projectId: string,
    serverId: string,
  ): Promise<import("../contracts/settings.js").ConnectionTestResult> {
    return this.transport.testMcpServer(projectId, serverId);
  }

  refreshMcpTools(
    projectId: string,
    serverId: string,
  ): Promise<import("../contracts/settings.js").McpToolDescriptor[]> {
    return this.transport.refreshMcpTools(projectId, serverId);
  }

  listMcpCatalog(
    projectId: string,
    options?: { forceRefresh?: boolean },
  ): Promise<import("../contracts/mcp-catalog.js").McpCatalogView> {
    return this.transport.listMcpCatalog(projectId, options);
  }

  refreshMcpCatalog(
    projectId: string,
  ): Promise<import("../contracts/mcp-catalog.js").McpCatalogView> {
    return this.transport.refreshMcpCatalog(projectId);
  }

  installMcpFromCatalog(
    projectId: string,
    input: import("../contracts/mcp-catalog.js").InstallMcpFromCatalogInput,
  ): Promise<import("../contracts/settings.js").ProjectOSSettings> {
    return this.transport.installMcpFromCatalog(projectId, input);
  }

  disableMcpCatalogListing(
    projectId: string,
    listingId: string,
  ): Promise<import("../contracts/settings.js").ProjectOSSettings> {
    return this.transport.disableMcpCatalogListing(projectId, listingId);
  }

  reportMcpCatalogListing(
    projectId: string,
    input: { listingId: string; note?: string },
  ): Promise<import("../contracts/settings.js").ProjectOSSettings> {
    return this.transport.reportMcpCatalogListing(projectId, input);
  }

  listSkillCatalog(
    projectId: string,
    options?: { forceRefresh?: boolean },
  ): Promise<import("../contracts/skill-marketplace.js").SkillCatalogView> {
    return this.transport.listSkillCatalog(projectId, options);
  }

  refreshSkillCatalog(
    projectId: string,
  ): Promise<import("../contracts/skill-marketplace.js").SkillCatalogView> {
    return this.transport.refreshSkillCatalog(projectId);
  }

  installSkillFromCatalog(
    projectId: string,
    input: import("../contracts/skill-marketplace.js").InstallSkillFromCatalogInput,
  ): Promise<import("../contracts/skills.js").SkillDescriptor> {
    return this.transport.installSkillFromCatalog(projectId, input);
  }

  uninstallSkillFromCatalog(
    projectId: string,
    input: import("../contracts/skill-marketplace.js").UninstallSkillFromCatalogInput,
  ): Promise<void> {
    return this.transport.uninstallSkillFromCatalog(projectId, input);
  }

  disableSkillCatalogListing(
    projectId: string,
    listingId: string,
  ): Promise<import("../contracts/settings.js").ProjectOSSettings> {
    return this.transport.disableSkillCatalogListing(projectId, listingId);
  }

  reportSkillCatalogListing(
    projectId: string,
    input: { listingId: string; note?: string },
  ): Promise<import("../contracts/settings.js").ProjectOSSettings> {
    return this.transport.reportSkillCatalogListing(projectId, input);
  }

  listRulesCatalog(
    projectId: string,
    options?: { forceRefresh?: boolean },
  ): Promise<import("../contracts/rules-marketplace.js").RulesCatalogView> {
    return this.transport.listRulesCatalog(projectId, options);
  }

  refreshRulesCatalog(
    projectId: string,
  ): Promise<import("../contracts/rules-marketplace.js").RulesCatalogView> {
    return this.transport.refreshRulesCatalog(projectId);
  }

  installRulesFromCatalog(
    projectId: string,
    input: import("../contracts/rules-marketplace.js").InstallRulesFromCatalogInput,
  ): Promise<{ packId: string; relativeRoot: string }> {
    return this.transport.installRulesFromCatalog(projectId, input);
  }

  uninstallRulesFromCatalog(
    projectId: string,
    input: import("../contracts/rules-marketplace.js").UninstallRulesFromCatalogInput,
  ): Promise<void> {
    return this.transport.uninstallRulesFromCatalog(projectId, input);
  }

  disableRulesCatalogListing(
    projectId: string,
    listingId: string,
  ): Promise<import("../contracts/settings.js").ProjectOSSettings> {
    return this.transport.disableRulesCatalogListing(projectId, listingId);
  }

  reportRulesCatalogListing(
    projectId: string,
    input: { listingId: string; note?: string },
  ): Promise<import("../contracts/settings.js").ProjectOSSettings> {
    return this.transport.reportRulesCatalogListing(projectId, input);
  }

  listInstalledRulesPackIds(projectId: string): Promise<string[]> {
    return this.transport.listInstalledRulesPackIds(projectId);
  }

  listAgentCatalog(
    projectId: string,
    options?: { forceRefresh?: boolean },
  ): Promise<import("../contracts/agent-marketplace.js").AgentCatalogView> {
    return this.transport.listAgentCatalog(projectId, options);
  }

  refreshAgentCatalog(
    projectId: string,
  ): Promise<import("../contracts/agent-marketplace.js").AgentCatalogView> {
    return this.transport.refreshAgentCatalog(projectId);
  }

  installAgentFromCatalog(
    projectId: string,
    input: import("../contracts/agent-marketplace.js").InstallAgentFromCatalogInput,
  ): Promise<import("../contracts/agent-marketplace.js").InstallAgentFromCatalogResult> {
    return this.transport.installAgentFromCatalog(projectId, input);
  }

  uninstallAgentFromCatalog(
    projectId: string,
    input: import("../contracts/agent-marketplace.js").UninstallAgentFromCatalogInput,
  ): Promise<void> {
    return this.transport.uninstallAgentFromCatalog(projectId, input);
  }

  disableAgentCatalogListing(
    projectId: string,
    listingId: string,
  ): Promise<import("../contracts/settings.js").ProjectOSSettings> {
    return this.transport.disableAgentCatalogListing(projectId, listingId);
  }

  reportAgentCatalogListing(
    projectId: string,
    input: { listingId: string; note?: string },
  ): Promise<import("../contracts/settings.js").ProjectOSSettings> {
    return this.transport.reportAgentCatalogListing(projectId, input);
  }

  listInstalledMarketplaceAgentListingIds(projectId: string): Promise<string[]> {
    return this.transport.listInstalledMarketplaceAgentListingIds(projectId);
  }

  exportCapabilityPack(
    projectId: string,
    input: import("../contracts/agent-marketplace.js").ExportCapabilityPackInput,
  ): Promise<import("../contracts/agent-marketplace.js").ExportCapabilityPackResult> {
    return this.transport.exportCapabilityPack(projectId, input);
  }

  installAgentFromExportPack(
    projectId: string,
    input: import("../contracts/agent-marketplace.js").InstallAgentFromExportPackInput,
  ): Promise<import("../contracts/agent-pool-trace.js").AgentDefinition> {
    return this.transport.installAgentFromExportPack(projectId, input);
  }

  installRulesFromExportPack(
    projectId: string,
    input: import("../contracts/agent-marketplace.js").InstallRulesFromExportPackInput,
  ): Promise<{ packId: string; relativeRoot: string }> {
    return this.transport.installRulesFromExportPack(projectId, input);
  }

  listWorkflowCatalog(
    projectId: string,
    options?: { forceRefresh?: boolean },
  ): Promise<import("../contracts/workflow-marketplace.js").WorkflowCatalogView> {
    return this.transport.listWorkflowCatalog(projectId, options);
  }

  refreshWorkflowCatalog(
    projectId: string,
  ): Promise<import("../contracts/workflow-marketplace.js").WorkflowCatalogView> {
    return this.transport.refreshWorkflowCatalog(projectId);
  }

  installWorkflowFromCatalog(
    projectId: string,
    input: import("../contracts/workflow-marketplace.js").InstallWorkflowFromCatalogInput,
  ): Promise<import("../contracts/loop-presets.js").LoopGraphPreset> {
    return this.transport.installWorkflowFromCatalog(projectId, input);
  }

  uninstallWorkflowFromCatalog(
    projectId: string,
    input: import("../contracts/workflow-marketplace.js").UninstallWorkflowFromCatalogInput,
  ): Promise<void> {
    return this.transport.uninstallWorkflowFromCatalog(projectId, input);
  }

  disableWorkflowCatalogListing(
    projectId: string,
    listingId: string,
  ): Promise<import("../contracts/settings.js").ProjectOSSettings> {
    return this.transport.disableWorkflowCatalogListing(projectId, listingId);
  }

  reportWorkflowCatalogListing(
    projectId: string,
    input: { listingId: string; note?: string },
  ): Promise<import("../contracts/settings.js").ProjectOSSettings> {
    return this.transport.reportWorkflowCatalogListing(projectId, input);
  }

  listInstalledWorkflowListingIds(projectId: string): Promise<string[]> {
    return this.transport.listInstalledWorkflowListingIds(projectId);
  }

  listLoopGraphPresets(projectId: string): Promise<{
    builtins: import("../contracts/loop-presets.js").LoopGraphPreset[];
    user: import("../contracts/loop-presets.js").LoopGraphPreset[];
  }> {
    return this.transport.listLoopGraphPresets(projectId);
  }

  resolveLoopGraphPreset(
    projectId: string,
    presetId: string,
  ): Promise<import("../contracts/loop-presets.js").LoopGraphPreset | null> {
    return this.transport.resolveLoopGraphPreset(projectId, presetId);
  }

  installWorkflowFromExportPack(
    projectId: string,
    input: import("../contracts/workflow-marketplace.js").InstallWorkflowFromExportPackInput,
  ): Promise<import("../contracts/loop-presets.js").LoopGraphPreset> {
    return this.transport.installWorkflowFromExportPack(projectId, input);
  }

  listStencilCatalog(
    projectId: string,
    options?: { forceRefresh?: boolean },
  ): Promise<import("../contracts/stencil-marketplace.js").StencilCatalogView> {
    return this.transport.listStencilCatalog(projectId, options);
  }

  refreshStencilCatalog(
    projectId: string,
  ): Promise<import("../contracts/stencil-marketplace.js").StencilCatalogView> {
    return this.transport.refreshStencilCatalog(projectId);
  }

  installStencilFromCatalog(
    projectId: string,
    input: import("../contracts/stencil-marketplace.js").InstallStencilFromCatalogInput,
  ): Promise<import("../contracts/ui-stencil.js").StencilDefinition[]> {
    return this.transport.installStencilFromCatalog(projectId, input);
  }

  uninstallStencilFromCatalog(
    projectId: string,
    input: import("../contracts/stencil-marketplace.js").UninstallStencilFromCatalogInput,
  ): Promise<void> {
    return this.transport.uninstallStencilFromCatalog(projectId, input);
  }

  disableStencilCatalogListing(
    projectId: string,
    listingId: string,
  ): Promise<import("../contracts/settings.js").ProjectOSSettings> {
    return this.transport.disableStencilCatalogListing(projectId, listingId);
  }

  reportStencilCatalogListing(
    projectId: string,
    input: { listingId: string; note?: string },
  ): Promise<import("../contracts/settings.js").ProjectOSSettings> {
    return this.transport.reportStencilCatalogListing(projectId, input);
  }

  listInstalledStencilListingIds(projectId: string): Promise<string[]> {
    return this.transport.listInstalledStencilListingIds(projectId);
  }

  listMergedStencilDefinitions(
    projectId: string,
  ): Promise<import("../contracts/ui-stencil.js").StencilDefinition[]> {
    return this.transport.listMergedStencilDefinitions(projectId);
  }

  installStencilFromExportPack(
    projectId: string,
    input: import("../contracts/stencil-marketplace.js").InstallStencilFromExportPackInput,
  ): Promise<import("../contracts/ui-stencil.js").StencilDefinition[]> {
    return this.transport.installStencilFromExportPack(projectId, input);
  }

  installFromGitUrl(
    projectId: string,
    input: import("../contracts/marketplace-git-install.js").InstallFromGitUrlInput,
  ): Promise<import("../contracts/marketplace-git-install.js").InstallFromGitUrlResult> {
    return this.transport.installFromGitUrl(projectId, input);
  }

  setSecret(ref: string, value: string): Promise<void> {
    return this.transport.setSecret(ref, value);
  }

  deleteSecret(ref: string): Promise<void> {
    return this.transport.deleteSecret(ref);
  }

  listLoopConnectorCredentials() {
    return this.transport.listLoopConnectorCredentials();
  }

  setLoopConnectorCredential(credentialRefId: string, secret: string) {
    return this.transport.setLoopConnectorCredential(credentialRefId, secret);
  }

  deleteLoopConnectorCredential(credentialRefId: string) {
    return this.transport.deleteLoopConnectorCredential(credentialRefId);
  }

  consumeFallbackNotice(projectId: string): Promise<string | undefined> {
    return this.transport.consumeFallbackNotice(projectId);
  }

  getMapContent(projectId: string): Promise<MapContentDocument> {
    return this.transport.getMapContent(projectId);
  }

  createMapArtifact(
    projectId: string,
    input: CreateMapArtifactInput,
  ): Promise<MapArtifact> {
    return this.transport.createMapArtifact(projectId, input);
  }

  createMapImageArtifact(
    projectId: string,
    input: import("../contracts/map-content.js").CreateMapImageArtifactInput,
  ): Promise<MapArtifact> {
    return this.transport.createMapImageArtifact(projectId, input);
  }

  getMapAssetDataUrl(projectId: string, assetPath: string): Promise<string> {
    return this.transport.getMapAssetDataUrl(projectId, assetPath);
  }

  updateMapArtifact(
    projectId: string,
    artifactId: string,
    patch: UpdateMapArtifactPatch,
  ): Promise<MapArtifact> {
    return this.transport.updateMapArtifact(projectId, artifactId, patch);
  }

  deleteMapArtifact(projectId: string, artifactId: string): Promise<void> {
    return this.transport.deleteMapArtifact(projectId, artifactId);
  }

  listSpatialPins(projectId: string): Promise<SpatialPinHead[]> {
    return this.transport.listSpatialPins(projectId);
  }

  getSpatialPin(projectId: string, pinId: string): Promise<SpatialPin | null> {
    return this.transport.getSpatialPin(projectId, pinId);
  }

  upsertSpatialPin(projectId: string, pin: SpatialPin): Promise<SpatialPin> {
    return this.transport.upsertSpatialPin(projectId, pin);
  }

  deleteSpatialPin(projectId: string, pinId: string): Promise<boolean> {
    return this.transport.deleteSpatialPin(projectId, pinId);
  }

  resolveSpatialPins(
    projectId: string,
    locationHint: LocationHint,
  ): Promise<ResolvedSpatialPin[]> {
    return this.transport.resolveSpatialPins(projectId, locationHint);
  }

  submitSpatialPin(
    projectId: string,
    pinId: string,
  ): Promise<SubmitSpatialPinResult> {
    return this.transport.submitSpatialPin(projectId, pinId);
  }

  saveSpatialPinSnapshot(
    projectId: string,
    pinId: string,
    pngBase64: string,
  ): Promise<{ snapshotAssetPath: string }> {
    return this.transport.saveSpatialPinSnapshot(projectId, pinId, pngBase64);
  }

  getRepoDesignSystem(projectId: string) {
    return this.transport.getRepoDesignSystem(projectId);
  }

  listSpatialCaptureSessions(projectId: string) {
    return this.transport.listSpatialCaptureSessions(projectId);
  }

  getSpatialCaptureSession(projectId: string, sessionId: string) {
    return this.transport.getSpatialCaptureSession(projectId, sessionId);
  }

  upsertSpatialCaptureSession(
    projectId: string,
    session: import("../contracts/spatial-capture-session.js").SpatialCaptureSession,
  ) {
    return this.transport.upsertSpatialCaptureSession(projectId, session);
  }

  deleteSpatialCaptureSession(projectId: string, sessionId: string) {
    return this.transport.deleteSpatialCaptureSession(projectId, sessionId);
  }

  listSpatialCaptureFolders(projectId: string) {
    return this.transport.listSpatialCaptureFolders(projectId);
  }

  placeSpatialCaptureSession(
    projectId: string,
    sessionId: string,
    placement: import("../contracts/spatial-capture-session.js").SpatialCapturePlacement,
  ) {
    return this.transport.placeSpatialCaptureSession(
      projectId,
      sessionId,
      placement,
    );
  }

  createSpatialCaptureFolder(projectId: string, name: string) {
    return this.transport.createSpatialCaptureFolder(projectId, name);
  }

  renameSpatialCaptureFolder(
    projectId: string,
    folderId: string,
    name: string,
  ) {
    return this.transport.renameSpatialCaptureFolder(
      projectId,
      folderId,
      name,
    );
  }

  deleteSpatialCaptureFolder(
    projectId: string,
    folderId: string,
    options: import("../contracts/spatial-capture-session.js").DeleteSpatialCaptureFolderOptions = {
      cascade: false,
    },
  ) {
    return this.transport.deleteSpatialCaptureFolder(
      projectId,
      folderId,
      options,
    );
  }

  mergeSpatialCaptureFolders(
    projectId: string,
    sourceFolderId: string,
    targetFolderId: string,
    options: import("../contracts/spatial-capture-session.js").MergeSpatialCaptureFoldersOptions = {},
  ) {
    return this.transport.mergeSpatialCaptureFolders(
      projectId,
      sourceFolderId,
      targetFolderId,
      options,
    );
  }

  suggestCaptureVersionTitle(
    projectId: string,
    target: { folderId: string } | { folderName: string },
  ) {
    return this.transport.suggestCaptureVersionTitle(projectId, target);
  }

  saveSpatialCaptureBackdrop(
    projectId: string,
    sessionId: string,
    pngBase64: string,
  ) {
    return this.transport.saveSpatialCaptureBackdrop(
      projectId,
      sessionId,
      pngBase64,
    );
  }

  readProjectAssetBase64(projectId: string, relativePath: string) {
    return this.transport.readProjectAssetBase64(projectId, relativePath);
  }

  listLoopGraphs(projectId: string) {
    return this.transport.listLoopGraphs(projectId);
  }

  getLoopGraphIndex(projectId: string) {
    return this.transport.getLoopGraphIndex(projectId);
  }

  getLoopGraph(projectId: string, loopId: string) {
    return this.transport.getLoopGraph(projectId, loopId);
  }

  upsertLoopGraph(
    projectId: string,
    document: import("../contracts/loop-graph.js").LoopGraphDocument,
  ) {
    return this.transport.upsertLoopGraph(projectId, document);
  }

  createLoopGraph(projectId: string, title?: string) {
    return this.transport.createLoopGraph(projectId, title);
  }

  deleteLoopGraph(projectId: string, loopId: string) {
    return this.transport.deleteLoopGraph(projectId, loopId);
  }

  setLastActiveLoopGraph(projectId: string, loopId: string) {
    return this.transport.setLastActiveLoopGraph(projectId, loopId);
  }

  linkLoopGraphToSession(projectId: string, loopId: string, sessionId: string) {
    return this.transport.linkLoopGraphToSession(projectId, loopId, sessionId);
  }

  unlinkLoopGraphFromSession(projectId: string, loopId: string, sessionId: string) {
    return this.transport.unlinkLoopGraphFromSession(projectId, loopId, sessionId);
  }

  compileLoopGraph(projectId: string, loopId: string) {
    return this.transport.compileLoopGraph(projectId, loopId);
  }

  approveLoopSpec(
    projectId: string,
    loopId: string,
    spec: import("../contracts/loop-graph.js").LoopSpec,
  ) {
    return this.transport.approveLoopSpec(projectId, loopId, spec);
  }

  preflightLoopRun(
    projectId: string,
    loopId: string,
    options?: {
      specVersion?: string;
      branch?: string;
      materials?: import("../contracts/loop-task-materials.js").LoopTaskMaterial[];
    },
  ) {
    return this.transport.preflightLoopRun(projectId, loopId, options);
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
  ) {
    return this.transport.ingestLoopTaskMaterial(projectId, input);
  }

  ingestLoopUrlMaterial(
    projectId: string,
    input: {
      url: string;
      materialId?: string;
      title?: string;
    },
  ) {
    return this.transport.ingestLoopUrlMaterial(projectId, input);
  }

  startLoopInstance(
    projectId: string,
    loopId: string,
    specVersion?: string,
    featureNodeId?: string,
    options?: {
      branch?: string;
      materials?: import("../contracts/loop-task-materials.js").LoopTaskMaterial[];
      skipPreflight?: boolean;
    },
  ) {
    return this.transport.startLoopInstance(
      projectId,
      loopId,
      specVersion,
      featureNodeId,
      options,
    );
  }

  startLoopInstanceWithParams(
    projectId: string,
    loopId: string,
    params: Record<string, unknown>,
    options?: { specVersion?: string; idempotencyKey?: string },
  ) {
    return this.transport.startLoopInstanceWithParams(projectId, loopId, params, options);
  }

  startLoopInstanceFromEvent(
    projectId: string,
    loopId: string,
    event: { eventId: string; eventType: string; payload?: Record<string, unknown> },
  ) {
    return this.transport.startLoopInstanceFromEvent(projectId, loopId, event);
  }

  enqueueOfflineLoopEvent(
    projectId: string,
    loopId: string,
    event: { eventId: string; eventType: string; payload?: Record<string, unknown> },
  ) {
    return this.transport.enqueueOfflineLoopEvent(projectId, loopId, event);
  }

  listOfflineLoopEventQueue(projectId: string) {
    return this.transport.listOfflineLoopEventQueue(projectId);
  }

  drainOfflineLoopEventQueue(projectId: string, options?: { max?: number }) {
    return this.transport.drainOfflineLoopEventQueue(projectId, options);
  }

  listPendingLoopConnectorOps(projectId: string, loopId: string) {
    return this.transport.listPendingLoopConnectorOps(projectId, loopId);
  }

  settleLoopConnectorOp(projectId: string, loopId: string, instanceId: string) {
    return this.transport.settleLoopConnectorOp(projectId, loopId, instanceId);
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
  ) {
    return this.transport.recoverAndSettleLoopOfflineQueue!(
      projectId,
      options ?? {},
    );
  }

  getLastLoopOfflineAutoSettleSummary(projectId: string) {
    return this.transport.getLastLoopOfflineAutoSettleSummary!(projectId);
  }

  restoreLoopInstanceFromCheckpoint(
    projectId: string,
    loopId: string,
    instanceId: string,
  ) {
    return this.transport.restoreLoopInstanceFromCheckpoint(projectId, loopId, instanceId);
  }

  listLoopRunHistory(projectId: string, loopId: string) {
    return this.transport.listLoopRunHistory(projectId, loopId);
  }

  deriveDraftFromLoopInstance(
    projectId: string,
    loopId: string,
    instanceId: string,
  ) {
    return this.transport.deriveDraftFromLoopInstance(projectId, loopId, instanceId);
  }

  pauseLoopInstance(projectId: string, loopId: string, instanceId: string) {
    return this.transport.pauseLoopInstance(projectId, loopId, instanceId);
  }

  cancelLoopInstance(projectId: string, loopId: string, instanceId: string) {
    return this.transport.cancelLoopInstance(projectId, loopId, instanceId);
  }

  resumeLoopInstance(projectId: string, loopId: string, instanceId: string) {
    return this.transport.resumeLoopInstance(projectId, loopId, instanceId);
  }

  resolveLoopHitl(
    projectId: string,
    loopId: string,
    instanceId: string,
    answers: import("../contracts/loop-graph.js").LoopHitlAnswer[],
  ) {
    return this.transport.resolveLoopHitl(projectId, loopId, instanceId, answers);
  }

  patchLoopDutyProgress(
    projectId: string,
    loopId: string,
    instanceId: string,
    input: {
      nodeId: string;
      itemId: string;
      status: import("../contracts/loop-graph.js").LoopDutyItemStatus;
    },
  ) {
    return this.transport.patchLoopDutyProgress(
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
      mutate: import("../contracts/loop-graph.js").LoopDutyChecklistMutateOp;
    },
  ) {
    return this.transport.mutateLoopDutyChecklist(
      projectId,
      loopId,
      instanceId,
      input,
    );
  }

  getLoopInstanceEvents(projectId: string, loopId: string, instanceId: string) {
    return this.transport.getLoopInstanceEvents(projectId, loopId, instanceId);
  }

  advanceLoopInstance(projectId: string, loopId: string, instanceId: string) {
    return this.transport.advanceLoopInstance(projectId, loopId, instanceId);
  }

  sendLoopAuthoringTurn(
    projectId: string,
    loopId: string,
    request: import("../contracts/loop-graph.js").LoopAuthoringTurnRequest,
  ) {
    return this.transport.sendLoopAuthoringTurn(projectId, loopId, request);
  }

  setLoopAuthoringLoopbackMode(mode: "off" | "demo_edit") {
    return this.transport.setLoopAuthoringLoopbackMode(mode);
  }

  setLoopExecutionLoopbackMode(mode: "off" | "local_tools") {
    return this.transport.setLoopExecutionLoopbackMode(mode);
  }

  answerLoopGoalClarification(
    projectId: string,
    loopId: string,
    answers: import("../contracts/loop-graph.js").LoopGoalClarificationAnswer[],
    options?: import("../contracts/loop-graph.js").LoopGoalClarificationOptions,
  ) {
    return this.transport.answerLoopGoalClarification(
      projectId,
      loopId,
      answers,
      options,
    );
  }

  cancelLoopGoalClarification(projectId: string, loopId: string) {
    return this.transport.cancelLoopGoalClarification(projectId, loopId);
  }

  confirmLoopGoalContext(projectId: string, loopId: string) {
    return this.transport.confirmLoopGoalContext(projectId, loopId);
  }

  acceptLoopGraphEditOffer(projectId: string, loopId: string) {
    return this.transport.acceptLoopGraphEditOffer(projectId, loopId);
  }

  dismissLoopGraphEditOffer(projectId: string, loopId: string) {
    return this.transport.dismissLoopGraphEditOffer(projectId, loopId);
  }

  undoLoopDraft(projectId: string, loopId: string) {
    return this.transport.undoLoopDraft(projectId, loopId);
  }

  redoLoopDraft(projectId: string, loopId: string) {
    return this.transport.redoLoopDraft(projectId, loopId);
  }

  setLoopComposerMode(
    projectId: string,
    loopId: string,
    mode: import("../contracts/loop-graph.js").LoopComposerMode,
  ) {
    return this.transport.setLoopComposerMode(projectId, loopId, mode);
  }

  ensureDiagramDesignSkill(projectId: string) {
    return this.transport.ensureDiagramDesignSkill(projectId);
  }

  getDiagramSkillPackStatus(projectId: string) {
    return this.transport.getDiagramSkillPackStatus(projectId);
  }

  getDiagramIndex(projectId: string) {
    return this.transport.getDiagramIndex(projectId);
  }

  listDiagrams(projectId: string) {
    return this.transport.listDiagrams(projectId);
  }

  getDiagram(projectId: string, diagramId: string) {
    return this.transport.getDiagram(projectId, diagramId);
  }

  deleteDiagram(projectId: string, diagramId: string) {
    return this.transport.deleteDiagram(projectId, diagramId);
  }

  updateDiagramNotes(
    projectId: string,
    diagramId: string,
    input: import("../contracts/diagram-graph.js").UpdateDiagramNotesInput,
  ) {
    return this.transport.updateDiagramNotes(projectId, diagramId, input);
  }

  chooseDiagramStyle(
    projectId: string,
    input: import("../contracts/diagram-graph.js").ChooseDiagramStyleInput,
  ) {
    return this.transport.chooseDiagramStyle(projectId, input);
  }

  generateDiagram(
    projectId: string,
    input: import("../contracts/diagram-graph.js").GenerateDiagramInput,
  ) {
    return this.transport.generateDiagram(projectId, input);
  }

  listWireframePacks(projectId: string) {
    return this.transport.listWireframePacks(projectId);
  }

  getWireframePackIndex(projectId: string) {
    return this.transport.getWireframePackIndex(projectId);
  }

  getWireframePack(projectId: string, packId: string) {
    return this.transport.getWireframePack(projectId, packId);
  }

  generateWireframePack(
    projectId: string,
    input: import("../contracts/ui-wireframe-pack.js").GenerateWireframePackInput,
  ) {
    return this.transport.generateWireframePack(projectId, input);
  }

  updateWireframePackDraft(
    projectId: string,
    packId: string,
    input: import("../contracts/ui-wireframe-pack.js").UpdateWireframePackDraftInput,
  ) {
    return this.transport.updateWireframePackDraft(projectId, packId, input);
  }

  deleteWireframeScreen(projectId: string, packId: string, screenId: string) {
    return this.transport.deleteWireframeScreen(projectId, packId, screenId);
  }

  freezeWireframePack(
    projectId: string,
    packId: string,
    input: import("../contracts/ui-wireframe-pack.js").FreezeWireframePackInput = {},
  ) {
    return this.transport.freezeWireframePack(projectId, packId, input);
  }

  buildImplementAgainstPackBrief(projectId: string, packId: string) {
    return this.transport.buildImplementAgainstPackBrief(projectId, packId);
  }

  listWireframeGaps(projectId: string, packId: string) {
    return this.transport.listWireframeGaps(projectId, packId);
  }

  upsertWireframeGap(
    projectId: string,
    packId: string,
    input: import("../contracts/ui-wireframe-pack.js").UpsertWireframeGapInput,
  ) {
    return this.transport.upsertWireframeGap(projectId, packId, input);
  }

  scanWireframeStructGaps(
    projectId: string,
    packId: string,
    input: import("../contracts/ui-wireframe-pack.js").ScanWireframeStructGapsInput = {},
  ) {
    return this.transport.scanWireframeStructGaps(projectId, packId, input);
  }

  bindWireframePackFeature(projectId: string, packId: string, featureId: string) {
    return this.transport.bindWireframePackFeature(projectId, packId, featureId);
  }

  markWireframePackRealized(projectId: string, packId: string) {
    return this.transport.markWireframePackRealized(projectId, packId);
  }

  deleteWireframePack(projectId: string, packId: string) {
    return this.transport.deleteWireframePack(projectId, packId);
  }

  getLabState(projectId: string) {
    return this.transport.getLabState(projectId);
  }

  upsertLabState(
    projectId: string,
    document: import("../contracts/product-lab.js").LabStateDocument,
  ) {
    return this.transport.upsertLabState(projectId, document);
  }

  getLabLaunchProfile(projectId: string) {
    return this.transport.getLabLaunchProfile(projectId);
  }

  listTheses(projectId: string) {
    return this.transport.listTheses(projectId);
  }

  getThesisSession(projectId: string, sessionId: string) {
    return this.transport.getThesisSession(projectId, sessionId);
  }

  upsertThesisSession(
    projectId: string,
    session: import("../contracts/first-principles.js").FirstPrinciplesSession,
  ) {
    return this.transport.upsertThesisSession(projectId, session);
  }

  startFirstPrinciplesSession(
    request: import("../contracts/first-principles.js").StartFirstPrinciplesRequest,
  ) {
    return this.transport.startFirstPrinciplesSession(request);
  }

  answerFirstPrinciplesTurn(
    request: import("../contracts/first-principles.js").AnswerFirstPrinciplesRequest,
  ) {
    return this.transport.answerFirstPrinciplesTurn(request);
  }

  resolveFirstPrinciplesConflict(
    request: import("../contracts/first-principles.js").ResolveFirstPrinciplesConflictRequest,
  ) {
    return this.transport.resolveFirstPrinciplesConflict(request);
  }

  writeFirstPrinciplesPlannedFeature(
    request: import("../contracts/first-principles.js").WriteFirstPrinciplesFeatureRequest,
  ) {
    return this.transport.writeFirstPrinciplesPlannedFeature(request);
  }

  getReminderTimeline(projectId: string) {
    return this.transport.getReminderTimeline(projectId);
  }

  syncReminderTimeline(projectId: string) {
    return this.transport.syncReminderTimeline(projectId);
  }

  reorderReminderItem(
    projectId: string,
    input: import("../contracts/reminder-graph.js").ReminderReorderInput,
  ) {
    return this.transport.reorderReminderItem(projectId, input);
  }

  acceptReminderEditOffer(projectId: string) {
    return this.transport.acceptReminderEditOffer(projectId);
  }

  dismissReminderEditOffer(projectId: string) {
    return this.transport.dismissReminderEditOffer(projectId);
  }

  setReminderMilestoneStatus(
    projectId: string,
    input: import("../contracts/reminder-graph.js").ReminderMilestoneCompleteInput,
  ) {
    return this.transport.setReminderMilestoneStatus(projectId, input);
  }

  sendReminderAuthoringTurn(
    projectId: string,
    request: import("../contracts/reminder-graph.js").ReminderAuthoringTurnRequest,
  ) {
    return this.transport.sendReminderAuthoringTurn(projectId, request);
  }

  setReminderComposerMode(
    projectId: string,
    mode: import("../contracts/reminder-graph.js").ReminderComposerMode,
  ) {
    return this.transport.setReminderComposerMode(projectId, mode);
  }

  applyReminderDayMutation(
    projectId: string,
    mutation: import("../contracts/reminder-graph.js").ReminderDayMutation,
  ) {
    return this.transport.applyReminderDayMutation(projectId, mutation);
  }

  getReminderSourceExcerpt(
    projectId: string,
    request: import("../contracts/reminder-graph.js").ReminderSourceExcerptRequest,
  ) {
    return this.transport.getReminderSourceExcerpt(projectId, request);
  }

  getTeamBoard(projectId: string) {
    return this.transport.getTeamBoard(projectId);
  }

  saveTeamBoard(
    projectId: string,
    document: import("../contracts/team-board.js").TeamBoardDocument,
  ) {
    return this.transport.saveTeamBoard(projectId, document);
  }

  runChatBoardDigest(
    projectId: string,
    request: import("../contracts/team-board.js").RunChatBoardDigestRequest,
  ) {
    return this.transport.runChatBoardDigest(projectId, request);
  }

  getTeamSnapshot(projectId: string) {
    return this.transport.getTeamSnapshot(projectId);
  }

  setActiveTeamPerson(projectId: string, personId: string) {
    return this.transport.setActiveTeamPerson(projectId, personId);
  }

  upsertRosterPerson(
    projectId: string,
    input: import("../contracts/team-cooperation.js").UpsertTeamPersonInput,
  ) {
    return this.transport.upsertRosterPerson(projectId, input);
  }

  removeRosterPerson(projectId: string, personId: string) {
    return this.transport.removeRosterPerson(projectId, personId);
  }

  claimNode(projectId: string, nodeId: string, personId?: string) {
    return this.transport.claimNode(projectId, nodeId, personId);
  }

  markNodePlanned(projectId: string, nodeId: string) {
    return this.transport.markNodePlanned(projectId, nodeId);
  }

  completeFeature(projectId: string, nodeId: string) {
    return this.transport.completeFeature(projectId, nodeId);
  }

  submitAcceptance(projectId: string, nodeId: string) {
    return this.transport.submitAcceptance(projectId, nodeId);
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
  ) {
    return this.transport.resolveAcceptance(projectId, input);
  }

  endWork(
    projectId: string,
    input?: import("../contracts/team-cooperation.js").EndWorkInput,
  ) {
    return this.transport.endWork(projectId, input);
  }

  continueHandoff(
    projectId: string,
    handoffId: string,
    confirmOverwrite?: boolean,
  ) {
    return this.transport.continueHandoff(projectId, handoffId, confirmOverwrite);
  }

  saveDecision(
    projectId: string,
    input: import("../contracts/team-cooperation.js").CreateDecisionInput,
  ) {
    return this.transport.saveDecision(projectId, input);
  }

  updateDecision(
    projectId: string,
    input: import("../contracts/team-cooperation.js").UpdateDecisionInput,
  ) {
    return this.transport.updateDecision(projectId, input);
  }

  deleteDecision(projectId: string, decisionId: string) {
    return this.transport.deleteDecision(projectId, decisionId);
  }

  createQuickIdea(
    projectId: string,
    input: import("../contracts/team-cooperation.js").CreateIdeaInput,
  ) {
    return this.transport.createQuickIdea(projectId, input);
  }

  importMeetingNotes(projectId: string, title: string, text: string) {
    return this.transport.importMeetingNotes(projectId, title, text);
  }

  applyMeetingDraft(
    projectId: string,
    meetingId: string,
    acceptDecisionIds: string[],
    acceptNodeTempRefs: string[],
  ) {
    return this.transport.applyMeetingDraft(
      projectId,
      meetingId,
      acceptDecisionIds,
      acceptNodeTempRefs,
    );
  }

  getCollaborationDirectory(projectId: string) {
    return this.transport.getCollaborationDirectory(projectId);
  }

  getCollaborationChat(projectId: string) {
    return this.transport.getCollaborationChat(projectId);
  }

  saveCollaborationChat(
    projectId: string,
    document: import("../contracts/team-cooperation.js").CollaborationChatDocument,
  ) {
    return this.transport.saveCollaborationChat(projectId, document);
  }

  runCollaborationAgentTurn(
    request: import("../contracts/team-cooperation.js").CollaborationAgentTurnRequest,
  ) {
    return this.transport.runCollaborationAgentTurn(request);
  }

  initMapArtifactStack(
    projectId: string,
    artifactId: string,
    stackId: string,
  ): Promise<MapArtifact> {
    return this.transport.initMapArtifactStack(projectId, artifactId, stackId);
  }

  attachMapArtifactToStack(
    projectId: string,
    artifactId: string,
    input: import("../contracts/map-content.js").AttachMapArtifactInput,
  ): Promise<MapArtifact> {
    return this.transport.attachMapArtifactToStack(projectId, artifactId, input);
  }

  detachMapArtifactFromStack(
    projectId: string,
    artifactId: string,
    input: import("../contracts/map-content.js").DetachMapArtifactInput,
  ): Promise<MapArtifact> {
    return this.transport.detachMapArtifactFromStack(projectId, artifactId, input);
  }

  setMapArtifactStackActive(
    projectId: string,
    stackId: string,
    artifactId: string,
  ): Promise<MapArtifact> {
    return this.transport.setMapArtifactStackActive(projectId, stackId, artifactId);
  }

  reorderMapArtifactStack(
    projectId: string,
    stackId: string,
    input: import("../contracts/map-content.js").ReorderMapArtifactStackInput,
  ): Promise<MapArtifact> {
    return this.transport.reorderMapArtifactStack(projectId, stackId, input);
  }

  applyMapWorkGroupMutation(
    projectId: string,
    input: import("../contracts/map-work-group.js").MapWorkGroupMutationInput,
  ): Promise<MapContentDocument> {
    return this.transport.applyMapWorkGroupMutation(projectId, input);
  }

  updateMapWorkGroup(
    projectId: string,
    workGroupId: string,
    patch: import("../contracts/map-work-group.js").UpdateMapWorkGroupPatch,
  ): Promise<MapContentDocument> {
    return this.transport.updateMapWorkGroup(projectId, workGroupId, patch);
  }

  transcribeAudio(
    request: import("../contracts/voice-input.js").TranscribeAudioRequest,
  ): Promise<import("../contracts/voice-input.js").TranscribeAudioResult> {
    return this.transport.transcribeAudio(request);
  }
}
