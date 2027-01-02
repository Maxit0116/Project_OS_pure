import type { AgentRun } from "./agent-run.js";
import type {
  RestoredPendingDecisions,
  RunCheckpoint,
  RunDecision,
  StreamingDeltaEvent,
} from "./run-state.js";
import type { DelegateLiveWaitSnapshot } from "./delegate-live-wait.js";
import type { GlobalContextBundle, NodeContextBundle } from "./local-context.js";
import type { ExtractRequestIntentRequest, RequestIntent } from "./request-intent.js";
import type {
  AgentAnswerResult,
  AgentAskRequest,
} from "./agent-conversation.js";
import type { ContextPayload, CurrentWorkState } from "./context.js";
import type { ApplyResult, GeneratedDiff, RestoreApplyResult } from "./diff.js";
import type { VerificationRunResult } from "./exec-command.js";
import type { VerificationCommandApprovalStatus } from "./verification-command-approval.js";
import type {
  CodingRuntimeProbeSnapshot,
  ResolveCodingApprovalRequest,
  ResolveCodingApprovalResult,
} from "./coding-runtime.js";
import type { AgentRunEvent, AgentTransientTrace } from "./events.js";
import type { ProjectGraph, StructureScanOptions } from "./graph.js";
import type {
  StructureScanProgress,
  StructureScanProgressEvent,
} from "./structure-scan-progress.js";
import type { HarnessRecord } from "./harness.js";
import type {
  CreatePlanRequest,
  ImplementationPlan,
  UpdatePlanRequest,
  WorkspacePlanSummary,
} from "./implementation-plan.js";
import type {
  DebugSession,
  StartDebugSessionRequest,
  SubmitDebugReproRequest,
} from "./debug-session.js";
import type { ProjectOSProject } from "./project.js";
import type { ProjectDescription } from "./project-description.js";
import type { CodeFileUnderstandingEntry } from "./code-file-understanding.js";
import type {
  PromptRefineRequest,
  PromptRefinement,
} from "./prompt-refinement.js";
import type {
  InstallMcpFromCatalogInput,
  McpCatalogView,
} from "./mcp-catalog.js";
import type {
  InstallSkillFromCatalogInput,
  SkillCatalogView,
  UninstallSkillFromCatalogInput,
} from "./skill-marketplace.js";
import type {
  InstallRulesFromCatalogInput,
  RulesCatalogView,
  UninstallRulesFromCatalogInput,
} from "./rules-marketplace.js";
import type {
  AgentCatalogView,
  ExportCapabilityPackInput,
  ExportCapabilityPackResult,
  InstallAgentFromCatalogInput,
  InstallAgentFromExportPackInput,
  UninstallAgentFromCatalogInput,
} from "./agent-marketplace.js";
import type {
  InstallWorkflowFromCatalogInput,
  InstallWorkflowFromExportPackInput,
  UninstallWorkflowFromCatalogInput,
  WorkflowCatalogView,
} from "./workflow-marketplace.js";
import type {
  InstallStencilFromCatalogInput,
  InstallStencilFromExportPackInput,
  UninstallStencilFromCatalogInput,
  StencilCatalogView,
} from "./stencil-marketplace.js";
import type { AgentDefinition } from "./agent-pool-trace.js";
import type { LoopGraphPreset } from "./loop-presets.js";
import type { StencilDefinition } from "./ui-stencil.js";
import type {
  InstallFromGitUrlInput,
  InstallFromGitUrlResult,
} from "./marketplace-git-install.js";
import type { SkillDescriptor } from "./skills.js";
import type {
  ConnectionTestResult,
  McpServerConfig,
  McpToolDescriptor,
  ModelOption,
  ProjectOSSettings,
  SettingsPatch,
} from "./settings.js";
import type { SemanticTree } from "./semantic-tree.js";
import type { WorkspaceDirectoryEntry } from "./workspace-directory.js";
import type {
  CreateMapArtifactInput,
  CreateMapImageArtifactInput,
  MapArtifact,
  MapContentDocument,
  UpdateMapArtifactPatch,
  AttachMapArtifactInput,
  DetachMapArtifactInput,
} from "./map-content.js";
import type {
  MapWorkGroupMutationInput,
  UpdateMapWorkGroupPatch,
} from "./map-work-group.js";
import type {
  TranscribeAudioRequest,
  TranscribeAudioResult,
} from "./voice-input.js";
import type {
  FileTimelineEntry,
  FileTimelineSnapshotContent,
  SaveFileWithHistoryResult,
} from "./file-timeline.js";
import type {
  ChatSessionHead,
  ChatSessionIndex,
  ChatSessionRecord,
} from "./chat-session.js";
import type {
  SessionAffinityHygieneJudgeRequest,
  SessionAffinityHygieneJudgeResponse,
  SessionAffinityRouteJudgeRequest,
  SessionAffinityRouteJudgeResponse,
} from "./session-affinity-llm.js";
import type {
  SessionWorkspaceDoc,
  SessionWorkspaceMutation,
  SessionWorkspacePlan,
  SessionWorkspacePlanItem,
  SessionWorkspacePrefs,
} from "./session-workspace.js";
import type { ExecutorOption } from "./executor-selection.js";
import type { ListSkillsResult, SkillContent } from "./skills.js";
import type {
  LocationHint,
  ResolvedSpatialPin,
  SpatialPin,
  SpatialPinHead,
  SubmitSpatialPinResult,
} from "./spatial-pin.js";
import type {
  SpatialCaptureSession,
  SpatialCaptureSessionHead,
} from "./spatial-capture-session.js";
import type {
  LoopCompileResult,
  LoopGraphDocument,
  LoopGraphHead,
  LoopGraphIndex,
  LoopHitlAnswer,
  LoopInstanceEvent,
  LoopSpec,
} from "./loop-graph.js";
import type {
  ChooseDiagramStyleInput,
  DiagramArtifact,
  DiagramArtifactMeta,
  DiagramIndex,
  DiagramNotesDocument,
  DiagramSkillPackStatus,
  EnsureDiagramDesignSkillResult,
  GenerateDiagramInput,
  UpdateDiagramNotesInput,
} from "./diagram-graph.js";
import type {
  BuildImplementAgainstPackInput,
  FreezeWireframePackInput,
  GenerateWireframePackInput,
  ImplementAgainstPackBrief,
  UpdateWireframePackDraftInput,
  UpsertWireframeGapInput,
  WireframeGap,
  WireframePack,
  WireframePackIndex,
  WireframePackMeta,
} from "./ui-wireframe-pack.js";
import type {
  ReminderAuthoringTurnRequest,
  ReminderAuthoringTurnResult,
  ReminderComposerMode,
  ReminderDayMutation,
  ReminderMilestoneCompleteInput,
  ReminderReorderInput,
  ReminderSourceExcerptRequest,
  ReminderSourceExcerptResult,
  ReminderTimelineDocument,
} from "./reminder-graph.js";
import type {
  RunChatBoardDigestRequest,
  RunChatBoardDigestResult,
  TeamBoardDocument,
} from "./team-board.js";
import type {
  CollaborationAgentTurnRequest,
  CollaborationAgentTurnResult,
  CollaborationChatDocument,
  CollaborationDirectory,
  ContinueHandoffResult,
  CreateDecisionInput,
  CreateIdeaInput,
  EndWorkInput,
  ImportMeetingNotesResult,
  TeamSnapshot,
  UpdateDecisionInput,
  UpsertTeamPersonInput,
} from "./team-cooperation.js";
import type { LabLaunchProfile, LabStateDocument } from "./product-lab.js";
import type {
  AnswerFirstPrinciplesRequest,
  FirstPrinciplesFeatureWriteResult,
  FirstPrinciplesSession,
  ResolveFirstPrinciplesConflictRequest,
  StartFirstPrinciplesRequest,
  ThesisIndex,
  WriteFirstPrinciplesFeatureRequest,
} from "./first-principles.js";
import type { AgentHarnessConfig } from "./agent-harness-config.js";
import type {
  AgentMemoryDocument,
  MemoryAdmissionState,
  MemoryCandidate,
  MemorySettingsPatch,
} from "./agent-memory.js";
import type {
  AgentWorktreeRecord,
  CreateAgentWorktreeOptions,
  MergeAgentWorktreeOptions,
} from "./agent-worktree.js";

export interface Disposable {
  dispose(): void;
}

/** Offline queue auto-settle summary (Loops recover banner / Recover panel). */
export type LoopOfflineAutoSettleSummary = {
  settledCount: number;
  pendingCount: number;
  failedOrConflictCount: number;
  items: Array<{
    kind: "offline_event" | "connector_op";
    status: "settled" | "pending" | "failed" | "conflict";
    id: string;
    loopId: string;
    instanceId?: string;
    nodeId?: string;
    vendorId?: string;
    capabilityId?: string;
    eventId?: string;
    eventType?: string;
    message?: string;
    retryable: boolean;
  }>;
  silentSuccess: boolean;
  completedAt: string;
  trigger: "startup" | "reopen" | "manual";
};

