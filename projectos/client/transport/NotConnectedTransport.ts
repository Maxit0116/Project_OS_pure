import type { AgentRun } from "../../contracts/agent-run.js";
import type {
  AgentAnswerResult,
  AgentAskRequest,
} from "../../contracts/agent-conversation.js";
import type { Disposable, ProjectOSApi } from "../../contracts/api.js";
import type { ContextPayload, CurrentWorkState } from "../../contracts/context.js";
import type { ApplyResult, GeneratedDiff, RestoreApplyResult } from "../../contracts/diff.js";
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
  PromptRefineRequest,
  PromptRefinement,
} from "../../contracts/prompt-refinement.js";
import type { ProjectOSProject } from "../../contracts/project.js";
import type { ProjectDescription } from "../../contracts/project-description.js";
import type {
  ConnectionTestResult,
  ModelOption,
  ProjectOSSettings,
  SettingsPatch,
} from "../../contracts/settings.js";
import type { SemanticTree } from "../../contracts/semantic-tree.js";
import type { WorkspaceDirectoryEntry } from "../../contracts/workspace-directory.js";
import { ProjectOSError } from "../../errors.js";

const TRANSPORT_MESSAGE =
  "Project OS backend transport is not connected. Set VITE_PROJECTOS_API_URL when the HTTP adapter is available, or use VITE_PROJECTOS_CLIENT=mock for the presentation demo. See docs/backend-integration-handoff.md.";

function transportNotConnected(): never {
  throw new ProjectOSError("transport_not_connected", TRANSPORT_MESSAGE);
}

export class NotConnectedTransport implements ProjectOSApi {
  async openSampleWorkspace(): Promise<ProjectOSProject> {
    return transportNotConnected();
  }

  async openWorkspace(_path: string): Promise<ProjectOSProject> {
    return transportNotConnected();
  }

  async analyzeWorkspace(
    _projectId: string,
    _options?: StructureScanOptions,
  ): Promise<ProjectGraph> {
    return transportNotConnected();
  }

  async getStructureScanProgress(
    _projectId: string,
  ): Promise<StructureScanProgress | null> {
    return transportNotConnected();
  }

  streamStructureScan(
    _projectId: string,
    _cb: (event: StructureScanProgressEvent) => void,
  ): Disposable {
    transportNotConnected();
  }

  async cancelStructureScan(_projectId: string): Promise<boolean> {
    return transportNotConnected();
  }

  async cancelAsk(_projectId: string): Promise<boolean> {
    return transportNotConnected();
  }

  async getProjectGraph(_projectId: string): Promise<ProjectGraph> {
    return transportNotConnected();
  }

  async getSemanticTree(_projectId: string): Promise<SemanticTree> {
    return transportNotConnected();
  }

  async listWorkspaceDirectory(
    _projectId: string,
    _relativePath: string,
  ): Promise<WorkspaceDirectoryEntry[]> {
    return transportNotConnected();
  }

  async assignFileOwner(
    _projectId: string,
    _filePath: string,
    _nodeId: string,
  ): Promise<ProjectGraph> {
    return transportNotConnected();
  }

  async getWorkspaceGitStatus(
    _projectId: string,
  ): Promise<import("../../contracts/workspace-git.js").WorkspaceGitStatus> {
    return transportNotConnected();
  }

  async listWorkspaceGitBranches(
    _projectId: string,
  ): Promise<import("../../contracts/workspace-git.js").WorkspaceGitBranchList> {
    return transportNotConnected();
  }

  async listWorkspaceGitCommits(
    _projectId: string,
    _input: { limit?: number; tips?: string[] } = {},
  ): Promise<import("../../contracts/workspace-git.js").WorkspaceGitCommitList> {
    return transportNotConnected();
  }

  async getWorkspaceGitCommit(
    _projectId: string,
    _sha: string,
    _input: { includePatch?: boolean } = {},
  ): Promise<import("../../contracts/workspace-git.js").WorkspaceGitCommitDetail> {
    return transportNotConnected();
  }

  async getGithubGraphStore(
    _projectId: string,
  ): Promise<import("../../contracts/github-graph-store.js").GithubGraphStoreDocument> {
    return transportNotConnected();
  }

  async upsertGithubGraphFeature(
    _projectId: string,
    _feature: import("../../contracts/github-domain.js").GithubFeature,
  ): Promise<import("../../contracts/github-graph-store.js").GithubGraphStoreDocument> {
    return transportNotConnected();
  }

  async deleteGithubGraphFeature(
    _projectId: string,
    _featureId: string,
  ): Promise<import("../../contracts/github-graph-store.js").GithubGraphStoreDocument> {
    return transportNotConnected();
  }

  async upsertGithubGraphRelation(
    _projectId: string,
    _relation: import("../../contracts/github-domain.js").GithubRelation,
  ): Promise<import("../../contracts/github-graph-store.js").GithubGraphStoreDocument> {
    return transportNotConnected();
  }

  async removeGithubGraphRelation(
    _projectId: string,
    _relationId: string,
  ): Promise<import("../../contracts/github-graph-store.js").GithubGraphStoreDocument> {
    return transportNotConnected();
  }

  async checkoutWorkspaceBranch(
    _projectId: string,
    _branch: string,
  ): Promise<import("../../contracts/workspace-git.js").WorkspaceGitMutationResult> {
    return transportNotConnected();
  }

  async stashWorkspaceChanges(
    _projectId: string,
    _input: { message?: string } = {},
  ): Promise<import("../../contracts/workspace-git.js").WorkspaceGitMutationResult> {
    return transportNotConnected();
  }

  async commitWorkspaceChanges(
    _projectId: string,
    _input: { message: string },
  ): Promise<import("../../contracts/workspace-git.js").WorkspaceGitMutationResult> {
    return transportNotConnected();
  }

  async createWorkspaceBranch(
    _projectId: string,
    _input: {
      name: string
      from?: string
      checkout?: boolean
      push?: boolean
    },
  ): Promise<import("../../contracts/workspace-git.js").WorkspaceGitMutationResult> {
    return transportNotConnected();
  }

  async renameWorkspaceBranch(
    _projectId: string,
    _input: {
      from: string
      to: string
      push?: boolean
      deleteRemoteOld?: boolean
    },
  ): Promise<import("../../contracts/workspace-git.js").WorkspaceGitMutationResult> {
    return transportNotConnected();
  }

  async deleteWorkspaceBranch(
    _projectId: string,
    _input: {
      name: string
      remote?: boolean
      force?: boolean
    },
  ): Promise<import("../../contracts/workspace-git.js").WorkspaceGitMutationResult> {
    return transportNotConnected();
  }

  async rollbackWorkspaceBranch(
    _projectId: string,
    _input: {
      name: string
      to?: string
      mode?: 'hard' | 'mixed'
      push?: boolean
    },
  ): Promise<import("../../contracts/workspace-git.js").WorkspaceGitMutationResult> {
    return transportNotConnected();
  }

  async fetchWorkspaceGit(
    _projectId: string,
  ): Promise<import("../../contracts/workspace-git.js").WorkspaceGitMutationResult> {
    return transportNotConnected();
  }

  async pushWorkspaceBranch(
    _projectId: string,
    _branch: string,
  ): Promise<import("../../contracts/workspace-git.js").WorkspaceGitMutationResult> {
    return transportNotConnected();
  }

  async pullWorkspaceBranch(
    _projectId: string,
    _branch: string,
  ): Promise<import("../../contracts/workspace-git.js").WorkspaceGitMutationResult> {
    return transportNotConnected();
  }

  async revertWorkspaceCommit(
    _projectId: string,
    _input: { sha: string; push?: boolean },
  ): Promise<import("../../contracts/workspace-git.js").WorkspaceGitMutationResult> {
    return transportNotConnected();
  }

  async listWorkspacePullRequests(
    _projectId: string,
  ): Promise<import("../../contracts/workspace-git.js").WorkspaceGitPullRequestList> {
    return transportNotConnected();
  }

  async createWorkspacePullRequest(
    _projectId: string,
    _input: { title: string; head?: string; base?: string; body?: string },
  ): Promise<{ ok: boolean; url?: string; number?: number; message: string }> {
    return transportNotConnected();
  }

  async mergeWorkspacePullRequest(
    _projectId: string,
    _input: {
      number: number
      mergeMethod?: 'merge' | 'squash' | 'rebase'
    },
  ): Promise<
    import("../../contracts/workspace-git.js").WorkspaceGitPullRequestMutationResult
  > {
    return transportNotConnected();
  }

  async closeWorkspacePullRequest(
    _projectId: string,
    _input: { number: number },
  ): Promise<
    import("../../contracts/workspace-git.js").WorkspaceGitPullRequestMutationResult
  > {
    return transportNotConnected();
  }

  async listWorkspaceIssues(
    _projectId: string,
  ): Promise<import("../../contracts/workspace-git.js").WorkspaceGitIssueList> {
    return transportNotConnected();
  }

  async createWorkspaceIssue(
    _projectId: string,
    _input: { title: string; body?: string },
  ): Promise<
    import("../../contracts/workspace-git.js").WorkspaceGitIssueMutationResult
  > {
    return transportNotConnected();
  }

  async listWorkspaceCommitCheckRuns(
    _projectId: string,
    _sha: string,
  ): Promise<import("../../contracts/workspace-git.js").WorkspaceGitCheckRunList> {
    return transportNotConnected();
  }

  async getGitHubAuthStatus(): Promise<
    import("../../contracts/github-auth.js").GitHubAuthStatus
  > {
    return transportNotConnected();
  }

  async beginGitHubOAuth(): Promise<
    import("../../contracts/github-auth.js").BeginGitHubOAuthResult
  > {
    return transportNotConnected();
  }

  async cancelGitHubOAuth(): Promise<
    import("../../contracts/github-auth.js").GitHubAuthStatus
  > {
    return transportNotConnected();
  }

  async disconnectGitHub(): Promise<
    import("../../contracts/github-auth.js").GitHubAuthStatus
  > {
    return transportNotConnected();
  }

  async getAccountProfile(): Promise<
    import("../../contracts/github-auth.js").AccountProfile | null
  > {
    return transportNotConnected();
  }

  async getUserAccountStatus(): Promise<
    import("../../contracts/user-account.js").UserAccountStatus
  > {
    return transportNotConnected();
  }

  async getUserAccountProfile(): Promise<
    import("../../contracts/user-account.js").UserAccountProfile | null
  > {
    return transportNotConnected();
  }

  async beginGoogleOAuth(): Promise<
    import("../../contracts/user-account.js").BeginGoogleOAuthResult
  > {
    return transportNotConnected();
  }

  async cancelGoogleOAuth(): Promise<
    import("../../contracts/user-account.js").UserAccountStatus
  > {
    return transportNotConnected();
  }

  async activateUserAccountProvider(
    _provider: import("../../contracts/user-account.js").UserAccountProvider,
  ): Promise<import("../../contracts/user-account.js").UserAccountStatus> {
    return transportNotConnected();
  }

  async signOutUserAccount(): Promise<
    import("../../contracts/user-account.js").UserAccountStatus
  > {
    return transportNotConnected();
  }

  async saveGitHubOAuthClientId(
    _clientId: string,
  ): Promise<import("../../contracts/github-auth.js").GitHubAuthStatus> {
    return transportNotConnected();
  }

  async importGitHubAuthFromGhCli(): Promise<
    import("../../contracts/github-auth.js").BeginGitHubOAuthResult
  > {
    return transportNotConnected();
  }

  async getNodeContext(
    _projectId: string,
    _nodeId: string,
  ): Promise<ContextPayload> {
    return transportNotConnected();
  }

  async getFileContext(
    _projectId: string,
    _path: string,
  ): Promise<ContextPayload> {
    return transportNotConnected();
  }

  async getGlobalAgentContext(
    _projectId: string,
    _responseLanguage: string,
  ): Promise<import("../../contracts/local-context.js").GlobalContextBundle> {
    return transportNotConnected();
  }

  async extractRequestIntent(
    _request: import("../../contracts/request-intent.js").ExtractRequestIntentRequest,
  ): Promise<import("../../contracts/request-intent.js").RequestIntent> {
    return transportNotConnected();
  }

  async approveRequestIntent(
    _projectId: string,
    _intentId: string,
    _expectedRevision: number,
    _answers?: Array<{ questionId: string; answer: string; selectedOptionId?: string }>,
  ): Promise<import("../../contracts/request-intent.js").RequestIntent> {
    return transportNotConnected();
  }

  async prepareIntentExecution(
    _projectId: string,
    _intentId: string,
  ): Promise<PromptRefinement> {
    return transportNotConnected();
  }

  async inspectAgentNode(
    _projectId: string,
    _nodeId: string,
    _responseLanguage: string,
  ): Promise<import("../../contracts/local-context.js").NodeContextBundle> {
    return transportNotConnected();
  }

  async getFileContent(_projectId: string, _path: string): Promise<string> {
    return transportNotConnected();
  }

  async getCodeGraphStatus(
    _projectId: string,
  ): Promise<import("../../contracts/code-graph.js").CodeGraphStatus> {
    return transportNotConnected();
  }

  async getCodeGraphFileFacts(
    _projectId: string,
    _path: string,
  ): Promise<import("../../contracts/code-graph.js").CodeGraphFileFacts> {
    return transportNotConnected();
  }

  async rebuildCodeGraph(
    _projectId: string,
  ): Promise<import("../../contracts/code-graph.js").CodeGraphStatus> {
    return transportNotConnected();
  }

  async getWorkspaceFileDataUrl(_projectId: string, _path: string): Promise<string> {
    return transportNotConnected();
  }

  async writeFileContent(_projectId: string, _path: string, _content: string): Promise<void> {
    return transportNotConnected();
  }

  async saveFileWithHistory(
    _projectId: string,
    _path: string,
    _content: string,
  ): Promise<SaveFileWithHistoryResult> {
    return transportNotConnected();
  }

  async listFileTimeline(_projectId: string, _filePath: string): Promise<FileTimelineEntry[]> {
    return transportNotConnected();
  }

  async getFileTimelineSnapshot(
    _projectId: string,
    _entryId: string,
  ): Promise<FileTimelineSnapshotContent> {
    return transportNotConnected();
  }

  async recordProposedFileTimeline(
    _projectId: string,
    _runId: string,
    _files: Array<{ path: string; before?: string; after?: string }>,
  ): Promise<FileTimelineEntry[]> {
    return transportNotConnected();
  }

  async listChatSessionHeads(_projectId: string): Promise<ChatSessionHead[]> {
    return transportNotConnected();
  }

  async getChatSessionIndex(_projectId: string): Promise<ChatSessionIndex> {
    return transportNotConnected();
  }

  async getChatSession(
    _projectId: string,
    _sessionId: string,
  ): Promise<ChatSessionRecord | null> {
    return transportNotConnected();
  }

  async upsertChatSession(
    _projectId: string,
    _record: ChatSessionRecord,
  ): Promise<ChatSessionRecord> {
    return transportNotConnected();
  }

  async setChatSessionArchived(
    _projectId: string,
    _sessionId: string,
    _archived: boolean,
  ): Promise<ChatSessionHead | null> {
    return transportNotConnected();
  }

  async setChatSessionPinned(
    _projectId: string,
    _sessionId: string,
    _pinned: boolean,
  ): Promise<ChatSessionIndex> {
    return transportNotConnected();
  }

  async renameChatSession(
    _projectId: string,
    _sessionId: string,
    _title: string,
  ): Promise<ChatSessionHead | null> {
    return transportNotConnected();
  }

  async summarizeChatSessionTitle(
    _projectId: string,
    _sessionId: string,
  ): Promise<ChatSessionHead | null> {
    return transportNotConnected();
  }

  async judgeSessionAffinityHygiene(
    _projectId: string,
    _request: import("../../contracts/session-affinity-llm.js").SessionAffinityHygieneJudgeRequest,
  ): Promise<import("../../contracts/session-affinity-llm.js").SessionAffinityHygieneJudgeResponse> {
    return transportNotConnected();
  }

  async judgeSessionAffinityRoute(
    _projectId: string,
    _request: import("../../contracts/session-affinity-llm.js").SessionAffinityRouteJudgeRequest,
  ): Promise<import("../../contracts/session-affinity-llm.js").SessionAffinityRouteJudgeResponse> {
    return transportNotConnected();
  }

  async forkChatSession(
    _projectId: string,
    _parentSessionId: string,
    _forkMessageId: string,
  ): Promise<ChatSessionRecord | null> {
    return transportNotConnected();
  }

  async setChatSessionClassification(
    _projectId: string,
    _sessionId: string,
    _classification: "topic" | "misc",
  ): Promise<ChatSessionHead | null> {
    return transportNotConnected();
  }

  async deleteChatSession(_projectId: string, _sessionId: string): Promise<boolean> {
    return transportNotConnected();
  }

  async setLastActiveChatSession(_projectId: string, _sessionId: string): Promise<void> {
    return transportNotConnected();
  }

  async getSessionWorkspacePrefs(
    _projectId: string,
  ): Promise<import("../../contracts/session-workspace.js").SessionWorkspacePrefs> {
    return transportNotConnected();
  }

  async setSessionWorkspacePrefs(
    _projectId: string,
    _prefs: Partial<import("../../contracts/session-workspace.js").SessionWorkspacePrefs>,
  ): Promise<import("../../contracts/session-workspace.js").SessionWorkspacePrefs> {
    return transportNotConnected();
  }

  async listSessionWorkspaceDocs(
    _projectId: string,
  ): Promise<import("../../contracts/session-workspace.js").SessionWorkspaceDoc[]> {
    return transportNotConnected();
  }

  async getSessionWorkspaceDoc(
    _projectId: string,
    _graphId: string,
  ): Promise<import("../../contracts/session-workspace.js").SessionWorkspaceDoc> {
    return transportNotConnected();
  }

  async mutateSessionWorkspace(
    _projectId: string,
    _graphId: string,
    _mutation: import("../../contracts/session-workspace.js").SessionWorkspaceMutation,
  ): Promise<import("../../contracts/session-workspace.js").SessionWorkspaceDoc> {
    return transportNotConnected();
  }

  async mergeSessionWorkspaceGraphs(
    _projectId: string,
    _fromGraphId: string,
    _toGraphId: string,
  ): Promise<import("../../contracts/session-workspace.js").SessionWorkspaceDoc> {
    return transportNotConnected();
  }

  async suggestSessionWorkspaces(
    _projectId: string,
    _graphId: string,
  ): Promise<import("../../contracts/session-workspace.js").SessionWorkspacePlan> {
    return transportNotConnected();
  }

  async applySuggestedSessionWorkspaces(
    _projectId: string,
    _graphId: string,
    _plan: import("../../contracts/session-workspace.js").SessionWorkspacePlan,
    _acceptedIds: string[],
  ): Promise<import("../../contracts/session-workspace.js").SessionWorkspaceDoc> {
    return transportNotConnected();
  }

  async matchChatSessionToWorkspace(
    _projectId: string,
    _sessionId: string,
  ): Promise<import("../../contracts/session-workspace.js").SessionWorkspacePlanItem | null> {
    return transportNotConnected();
  }

  async getCurrentWork(_projectId: string): Promise<CurrentWorkState> {
    return transportNotConnected();
  }

  async getProjectDescription(_projectId: string): Promise<ProjectDescription> {
    return transportNotConnected();
  }

  async updateProjectDescription(
    _projectId: string,
    _conciseDescription: string,
  ): Promise<ProjectDescription> {
    return transportNotConnected();
  }

  async ensureCodeFileUnderstanding(
    _projectId: string,
    _path: string,
  ): Promise<import("../../contracts/code-file-understanding.js").CodeFileUnderstandingEntry> {
    return transportNotConnected();
  }

  async runDesktopComputerUse(
    _request: import("../../contracts/desktop-computer-use.js").DesktopComputerUseRequest,
  ): Promise<import("../../contracts/desktop-computer-use.js").DesktopComputerUseResult> {
    return transportNotConnected();
  }

  async getDesktopComputerUseProgress(
    _projectId: string,
  ): Promise<import("../../contracts/desktop-computer-use.js").DesktopComputerUseProgress> {
    return transportNotConnected();
  }

  async askAgent(_request: AgentAskRequest): Promise<AgentAnswerResult> {
    return transportNotConnected();
  }

  async listSkills(_projectId: string) {
    return transportNotConnected();
  }

  async listAssetPacks(_projectId: string) {
    return transportNotConnected();
  }

  async searchAssets(_projectId: string, _query: Record<string, unknown>) {
    return transportNotConnected();
  }

  async getAssetItem(_projectId: string, _itemId: string) {
    return transportNotConnected();
  }

  async installAsset(_projectId: string, _request: Record<string, unknown>) {
    return transportNotConnected();
  }