export interface ProjectOSApi {
  openSampleWorkspace(): Promise<ProjectOSProject>;
  openWorkspace(path: string): Promise<ProjectOSProject>;
  analyzeWorkspace(
    projectId: string,
    options?: StructureScanOptions,
  ): Promise<ProjectGraph>;
  /** Latest structure-scan progress snapshot for a loaded project (or null). */
  getStructureScanProgress(
    projectId: string,
  ): Promise<StructureScanProgress | null>;
  /** Live structure-scan progress events for a project. */
  streamStructureScan(
    projectId: string,
    cb: (event: StructureScanProgressEvent) => void,
  ): Disposable;
  /** Cancel an in-flight structure scan; keeps the previous graph on disk. */
  cancelStructureScan(projectId: string): Promise<boolean>;
  /**
   * Abort an in-flight Ask (or Agent intent-discovery) model turn for the project.
   * Renderer Stop cannot pass AbortSignal across IPC; this is the durable cancel path.
   */
  cancelAsk(projectId: string): Promise<boolean>;
  getProjectGraph(projectId: string): Promise<ProjectGraph>;
  getSemanticTree(projectId: string): Promise<SemanticTree>;
  listWorkspaceDirectory(
    projectId: string,
    relativePath: string,
  ): Promise<WorkspaceDirectoryEntry[]>;
  /** Give a file no node owns to one node (graph only), so Agent can change it. Returns the new graph. */
  assignFileOwner(projectId: string, filePath: string, nodeId: string): Promise<ProjectGraph>;
  /** Current branch + dirty / ahead-behind for compose hub / status chrome. */
  getWorkspaceGitStatus(
    projectId: string,
  ): Promise<import("./workspace-git.js").WorkspaceGitStatus>;
  listWorkspaceGitBranches(
    projectId: string,
  ): Promise<import("./workspace-git.js").WorkspaceGitBranchList>;
  listWorkspaceGitCommits(
    projectId: string,
    input?: {
      limit?: number;
      tips?: string[];
      sinceDays?: number;
      range?: { base: string; head: string };
      sinceForkBase?: string;
      firstParentOnly?: boolean;
    },
  ): Promise<import("./workspace-git.js").WorkspaceGitCommitList>;
  getWorkspaceGitCommit(
    projectId: string,
    sha: string,
    input?: { includePatch?: boolean },
  ): Promise<import("./workspace-git.js").WorkspaceGitCommitDetail>;
  /** Project OS Feature Tree store under `.projectos/github-graph/features.json`. */
  getGithubGraphStore(
    projectId: string,
  ): Promise<import("./github-graph-store.js").GithubGraphStoreDocument>;
  upsertGithubGraphFeature(
    projectId: string,
    feature: import("./github-domain.js").GithubFeature,
  ): Promise<import("./github-graph-store.js").GithubGraphStoreDocument>;
  deleteGithubGraphFeature(
    projectId: string,
    featureId: string,
  ): Promise<import("./github-graph-store.js").GithubGraphStoreDocument>;
  upsertGithubGraphRelation(
    projectId: string,
    relation: import("./github-domain.js").GithubRelation,
  ): Promise<import("./github-graph-store.js").GithubGraphStoreDocument>;
  removeGithubGraphRelation(
    projectId: string,
    relationId: string,
  ): Promise<import("./github-graph-store.js").GithubGraphStoreDocument>;
  checkoutWorkspaceBranch(
    projectId: string,
    branch: string,
  ): Promise<import("./workspace-git.js").WorkspaceGitMutationResult>;
  /** Stash dirty worktree after explicit user confirm (GitHub Graph repair). */
  stashWorkspaceChanges(
    projectId: string,
    input?: { message?: string },
  ): Promise<import("./workspace-git.js").WorkspaceGitMutationResult>;
  /** Local WIP commit after explicit user confirm (GitHub Graph repair). */
  commitWorkspaceChanges(
    projectId: string,
    input: { message: string },
  ): Promise<import("./workspace-git.js").WorkspaceGitMutationResult>;
  createWorkspaceBranch(
    projectId: string,
    input: {
      name: string;
      from?: string;
      checkout?: boolean;
      /** Push the new branch to origin (default true). */
      push?: boolean;
    },
  ): Promise<import("./workspace-git.js").WorkspaceGitMutationResult>;
  renameWorkspaceBranch(
    projectId: string,
    input: {
      from: string;
      to: string;
      /** Push renamed branch and delete old remote (default true). */
      push?: boolean;
      deleteRemoteOld?: boolean;
    },
  ): Promise<import("./workspace-git.js").WorkspaceGitMutationResult>;
  deleteWorkspaceBranch(
    projectId: string,
    input: {
      name: string;
      /** Also delete origin/<name> (default true). */
      remote?: boolean;
      force?: boolean;
    },
  ): Promise<import("./workspace-git.js").WorkspaceGitMutationResult>;
  /** Reset a feature branch tip back to another tip (default: default branch). */
  rollbackWorkspaceBranch(
    projectId: string,
    input: {
      name: string;
      to?: string;
      mode?: "hard" | "mixed";
      /** Force-push with lease after reset (default true). */
      push?: boolean;
    },
  ): Promise<import("./workspace-git.js").WorkspaceGitMutationResult>;
  /** Push a local branch to origin (sets upstream). */
  pushWorkspaceBranch(
    projectId: string,
    branch: string,
  ): Promise<import("./workspace-git.js").WorkspaceGitMutationResult>;
  /** Fast-forward pull a branch from origin. */
  pullWorkspaceBranch(
    projectId: string,
    branch: string,
  ): Promise<import("./workspace-git.js").WorkspaceGitMutationResult>;
  /** Create a revert commit for sha and optionally push (no force). */
  revertWorkspaceCommit(
    projectId: string,
    input: { sha: string; push?: boolean },
  ): Promise<import("./workspace-git.js").WorkspaceGitMutationResult>;
  fetchWorkspaceGit(
    projectId: string,
  ): Promise<import("./workspace-git.js").WorkspaceGitMutationResult>;
  listWorkspacePullRequests(
    projectId: string,
  ): Promise<import("./workspace-git.js").WorkspaceGitPullRequestList>;
  createWorkspacePullRequest(
    projectId: string,
    input: { title: string; head?: string; base?: string; body?: string },
  ): Promise<{ ok: boolean; url?: string; number?: number; message: string }>;
  mergeWorkspacePullRequest(
    projectId: string,
    input: {
      number: number;
      mergeMethod?: "merge" | "squash" | "rebase";
    },
  ): Promise<
    import("./workspace-git.js").WorkspaceGitPullRequestMutationResult
  >;
  closeWorkspacePullRequest(
    projectId: string,
    input: { number: number },
  ): Promise<
    import("./workspace-git.js").WorkspaceGitPullRequestMutationResult
  >;
  listWorkspaceIssues(
    projectId: string,
  ): Promise<import("./workspace-git.js").WorkspaceGitIssueList>;
  createWorkspaceIssue(
    projectId: string,
    input: { title: string; body?: string },
  ): Promise<import("./workspace-git.js").WorkspaceGitIssueMutationResult>;
  listWorkspaceCommitCheckRuns(
    projectId: string,
    sha: string,
  ): Promise<import("./workspace-git.js").WorkspaceGitCheckRunList>;
  /** Desktop GitHub OAuth status (local identity; no cloud session). */
  getGitHubAuthStatus(): Promise<import("./github-auth.js").GitHubAuthStatus>;
  /**
   * Start Device Flow (default) or loopback OAuth.
   * Returns pending device codes while background poll continues, or connected if already done.
   */
  beginGitHubOAuth(): Promise<import("./github-auth.js").BeginGitHubOAuthResult>;
  cancelGitHubOAuth(): Promise<import("./github-auth.js").GitHubAuthStatus>;
  disconnectGitHub(): Promise<import("./github-auth.js").GitHubAuthStatus>;
  /**
   * Local account profile imported from GitHub `/user`.
   * Future cloud `/v1/me` may merge here; this phase is local_github only.
   */
  getAccountProfile(): Promise<import("./github-auth.js").AccountProfile | null>;
  /** Persist OAuth App Client ID under userData (public; not a secret). */
  saveGitHubOAuthClientId(
    clientId: string,
  ): Promise<import("./github-auth.js").GitHubAuthStatus>;
  /** Import identity + token from an authenticated local `gh` CLI session. */
  importGitHubAuthFromGhCli(): Promise<
    import("./github-auth.js").BeginGitHubOAuthResult
  >;
  /**
   * Product account chrome status (Google or GitHub identity).
   * Distinct from Loop Gmail connector and from GitHub repo capability alone.
   */
  getUserAccountStatus(): Promise<import("./user-account.js").UserAccountStatus>;
  getUserAccountProfile(): Promise<import("./user-account.js").UserAccountProfile | null>;
  beginGoogleOAuth(): Promise<import("./user-account.js").BeginGoogleOAuthResult>;
  cancelGoogleOAuth(): Promise<import("./user-account.js").UserAccountStatus>;
  /**
   * Mark an already-backed provider as the product account (e.g. after GitHub OAuth).
   * Google activate requires a stored Google session; GitHub requires connected GitHub auth.
   */
  activateUserAccountProvider(
    provider: import("./user-account.js").UserAccountProvider,
  ): Promise<import("./user-account.js").UserAccountStatus>;
  /** Clear product account; GitHub identity also disconnects GitHub capability (MVP). */
  signOutUserAccount(): Promise<import("./user-account.js").UserAccountStatus>;
  getNodeContext(projectId: string, nodeId: string): Promise<ContextPayload>;
  getFileContext(projectId: string, path: string): Promise<ContextPayload>;
  getGlobalAgentContext(
    projectId: string,
    responseLanguage: string,
  ): Promise<GlobalContextBundle>;
  inspectAgentNode(
    projectId: string,
    nodeId: string,
    responseLanguage: string,
  ): Promise<NodeContextBundle>;
  extractRequestIntent(request: ExtractRequestIntentRequest): Promise<RequestIntent>;
  approveRequestIntent(
    projectId: string,
    intentId: string,
    expectedRevision: number,
    answers?: Array<{ questionId: string; answer: string; selectedOptionId?: string }>,
  ): Promise<RequestIntent>;
  prepareIntentExecution(projectId: string, intentId: string): Promise<PromptRefinement>;
  getFileContent(projectId: string, path: string): Promise<string>;
  getCodeGraphStatus(projectId: string): Promise<import("./code-graph.js").CodeGraphStatus>;
  getCodeGraphFileFacts(
    projectId: string,
    path: string,
  ): Promise<import("./code-graph.js").CodeGraphFileFacts>;
  rebuildCodeGraph(projectId: string): Promise<import("./code-graph.js").CodeGraphStatus>;
  getWorkspaceFileDataUrl(projectId: string, path: string): Promise<string>;
  writeFileContent(projectId: string, path: string, content: string): Promise<void>;
  saveFileWithHistory(projectId: string, path: string, content: string): Promise<SaveFileWithHistoryResult>;
  listFileTimeline(projectId: string, filePath: string): Promise<FileTimelineEntry[]>;
  getFileTimelineSnapshot(
    projectId: string,
    entryId: string,
  ): Promise<FileTimelineSnapshotContent>;
  recordProposedFileTimeline(
    projectId: string,
    runId: string,
    files: Array<{ path: string; before?: string; after?: string }>,
  ): Promise<FileTimelineEntry[]>;
  listChatSessionHeads(projectId: string): Promise<ChatSessionHead[]>;
  getChatSessionIndex(projectId: string): Promise<ChatSessionIndex>;
  getChatSession(projectId: string, sessionId: string): Promise<ChatSessionRecord | null>;
  upsertChatSession(projectId: string, record: ChatSessionRecord): Promise<ChatSessionRecord>;
  setChatSessionArchived(
    projectId: string,
    sessionId: string,
    archived: boolean,
  ): Promise<ChatSessionHead | null>;
  setChatSessionPinned(
    projectId: string,
    sessionId: string,
    pinned: boolean,
  ): Promise<ChatSessionIndex>;
  renameChatSession(
    projectId: string,
    sessionId: string,
    title: string,
  ): Promise<ChatSessionHead | null>;
  summarizeChatSessionTitle(
    projectId: string,
    sessionId: string,
  ): Promise<ChatSessionHead | null>;
  /** Optional L1 LLM refine for daily tidy + sweep (mode=off → empty judgments). */
  judgeSessionAffinityHygiene(
    projectId: string,
    request: SessionAffinityHygieneJudgeRequest,
  ): Promise<SessionAffinityHygieneJudgeResponse>;
  /** Optional L1 LLM refine for smart session route. */
  judgeSessionAffinityRoute(
    projectId: string,
    request: SessionAffinityRouteJudgeRequest,
  ): Promise<SessionAffinityRouteJudgeResponse>;
  forkChatSession(
    projectId: string,
    parentSessionId: string,
    forkMessageId: string,
  ): Promise<ChatSessionRecord | null>;
  setChatSessionClassification(
    projectId: string,
    sessionId: string,
    classification: "topic" | "misc",
  ): Promise<ChatSessionHead | null>;
  deleteChatSession(projectId: string, sessionId: string): Promise<boolean>;
  setLastActiveChatSession(projectId: string, sessionId: string): Promise<void>;
  getSessionWorkspacePrefs(projectId: string): Promise<SessionWorkspacePrefs>;
  setSessionWorkspacePrefs(
    projectId: string,
    prefs: Partial<SessionWorkspacePrefs>,
  ): Promise<SessionWorkspacePrefs>;
  listSessionWorkspaceDocs(projectId: string): Promise<SessionWorkspaceDoc[]>;
  getSessionWorkspaceDoc(projectId: string, graphId: string): Promise<SessionWorkspaceDoc>;
  mutateSessionWorkspace(
    projectId: string,
    graphId: string,
    mutation: SessionWorkspaceMutation,
  ): Promise<SessionWorkspaceDoc>;
  mergeSessionWorkspaceGraphs(
    projectId: string,
    fromGraphId: string,
    toGraphId: string,
  ): Promise<SessionWorkspaceDoc>;
  suggestSessionWorkspaces(projectId: string, graphId: string): Promise<SessionWorkspacePlan>;
  applySuggestedSessionWorkspaces(
    projectId: string,
    graphId: string,
    plan: SessionWorkspacePlan,
    acceptedIds: string[],
  ): Promise<SessionWorkspaceDoc>;
  matchChatSessionToWorkspace(
    projectId: string,
    sessionId: string,
  ): Promise<SessionWorkspacePlanItem | null>;
  getCurrentWork(projectId: string): Promise<CurrentWorkState>;
  getProjectDescription(projectId: string): Promise<ProjectDescription>;
  updateProjectDescription(
    projectId: string,
    conciseDescription: string,
  ): Promise<ProjectDescription>;
  /**
   * Return cached LLM file understanding, or generate+persist on first click
   * (or when file content hash changed).
   */
  ensureCodeFileUnderstanding(
    projectId: string,
    path: string,
  ): Promise<CodeFileUnderstandingEntry>;
  askAgent(request: AgentAskRequest): Promise<AgentAnswerResult>;
  /**
   * Pure Voice / Chat desktop computer-use via DeskDive MCP (observe → act loop).
   * Cancel with {@link cancelAsk} (shared project model-turn abort).
   */
  runDesktopComputerUse(
    request: import("./desktop-computer-use.js").DesktopComputerUseRequest,
  ): Promise<import("./desktop-computer-use.js").DesktopComputerUseResult>;
  /** Latest desktop computer-use progress snapshot for Voice overlay (or idle). */
  getDesktopComputerUseProgress(
    projectId: string,
  ): Promise<import("./desktop-computer-use.js").DesktopComputerUseProgress>;
  listSkills(projectId: string): Promise<ListSkillsResult>;
  /** Asset Library (docs/features/Asset-Library-Dev-Plan.md) — optional until IPC wiring lands. */
  listAssetPacks?: (
    projectId: string,
  ) => Promise<import("./asset-library.js").AssetPackManifest[]>;
  searchAssets?: (
    projectId: string,
    query: Partial<import("./asset-library.js").AssetSearchQuery>,
  ) => Promise<import("./asset-library.js").AssetSearchResult>;
  getAssetItem?: (
    projectId: string,
    itemId: string,
  ) => Promise<import("./asset-library.js").AssetItemDetail | null>;
  installAsset?: (
    projectId: string,
    request: import("./asset-library.js").InstallAssetRequest,
  ) => Promise<import("./asset-library.js").InstallAssetResult>;
  capturePrivateAsset?: (
    projectId: string,
    request: import("./asset-library.js").CapturePrivateAssetRequest,
  ) => Promise<import("./asset-library.js").AssetItemDetail>;
  updatePrivateAsset?: (
    projectId: string,
    request: import("./asset-library.js").UpdatePrivateAssetRequest,
  ) => Promise<import("./asset-library.js").AssetItemDetail | null>;
  deletePrivateAsset?: (
    projectId: string,
    itemId: string,
  ) => Promise<boolean>;
  scanRepoAssets?: (
    projectId: string,
  ) => Promise<import("./asset-library.js").RepoAssetScanCandidate[]>;
  promoteAssetToPersonal?: (
    projectId: string,
    request: import("./asset-library.js").PromoteAssetRequest,
  ) => Promise<import("./asset-library.js").AssetItemDetail>;
  deletePersonalAsset?: (
    projectId: string,
    itemId: string,
  ) => Promise<boolean>;
  listAssetProviders?: (
    projectId: string,
  ) => Promise<import("./asset-library.js").AssetProviderDescriptor[]>;
  getAssetCacheStats?: (
    projectId: string,
  ) => Promise<import("./asset-library.js").AssetCacheStats>;
  clearAssetCache?: (projectId: string) => Promise<void>;
  generateAssetCredits?: (projectId: string) => Promise<string>;
  /** Agent runtimes registered in this build that a request may choose instead of a model profile. */
  listExecutors(projectId: string): Promise<ExecutorOption[]>;
  /**
   * Path C Dual-Engine: probe Claude Code / Codex / ACP / built-in tool-loop
   * availability and return the recommended default engine id.
   */
  probeAvailableRuntimes(projectId: string): Promise<CodingRuntimeProbeSnapshot>;
  /**
   * Resolve a pending coding-engine `approval_request` for an in-flight run.
   */
  resolveCodingApproval(
    projectId: string,
    input: ResolveCodingApprovalRequest,
  ): Promise<ResolveCodingApprovalResult>;
  getComposerMentions(
    projectId: string,
    query: string,
  ): Promise<{ files: string[]; rules: Array<{ path: string; description: string }> }>;
  getSkill(projectId: string, skillId: string): Promise<SkillContent | null>;
  /** H4.C — list agent git worktrees under `.projectos/agent-worktrees/`. */
  listAgentWorktrees(projectId: string): Promise<AgentWorktreeRecord[]>;
  createAgentWorktree(
    projectId: string,
    options?: CreateAgentWorktreeOptions,
  ): Promise<AgentWorktreeRecord>;
  /** Requires `options.confirm === true`. Never auto-merges. */
  mergeAgentWorktree(
    projectId: string,
    options: MergeAgentWorktreeOptions,
  ): Promise<AgentWorktreeRecord>;
  removeAgentWorktree(
    projectId: string,
    worktreeId: string,
    options?: { deleteBranch?: boolean },
  ): Promise<AgentWorktreeRecord>;
  getAgentWorktreeDiff(projectId: string, worktreeId: string): Promise<string>;
  getAgentHarnessConfig(projectId: string): Promise<AgentHarnessConfig>;
  saveAgentHarnessConfig(
    projectId: string,
    config: AgentHarnessConfig,
  ): Promise<AgentHarnessConfig>;
  getAgentMemory(projectId: string): Promise<AgentMemoryDocument>;
  getAgentMemoryTopic(projectId: string, topicFile: string): Promise<string>;
  saveAgentMemorySettings(
    projectId: string,
    patch: MemorySettingsPatch,
  ): Promise<AgentMemoryDocument>;
  submitAgentMemory(
    projectId: string,
    candidate: MemoryCandidate,
  ): Promise<AgentMemoryDocument>;
  setAgentMemoryEntryState(
    projectId: string,
    text: string,
    state: MemoryAdmissionState,
  ): Promise<AgentMemoryDocument>;
  deleteAgentMemoryEntry(
    projectId: string,
    text: string,
  ): Promise<AgentMemoryDocument>;
  consolidateAgentMemory(projectId: string): Promise<AgentMemoryDocument>;
  createPlan(request: CreatePlanRequest): Promise<ImplementationPlan>;
  updatePlan(request: UpdatePlanRequest): Promise<ImplementationPlan>;
  /** Persist plan markdown under `.projectos/plans/` (DevPlan M2.A). */
  savePlanToWorkspace(planId: string): Promise<{ path: string }>;
  /** List saved plan markdown files under `.projectos/plans/`. */
  listWorkspacePlans(projectId: string): Promise<WorkspacePlanSummary[]>;
  /** Reload a saved plan markdown into the in-memory plan store + return it. */
  loadPlanFromWorkspace(projectId: string, planId: string): Promise<ImplementationPlan>;
  buildPlan(planId: string): Promise<PromptRefinement>;
  refinePrompt(request: PromptRefineRequest): Promise<PromptRefinement>;
  /** Persist user Alignment Card selections before confirmExecution. */
  confirmAlignment(request: import("./alignment-contract.js").ConfirmAlignmentRequest): Promise<PromptRefinement>;
  confirmExecution(refinementId: string): Promise<AgentRun>;
  /** Stop an in-flight agent run. Marks the run cancelled; does not apply half-written diffs. */
  cancelAgentRun(runId: string): Promise<AgentRun>;
  /**
   * Pause an in-flight run (Live Graph). Marks `interrupted` so continueAgentRun can resume.
   * Not the same as cancel — cancelled runs stay cancelled.
   */
  pauseAgentRun(runId: string): Promise<AgentRun>;
  /**
   * Continue an interrupted run. Applied runs are not written again.
   * Runs that never applied regenerate from the live pipeline.
   */
  continueAgentRun(runId: string): Promise<AgentRun>;
  getAgentRun(runId: string): Promise<AgentRun>;
  listRunDecisions(projectId: string, rootRunId: string): Promise<RunDecision[]>;
  /**
   * Restart-recovery: pending/submitting decisions for a root, plus count for UI badges.
   */
  listRestoredPendingDecisions(
    projectId: string,
    rootRunId: string,
  ): Promise<RestoredPendingDecisions>;
  resolveRunDecision(
    projectId: string,
    decisionId: string,
    expectedRevision: number,
    answer: { optionId: string; text?: string },
    status?: "resolved" | "declined",
  ): Promise<RunDecision>;
  /**
   * In-run planner delegate live-wait snapshot (child name/status/elapsed).
   * Null when the parent is not currently waiting on delegated children.
   */
  getDelegateLiveWaitSnapshot(
    parentRunId: string,
  ): Promise<DelegateLiveWaitSnapshot | null>;
  getRunCheckpoint(projectId: string, checkpointId: string): Promise<RunCheckpoint | null>;
  getAgentRunEvents(runId: string): Promise<AgentRunEvent[]>;
  /**
   * Snapshot + watermark for Agent Pool reconnect.
   * Prefer this over getAgentRunEvents when starting a live subscription.
   */
  getAgentRunEventSnapshot(runId: string): Promise<import("./agent-pool-trace.js").AgentRunEventSnapshot>;
  ensureAgentPoolRun(
    request: import("./agent-pool-trace.js").EnsureAgentPoolRunRequest,
  ): Promise<import("./agent-pool-trace.js").AgentPoolRun>;
  getAgentPoolRun(poolRunId: string): Promise<import("./agent-pool-trace.js").AgentPoolRun>;
  listAgentRunsByDefinition(
    request: import("./agent-pool-trace.js").ListAgentRunsByDefinitionRequest,
  ): Promise<import("./agent-pool-trace.js").AgentRunIndexEntry[]>;
  setAgentRunAcceptance(
    request: import("./agent-pool-trace.js").SetAgentRunAcceptanceRequest,
  ): Promise<import("./agent-pool-trace.js").AgentRunIndexEntry>;
  listWorkforceAgents(
    request: import("./agent-workforce.js").ListWorkforceAgentsRequest,
  ): Promise<import("./agent-workforce.js").ListWorkforceAgentsResult>;
  draftWorkforceAgent(
    request: import("./agent-workforce.js").DraftWorkforceAgentRequest,
  ): Promise<import("./agent-workforce.js").DraftWorkforceAgentResult>;
  /** Marketplace Installed compose: local ± catalog assembly proposal (no disk writes). */
  assembleWorkforceAgent(
    request: import("./agent-assembly.js").AssembleWorkforceAgentRequest,
  ): Promise<import("./agent-assembly.js").AssembleWorkforceAgentResult>;
  createWorkforceAgent(
    request: import("./agent-workforce.js").CreateWorkforceAgentRequest,
  ): Promise<import("./agent-pool-trace.js").AgentDefinition>;
  updateWorkforceAgent(
    request: import("./agent-workforce.js").UpdateWorkforceAgentRequest,
  ): Promise<import("./agent-pool-trace.js").AgentDefinition>;
  getWorkforceAgent(
    projectId: string,
    definitionId: string,
  ): Promise<import("./agent-pool-trace.js").AgentDefinition>;
  /** Specialist Domain Playbooks (built-in registry). */
  listDomainPlaybooks(
    request: import("./domain-playbook.js").ListDomainPlaybooksRequest,
  ): Promise<import("./domain-playbook.js").ListDomainPlaybooksResult>;
  /** Coverage, proactive Next-up proposals and Agent-made defaults for one playbook. */
  getSpecialistState(
    request: import("./domain-playbook.js").GetSpecialistStateRequest,
  ): Promise<import("./domain-playbook.js").SpecialistState>;
  /** Resolve one topic (adopt / custom / defer / not needed / acknowledge / reopen). */
  resolveSpecialistProposal(
    request: import("./domain-playbook.js").ResolveSpecialistProposalRequest,
  ): Promise<import("./domain-playbook.js").SpecialistState>;
  updateSpecialistSettings(
    request: import("./domain-playbook.js").UpdateSpecialistSettingsRequest,
  ): Promise<import("./domain-playbook.js").UpdateSpecialistSettingsResult>;
  /**
   * Organization v2 (Wave 2) — coexists with workforce/specialist thin bridges.
   * Spec: docs/organization-v2/02-backend-architecture-and-steering.md §7.2.
   */
  getOrganizationV2(
    projectId: string,
  ): Promise<import("./organization-v2.js").Organization>;
  getOrganizationV2Snapshot(
    projectId: string,
  ): Promise<unknown>;
  listOrganizationV2Pods(
    projectId: string,
  ): Promise<import("./organization-v2.js").DepartmentPod[]>;
  listOrganizationV2Blueprints(
    projectId: string,
  ): Promise<import("./organization-v2.js").NextGenBotBlueprint[]>;
  listOrganizationV2Clones(
    request: {
      projectId: string;
      podId?: import("./organization-v2.js").PodId;
      status?:
        | import("./organization-v2.js").MissionCloneStatus
        | import("./organization-v2.js").MissionCloneStatus[];
    },
  ): Promise<import("./organization-v2.js").MissionClone[]>;
  createOrganizationV2Clone(
    request: {
      projectId: string;
      blueprintId: import("./organization-v2.js").BlueprintId;
      missionPrompt: string;
      podId: import("./organization-v2.js").PodId;
      worktree?: import("./organization-v2.js").WorktreeBinding;
      ruleDiff?: import("./organization-v2.js").CharterRule[];
    },
  ): Promise<{
    clone: import("./organization-v2.js").MissionClone;
    ruleDiffCardId?: import("./organization-v2.js").DecisionCardId;
  }>;
  previewOrganizationV2Clone(
    request: {
      projectId: string;
      blueprintId: import("./organization-v2.js").BlueprintId;
      podId: import("./organization-v2.js").PodId;
      missionPrompt: string;
      ruleDiff?: import("./organization-v2.js").CharterRule[];
    },
  ): Promise<unknown>;
  launchOrganizationV2CloneFromPreview(
    request: {
      projectId: string;
      blueprintId: import("./organization-v2.js").BlueprintId;
      podId: import("./organization-v2.js").PodId;
      missionPrompt: string;
      ruleDiff?: import("./organization-v2.js").CharterRule[];
      allowConflicts?: boolean;
      worktree?: import("./organization-v2.js").WorktreeBinding;
    },
  ): Promise<{
    clone: import("./organization-v2.js").MissionClone;
    ruleDiffCardId?: import("./organization-v2.js").DecisionCardId;
  }>;
  forkOrganizationV2Clone(
    request: {
      projectId: string;
      parentCloneId: import("./organization-v2.js").CloneId;
      missionPrompt: string;
      ruleDiff?: import("./organization-v2.js").CharterRule[];
    },
  ): Promise<import("./organization-v2.js").MissionClone>;
  resolveOrganizationV2Charter(
    projectId: string,
    cloneId: import("./organization-v2.js").CloneId,
  ): Promise<import("./organization-v2.js").ResolvedCharter>;
  proposeOrganizationV2RulePromotion(
    request: {
      projectId: string;
      ruleId: import("./organization-v2.js").RuleId;
      cloneId: import("./organization-v2.js").CloneId;
      targetTier?: "org" | "pod" | "blueprint";
    },
  ): Promise<import("./organization-v2.js").DecisionCard>;
  completeOrganizationV2CloneVerified(
    request: {
      projectId: string;
      cloneId: import("./organization-v2.js").CloneId;
      approachSummary: string;
      passAt1?: boolean;
      objectiveSignals?: Record<string, boolean>;
    },
  ): Promise<unknown>;
  steerOrganizationV2Clone(
    request: {
      projectId: string;
      cloneId: import("./organization-v2.js").CloneId;
      text: string;
      eventId?: string;
    },
  ): Promise<import("./organization-v2.js").SteeringAck>;
  listOrganizationV2DecisionCards(
    request: {
      projectId: string;
      status?: import("./organization-v2.js").DecisionCard["status"];
    },
  ): Promise<import("./organization-v2.js").DecisionCard[]>;
  resolveOrganizationV2DecisionCard(
    request: {
      projectId: string;
      id: import("./organization-v2.js").DecisionCardId;
      action: import("./organization-v2.js").DecisionResolveAction;
      note?: string;
    },
  ): Promise<import("./organization-v2.js").DecisionCard>;
  publishOrganizationV2Blackboard(
    request: {
      projectId: string;
      entry: Omit<
        import("./organization-v2.js").BlackboardEntry,
        "id" | "createdAt" | "updatedAt" | "schemaVersion"
      > & {
        id?: import("./organization-v2.js").BlackboardEntryId;
      };
    },
  ): Promise<import("./organization-v2.js").BlackboardEntry>;
  deliverOrganizationV2Artifact(
    request: {
      projectId: string;
      contractId: import("./organization-v2.js").ContractId;
      artifactUri: string;
    },
  ): Promise<{ ok: boolean; failedChecks: string[] }>;
  runOrganizationV2VerificationGate(
    request: {
      projectId: string;
      gateId: import("./organization-v2.js").GateId;
      forcePass?: boolean;
      architecturalScopeBreach?: boolean;
    },
  ): Promise<import("./organization-v2.js").VerificationGate>;
  createOrganizationV2WarRoom(
    request: {
      projectId: string;
      podId: import("./organization-v2.js").PodId;
      title: string;
      participantCloneIds?: import("./organization-v2.js").CloneId[];
      autoArchiveAt?: string;
    },
  ): Promise<import("./organization-v2.js").EphemeralWarRoom>;
  archiveOrganizationV2WarRoom(
    request: {
      projectId: string;
      warRoomId: import("./organization-v2.js").WarRoomId;
      summary?: string;
    },
  ): Promise<import("./organization-v2.js").EphemeralWarRoom>;
  recordOrganizationV2BudgetUsage(
    request: {
      projectId: string;
      cloneId: import("./organization-v2.js").CloneId;
      input?: number;
      output?: number;
      total?: number;
      costUsdEstimate?: number;
    },
  ): Promise<{
    level: string;
    paused: boolean;
    clone: import("./organization-v2.js").MissionClone;
    decisionCard?: import("./organization-v2.js").DecisionCard;
  }>;
  getOrganizationV2ExecutiveBriefing(
    request: {
      projectId: string;
      podId?: import("./organization-v2.js").PodId;
    },
  ): Promise<{
    summary: import("./organization-v2.js").LocalizedText;
    activeCloneCount: number;
    openDecisionCount: number;
    cards: import("./organization-v2.js").DecisionCard[];
  }>;
  streamOrganizationV2Events(
    projectId: string,
    cb: (event: import("./organization-v2.js").OrgV2PushEvent) => void,
  ): Disposable;
  streamAgentRun(
    runId: string,
    cb: (event: AgentRunEvent | StreamingDeltaEvent) => void,
    transientCb?: (trace: AgentTransientTrace) => void,
  ): Disposable;
  getDiff(runId: string): Promise<GeneratedDiff>;
  applyDiff(runId: string): Promise<ApplyResult>;
  /**
   * The person's explicit "apply anyway" for a change the server held because the independent review
   * said some requirement is not met. The ordinary `applyDiff` refuses such a change.
   */
  applyDespiteUnmetRequirements(runId: string): Promise<ApplyResult>;
  runVerification(runId: string): Promise<VerificationRunResult>;
  getVerificationCommandApproval(projectId: string): Promise<VerificationCommandApprovalStatus>;
  approveVerificationCommands(
    projectId: string,
    commandSetHash: string,
  ): Promise<VerificationCommandApprovalStatus>;
  /** Persist an explicit allow/deny decision for a tool_policy_decision(ask) prompt to the audit log. */
  resolveToolPolicyApproval?(
    projectId: string,
    input: {
      runId: string;
      tool: string;
      decision: "allow" | "deny";
      match?: string;
    },
  ): Promise<{ approvalId?: string; recorded: boolean }>;
  restoreApplyBackup(projectId: string, backupId: string): Promise<RestoreApplyResult>;
  undoGreenfieldInitialization(projectId: string, runId: string): Promise<RestoreApplyResult>;
  reportError(projectId: string, rawError: string): Promise<HarnessRecord>;
  startHarnessFix(errorId: string): Promise<AgentRun>;
  startDebugSession(request: StartDebugSessionRequest): Promise<DebugSession>;
  submitDebugRepro(request: SubmitDebugReproRequest): Promise<DebugSession>;
  proposeDebugFix(sessionId: string): Promise<DebugSession>;
  confirmDebugFix(sessionId: string): Promise<AgentRun>;
  cleanupDebugInstrumentation(sessionId: string): Promise<void>;
  confirmBugAlignment(
    request: import("./alignment-contract.js").ConfirmBugAlignmentRequest,
  ): Promise<DebugSession>;
  markBugFixed(
    request: import("./alignment-contract.js").MarkBugFixedRequest,
  ): Promise<DebugSession>;
  getDebugLogPort(): Promise<number>;
  getSettings(projectId: string): Promise<ProjectOSSettings>;
  updateSettings(
    projectId: string,
    patch: SettingsPatch,
  ): Promise<ProjectOSSettings>;
  testModelConnection(
    projectId: string,
    profileId: string,
  ): Promise<ConnectionTestResult>;
  listAvailableModels(
    projectId: string,
    profileId: string,
  ): Promise<ModelOption[]>;
  listMcpServers(projectId: string): Promise<McpServerConfig[]>;
  saveMcpServer(
    projectId: string,
    input: { config: McpServerConfig; authToken?: string },
  ): Promise<ProjectOSSettings>;
  deleteMcpServer(
    projectId: string,
    serverId: string,
  ): Promise<ProjectOSSettings>;
  testMcpServer(
    projectId: string,
    serverId: string,
  ): Promise<ConnectionTestResult>;
  refreshMcpTools(
    projectId: string,
    serverId: string,
  ): Promise<McpToolDescriptor[]>;
  listMcpCatalog(
    projectId: string,
    options?: { forceRefresh?: boolean },
  ): Promise<McpCatalogView>;
  refreshMcpCatalog(projectId: string): Promise<McpCatalogView>;
  installMcpFromCatalog(
    projectId: string,
    input: InstallMcpFromCatalogInput,
  ): Promise<ProjectOSSettings>;
  disableMcpCatalogListing(
    projectId: string,
    listingId: string,
  ): Promise<ProjectOSSettings>;
  reportMcpCatalogListing(
    projectId: string,
    input: { listingId: string; note?: string },
  ): Promise<ProjectOSSettings>;
  listSkillCatalog(
    projectId: string,
    options?: { forceRefresh?: boolean },
  ): Promise<SkillCatalogView>;
  refreshSkillCatalog(projectId: string): Promise<SkillCatalogView>;
  installSkillFromCatalog(
    projectId: string,
    input: InstallSkillFromCatalogInput,
  ): Promise<SkillDescriptor>;
  uninstallSkillFromCatalog(
    projectId: string,
    input: UninstallSkillFromCatalogInput,
  ): Promise<void>;
  disableSkillCatalogListing(
    projectId: string,
    listingId: string,
  ): Promise<ProjectOSSettings>;
  reportSkillCatalogListing(
    projectId: string,
    input: { listingId: string; note?: string },
  ): Promise<ProjectOSSettings>;
  listRulesCatalog(
    projectId: string,
    options?: { forceRefresh?: boolean },
  ): Promise<RulesCatalogView>;
  refreshRulesCatalog(projectId: string): Promise<RulesCatalogView>;
  installRulesFromCatalog(
    projectId: string,
    input: InstallRulesFromCatalogInput,
  ): Promise<{ packId: string; relativeRoot: string }>;
  uninstallRulesFromCatalog(
    projectId: string,
    input: UninstallRulesFromCatalogInput,
  ): Promise<void>;
  disableRulesCatalogListing(
    projectId: string,
    listingId: string,
  ): Promise<ProjectOSSettings>;
  reportRulesCatalogListing(
    projectId: string,
    input: { listingId: string; note?: string },
  ): Promise<ProjectOSSettings>;
  listInstalledRulesPackIds(projectId: string): Promise<string[]>;
  listAgentCatalog(
    projectId: string,
    options?: { forceRefresh?: boolean },
  ): Promise<AgentCatalogView>;
  refreshAgentCatalog(projectId: string): Promise<AgentCatalogView>;
  installAgentFromCatalog(
    projectId: string,
    input: InstallAgentFromCatalogInput,
  ): Promise<import("./agent-marketplace.js").InstallAgentFromCatalogResult>;
  uninstallAgentFromCatalog(
    projectId: string,
    input: UninstallAgentFromCatalogInput,
  ): Promise<void>;
  disableAgentCatalogListing(
    projectId: string,
    listingId: string,
  ): Promise<ProjectOSSettings>;
  reportAgentCatalogListing(
    projectId: string,
    input: { listingId: string; note?: string },
  ): Promise<ProjectOSSettings>;
  listInstalledMarketplaceAgentListingIds(projectId: string): Promise<string[]>;
  exportCapabilityPack(
    projectId: string,
    input: ExportCapabilityPackInput,
  ): Promise<ExportCapabilityPackResult>;
  installAgentFromExportPack(
    projectId: string,
    input: InstallAgentFromExportPackInput,
  ): Promise<AgentDefinition>;
  installRulesFromExportPack(
    projectId: string,
    input: import("./agent-marketplace.js").InstallRulesFromExportPackInput,
  ): Promise<{ packId: string; relativeRoot: string }>;
  listWorkflowCatalog(
    projectId: string,
    options?: { forceRefresh?: boolean },
  ): Promise<WorkflowCatalogView>;
  refreshWorkflowCatalog(projectId: string): Promise<WorkflowCatalogView>;
  installWorkflowFromCatalog(
    projectId: string,
    input: InstallWorkflowFromCatalogInput,
  ): Promise<LoopGraphPreset>;
  uninstallWorkflowFromCatalog(
    projectId: string,
    input: UninstallWorkflowFromCatalogInput,
  ): Promise<void>;
  disableWorkflowCatalogListing(
    projectId: string,
    listingId: string,
  ): Promise<ProjectOSSettings>;
  reportWorkflowCatalogListing(
    projectId: string,
    input: { listingId: string; note?: string },
  ): Promise<ProjectOSSettings>;
  listInstalledWorkflowListingIds(projectId: string): Promise<string[]>;
  listLoopGraphPresets(projectId: string): Promise<{
    builtins: LoopGraphPreset[];
    user: LoopGraphPreset[];
  }>;
  resolveLoopGraphPreset(
    projectId: string,
    presetId: string,
  ): Promise<LoopGraphPreset | null>;
  installWorkflowFromExportPack(
    projectId: string,
    input: InstallWorkflowFromExportPackInput,
  ): Promise<LoopGraphPreset>;
  listStencilCatalog(
    projectId: string,
    options?: { forceRefresh?: boolean },
  ): Promise<StencilCatalogView>;
  refreshStencilCatalog(projectId: string): Promise<StencilCatalogView>;
  installStencilFromCatalog(
    projectId: string,
    input: InstallStencilFromCatalogInput,
  ): Promise<StencilDefinition[]>;
  uninstallStencilFromCatalog(
    projectId: string,
    input: UninstallStencilFromCatalogInput,
  ): Promise<void>;
  disableStencilCatalogListing(
    projectId: string,
    listingId: string,
  ): Promise<ProjectOSSettings>;
  reportStencilCatalogListing(
    projectId: string,
    input: { listingId: string; note?: string },
  ): Promise<ProjectOSSettings>;
  listInstalledStencilListingIds(projectId: string): Promise<string[]>;
  listMergedStencilDefinitions(projectId: string): Promise<StencilDefinition[]>;
  installStencilFromExportPack(
    projectId: string,
    input: InstallStencilFromExportPackInput,
  ): Promise<StencilDefinition[]>;
  /** Install MCP / Skill / Rules / Agent / Workflow / Stencil from a GitHub or pack JSON URL. */
  installFromGitUrl(
    projectId: string,
    input: InstallFromGitUrlInput,
  ): Promise<InstallFromGitUrlResult>;
  setSecret(ref: string, value: string): Promise<void>;
  deleteSecret(ref: string): Promise<void>;
  /**
   * List Loops connector credential refs (metadata only — never raw secrets).
   * Catalog vendors appear even when unconfigured; custom refs appear when set.
   */
  listLoopConnectorCredentials(): Promise<
    Array<{
      credentialRefId: string;
      vendorId: string;
      displayName: string;
      configured: boolean;
      updatedAt?: string;
    }>
  >;
  /** Store/rotate a connector credential secret in the encrypted secret store. */
  setLoopConnectorCredential(
    credentialRefId: string,
    secret: string,
  ): Promise<{
    credentialRefId: string;
    configured: true;
    updatedAt: string;
  }>;
  /** Remove a connector credential secret. */
  deleteLoopConnectorCredential(
    credentialRefId: string,
  ): Promise<{ credentialRefId: string; configured: false }>;
  consumeFallbackNotice(projectId: string): Promise<string | undefined>;
  getMapContent(projectId: string): Promise<MapContentDocument>;
  createMapArtifact(
    projectId: string,
    input: CreateMapArtifactInput,
  ): Promise<MapArtifact>;
  createMapImageArtifact(
    projectId: string,
    input: CreateMapImageArtifactInput,
  ): Promise<MapArtifact>;
  getMapAssetDataUrl(projectId: string, assetPath: string): Promise<string>;
  updateMapArtifact(
    projectId: string,
    artifactId: string,
    patch: UpdateMapArtifactPatch,
  ): Promise<MapArtifact>;
  initMapArtifactStack(projectId: string, artifactId: string, stackId: string): Promise<MapArtifact>;
  attachMapArtifactToStack(
    projectId: string,
    artifactId: string,
    input: AttachMapArtifactInput,
  ): Promise<MapArtifact>;
  detachMapArtifactFromStack(
    projectId: string,
    artifactId: string,
    input: DetachMapArtifactInput,
  ): Promise<MapArtifact>;
  setMapArtifactStackActive(
    projectId: string,
    stackId: string,
    artifactId: string,
  ): Promise<MapArtifact>;
  reorderMapArtifactStack(
    projectId: string,
    stackId: string,
    input: import("./map-content.js").ReorderMapArtifactStackInput,
  ): Promise<MapArtifact>;
  applyMapWorkGroupMutation(
    projectId: string,
    input: MapWorkGroupMutationInput,
  ): Promise<MapContentDocument>;
  updateMapWorkGroup(
    projectId: string,
    workGroupId: string,
    patch: UpdateMapWorkGroupPatch,
  ): Promise<MapContentDocument>;
  deleteMapArtifact(projectId: string, artifactId: string): Promise<void>;
  listSpatialPins(projectId: string): Promise<SpatialPinHead[]>;
  getSpatialPin(projectId: string, pinId: string): Promise<SpatialPin | null>;
  upsertSpatialPin(projectId: string, pin: SpatialPin): Promise<SpatialPin>;
  deleteSpatialPin(projectId: string, pinId: string): Promise<boolean>;
  resolveSpatialPins(
    projectId: string,
    locationHint: LocationHint,
  ): Promise<ResolvedSpatialPin[]>;
  submitSpatialPin(projectId: string, pinId: string): Promise<SubmitSpatialPinResult>;
  saveSpatialPinSnapshot(
    projectId: string,
    pinId: string,
    pngBase64: string,
  ): Promise<{ snapshotAssetPath: string }>;
  /** Probe workspace for shadcn / Tailwind / motion (UI Stencil codegen honesty). */
  getRepoDesignSystem(
    projectId: string,
  ): Promise<import("./repo-design-system.js").RepoDesignSystemSnapshot>;
  listSpatialCaptureSessions(
    projectId: string,
  ): Promise<SpatialCaptureSessionHead[]>;
  getSpatialCaptureSession(
    projectId: string,
    sessionId: string,
  ): Promise<SpatialCaptureSession | null>;
  upsertSpatialCaptureSession(
    projectId: string,
    session: SpatialCaptureSession,
  ): Promise<SpatialCaptureSession>;
  deleteSpatialCaptureSession(
    projectId: string,
    sessionId: string,
  ): Promise<boolean>;
  listSpatialCaptureFolders(
    projectId: string,
  ): Promise<
    import("./spatial-capture-session.js").SpatialCaptureFolder[]
  >;
  placeSpatialCaptureSession(
    projectId: string,
    sessionId: string,
    placement: import("./spatial-capture-session.js").SpatialCapturePlacement,
  ): Promise<SpatialCaptureSession>;
  createSpatialCaptureFolder(
    projectId: string,
    name: string,
  ): Promise<import("./spatial-capture-session.js").SpatialCaptureFolder>;
  renameSpatialCaptureFolder(
    projectId: string,
    folderId: string,
    name: string,
  ): Promise<import("./spatial-capture-session.js").SpatialCaptureFolder>;
  deleteSpatialCaptureFolder(
    projectId: string,
    folderId: string,
    options?: import("./spatial-capture-session.js").DeleteSpatialCaptureFolderOptions,
  ): Promise<boolean>;
  mergeSpatialCaptureFolders(
    projectId: string,
    sourceFolderId: string,
    targetFolderId: string,
    options?: import("./spatial-capture-session.js").MergeSpatialCaptureFoldersOptions,
  ): Promise<import("./spatial-capture-session.js").SpatialCaptureFolder>;
  suggestCaptureVersionTitle(
    projectId: string,
    target:
      | { folderId: string }
      | { folderName: string },
  ): Promise<string>;
  saveSpatialCaptureBackdrop(
    projectId: string,
    sessionId: string,
    pngBase64: string,
  ): Promise<{ backdropAssetPath: string }>;
  readProjectAssetBase64(
    projectId: string,
    relativePath: string,
  ): Promise<{ base64: string; mimeType: string } | null>;
  listLoopGraphs(projectId: string): Promise<LoopGraphHead[]>;
  getLoopGraphIndex(projectId: string): Promise<LoopGraphIndex>;
  getLoopGraph(projectId: string, loopId: string): Promise<LoopGraphDocument | null>;
  upsertLoopGraph(projectId: string, document: LoopGraphDocument): Promise<LoopGraphDocument>;
  createLoopGraph(projectId: string, title?: string): Promise<LoopGraphDocument>;
  deleteLoopGraph(projectId: string, loopId: string): Promise<boolean>;
  setLastActiveLoopGraph(projectId: string, loopId: string): Promise<void>;
  linkLoopGraphToSession(
    projectId: string,
    loopId: string,
    sessionId: string,
  ): Promise<LoopGraphDocument | null>;
  unlinkLoopGraphFromSession(
    projectId: string,
    loopId: string,
    sessionId: string,
  ): Promise<LoopGraphDocument | null>;
  compileLoopGraph(projectId: string, loopId: string): Promise<LoopCompileResult>;
  approveLoopSpec(
    projectId: string,
    loopId: string,
    spec: LoopSpec,
  ): Promise<LoopGraphDocument>;
  /**
   * Project-workflow preflight checklist — does not start a run.
   * Materials/branch optional; approval presence ≠ start authorization.
   */
  preflightLoopRun(
    projectId: string,
    loopId: string,
    options?: {
      specVersion?: string;
      branch?: string;
      materials?: import("./loop-task-materials.js").LoopTaskMaterial[];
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
  }>;
  /**
   * Host-side multi-type material ingest (xlsx/pdf via unzip/pdftotext).
   * Browser mock returns fail-closed for host-only formats.
   */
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
    material?: import("./loop-task-materials.js").LoopTaskMaterial;
  }>;
  /** DNS-pinned URL material ingest — failures are honest cards, not silent ok. */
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
    material?: import("./loop-task-materials.js").LoopTaskMaterial;
  }>;
  startLoopInstance(
    projectId: string,
    loopId: string,
    specVersion?: string,
    featureNodeId?: string,
    options?: {
      branch?: string;
      materials?: import("./loop-task-materials.js").LoopTaskMaterial[];
      skipPreflight?: boolean;
      forceImmediate?: boolean;
    },
  ): Promise<LoopGraphDocument>;
  /** Fire armed wall-clock schedules that are due → createRun. */
  fireDueLoopSchedules?(
    projectId: string,
    loopId: string,
  ): Promise<{ document: LoopGraphDocument; fired: string[] }>;
  startLoopInstanceWithParams(
    projectId: string,
    loopId: string,
    params: Record<string, unknown>,
    options?: { specVersion?: string; idempotencyKey?: string },
  ): Promise<LoopGraphDocument>;
  startLoopInstanceFromEvent(
    projectId: string,
    loopId: string,
    event: { eventId: string; eventType: string; payload?: Record<string, unknown> },
  ): Promise<LoopGraphDocument>;
  enqueueOfflineLoopEvent(
    projectId: string,
    loopId: string,
    event: { eventId: string; eventType: string; payload?: Record<string, unknown> },
  ): Promise<{
    outcome: "queued" | "dropped_duplicate";
    dedupeKey: string;
    queuedCount: number;
  }>;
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
  >;
  drainOfflineLoopEventQueue(
    projectId: string,
    options?: { max?: number },
  ): Promise<{ drained: number; failed: number; queuedRemaining: number }>;
  /**
   * Desktop recover/settle surface (read-only): connector ops queued for async
   * settle across a loop's instances, with catalog impl/live status so the UI
   * never presents a contract-tested / unconfigured connector as live.
   */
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
  >;
  /**
   * Settle one queued connector op through the shared production settle path
   * (loopback transport; fail-closed without credentials / RunBinding freeze).
   * Returns a redacted UI summary — never raw secrets.
   */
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
  }>;
  /**
   * Startup/reopen/manual recover+settle of offline Loop events + pending
   * connector ops. UI stays silent when summary.silentSuccess; otherwise show
   * a non-blocking bar with per-item retry/skip.
   */
  recoverAndSettleLoopOfflineQueue?(
    projectId: string,
    options?: {
      maxEvents?: number;
      maxConnectorSettles?: number;
      maxEventDrainPasses?: number;
      trigger?: "startup" | "reopen" | "manual";
      forceConnectorSettle?: boolean;
    },
  ): Promise<LoopOfflineAutoSettleSummary>;
  /** Last auto-settle summary for banners / Recover panel focus. */
  getLastLoopOfflineAutoSettleSummary?(
    projectId: string,
  ): Promise<LoopOfflineAutoSettleSummary | null>;
  restoreLoopInstanceFromCheckpoint(
    projectId: string,
    loopId: string,
    instanceId: string,
  ): Promise<LoopGraphDocument>;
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
  >;
  deriveDraftFromLoopInstance(
    projectId: string,
    loopId: string,
    instanceId: string,
  ): Promise<LoopGraphDocument>;
  pauseLoopInstance(
    projectId: string,
    loopId: string,
    instanceId: string,
  ): Promise<LoopGraphDocument>;
  cancelLoopInstance(
    projectId: string,
    loopId: string,
    instanceId: string,
  ): Promise<LoopGraphDocument>;
  resumeLoopInstance(
    projectId: string,
    loopId: string,
    instanceId: string,
  ): Promise<LoopGraphDocument>;
  resolveLoopHitl(
    projectId: string,
    loopId: string,
    instanceId: string,
    answers: LoopHitlAnswer[],
  ): Promise<LoopGraphDocument>;
  /** Toggle a duty checklist item on a running / HITL instance node. */
  patchLoopDutyProgress(
    projectId: string,
    loopId: string,
    instanceId: string,
    input: {
      nodeId: string;
      itemId: string;
      status: import("./loop-duty.js").LoopDutyItemStatus;
    },
  ): Promise<LoopGraphDocument>;
  /** Agent/user structural edits to the live runtime duty checklist. */
  mutateLoopDutyChecklist(
    projectId: string,
    loopId: string,
    instanceId: string,
    input: {
      nodeId: string;
      mutate: import("./loop-duty.js").LoopDutyChecklistMutateOp;
    },
  ): Promise<LoopGraphDocument>;
  getLoopInstanceEvents(
    projectId: string,
    loopId: string,
    instanceId: string,
  ): Promise<LoopInstanceEvent[]>;
  advanceLoopInstance(
    projectId: string,
    loopId: string,
    instanceId: string,
  ): Promise<LoopGraphDocument>;
  sendLoopAuthoringTurn(
    projectId: string,
    loopId: string,
    request: import("./loop-graph.js").LoopAuthoringTurnRequest,
  ): Promise<LoopGraphDocument>;
  /**
   * Electron/IPC-serializable loopback authoring (not live/paid).
   * `off` clears override → unconfigured provider fails closed.
   */
  setLoopAuthoringLoopbackMode(
    mode: "off" | "demo_edit",
  ): Promise<{ mode: "off" | "demo_edit"; live: false }>;
  /**
   * Explicit loopback·local_tools for Loop implement/verify (local file + test).
   * Not a live/paid model.
   */
  setLoopExecutionLoopbackMode(
    mode: "off" | "local_tools",
  ): Promise<{ mode: "off" | "local_tools"; live: false; label: string }>;
  answerLoopGoalClarification(
    projectId: string,
    loopId: string,
    answers: import("./loop-graph.js").LoopGoalClarificationAnswer[],
    options?: import("./loop-graph.js").LoopGoalClarificationOptions,
  ): Promise<LoopGraphDocument>;
  cancelLoopGoalClarification(projectId: string, loopId: string): Promise<LoopGraphDocument>;
  confirmLoopGoalContext(projectId: string, loopId: string): Promise<LoopGraphDocument>;
  acceptLoopGraphEditOffer(projectId: string, loopId: string): Promise<LoopGraphDocument>;
  dismissLoopGraphEditOffer(projectId: string, loopId: string): Promise<LoopGraphDocument>;
  undoLoopDraft(projectId: string, loopId: string): Promise<LoopGraphDocument>;
  redoLoopDraft(projectId: string, loopId: string): Promise<LoopGraphDocument>;
  setLoopComposerMode(
    projectId: string,
    loopId: string,
    mode: import("./loop-graph.js").LoopComposerMode,
  ): Promise<LoopGraphDocument>;
  ensureDiagramDesignSkill(projectId: string): Promise<EnsureDiagramDesignSkillResult>;
  getDiagramSkillPackStatus(projectId: string): Promise<DiagramSkillPackStatus>;
  getDiagramIndex(projectId: string): Promise<DiagramIndex>;
  listDiagrams(projectId: string): Promise<DiagramArtifactMeta[]>;
  getDiagram(projectId: string, diagramId: string): Promise<DiagramArtifact | null>;
  deleteDiagram(projectId: string, diagramId: string): Promise<boolean>;
  updateDiagramNotes(
    projectId: string,
    diagramId: string,
    input: UpdateDiagramNotesInput,
  ): Promise<DiagramNotesDocument>;
  chooseDiagramStyle(
    projectId: string,
    input: ChooseDiagramStyleInput,
  ): Promise<DiagramIndex>;
  generateDiagram(
    projectId: string,
    input: GenerateDiagramInput,
  ): Promise<DiagramArtifact>;
  listWireframePacks(projectId: string): Promise<WireframePackMeta[]>;
  getWireframePackIndex(projectId: string): Promise<WireframePackIndex>;
  getWireframePack(
    projectId: string,
    packId: string,
    version?: number,
  ): Promise<WireframePack | null>;
  generateWireframePack(
    projectId: string,
    input: GenerateWireframePackInput,
  ): Promise<WireframePack>;
  updateWireframePackDraft(
    projectId: string,
    packId: string,
    input: UpdateWireframePackDraftInput,
  ): Promise<WireframePack>;
  deleteWireframeScreen(
    projectId: string,
    packId: string,
    screenId: string,
  ): Promise<WireframePack>;
  freezeWireframePack(
    projectId: string,
    packId: string,
    input?: FreezeWireframePackInput,
  ): Promise<WireframePack>;
  buildImplementAgainstPackBrief(
    projectId: string,
    packId: string,
    input?: BuildImplementAgainstPackInput,
  ): Promise<ImplementAgainstPackBrief>;
  listWireframeGaps(projectId: string, packId: string): Promise<WireframeGap[]>;
  upsertWireframeGap(
    projectId: string,
    packId: string,
    input: UpsertWireframeGapInput,
  ): Promise<WireframeGap>;
  scanWireframeStructGaps(
    projectId: string,
    packId: string,
    input?: import("./ui-wireframe-pack.js").ScanWireframeStructGapsInput,
  ): Promise<WireframeGap[]>;
  bindWireframePackFeature(
    projectId: string,
    packId: string,
    featureId: string,
  ): Promise<WireframePack>;
  markWireframePackRealized(
    projectId: string,
    packId: string,
  ): Promise<WireframePack>;
  deleteWireframePack(projectId: string, packId: string): Promise<boolean>;
  getLabState(projectId: string): Promise<LabStateDocument>;
  upsertLabState(
    projectId: string,
    document: LabStateDocument,
  ): Promise<LabStateDocument>;
  getLabLaunchProfile(projectId: string): Promise<LabLaunchProfile>;
  listTheses(projectId: string): Promise<ThesisIndex>;
  getThesisSession(
    projectId: string,
    sessionId: string,
  ): Promise<FirstPrinciplesSession | null>;
  upsertThesisSession(
    projectId: string,
    session: FirstPrinciplesSession,
  ): Promise<FirstPrinciplesSession>;
  startFirstPrinciplesSession(
    request: StartFirstPrinciplesRequest,
  ): Promise<FirstPrinciplesSession>;
  answerFirstPrinciplesTurn(
    request: AnswerFirstPrinciplesRequest,
  ): Promise<FirstPrinciplesSession>;
  resolveFirstPrinciplesConflict(
    request: ResolveFirstPrinciplesConflictRequest,
  ): Promise<FirstPrinciplesSession>;
  writeFirstPrinciplesPlannedFeature(
    request: WriteFirstPrinciplesFeatureRequest,
  ): Promise<FirstPrinciplesFeatureWriteResult>;
  getReminderTimeline(projectId: string): Promise<ReminderTimelineDocument>;
  syncReminderTimeline(projectId: string): Promise<ReminderTimelineDocument>;
  reorderReminderItem(
    projectId: string,
    input: ReminderReorderInput,
  ): Promise<ReminderTimelineDocument>;
  acceptReminderEditOffer(projectId: string): Promise<ReminderTimelineDocument>;
  dismissReminderEditOffer(projectId: string): Promise<ReminderTimelineDocument>;
  setReminderMilestoneStatus(
    projectId: string,
    input: ReminderMilestoneCompleteInput,
  ): Promise<ReminderTimelineDocument>;
  sendReminderAuthoringTurn(
    projectId: string,
    request: ReminderAuthoringTurnRequest,
  ): Promise<ReminderAuthoringTurnResult>;
  setReminderComposerMode(
    projectId: string,
    mode: ReminderComposerMode,
  ): Promise<ReminderTimelineDocument>;
  applyReminderDayMutation(
    projectId: string,
    mutation: ReminderDayMutation,
  ): Promise<ReminderTimelineDocument>;
  getReminderSourceExcerpt(
    projectId: string,
    request: ReminderSourceExcerptRequest,
  ): Promise<ReminderSourceExcerptResult>;
  getTeamBoard(projectId: string): Promise<TeamBoardDocument>;
  saveTeamBoard(
    projectId: string,
    document: TeamBoardDocument,
  ): Promise<TeamBoardDocument>;
  runChatBoardDigest(
    projectId: string,
    request: RunChatBoardDigestRequest,
  ): Promise<RunChatBoardDigestResult>;
  /** Local Team Cooperation — workspace-persisted roster / claims / handoffs / decisions. */
  getTeamSnapshot(projectId: string): Promise<TeamSnapshot>;
  setActiveTeamPerson(projectId: string, personId: string): Promise<TeamSnapshot>;
  upsertRosterPerson(
    projectId: string,
    input: UpsertTeamPersonInput,
  ): Promise<TeamSnapshot>;
  removeRosterPerson(projectId: string, personId: string): Promise<TeamSnapshot>;
  claimNode(
    projectId: string,
    nodeId: string,
    personId?: string,
  ): Promise<TeamSnapshot>;
  markNodePlanned(projectId: string, nodeId: string): Promise<TeamSnapshot>;
  completeFeature(projectId: string, nodeId: string): Promise<TeamSnapshot>;
  submitAcceptance(projectId: string, nodeId: string): Promise<TeamSnapshot>;
  resolveAcceptance(
    projectId: string,
    input: {
      acceptanceId?: string;
      nodeId?: string;
      action: "accept" | "reject";
      reviewerNote?: string;
      acceptWithGap?: boolean;
    },
  ): Promise<TeamSnapshot>;
  endWork(projectId: string, input?: EndWorkInput): Promise<TeamSnapshot>;
  continueHandoff(
    projectId: string,
    handoffId: string,
    confirmOverwrite?: boolean,
  ): Promise<ContinueHandoffResult>;
  saveDecision(
    projectId: string,
    input: CreateDecisionInput,
  ): Promise<TeamSnapshot>;
  updateDecision(
    projectId: string,
    input: UpdateDecisionInput,
  ): Promise<TeamSnapshot>;
  deleteDecision(projectId: string, decisionId: string): Promise<TeamSnapshot>;
  createQuickIdea(
    projectId: string,
    input: CreateIdeaInput,
  ): Promise<TeamSnapshot>;
  importMeetingNotes(
    projectId: string,
    title: string,
    text: string,
  ): Promise<ImportMeetingNotesResult>;
  applyMeetingDraft(
    projectId: string,
    meetingId: string,
    acceptDecisionIds: string[],
    acceptNodeTempRefs: string[],
  ): Promise<TeamSnapshot>;
  getCollaborationDirectory(projectId: string): Promise<CollaborationDirectory>;
  getCollaborationChat(projectId: string): Promise<CollaborationChatDocument>;
  saveCollaborationChat(
    projectId: string,
    document: CollaborationChatDocument,
  ): Promise<CollaborationChatDocument>;
  runCollaborationAgentTurn(
    request: CollaborationAgentTurnRequest,
  ): Promise<CollaborationAgentTurnResult>;
  transcribeAudio(request: TranscribeAudioRequest): Promise<TranscribeAudioResult>;
}