  async capturePrivateAsset(_projectId: string, _request: Record<string, unknown>) {
    return transportNotConnected();
  }

  async updatePrivateAsset(_projectId: string, _request: Record<string, unknown>) {
    return transportNotConnected();
  }

  async deletePrivateAsset(_projectId: string, _itemId: string) {
    return transportNotConnected();
  }

  async scanRepoAssets(_projectId: string) {
    return transportNotConnected();
  }

  async promoteAssetToPersonal(_projectId: string, _request: Record<string, unknown>) {
    return transportNotConnected();
  }

  async deletePersonalAsset(_projectId: string, _itemId: string) {
    return transportNotConnected();
  }

  async listAssetProviders(_projectId: string) {
    return transportNotConnected();
  }

  async getAssetCacheStats(_projectId: string) {
    return transportNotConnected();
  }

  async clearAssetCache(_projectId: string) {
    return transportNotConnected();
  }

  async generateAssetCredits(_projectId: string) {
    return transportNotConnected();
  }

  async listExecutors(_projectId: string) {
    return transportNotConnected();
  }

  async probeAvailableRuntimes(_projectId: string) {
    return transportNotConnected();
  }

  async resolveCodingApproval(
    _projectId: string,
    _input: import("../../contracts/coding-runtime.js").ResolveCodingApprovalRequest,
  ) {
    return transportNotConnected();
  }

  async getComposerMentions(_projectId: string, _query: string) {
    return transportNotConnected();
  }

  async getSkill(_projectId: string, _skillId: string) {
    return transportNotConnected();
  }

  async listAgentWorktrees(_projectId: string) {
    return transportNotConnected();
  }

  async createAgentWorktree(
    _projectId: string,
    _options?: import("../../contracts/agent-worktree.js").CreateAgentWorktreeOptions,
  ) {
    return transportNotConnected();
  }

  async mergeAgentWorktree(
    _projectId: string,
    _options: import("../../contracts/agent-worktree.js").MergeAgentWorktreeOptions,
  ) {
    return transportNotConnected();
  }

  async removeAgentWorktree(
    _projectId: string,
    _worktreeId: string,
    _options?: { deleteBranch?: boolean },
  ) {
    return transportNotConnected();
  }

  async getAgentWorktreeDiff(_projectId: string, _worktreeId: string) {
    return transportNotConnected();
  }

  async getAgentHarnessConfig(_projectId: string) {
    return transportNotConnected();
  }

  async saveAgentHarnessConfig(
    _projectId: string,
    _config: import("../../contracts/agent-harness-config.js").AgentHarnessConfig,
  ) {
    return transportNotConnected();
  }

  async getAgentMemory(_projectId: string) {
    return transportNotConnected();
  }

  async getAgentMemoryTopic(_projectId: string, _topicFile: string) {
    return transportNotConnected();
  }

  async saveAgentMemorySettings(
    _projectId: string,
    _patch: import("../../contracts/agent-memory.js").MemorySettingsPatch,
  ) {
    return transportNotConnected();
  }

  async submitAgentMemory(
    _projectId: string,
    _candidate: import("../../contracts/agent-memory.js").MemoryCandidate,
  ) {
    return transportNotConnected();
  }

  async setAgentMemoryEntryState(
    _projectId: string,
    _text: string,
    _state: import("../../contracts/agent-memory.js").MemoryAdmissionState,
  ) {
    return transportNotConnected();
  }

  async deleteAgentMemoryEntry(_projectId: string, _text: string) {
    return transportNotConnected();
  }

  async consolidateAgentMemory(_projectId: string) {
    return transportNotConnected();
  }

  async createPlan(_request: import("../../contracts/implementation-plan.js").CreatePlanRequest): Promise<import("../../contracts/implementation-plan.js").ImplementationPlan> {
    return transportNotConnected();
  }

  async updatePlan(_request: import("../../contracts/implementation-plan.js").UpdatePlanRequest): Promise<import("../../contracts/implementation-plan.js").ImplementationPlan> {
    return transportNotConnected();
  }

  async savePlanToWorkspace(_planId: string): Promise<{ path: string }> {
    return transportNotConnected();
  }

  async listWorkspacePlans(
    _projectId: string,
  ): Promise<import("../../contracts/implementation-plan.js").WorkspacePlanSummary[]> {
    return transportNotConnected();
  }

  async loadPlanFromWorkspace(
    _projectId: string,
    _planId: string,
  ): Promise<import("../../contracts/implementation-plan.js").ImplementationPlan> {
    return transportNotConnected();
  }

  async buildPlan(_planId: string): Promise<PromptRefinement> {
    return transportNotConnected();
  }

  async confirmAlignment(
    _request: import("../../contracts/alignment-contract.js").ConfirmAlignmentRequest,
  ): Promise<PromptRefinement> {
    return transportNotConnected();
  }

  async refinePrompt(_request: PromptRefineRequest): Promise<PromptRefinement> {
    return transportNotConnected();
  }

  async confirmExecution(_refinementId: string): Promise<AgentRun> {
    return transportNotConnected();
  }

  async cancelAgentRun(_runId: string): Promise<AgentRun> {
    return transportNotConnected();
  }

  async pauseAgentRun(_runId: string): Promise<AgentRun> {
    return transportNotConnected();
  }

  async continueAgentRun(_runId: string): Promise<AgentRun> {
    return transportNotConnected();
  }

  async getAgentRun(_runId: string): Promise<AgentRun> {
    return transportNotConnected();
  }

  async listRunDecisions(
    _projectId: string,
    _rootRunId: string,
  ): Promise<import("../../contracts/run-state.js").RunDecision[]> {
    return transportNotConnected();
  }

  async listRestoredPendingDecisions(
    _projectId: string,
    _rootRunId: string,
  ): Promise<import("../../contracts/run-state.js").RestoredPendingDecisions> {
    return transportNotConnected();
  }

  async resolveRunDecision(
    _projectId: string,
    _decisionId: string,
    _expectedRevision: number,
    _answer: { optionId: string; text?: string },
    _status?: "resolved" | "declined",
  ): Promise<import("../../contracts/run-state.js").RunDecision> {
    return transportNotConnected();
  }

  async getDelegateLiveWaitSnapshot(
    _parentRunId: string,
  ): Promise<import("../../contracts/delegate-live-wait.js").DelegateLiveWaitSnapshot | null> {
    return transportNotConnected();
  }

  async getRunCheckpoint(
    _projectId: string,
    _checkpointId: string,
  ): Promise<import("../../contracts/run-state.js").RunCheckpoint | null> {
    return transportNotConnected();
  }

  async getAgentRunEvents(_runId: string): Promise<AgentRunEvent[]> {
    return transportNotConnected();
  }

  async getAgentRunEventSnapshot(
    _runId: string,
  ): Promise<import("../../contracts/agent-pool-trace.js").AgentRunEventSnapshot> {
    return transportNotConnected();
  }

  async ensureAgentPoolRun(
    _request: import("../../contracts/agent-pool-trace.js").EnsureAgentPoolRunRequest,
  ): Promise<import("../../contracts/agent-pool-trace.js").AgentPoolRun> {
    return transportNotConnected();
  }

  async getAgentPoolRun(
    _poolRunId: string,
  ): Promise<import("../../contracts/agent-pool-trace.js").AgentPoolRun> {
    return transportNotConnected();
  }

  async listAgentRunsByDefinition(
    _request: import("../../contracts/agent-pool-trace.js").ListAgentRunsByDefinitionRequest,
  ): Promise<import("../../contracts/agent-pool-trace.js").AgentRunIndexEntry[]> {
    return transportNotConnected();
  }

  async setAgentRunAcceptance(
    _request: import("../../contracts/agent-pool-trace.js").SetAgentRunAcceptanceRequest,
  ): Promise<import("../../contracts/agent-pool-trace.js").AgentRunIndexEntry> {
    return transportNotConnected();
  }

  async listWorkforceAgents(
    _request: import("../../contracts/agent-workforce.js").ListWorkforceAgentsRequest,
  ): Promise<import("../../contracts/agent-workforce.js").ListWorkforceAgentsResult> {
    return transportNotConnected();
  }

  async listDomainPlaybooks(
    _request: import("../../contracts/domain-playbook.js").ListDomainPlaybooksRequest,
  ): Promise<import("../../contracts/domain-playbook.js").ListDomainPlaybooksResult> {
    return transportNotConnected();
  }

  async getSpecialistState(
    _request: import("../../contracts/domain-playbook.js").GetSpecialistStateRequest,
  ): Promise<import("../../contracts/domain-playbook.js").SpecialistState> {
    return transportNotConnected();
  }

  async resolveSpecialistProposal(
    _request: import("../../contracts/domain-playbook.js").ResolveSpecialistProposalRequest,
  ): Promise<import("../../contracts/domain-playbook.js").SpecialistState> {
    return transportNotConnected();
  }

  async updateSpecialistSettings(
    _request: import("../../contracts/domain-playbook.js").UpdateSpecialistSettingsRequest,
  ): Promise<import("../../contracts/domain-playbook.js").UpdateSpecialistSettingsResult> {
    return transportNotConnected();
  }

  async assembleWorkforceAgent(
    _request: import("../../contracts/agent-assembly.js").AssembleWorkforceAgentRequest,
  ): Promise<import("../../contracts/agent-assembly.js").AssembleWorkforceAgentResult> {
    return transportNotConnected();
  }

  async draftWorkforceAgent(
    _request: import("../../contracts/agent-workforce.js").DraftWorkforceAgentRequest,
  ): Promise<import("../../contracts/agent-workforce.js").DraftWorkforceAgentResult> {
    return transportNotConnected();
  }

  async createWorkforceAgent(
    _request: import("../../contracts/agent-workforce.js").CreateWorkforceAgentRequest,
  ): Promise<import("../../contracts/agent-pool-trace.js").AgentDefinition> {
    return transportNotConnected();
  }

  async updateWorkforceAgent(
    _request: import("../../contracts/agent-workforce.js").UpdateWorkforceAgentRequest,
  ): Promise<import("../../contracts/agent-pool-trace.js").AgentDefinition> {
    return transportNotConnected();
  }

  async getWorkforceAgent(
    _projectId: string,
    _definitionId: string,
  ): Promise<import("../../contracts/agent-pool-trace.js").AgentDefinition> {
    return transportNotConnected();
  }

  async getOrganizationV2(
    _projectId: string,
  ): Promise<import("../../contracts/organization-v2.js").Organization> {
    return transportNotConnected();
  }

  async getOrganizationV2Snapshot(_projectId: string): Promise<unknown> {
    return transportNotConnected();
  }

  async listOrganizationV2Pods(
    _projectId: string,
  ): Promise<import("../../contracts/organization-v2.js").DepartmentPod[]> {
    return transportNotConnected();
  }

  async listOrganizationV2Blueprints(
    _projectId: string,
  ): Promise<import("../../contracts/organization-v2.js").NextGenBotBlueprint[]> {
    return transportNotConnected();
  }

  async listOrganizationV2Clones(
    _request: Parameters<ProjectOSApi["listOrganizationV2Clones"]>[0],
  ): Promise<import("../../contracts/organization-v2.js").MissionClone[]> {
    return transportNotConnected();
  }

  async createOrganizationV2Clone(
    _request: Parameters<ProjectOSApi["createOrganizationV2Clone"]>[0],
  ): ReturnType<ProjectOSApi["createOrganizationV2Clone"]> {
    return transportNotConnected();
  }

  async previewOrganizationV2Clone(
    _request: Parameters<ProjectOSApi["previewOrganizationV2Clone"]>[0],
  ): Promise<unknown> {
    return transportNotConnected();
  }

  async launchOrganizationV2CloneFromPreview(
    _request: Parameters<ProjectOSApi["launchOrganizationV2CloneFromPreview"]>[0],
  ): ReturnType<ProjectOSApi["launchOrganizationV2CloneFromPreview"]> {
    return transportNotConnected();
  }

  async forkOrganizationV2Clone(
    _request: Parameters<ProjectOSApi["forkOrganizationV2Clone"]>[0],
  ): Promise<import("../../contracts/organization-v2.js").MissionClone> {
    return transportNotConnected();
  }

  async proposeOrganizationV2RulePromotion(
    _request: Parameters<ProjectOSApi["proposeOrganizationV2RulePromotion"]>[0],
  ): Promise<import("../../contracts/organization-v2.js").DecisionCard> {
    return transportNotConnected();
  }

  async completeOrganizationV2CloneVerified(
    _request: Parameters<ProjectOSApi["completeOrganizationV2CloneVerified"]>[0],
  ): Promise<unknown> {
    return transportNotConnected();
  }

  async resolveOrganizationV2Charter(
    _projectId: string,
    _cloneId: import("../../contracts/organization-v2.js").CloneId,
  ): Promise<import("../../contracts/organization-v2.js").ResolvedCharter> {
    return transportNotConnected();
  }

  async steerOrganizationV2Clone(
    _request: Parameters<ProjectOSApi["steerOrganizationV2Clone"]>[0],
  ): Promise<import("../../contracts/organization-v2.js").SteeringAck> {
    return transportNotConnected();
  }

  async listOrganizationV2DecisionCards(
    _request: Parameters<ProjectOSApi["listOrganizationV2DecisionCards"]>[0],
  ): Promise<import("../../contracts/organization-v2.js").DecisionCard[]> {
    return transportNotConnected();
  }

  async resolveOrganizationV2DecisionCard(
    _request: Parameters<ProjectOSApi["resolveOrganizationV2DecisionCard"]>[0],
  ): Promise<import("../../contracts/organization-v2.js").DecisionCard> {
    return transportNotConnected();
  }

  async publishOrganizationV2Blackboard(
    _request: Parameters<ProjectOSApi["publishOrganizationV2Blackboard"]>[0],
  ): Promise<import("../../contracts/organization-v2.js").BlackboardEntry> {
    return transportNotConnected();
  }

  async deliverOrganizationV2Artifact(
    _request: Parameters<ProjectOSApi["deliverOrganizationV2Artifact"]>[0],
  ): Promise<{ ok: boolean; failedChecks: string[] }> {
    return transportNotConnected();
  }

  async runOrganizationV2VerificationGate(
    _request: Parameters<ProjectOSApi["runOrganizationV2VerificationGate"]>[0],
  ): Promise<import("../../contracts/organization-v2.js").VerificationGate> {
    return transportNotConnected();
  }

  async createOrganizationV2WarRoom(
    _request: Parameters<ProjectOSApi["createOrganizationV2WarRoom"]>[0],
  ): Promise<import("../../contracts/organization-v2.js").EphemeralWarRoom> {
    return transportNotConnected();
  }

  async archiveOrganizationV2WarRoom(
    _request: Parameters<ProjectOSApi["archiveOrganizationV2WarRoom"]>[0],
  ): Promise<import("../../contracts/organization-v2.js").EphemeralWarRoom> {
    return transportNotConnected();
  }

  async recordOrganizationV2BudgetUsage(
    _request: Parameters<ProjectOSApi["recordOrganizationV2BudgetUsage"]>[0],
  ): ReturnType<ProjectOSApi["recordOrganizationV2BudgetUsage"]> {
    return transportNotConnected();
  }

  async getOrganizationV2ExecutiveBriefing(
    _request: Parameters<ProjectOSApi["getOrganizationV2ExecutiveBriefing"]>[0],
  ): ReturnType<ProjectOSApi["getOrganizationV2ExecutiveBriefing"]> {
    return transportNotConnected();
  }

  streamOrganizationV2Events(
    _projectId: string,
    _cb: (event: import("../../contracts/organization-v2.js").OrgV2PushEvent) => void,
  ): Disposable {
    transportNotConnected();
  }

  streamAgentRun(
    _runId: string,
    _cb: (event: AgentRunEvent | StreamingDeltaEvent) => void,
    _transientCb?: (trace: AgentTransientTrace) => void,
  ): Disposable {
    transportNotConnected();
  }

  async getDiff(_runId: string): Promise<GeneratedDiff> {
    return transportNotConnected();
  }

  async applyDiff(_runId: string): Promise<ApplyResult> {
    return transportNotConnected();
  }

  async applyDespiteUnmetRequirements(_runId: string): Promise<ApplyResult> {
    return transportNotConnected();
  }

  async runVerification(_runId: string): Promise<VerificationRunResult> {
    return transportNotConnected();
  }

  async getVerificationCommandApproval(
    _projectId: string,
  ): Promise<VerificationCommandApprovalStatus> {
    return transportNotConnected();
  }

  async approveVerificationCommands(
    _projectId: string,
    _commandSetHash: string,
  ): Promise<VerificationCommandApprovalStatus> {
    return transportNotConnected();
  }

  async restoreApplyBackup(_projectId: string, _backupId: string): Promise<RestoreApplyResult> {
    return transportNotConnected();
  }

  async undoGreenfieldInitialization(_projectId: string, _runId: string): Promise<RestoreApplyResult> {
    return transportNotConnected();
  }

  async reportError(
    _projectId: string,
    _rawError: string,
  ): Promise<HarnessRecord> {
    return transportNotConnected();
  }

  async startHarnessFix(_errorId: string): Promise<AgentRun> {
    return transportNotConnected();
  }

  async startDebugSession(_request: import("../../contracts/debug-session.js").StartDebugSessionRequest): Promise<import("../../contracts/debug-session.js").DebugSession> {
    return transportNotConnected();
  }

  async submitDebugRepro(_request: import("../../contracts/debug-session.js").SubmitDebugReproRequest): Promise<import("../../contracts/debug-session.js").DebugSession> {
    return transportNotConnected();
  }

  async proposeDebugFix(_sessionId: string): Promise<import("../../contracts/debug-session.js").DebugSession> {
    return transportNotConnected();
  }

  async confirmDebugFix(_sessionId: string): Promise<AgentRun> {
    return transportNotConnected();
  }

  async cleanupDebugInstrumentation(_sessionId: string): Promise<void> {
    return transportNotConnected();
  }

  async confirmBugAlignment(
    _request: import("../../contracts/alignment-contract.js").ConfirmBugAlignmentRequest,
  ): Promise<import("../../contracts/debug-session.js").DebugSession> {
    return transportNotConnected();
  }

  async markBugFixed(
    _request: import("../../contracts/alignment-contract.js").MarkBugFixedRequest,
  ): Promise<import("../../contracts/debug-session.js").DebugSession> {
    return transportNotConnected();
  }

  async getDebugLogPort(): Promise<number> {
    return transportNotConnected();
  }


  async getSettings(_projectId: string): Promise<ProjectOSSettings> {
    return transportNotConnected();
  }

  async updateSettings(
    _projectId: string,
    _patch: SettingsPatch,
  ): Promise<ProjectOSSettings> {
    return transportNotConnected();
  }

  async testModelConnection(
    _projectId: string,
    _profileId: string,
  ): Promise<ConnectionTestResult> {
    return transportNotConnected();
  }

  async listAvailableModels(
    _projectId: string,
    _profileId: string,
  ): Promise<ModelOption[]> {
    return transportNotConnected();
  }

  async listMcpServers(
    _projectId: string,
  ): Promise<import("../../contracts/settings.js").McpServerConfig[]> {
    return transportNotConnected();
  }

  async saveMcpServer(
    _projectId: string,
    _input: {
      config: import("../../contracts/settings.js").McpServerConfig;
      authToken?: string;
    },
  ): Promise<ProjectOSSettings> {
    return transportNotConnected();
  }

  async deleteMcpServer(
    _projectId: string,
    _serverId: string,
  ): Promise<ProjectOSSettings> {
    return transportNotConnected();
  }

  async testMcpServer(
    _projectId: string,
    _serverId: string,
  ): Promise<ConnectionTestResult> {
    return transportNotConnected();
  }

  async refreshMcpTools(
    _projectId: string,
    _serverId: string,
  ): Promise<import("../../contracts/settings.js").McpToolDescriptor[]> {
    return transportNotConnected();
  }

  async listMcpCatalog(
    _projectId: string,
    _options?: { forceRefresh?: boolean },
  ): Promise<import("../../contracts/mcp-catalog.js").McpCatalogView> {
    return transportNotConnected();
  }

  async refreshMcpCatalog(
    _projectId: string,
  ): Promise<import("../../contracts/mcp-catalog.js").McpCatalogView> {
    return transportNotConnected();
  }

  async installMcpFromCatalog(
    _projectId: string,
    _input: import("../../contracts/mcp-catalog.js").InstallMcpFromCatalogInput,
  ): Promise<ProjectOSSettings> {
    return transportNotConnected();
  }

  async disableMcpCatalogListing(
    _projectId: string,
    _listingId: string,
  ): Promise<ProjectOSSettings> {
    return transportNotConnected();
  }

  async reportMcpCatalogListing(
    _projectId: string,
    _input: { listingId: string; note?: string },
  ): Promise<ProjectOSSettings> {
    return transportNotConnected();
  }

  async listSkillCatalog(
    _projectId: string,
    _options?: { forceRefresh?: boolean },
  ): Promise<import("../../contracts/skill-marketplace.js").SkillCatalogView> {
    return transportNotConnected();
  }

  async refreshSkillCatalog(
    _projectId: string,
  ): Promise<import("../../contracts/skill-marketplace.js").SkillCatalogView> {
    return transportNotConnected();
  }

  async installSkillFromCatalog(
    _projectId: string,
    _input: import("../../contracts/skill-marketplace.js").InstallSkillFromCatalogInput,
  ): Promise<import("../../contracts/skills.js").SkillDescriptor> {
    return transportNotConnected();
  }

  async uninstallSkillFromCatalog(
    _projectId: string,
    _input: import("../../contracts/skill-marketplace.js").UninstallSkillFromCatalogInput,
  ): Promise<void> {
    return transportNotConnected();
  }

  async disableSkillCatalogListing(
    _projectId: string,
    _listingId: string,
  ): Promise<ProjectOSSettings> {
    return transportNotConnected();
  }

  async reportSkillCatalogListing(
    _projectId: string,
    _input: { listingId: string; note?: string },
  ): Promise<ProjectOSSettings> {
    return transportNotConnected();
  }

  async listRulesCatalog(
    _projectId: string,
    _options?: { forceRefresh?: boolean },
  ): Promise<import("../../contracts/rules-marketplace.js").RulesCatalogView> {
    return transportNotConnected();
  }

  async refreshRulesCatalog(
    _projectId: string,
  ): Promise<import("../../contracts/rules-marketplace.js").RulesCatalogView> {
    return transportNotConnected();
  }

  async installRulesFromCatalog(
    _projectId: string,
    _input: import("../../contracts/rules-marketplace.js").InstallRulesFromCatalogInput,
  ): Promise<{ packId: string; relativeRoot: string }> {
    return transportNotConnected();
  }

  async uninstallRulesFromCatalog(
    _projectId: string,
    _input: import("../../contracts/rules-marketplace.js").UninstallRulesFromCatalogInput,
  ): Promise<void> {
    return transportNotConnected();
  }

  async disableRulesCatalogListing(
    _projectId: string,
    _listingId: string,
  ): Promise<ProjectOSSettings> {
    return transportNotConnected();
  }

  async reportRulesCatalogListing(
    _projectId: string,
    _input: { listingId: string; note?: string },
  ): Promise<ProjectOSSettings> {
    return transportNotConnected();
  }

  async listInstalledRulesPackIds(_projectId: string): Promise<string[]> {
    return transportNotConnected();
  }

  async listAgentCatalog(
    _projectId: string,
    _options?: { forceRefresh?: boolean },
  ): Promise<import("../../contracts/agent-marketplace.js").AgentCatalogView> {
    return transportNotConnected();
  }

  async refreshAgentCatalog(
    _projectId: string,
  ): Promise<import("../../contracts/agent-marketplace.js").AgentCatalogView> {
    return transportNotConnected();
  }

  async installAgentFromCatalog(
    _projectId: string,
    _input: import("../../contracts/agent-marketplace.js").InstallAgentFromCatalogInput,
  ): Promise<import("../../contracts/agent-marketplace.js").InstallAgentFromCatalogResult> {
    return transportNotConnected();
  }

  async uninstallAgentFromCatalog(
    _projectId: string,
    _input: import("../../contracts/agent-marketplace.js").UninstallAgentFromCatalogInput,
  ): Promise<void> {
    return transportNotConnected();
  }

  async disableAgentCatalogListing(
    _projectId: string,
    _listingId: string,
  ): Promise<ProjectOSSettings> {
    return transportNotConnected();
  }

  async reportAgentCatalogListing(
    _projectId: string,
    _input: { listingId: string; note?: string },
  ): Promise<ProjectOSSettings> {
    return transportNotConnected();
  }

  async listInstalledMarketplaceAgentListingIds(
    _projectId: string,
  ): Promise<string[]> {
    return transportNotConnected();
  }

  async exportCapabilityPack(
    _projectId: string,
    _input: import("../../contracts/agent-marketplace.js").ExportCapabilityPackInput,
  ): Promise<import("../../contracts/agent-marketplace.js").ExportCapabilityPackResult> {
    return transportNotConnected();
  }

  async installAgentFromExportPack(
    _projectId: string,
    _input: import("../../contracts/agent-marketplace.js").InstallAgentFromExportPackInput,
  ): Promise<import("../../contracts/agent-pool-trace.js").AgentDefinition> {
    return transportNotConnected();
  }

  async installRulesFromExportPack(
    _projectId: string,
    _input: import("../../contracts/agent-marketplace.js").InstallRulesFromExportPackInput,
  ): Promise<{ packId: string; relativeRoot: string }> {
    return transportNotConnected();
  }

  async listWorkflowCatalog(
    _projectId: string,
    _options?: { forceRefresh?: boolean },
  ): Promise<import("../../contracts/workflow-marketplace.js").WorkflowCatalogView> {
    return transportNotConnected();
  }

  async refreshWorkflowCatalog(
    _projectId: string,
  ): Promise<import("../../contracts/workflow-marketplace.js").WorkflowCatalogView> {
    return transportNotConnected();
  }

  async installWorkflowFromCatalog(
    _projectId: string,
    _input: import("../../contracts/workflow-marketplace.js").InstallWorkflowFromCatalogInput,
  ): Promise<import("../../contracts/loop-presets.js").LoopGraphPreset> {
    return transportNotConnected();
  }

  async uninstallWorkflowFromCatalog(
    _projectId: string,
    _input: import("../../contracts/workflow-marketplace.js").UninstallWorkflowFromCatalogInput,
  ): Promise<void> {
    return transportNotConnected();
  }

  async disableWorkflowCatalogListing(
    _projectId: string,
    _listingId: string,
  ): Promise<ProjectOSSettings> {
    return transportNotConnected();
  }

  async reportWorkflowCatalogListing(
    _projectId: string,
    _input: { listingId: string; note?: string },
  ): Promise<ProjectOSSettings> {
    return transportNotConnected();
  }

  async listInstalledWorkflowListingIds(_projectId: string): Promise<string[]> {
    return transportNotConnected();
  }

  async listLoopGraphPresets(_projectId: string): Promise<{
    builtins: import("../../contracts/loop-presets.js").LoopGraphPreset[];
    user: import("../../contracts/loop-presets.js").LoopGraphPreset[];
  }> {
    return transportNotConnected();
  }

  async resolveLoopGraphPreset(
    _projectId: string,
    _presetId: string,
  ): Promise<import("../../contracts/loop-presets.js").LoopGraphPreset | null> {
    return transportNotConnected();
  }

  async installWorkflowFromExportPack(
    _projectId: string,
    _input: import("../../contracts/workflow-marketplace.js").InstallWorkflowFromExportPackInput,
  ): Promise<import("../../contracts/loop-presets.js").LoopGraphPreset> {
    return transportNotConnected();
  }

  async listStencilCatalog(
    _projectId: string,
    _options?: { forceRefresh?: boolean },
  ): Promise<import("../../contracts/stencil-marketplace.js").StencilCatalogView> {
    return transportNotConnected();
  }

  async refreshStencilCatalog(
    _projectId: string,
  ): Promise<import("../../contracts/stencil-marketplace.js").StencilCatalogView> {
    return transportNotConnected();
  }

  async installStencilFromCatalog(
    _projectId: string,
    _input: import("../../contracts/stencil-marketplace.js").InstallStencilFromCatalogInput,
  ): Promise<import("../../contracts/ui-stencil.js").StencilDefinition[]> {
    return transportNotConnected();
  }

  async uninstallStencilFromCatalog(
    _projectId: string,
    _input: import("../../contracts/stencil-marketplace.js").UninstallStencilFromCatalogInput,
  ): Promise<void> {
    return transportNotConnected();
  }

  async disableStencilCatalogListing(
    _projectId: string,
    _listingId: string,
  ): Promise<ProjectOSSettings> {
    return transportNotConnected();
  }

  async reportStencilCatalogListing(
    _projectId: string,
    _input: { listingId: string; note?: string },
  ): Promise<ProjectOSSettings> {
    return transportNotConnected();
  }

  async listInstalledStencilListingIds(_projectId: string): Promise<string[]> {
    return transportNotConnected();
  }

  async listMergedStencilDefinitions(
    _projectId: string,
  ): Promise<import("../../contracts/ui-stencil.js").StencilDefinition[]> {
    return transportNotConnected();
  }

  async installStencilFromExportPack(
    _projectId: string,
    _input: import("../../contracts/stencil-marketplace.js").InstallStencilFromExportPackInput,
  ): Promise<import("../../contracts/ui-stencil.js").StencilDefinition[]> {
    return transportNotConnected();
  }

  async installFromGitUrl(
    _projectId: string,
    _input: import("../../contracts/marketplace-git-install.js").InstallFromGitUrlInput,
  ): Promise<import("../../contracts/marketplace-git-install.js").InstallFromGitUrlResult> {
    return transportNotConnected();
  }

  async setSecret(_ref: string, _value: string): Promise<void> {
    return transportNotConnected();
  }

  async deleteSecret(_ref: string): Promise<void> {
    return transportNotConnected();
  }

  async listLoopConnectorCredentials(): Promise<
    Array<{
      credentialRefId: string;
      vendorId: string;
      displayName: string;
      configured: boolean;
      updatedAt?: string;
    }>
  > {
    return transportNotConnected();
  }

  async setLoopConnectorCredential(
    _credentialRefId: string,
    _secret: string,
  ): Promise<{
    credentialRefId: string;
    configured: true;
    updatedAt: string;
  }> {
    return transportNotConnected();
  }

  async deleteLoopConnectorCredential(
    _credentialRefId: string,
  ): Promise<{ credentialRefId: string; configured: false }> {
    return transportNotConnected();
  }

  async consumeFallbackNotice(_projectId: string): Promise<string | undefined> {
    return undefined;
  }

  async getMapContent(_projectId: string): Promise<import("../../contracts/map-content.js").MapContentDocument> {
    return transportNotConnected();
  }

  async createMapArtifact(
    _projectId: string,
    _input: import("../../contracts/map-content.js").CreateMapArtifactInput,
  ): Promise<import("../../contracts/map-content.js").MapArtifact> {
    return transportNotConnected();
  }

  async createMapImageArtifact(
    _projectId: string,
    _input: import("../../contracts/map-content.js").CreateMapImageArtifactInput,
  ): Promise<import("../../contracts/map-content.js").MapArtifact> {
    return transportNotConnected();
  }

  async getMapAssetDataUrl(_projectId: string, _assetPath: string): Promise<string> {
    return transportNotConnected();
  }

  async updateMapArtifact(
    _projectId: string,
    _artifactId: string,
    _patch: import("../../contracts/map-content.js").UpdateMapArtifactPatch,
  ): Promise<import("../../contracts/map-content.js").MapArtifact> {
    return transportNotConnected();
  }

  async deleteMapArtifact(_projectId: string, _artifactId: string): Promise<void> {
    return transportNotConnected();
  }

  async listSpatialPins(_projectId: string): Promise<import("../../contracts/spatial-pin.js").SpatialPinHead[]> {
    return transportNotConnected();
  }

  async getSpatialPin(
    _projectId: string,
    _pinId: string,
  ): Promise<import("../../contracts/spatial-pin.js").SpatialPin | null> {
    return transportNotConnected();
  }

  async upsertSpatialPin(
    _projectId: string,
    _pin: import("../../contracts/spatial-pin.js").SpatialPin,
  ): Promise<import("../../contracts/spatial-pin.js").SpatialPin> {
    return transportNotConnected();
  }

  async deleteSpatialPin(_projectId: string, _pinId: string): Promise<boolean> {
    return transportNotConnected();
  }

  async resolveSpatialPins(
    _projectId: string,
    _locationHint: import("../../contracts/spatial-pin.js").LocationHint,
  ): Promise<import("../../contracts/spatial-pin.js").ResolvedSpatialPin[]> {
    return transportNotConnected();
  }

  async submitSpatialPin(
    _projectId: string,
    _pinId: string,
  ): Promise<import("../../contracts/spatial-pin.js").SubmitSpatialPinResult> {
    return transportNotConnected();
  }

  async saveSpatialPinSnapshot(
    _projectId: string,
    _pinId: string,
    _pngBase64: string,
  ): Promise<{ snapshotAssetPath: string }> {
    return transportNotConnected();
  }

  async getRepoDesignSystem(
    _projectId: string,
  ): Promise<import("../../contracts/repo-design-system.js").RepoDesignSystemSnapshot> {
    return transportNotConnected();
  }

  async listSpatialCaptureSessions(
    _projectId: string,
  ): Promise<
    import("../../contracts/spatial-capture-session.js").SpatialCaptureSessionHead[]
  > {
    return transportNotConnected();
  }

  async getSpatialCaptureSession(
    _projectId: string,
    _sessionId: string,
  ): Promise<
    import("../../contracts/spatial-capture-session.js").SpatialCaptureSession | null
  > {
    return transportNotConnected();
  }

  async upsertSpatialCaptureSession(
    _projectId: string,
    _session: import("../../contracts/spatial-capture-session.js").SpatialCaptureSession,
  ): Promise<
    import("../../contracts/spatial-capture-session.js").SpatialCaptureSession
  > {
    return transportNotConnected();
  }

  async deleteSpatialCaptureSession(
    _projectId: string,
    _sessionId: string,
  ): Promise<boolean> {
    return transportNotConnected();
  }

  async listSpatialCaptureFolders(
    _projectId: string,
  ): Promise<
    import("../../contracts/spatial-capture-session.js").SpatialCaptureFolder[]
  > {
    return transportNotConnected();
  }

  async placeSpatialCaptureSession(
    _projectId: string,
    _sessionId: string,
    _placement: import("../../contracts/spatial-capture-session.js").SpatialCapturePlacement,
  ): Promise<
    import("../../contracts/spatial-capture-session.js").SpatialCaptureSession
  > {
    return transportNotConnected();
  }

  async createSpatialCaptureFolder(
    _projectId: string,
    _name: string,
  ): Promise<
    import("../../contracts/spatial-capture-session.js").SpatialCaptureFolder
  > {
    return transportNotConnected();
  }

  async renameSpatialCaptureFolder(
    _projectId: string,
    _folderId: string,
    _name: string,
  ): Promise<
    import("../../contracts/spatial-capture-session.js").SpatialCaptureFolder
  > {
    return transportNotConnected();
  }

  async deleteSpatialCaptureFolder(
    _projectId: string,
    _folderId: string,
    _options?: import("../../contracts/spatial-capture-session.js").DeleteSpatialCaptureFolderOptions,
  ): Promise<boolean> {
    return transportNotConnected();
  }

  async mergeSpatialCaptureFolders(
    _projectId: string,
    _sourceFolderId: string,
    _targetFolderId: string,
    _options?: import("../../contracts/spatial-capture-session.js").MergeSpatialCaptureFoldersOptions,
  ): Promise<
    import("../../contracts/spatial-capture-session.js").SpatialCaptureFolder
  > {
    return transportNotConnected();
  }

  async suggestCaptureVersionTitle(
    _projectId: string,
    _target: { folderId: string } | { folderName: string },
  ): Promise<string> {
    return transportNotConnected();
  }

  async saveSpatialCaptureBackdrop(
    _projectId: string,
    _sessionId: string,
    _pngBase64: string,
  ): Promise<{ backdropAssetPath: string }> {
    return transportNotConnected();
  }

  async readProjectAssetBase64(
    _projectId: string,
    _relativePath: string,
  ): Promise<{ base64: string; mimeType: string } | null> {
    return transportNotConnected();
  }

  async listLoopGraphs(
    _projectId: string,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphHead[]> {
    return transportNotConnected();
  }

  async getLoopGraphIndex(
    _projectId: string,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphIndex> {
    return transportNotConnected();
  }

  async getLoopGraph(
    _projectId: string,
    _loopId: string,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument | null> {
    return transportNotConnected();
  }

  async upsertLoopGraph(
    _projectId: string,
    _document: import("../../contracts/loop-graph.js").LoopGraphDocument,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return transportNotConnected();
  }

  async createLoopGraph(
    _projectId: string,
    _title?: string,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return transportNotConnected();
  }

  async deleteLoopGraph(_projectId: string, _loopId: string): Promise<boolean> {
    return transportNotConnected();
  }

  async setLastActiveLoopGraph(_projectId: string, _loopId: string): Promise<void> {
    return transportNotConnected();
  }

  async linkLoopGraphToSession(
    _projectId: string,
    _loopId: string,
    _sessionId: string,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument | null> {
    return transportNotConnected();
  }

  async unlinkLoopGraphFromSession(
    _projectId: string,
    _loopId: string,
    _sessionId: string,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument | null> {
    return transportNotConnected();
  }

  async compileLoopGraph(
    _projectId: string,
    _loopId: string,
  ): Promise<import("../../contracts/loop-graph.js").LoopCompileResult> {
    return transportNotConnected();
  }

  async approveLoopSpec(
    _projectId: string,
    _loopId: string,
    _spec: import("../../contracts/loop-graph.js").LoopSpec,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return transportNotConnected();
  }

  async preflightLoopRun(
    _projectId: string,
    _loopId: string,
    _options?: {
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
    return transportNotConnected();
  }

  async ingestLoopTaskMaterial(
    _projectId: string,
    _input: {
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
    return transportNotConnected();
  }

  async ingestLoopUrlMaterial(
    _projectId: string,
    _input: {
      url: string;
      materialId?: string;
      title?: string;
    },
  ): Promise<{
    ok: boolean;
    error?: string;
    material?: import("../../contracts/loop-task-materials.js").LoopTaskMaterial;
  }> {
    return transportNotConnected();
  }

  async startLoopInstance(
    _projectId: string,
    _loopId: string,
    _specVersion?: string,
    _featureNodeId?: string,
    _options?: {
      branch?: string;
      materials?: import("../../contracts/loop-task-materials.js").LoopTaskMaterial[];
      skipPreflight?: boolean;
    },
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return transportNotConnected();
  }

  async startLoopInstanceWithParams(
    _projectId: string,
    _loopId: string,
    _params: Record<string, unknown>,
    _options?: { specVersion?: string; idempotencyKey?: string },
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return transportNotConnected();
  }

  async startLoopInstanceFromEvent(
    _projectId: string,
    _loopId: string,
    _event: { eventId: string; eventType: string; payload?: Record<string, unknown> },
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return transportNotConnected();
  }

  async enqueueOfflineLoopEvent(
    _projectId: string,
    _loopId: string,
    _event: { eventId: string; eventType: string; payload?: Record<string, unknown> },
  ): Promise<{
    outcome: "queued" | "dropped_duplicate";
    dedupeKey: string;
    queuedCount: number;
  }> {
    return transportNotConnected();
  }

  async listOfflineLoopEventQueue(_projectId: string): Promise<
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
    return transportNotConnected();
  }

  async drainOfflineLoopEventQueue(
    _projectId: string,
    _options?: { max?: number },
  ): Promise<{ drained: number; failed: number; queuedRemaining: number }> {
    return transportNotConnected();
  }

  async listPendingLoopConnectorOps(
    _projectId: string,
    _loopId: string,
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
    return transportNotConnected();
  }

  async settleLoopConnectorOp(
    _projectId: string,
    _loopId: string,
    _instanceId: string,
  ): Promise<{
    ok: boolean;
    vendorId: string;
    capabilityId: string;
    code?: string;
    message: string;
    pendingRemaining: number;
  }> {
    return transportNotConnected();
  }

  async recoverAndSettleLoopOfflineQueue(
    _projectId: string,
    _options?: {
      maxEvents?: number;
      maxConnectorSettles?: number;
      maxEventDrainPasses?: number;
      trigger?: "startup" | "reopen" | "manual";
      forceConnectorSettle?: boolean;
    },
  ): Promise<import("../../contracts/api.js").LoopOfflineAutoSettleSummary> {
    return transportNotConnected();
  }

  async getLastLoopOfflineAutoSettleSummary(
    _projectId: string,
  ): Promise<import("../../contracts/api.js").LoopOfflineAutoSettleSummary | null> {
    return transportNotConnected();
  }

  async restoreLoopInstanceFromCheckpoint(
    _projectId: string,
    _loopId: string,
    _instanceId: string,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return transportNotConnected();
  }

  async listLoopRunHistory(
    _projectId: string,
    _loopId: string,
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
    return transportNotConnected();
  }

  async deriveDraftFromLoopInstance(
    _projectId: string,
    _loopId: string,
    _instanceId: string,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return transportNotConnected();
  }

  async pauseLoopInstance(
    _projectId: string,
    _loopId: string,
    _instanceId: string,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return transportNotConnected();
  }

  async cancelLoopInstance(
    _projectId: string,
    _loopId: string,
    _instanceId: string,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return transportNotConnected();
  }

  async resumeLoopInstance(
    _projectId: string,
    _loopId: string,
    _instanceId: string,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return transportNotConnected();
  }

  async resolveLoopHitl(
    _projectId: string,
    _loopId: string,
    _instanceId: string,
    _answers: import("../../contracts/loop-graph.js").LoopHitlAnswer[],
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return transportNotConnected();
  }

  async patchLoopDutyProgress(
    _projectId: string,
    _loopId: string,
    _instanceId: string,
    _input: {
      nodeId: string;
      itemId: string;
      status: import("../../contracts/loop-graph.js").LoopDutyItemStatus;
    },
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return transportNotConnected();
  }

  async mutateLoopDutyChecklist(
    _projectId: string,
    _loopId: string,
    _instanceId: string,
    _input: {
      nodeId: string;
      mutate: import("../../contracts/loop-graph.js").LoopDutyChecklistMutateOp;
    },
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return transportNotConnected();
  }

  async getLoopInstanceEvents(
    _projectId: string,
    _loopId: string,
    _instanceId: string,
  ): Promise<import("../../contracts/loop-graph.js").LoopInstanceEvent[]> {
    return transportNotConnected();
  }

  async advanceLoopInstance(
    _projectId: string,
    _loopId: string,
    _instanceId: string,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return transportNotConnected();
  }

  async sendLoopAuthoringTurn(
    _projectId: string,
    _loopId: string,
    _request: import("../../contracts/loop-graph.js").LoopAuthoringTurnRequest,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return transportNotConnected();
  }

  async setLoopExecutionLoopbackMode(
    _mode: "off" | "local_tools",
  ): Promise<{ mode: "off" | "local_tools"; live: false; label: string }> {
    throw new Error(
      "setLoopExecutionLoopbackMode requires Electron LocalApi host (loopback·local_tools).",
    );
  }

  async setLoopAuthoringLoopbackMode(
    _mode: "off" | "demo_edit",
  ): Promise<{ mode: "off" | "demo_edit"; live: false }> {
    return transportNotConnected();
  }

  async answerLoopGoalClarification(
    _projectId: string,
    _loopId: string,
    _answers: import("../../contracts/loop-graph.js").LoopGoalClarificationAnswer[],
    _options?: import("../../contracts/loop-graph.js").LoopGoalClarificationOptions,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return transportNotConnected();
  }

  async cancelLoopGoalClarification(
    _projectId: string,
    _loopId: string,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return transportNotConnected();
  }

  async confirmLoopGoalContext(
    _projectId: string,
    _loopId: string,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return transportNotConnected();
  }

  async acceptLoopGraphEditOffer(
    _projectId: string,
    _loopId: string,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return transportNotConnected();
  }

  async dismissLoopGraphEditOffer(
    _projectId: string,
    _loopId: string,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return transportNotConnected();
  }

  async undoLoopDraft(
    _projectId: string,
    _loopId: string,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return transportNotConnected();
  }

  async redoLoopDraft(
    _projectId: string,
    _loopId: string,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return transportNotConnected();
  }

  async setLoopComposerMode(
    _projectId: string,
    _loopId: string,
    _mode: import("../../contracts/loop-graph.js").LoopComposerMode,
  ): Promise<import("../../contracts/loop-graph.js").LoopGraphDocument> {
    return transportNotConnected();
  }

  async ensureDiagramDesignSkill(
    _projectId: string,
  ): Promise<import("../../contracts/diagram-graph.js").EnsureDiagramDesignSkillResult> {
    return transportNotConnected();
  }

  async getDiagramSkillPackStatus(
    _projectId: string,
  ): Promise<import("../../contracts/diagram-graph.js").DiagramSkillPackStatus> {
    return transportNotConnected();
  }

  async getDiagramIndex(
    _projectId: string,
  ): Promise<import("../../contracts/diagram-graph.js").DiagramIndex> {
    return transportNotConnected();
  }

  async listDiagrams(
    _projectId: string,
  ): Promise<import("../../contracts/diagram-graph.js").DiagramArtifactMeta[]> {
    return transportNotConnected();
  }

  async getDiagram(
    _projectId: string,
    _diagramId: string,
  ): Promise<import("../../contracts/diagram-graph.js").DiagramArtifact | null> {
    return transportNotConnected();
  }

  async deleteDiagram(_projectId: string, _diagramId: string): Promise<boolean> {
    return transportNotConnected();
  }

  async updateDiagramNotes(
    _projectId: string,
    _diagramId: string,
    _input: import("../../contracts/diagram-graph.js").UpdateDiagramNotesInput,
  ): Promise<import("../../contracts/diagram-graph.js").DiagramNotesDocument> {
    return transportNotConnected();
  }

  async chooseDiagramStyle(
    _projectId: string,
    _input: import("../../contracts/diagram-graph.js").ChooseDiagramStyleInput,
  ): Promise<import("../../contracts/diagram-graph.js").DiagramIndex> {
    return transportNotConnected();
  }

  async generateDiagram(
    _projectId: string,
    _input: import("../../contracts/diagram-graph.js").GenerateDiagramInput,
  ): Promise<import("../../contracts/diagram-graph.js").DiagramArtifact> {
    return transportNotConnected();
  }

  async listWireframePacks(
    _projectId: string,
  ): Promise<import("../../contracts/ui-wireframe-pack.js").WireframePackMeta[]> {
    return transportNotConnected();
  }

  async getWireframePackIndex(
    _projectId: string,
  ): Promise<import("../../contracts/ui-wireframe-pack.js").WireframePackIndex> {
    return transportNotConnected();
  }

  async getWireframePack(
    _projectId: string,
    _packId: string,
  ): Promise<import("../../contracts/ui-wireframe-pack.js").WireframePack | null> {
    return transportNotConnected();
  }

  async generateWireframePack(
    _projectId: string,
    _input: import("../../contracts/ui-wireframe-pack.js").GenerateWireframePackInput,
  ): Promise<import("../../contracts/ui-wireframe-pack.js").WireframePack> {
    return transportNotConnected();
  }

  async updateWireframePackDraft(
    _projectId: string,
    _packId: string,
    _input: import("../../contracts/ui-wireframe-pack.js").UpdateWireframePackDraftInput,
  ): Promise<import("../../contracts/ui-wireframe-pack.js").WireframePack> {
    return transportNotConnected();
  }

  async deleteWireframeScreen(
    _projectId: string,
    _packId: string,
    _screenId: string,
  ): Promise<import("../../contracts/ui-wireframe-pack.js").WireframePack> {
    return transportNotConnected();
  }

  async freezeWireframePack(
    _projectId: string,
    _packId: string,
    _input?: import("../../contracts/ui-wireframe-pack.js").FreezeWireframePackInput,
  ): Promise<import("../../contracts/ui-wireframe-pack.js").WireframePack> {
    return transportNotConnected();
  }

  async buildImplementAgainstPackBrief(
    _projectId: string,
    _packId: string,
  ): Promise<import("../../contracts/ui-wireframe-pack.js").ImplementAgainstPackBrief> {
    return transportNotConnected();
  }

  async listWireframeGaps(
    _projectId: string,
    _packId: string,
  ): Promise<import("../../contracts/ui-wireframe-pack.js").WireframeGap[]> {
    return transportNotConnected();
  }

  async upsertWireframeGap(
    _projectId: string,
    _packId: string,
    _input: import("../../contracts/ui-wireframe-pack.js").UpsertWireframeGapInput,
  ): Promise<import("../../contracts/ui-wireframe-pack.js").WireframeGap> {
    return transportNotConnected();
  }

  async scanWireframeStructGaps(
    _projectId: string,
    _packId: string,
    _input?: import("../../contracts/ui-wireframe-pack.js").ScanWireframeStructGapsInput,
  ): Promise<import("../../contracts/ui-wireframe-pack.js").WireframeGap[]> {
    return transportNotConnected();
  }

  async bindWireframePackFeature(
    _projectId: string,
    _packId: string,
    _featureId: string,
  ): Promise<import("../../contracts/ui-wireframe-pack.js").WireframePack> {
    return transportNotConnected();
  }

  async markWireframePackRealized(
    _projectId: string,
    _packId: string,
  ): Promise<import("../../contracts/ui-wireframe-pack.js").WireframePack> {
    return transportNotConnected();
  }

  async deleteWireframePack(
    _projectId: string,
    _packId: string,
  ): Promise<boolean> {
    return transportNotConnected();
  }

  async getLabState(
    _projectId: string,
  ): Promise<import("../../contracts/product-lab.js").LabStateDocument> {
    return transportNotConnected();
  }

  async upsertLabState(
    _projectId: string,
    _document: import("../../contracts/product-lab.js").LabStateDocument,
  ): Promise<import("../../contracts/product-lab.js").LabStateDocument> {
    return transportNotConnected();
  }

  async getLabLaunchProfile(
    _projectId: string,
  ): Promise<import("../../contracts/product-lab.js").LabLaunchProfile> {
    return transportNotConnected();
  }

  async listTheses(
    _projectId: string,
  ): Promise<import("../../contracts/first-principles.js").ThesisIndex> {
    return transportNotConnected();
  }

  async getThesisSession(
    _projectId: string,
    _sessionId: string,
  ): Promise<import("../../contracts/first-principles.js").FirstPrinciplesSession | null> {
    return transportNotConnected();
  }

  async upsertThesisSession(
    _projectId: string,
    _session: import("../../contracts/first-principles.js").FirstPrinciplesSession,
  ): Promise<import("../../contracts/first-principles.js").FirstPrinciplesSession> {
    return transportNotConnected();
  }

  async startFirstPrinciplesSession(
    _request: import("../../contracts/first-principles.js").StartFirstPrinciplesRequest,
  ): Promise<import("../../contracts/first-principles.js").FirstPrinciplesSession> {
    return transportNotConnected();
  }

  async answerFirstPrinciplesTurn(
    _request: import("../../contracts/first-principles.js").AnswerFirstPrinciplesRequest,
  ): Promise<import("../../contracts/first-principles.js").FirstPrinciplesSession> {
    return transportNotConnected();
  }

  async resolveFirstPrinciplesConflict(
    _request: import("../../contracts/first-principles.js").ResolveFirstPrinciplesConflictRequest,
  ): Promise<import("../../contracts/first-principles.js").FirstPrinciplesSession> {
    return transportNotConnected();
  }

  async writeFirstPrinciplesPlannedFeature(
    _request: import("../../contracts/first-principles.js").WriteFirstPrinciplesFeatureRequest,
  ): Promise<import("../../contracts/first-principles.js").FirstPrinciplesFeatureWriteResult> {
    return transportNotConnected();
  }

  async getReminderTimeline(
    _projectId: string,
  ): Promise<import("../../contracts/reminder-graph.js").ReminderTimelineDocument> {
    return transportNotConnected();
  }

  async syncReminderTimeline(
    _projectId: string,
  ): Promise<import("../../contracts/reminder-graph.js").ReminderTimelineDocument> {
    return transportNotConnected();
  }

  async reorderReminderItem(
    _projectId: string,
    _input: import("../../contracts/reminder-graph.js").ReminderReorderInput,
  ): Promise<import("../../contracts/reminder-graph.js").ReminderTimelineDocument> {
    return transportNotConnected();
  }

  async acceptReminderEditOffer(
    _projectId: string,
  ): Promise<import("../../contracts/reminder-graph.js").ReminderTimelineDocument> {
    return transportNotConnected();
  }

  async dismissReminderEditOffer(
    _projectId: string,
  ): Promise<import("../../contracts/reminder-graph.js").ReminderTimelineDocument> {
    return transportNotConnected();
  }

  async setReminderMilestoneStatus(
    _projectId: string,
    _input: import("../../contracts/reminder-graph.js").ReminderMilestoneCompleteInput,
  ): Promise<import("../../contracts/reminder-graph.js").ReminderTimelineDocument> {
    return transportNotConnected();
  }

  async sendReminderAuthoringTurn(
    _projectId: string,
    _request: import("../../contracts/reminder-graph.js").ReminderAuthoringTurnRequest,
  ): Promise<import("../../contracts/reminder-graph.js").ReminderAuthoringTurnResult> {
    return transportNotConnected();
  }

  async setReminderComposerMode(
    _projectId: string,
    _mode: import("../../contracts/reminder-graph.js").ReminderComposerMode,
  ): Promise<import("../../contracts/reminder-graph.js").ReminderTimelineDocument> {
    return transportNotConnected();
  }

  async applyReminderDayMutation(
    _projectId: string,
    _mutation: import("../../contracts/reminder-graph.js").ReminderDayMutation,
  ): Promise<import("../../contracts/reminder-graph.js").ReminderTimelineDocument> {
    return transportNotConnected();
  }

  async getReminderSourceExcerpt(
    _projectId: string,
    _request: import("../../contracts/reminder-graph.js").ReminderSourceExcerptRequest,
  ): Promise<import("../../contracts/reminder-graph.js").ReminderSourceExcerptResult> {
    return transportNotConnected();
  }

  async getTeamBoard(
    _projectId: string,
  ): Promise<import("../../contracts/team-board.js").TeamBoardDocument> {
    return transportNotConnected();
  }

  async saveTeamBoard(
    _projectId: string,
    _document: import("../../contracts/team-board.js").TeamBoardDocument,
  ): Promise<import("../../contracts/team-board.js").TeamBoardDocument> {
    return transportNotConnected();
  }

  async runChatBoardDigest(
    _projectId: string,
    _request: import("../../contracts/team-board.js").RunChatBoardDigestRequest,
  ): Promise<import("../../contracts/team-board.js").RunChatBoardDigestResult> {
    return transportNotConnected();
  }

  async getTeamSnapshot(
    _projectId: string,
  ): Promise<import("../../contracts/team-cooperation.js").TeamSnapshot> {
    return transportNotConnected();
  }

  async setActiveTeamPerson(
    _projectId: string,
    _personId: string,
  ): Promise<import("../../contracts/team-cooperation.js").TeamSnapshot> {
    return transportNotConnected();
  }

  async upsertRosterPerson(
    _projectId: string,
    _input: import("../../contracts/team-cooperation.js").UpsertTeamPersonInput,
  ): Promise<import("../../contracts/team-cooperation.js").TeamSnapshot> {
    return transportNotConnected();
  }

  async removeRosterPerson(
    _projectId: string,
    _personId: string,
  ): Promise<import("../../contracts/team-cooperation.js").TeamSnapshot> {
    return transportNotConnected();
  }

  async claimNode(
    _projectId: string,
    _nodeId: string,
    _personId?: string,
  ): Promise<import("../../contracts/team-cooperation.js").TeamSnapshot> {
    return transportNotConnected();
  }

  async markNodePlanned(
    _projectId: string,
    _nodeId: string,
  ): Promise<import("../../contracts/team-cooperation.js").TeamSnapshot> {
    return transportNotConnected();
  }

  async completeFeature(
    _projectId: string,
    _nodeId: string,
  ): Promise<import("../../contracts/team-cooperation.js").TeamSnapshot> {
    return transportNotConnected();
  }

  async submitAcceptance(
    _projectId: string,
    _nodeId: string,
  ): Promise<import("../../contracts/team-cooperation.js").TeamSnapshot> {
    return transportNotConnected();
  }

  async resolveAcceptance(
    _projectId: string,
    _input: {
      acceptanceId?: string;
      nodeId?: string;
      action: "accept" | "reject";
      reviewerNote?: string;
      acceptWithGap?: boolean;
    },
  ): Promise<import("../../contracts/team-cooperation.js").TeamSnapshot> {
    return transportNotConnected();
  }

  async endWork(
    _projectId: string,
    _input?: import("../../contracts/team-cooperation.js").EndWorkInput,
  ): Promise<import("../../contracts/team-cooperation.js").TeamSnapshot> {
    return transportNotConnected();
  }

  async continueHandoff(
    _projectId: string,
    _handoffId: string,
    _confirmOverwrite?: boolean,
  ): Promise<import("../../contracts/team-cooperation.js").ContinueHandoffResult> {
    return transportNotConnected();
  }

  async saveDecision(
    _projectId: string,
    _input: import("../../contracts/team-cooperation.js").CreateDecisionInput,
  ): Promise<import("../../contracts/team-cooperation.js").TeamSnapshot> {
    return transportNotConnected();
  }

  async updateDecision(
    _projectId: string,
    _input: import("../../contracts/team-cooperation.js").UpdateDecisionInput,
  ): Promise<import("../../contracts/team-cooperation.js").TeamSnapshot> {
    return transportNotConnected();
  }

  async deleteDecision(
    _projectId: string,
    _decisionId: string,
  ): Promise<import("../../contracts/team-cooperation.js").TeamSnapshot> {
    return transportNotConnected();
  }

  async createQuickIdea(
    _projectId: string,
    _input: import("../../contracts/team-cooperation.js").CreateIdeaInput,
  ): Promise<import("../../contracts/team-cooperation.js").TeamSnapshot> {
    return transportNotConnected();
  }

  async importMeetingNotes(
    _projectId: string,
    _title: string,
    _text: string,
  ): Promise<import("../../contracts/team-cooperation.js").ImportMeetingNotesResult> {
    return transportNotConnected();
  }

  async applyMeetingDraft(
    _projectId: string,
    _meetingId: string,
    _acceptDecisionIds: string[],
    _acceptNodeTempRefs: string[],
  ): Promise<import("../../contracts/team-cooperation.js").TeamSnapshot> {
    return transportNotConnected();
  }

  async getCollaborationDirectory(
    _projectId: string,
  ): Promise<import("../../contracts/team-cooperation.js").CollaborationDirectory> {
    return transportNotConnected();
  }

  async getCollaborationChat(
    _projectId: string,
  ): Promise<import("../../contracts/team-cooperation.js").CollaborationChatDocument> {
    return transportNotConnected();
  }

  async saveCollaborationChat(
    _projectId: string,
    _document: import("../../contracts/team-cooperation.js").CollaborationChatDocument,
  ): Promise<import("../../contracts/team-cooperation.js").CollaborationChatDocument> {
    return transportNotConnected();
  }

  async runCollaborationAgentTurn(
    _request: import("../../contracts/team-cooperation.js").CollaborationAgentTurnRequest,
  ): Promise<import("../../contracts/team-cooperation.js").CollaborationAgentTurnResult> {
    return transportNotConnected();
  }

  async initMapArtifactStack(
    _projectId: string,
    _artifactId: string,
    _stackId: string,
  ): Promise<import("../../contracts/map-content.js").MapArtifact> {
    return transportNotConnected();
  }

  async attachMapArtifactToStack(
    _projectId: string,
    _artifactId: string,
    _input: import("../../contracts/map-content.js").AttachMapArtifactInput,
  ): Promise<import("../../contracts/map-content.js").MapArtifact> {
    return transportNotConnected();
  }

  async detachMapArtifactFromStack(
    _projectId: string,
    _artifactId: string,
    _input: import("../../contracts/map-content.js").DetachMapArtifactInput,
  ): Promise<import("../../contracts/map-content.js").MapArtifact> {
    return transportNotConnected();
  }

  async setMapArtifactStackActive(
    _projectId: string,
    _stackId: string,
    _artifactId: string,
  ): Promise<import("../../contracts/map-content.js").MapArtifact> {
    return transportNotConnected();
  }

  async reorderMapArtifactStack(
    _projectId: string,
    _stackId: string,
    _input: import("../../contracts/map-content.js").ReorderMapArtifactStackInput,
  ): Promise<import("../../contracts/map-content.js").MapArtifact> {
    return transportNotConnected();
  }

  async applyMapWorkGroupMutation(
    _projectId: string,
    _input: import("../../contracts/map-work-group.js").MapWorkGroupMutationInput,
  ): Promise<import("../../contracts/map-content.js").MapContentDocument> {
    return transportNotConnected();
  }

  async updateMapWorkGroup(
    _projectId: string,
    _workGroupId: string,
    _patch: import("../../contracts/map-work-group.js").UpdateMapWorkGroupPatch,
  ): Promise<import("../../contracts/map-content.js").MapContentDocument> {
    return transportNotConnected();
  }

  async transcribeAudio(
    _request: import("../../contracts/voice-input.js").TranscribeAudioRequest,
  ): Promise<import("../../contracts/voice-input.js").TranscribeAudioResult> {
    return transportNotConnected();
  }
}
