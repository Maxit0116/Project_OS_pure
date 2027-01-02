import type { ExecutorRegistry } from "../services/harness/executor-registry.js";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CurrentWorkStateSchema,
  type CurrentWorkState,
} from "../contracts/context.js";
import { ProjectGraphSchema } from "../contracts/graph.js";
import {
  HarnessRecordSchema,
  type HarnessRecord,
} from "../contracts/harness.js";
import { ProjectOSProjectSchema } from "../contracts/project.js";
import {
  ProjectDescriptionSchema,
  type ProjectDescription,
} from "../contracts/project-description.js";
import { ProjectOSSettingsSchema } from "../contracts/settings.js";
import { SemanticTreeSchema } from "../contracts/semantic-tree.js";
import { MapContentDocumentSchema } from "../contracts/map-content.js";
import type { WorkspaceGitStatus } from "../contracts/workspace-git.js";
import type { ListSkillsResult } from "../contracts/skills.js";
import type { AgentCatalogView } from "../contracts/agent-marketplace.js";
import type { SkillCatalogView } from "../contracts/skill-marketplace.js";
import type { McpCatalogView } from "../contracts/mcp-catalog.js";
import type { RulesCatalogView } from "../contracts/rules-marketplace.js";
import type { WorkflowCatalogView } from "../contracts/workflow-marketplace.js";
import type { StencilCatalogView } from "../contracts/stencil-marketplace.js";
import type { DemoScenario } from "../validation/index.js";
import {
  DemoResetSchema,
  DemoScenarioSchema,
} from "../validation/index.js";
import {
  type LoadedProjectOSWorkspace,
  ProjectOSWorkspaceStore,
} from "../persistence/index.js";
import {
  AgentAnswerResultSchema,
  AgentAskRequestSchema,
  type AgentAnswerResult,
  type AgentAskRequest,
} from "../contracts/agent-conversation.js";
import {
  RequestIntentSchema,
  type ExtractRequestIntentRequest,
  type RequestIntent,
} from "../contracts/request-intent.js";
import type { PromptRefinement } from "../contracts/prompt-refinement.js";
import type { RestoreApplyResult } from "../contracts/diff.js";
import type { VerificationRunResult } from "../contracts/exec-command.js";
import type { ModelGateway } from "../services/model-gateway/index.js";
import {
  type AgentRunEventPersistence,
  ProjectOSLocalApi,
} from "../services/index.js";
import type { LocalContextAssemblerDependency } from "../services/project-os-local-api.js";
import { cloneJson } from "../utils/json.js";
import { getSampleFileContent } from "./fixtures/sample-file-contents.js";
import authBugfixScenarioFixture from "./sample-projectos-fixtures/demo-scenarios/auth-bugfix.json" with { type: "json" };
import googleLoginScenarioFixture from "./sample-projectos-fixtures/demo-scenarios/google-login.json" with { type: "json" };
import currentWorkFixture from "./sample-projectos-fixtures/current-work.json" with { type: "json" };
import demoResetFixture from "./sample-projectos-fixtures/demo-reset.json" with { type: "json" };
import graphFixture from "./sample-projectos-fixtures/graph.json" with { type: "json" };
import authHarnessFixture from "./sample-projectos-fixtures/harness/err_auth_provider_callback.json" with { type: "json" };
import projectFixture from "./sample-projectos-fixtures/project.json" with { type: "json" };
import settingsFixture from "./sample-projectos-fixtures/settings.json" with { type: "json" };
import semanticTreeFixture from "./sample-projectos-fixtures/semantic-tree.json" with { type: "json" };
import mapContentFixture from "./sample-projectos-fixtures/map-content.json" with { type: "json" };
import {
  mockDeleteChatSession,
  mockGetChatSession,
  mockGetChatSessionIndex,
  mockListChatSessionHeads,
  mockRenameChatSession,
  mockSaveChatSessionContext,
  mockSetChatSessionArchived,
  mockSetChatSessionClassification,
  mockSetChatSessionPinned,
  mockSetLastActiveChatSession,
  mockUpsertChatSession,
} from "./mock-chat-session-store.js";
import {
  mockApplySuggestedSessionWorkspaces,
  mockGetSessionWorkspaceDoc,
  mockGetSessionWorkspacePrefs,
  mockInheritSessionWorkspaceFork,
  mockListSessionWorkspaceDocs,
  mockMatchChatSessionToWorkspace,
  mockMergeSessionWorkspaceGraphs,
  mockMutateSessionWorkspace,
  mockPruneSessionWorkspacesForSession,
  mockSetSessionWorkspacePrefs,
  mockSuggestSessionWorkspaces,
} from "./mock-session-workspace-store.js";
import {
  mockDeleteSpatialPin,
  mockGetSpatialPin,
  mockListSpatialPins,
  mockResolveSpatialPins,
  mockUpsertSpatialPin,
} from "./mock-spatial-pin-store.js";
import {
  mockCreateSpatialCaptureFolder,
  mockDeleteSpatialCaptureFolder,
  mockDeleteSpatialCaptureSession,
  mockGetSpatialCaptureSession,
  mockListSpatialCaptureFolders,
  mockListSpatialCaptureSessions,
  mockMergeSpatialCaptureFolders,
  mockPlaceSpatialCaptureSession,
  mockRenameSpatialCaptureFolder,
  mockSuggestCaptureVersionTitle,
  mockUpsertSpatialCaptureSession,
} from "./mock-spatial-capture-session-store.js";
import {
  mockAcceptLoopGraphEditOffer,
  mockAdvanceLoopInstance,
  mockAnswerLoopGoalClarification,
  mockApproveLoopSpec,
  mockCancelLoopGoalClarification,
  mockCompileLoopGraph,
  mockConfirmLoopGoalContext,
  mockCreateLoopGraph,
  mockDeleteLoopGraph,
  mockDismissLoopGraphEditOffer,
  mockGetLoopGraph,
  mockGetLoopGraphIndex,
  mockGetLoopInstanceEvents,
  mockLinkLoopGraphToSession,
  mockListLoopGraphs,
  mockCancelLoopInstance,
  mockDeriveDraftFromLoopInstance,
  mockListLoopRunHistory,
  mockPauseLoopInstance,
  mockResolveLoopHitl,
  mockPatchLoopDutyProgress,
  mockMutateLoopDutyChecklist,
  mockRestoreLoopInstanceFromCheckpoint,
  mockResumeLoopInstance,
  mockSendLoopAuthoringTurn,
  mockSetLastActiveLoopGraph,
  mockSetLoopComposerMode,
  mockStartLoopInstance,
  mockStartLoopInstanceFromEvent,
  mockStartLoopInstanceWithParams,
  mockUndoLoopDraft,
  mockRedoLoopDraft,
  mockUnlinkLoopGraphFromSession,
  mockUpsertLoopGraph,
} from "./mock-loop-graph-store.js";
import {
  mockAcceptReminderEditOffer,
  mockDismissReminderEditOffer,
  mockGetReminderTimeline,
  mockSendReminderAuthoringTurn,
  mockSetReminderComposerMode,
  mockSyncReminderTimeline,
} from "./mock-reminder-graph-store.js";
import type {
  ReminderAuthoringTurnRequest,
  ReminderAuthoringTurnResult,
  ReminderComposerMode,
  ReminderTimelineDocument,
} from "../contracts/reminder-graph.js";
import type {
  LoopAuthoringTurnRequest,
  LoopCompileResult,
  LoopComposerMode,
  LoopGoalClarificationAnswer,
  LoopGraphDocument,
  LoopGraphHead,
  LoopGraphIndex,
  LoopHitlAnswer,
  LoopInstanceEvent,
  LoopSpec,
} from "../contracts/loop-graph.js";
import type {
  ChatSessionHead,
  ChatSessionIndex,
  ChatSessionRecord,
} from "../contracts/chat-session.js";
import type {
  LocationHint,
  ResolvedSpatialPin,
  SpatialPin,
  SpatialPinHead,
} from "../contracts/spatial-pin.js";
import {
  buildForkedChatSession,
  deriveSessionContextDigest,
  messagesThroughFork,
} from "../contracts/chat-session-context.js";
import { summarizeChatSessionContextForRecord } from "../services/chat-session-title-summarize.js";

export const MOCK_SAMPLE_WORKSPACE_ROOT = "mock://sample-graph-saas";
export const MOCK_FIXTURE_MODEL_PROFILE_ID = "mock-fixture";
const MOCK_CONTEXT_HASH = `sha256:${"0".repeat(64)}`;

export interface MockProjectOSApiClientOptions {
  workspace?: LoadedProjectOSWorkspace;
  runEventPersistence?: AgentRunEventPersistence;
  localContextAssembler?: LocalContextAssemblerDependency;
  modelGateway?: ModelGateway;
  executors?: ExecutorRegistry;
  /** Opt-in Path A AgentToolLoop executor (AG-02). */
  enableToolLoop?: boolean;
  toolLoopResolveModel?: import("../services/project-os-local-api.js").ProjectOSLocalApiOptions["toolLoopResolveModel"];
  /** Opt-in Path C Dual-Engine executors (V8-3). */
  enableCodingEngines?: boolean;
  codingEngineSelector?: import("../services/project-os-local-api.js").ProjectOSLocalApiOptions["codingEngineSelector"];
  codingEngineSessions?: import("../services/project-os-local-api.js").ProjectOSLocalApiOptions["codingEngineSessions"];
  codingApprovalTimeoutMs?: number;
}

export class MockProjectOSApiClient extends ProjectOSLocalApi {
  private readonly mockIntents = new Map<string, RequestIntent>();

  constructor(options: MockProjectOSApiClientOptions = {}) {
    super({
      sampleWorkspaceRoot: options.workspace?.workspaceRoot ?? MOCK_SAMPLE_WORKSPACE_ROOT,
      workspaceStore: new InMemoryProjectOSWorkspaceStore(
        options.workspace ?? createMockSampleWorkspace(),
      ),
      runEventPersistence: options.runEventPersistence ?? "memory",
      agentMemoryRoot: join(tmpdir(), "projectos-mock-agent-memory"),
      ...(options.localContextAssembler
        ? { localContextAssembler: options.localContextAssembler }
        : {}),
      ...(options.modelGateway ? { modelGateway: options.modelGateway } : {}),
      ...(options.executors ? { executors: options.executors } : {}),
      ...(options.enableToolLoop ? { enableToolLoop: true } : {}),
      ...(options.toolLoopResolveModel
        ? { toolLoopResolveModel: options.toolLoopResolveModel }
        : {}),
      ...(options.enableCodingEngines ? { enableCodingEngines: true } : {}),
      ...(options.codingEngineSelector
        ? { codingEngineSelector: options.codingEngineSelector }
        : {}),
      ...(options.codingEngineSessions
        ? { codingEngineSessions: options.codingEngineSessions }
        : {}),
      ...(options.codingApprovalTimeoutMs !== undefined
        ? { codingApprovalTimeoutMs: options.codingApprovalTimeoutMs }
        : {}),
    });
  }

  override async getWorkspaceGitStatus(_projectId: string): Promise<WorkspaceGitStatus> {
    return {
      branch: null,
      dirty: false,
      error: "Git status is unavailable in the browser mock workspace.",
    };
  }

  override async listSkills(projectId: string): Promise<ListSkillsResult> {
    this.requireLoadedWorkspace(projectId);
    return {
      skills: [
        {
          id: "payment-reconciliation",
          name: "支付对账",
          description: "核对支付流水与订单金额是否一致。",
          rootPath: `${MOCK_SAMPLE_WORKSPACE_ROOT}/.projectos/skills/payment-reconciliation`,
          skillFilePath: `${MOCK_SAMPLE_WORKSPACE_ROOT}/.projectos/skills/payment-reconciliation/SKILL.md`,
        },
        {
          id: "docs-search",
          name: "文档检索",
          description: "检索项目文档并返回相关段落。",
          rootPath: `${MOCK_SAMPLE_WORKSPACE_ROOT}/.projectos/skills/docs-search`,
          skillFilePath: `${MOCK_SAMPLE_WORKSPACE_ROOT}/.projectos/skills/docs-search/SKILL.md`,
        },
      ],
    };
  }

  override async listAgentCatalog(projectId: string): Promise<AgentCatalogView> {
    this.requireLoadedWorkspace(projectId);
    return mockEmptyCatalogView();
  }

  override async listSkillCatalog(projectId: string): Promise<SkillCatalogView> {
    this.requireLoadedWorkspace(projectId);
    return mockEmptyCatalogView();
  }

  override async listMcpCatalog(projectId: string): Promise<McpCatalogView> {
    this.requireLoadedWorkspace(projectId);
    return mockEmptyCatalogView();
  }

  override async listRulesCatalog(projectId: string): Promise<RulesCatalogView> {
    this.requireLoadedWorkspace(projectId);
    return mockEmptyCatalogView();
  }

  override async listWorkflowCatalog(projectId: string): Promise<WorkflowCatalogView> {
    this.requireLoadedWorkspace(projectId);
    return mockEmptyCatalogView();
  }

  override async listStencilCatalog(projectId: string): Promise<StencilCatalogView> {
    this.requireLoadedWorkspace(projectId);
    return mockEmptyCatalogView();
  }

  override async listInstalledRulesPackIds(projectId: string): Promise<string[]> {
    this.requireLoadedWorkspace(projectId);
    return [];
  }

  override async listInstalledWorkflowListingIds(projectId: string): Promise<string[]> {
    this.requireLoadedWorkspace(projectId);
    return [];
  }

  override async listInstalledStencilListingIds(projectId: string): Promise<string[]> {
    this.requireLoadedWorkspace(projectId);
    return [];
  }

  override async getFileContent(_projectId: string, path: string): Promise<string> {
    return getSampleFileContent(path);
  }

  override async writeFileContent(_projectId: string, path: string, content: string): Promise<void> {
    void path
    void content
  }

  override async askAgent(request: AgentAskRequest): Promise<AgentAnswerResult> {
    const parsed = AgentAskRequestSchema.parse(request);
    // Runtime selection must hit LocalApi model-profile checks (SH-2).
    if (
      parsed.executorSelection?.kind === "runtime" ||
      (await this.mockHasConfiguredModel(parsed.projectId))
    ) {
      return super.askAgent(parsed);
    }
    const graph = await this.getProjectGraph(parsed.projectId);
    const zh = /[\u3400-\u9fff]/u.test(parsed.question);
    let answer: string;
    if (parsed.scope.kind === "node" || parsed.scope.kind === "file") {
      const nodeId = parsed.scope.nodeId;
      const node = graph.nodes.find((item) => item.id === nodeId);
      const name = node?.name ?? nodeId;
      const summary =
        node?.summary?.trim() ||
        node?.description?.trim() ||
        node?.responsibility?.trim() ||
        (zh ? "这个节点还没有摘要。" : "This node has no summary yet.");
      const summaryText = summary.replace(/[。.]$/u, "");
      answer = zh
        ? `「${name}」：${summaryText}。这是浏览器 mock 根据当前节点写出的说明，不是实时模型回答。地图节点字段没有被改动。`
        : `"${name}": ${summaryText}. This browser mock described the current node; it is not a live model answer. Map node fields were not changed.`;
    } else {
      answer = zh
        ? `当前是整个项目范围。这是浏览器 mock 的回答，不是实时模型。问题：${parsed.question}`
        : `This is a whole-project mock answer, not a live model. Question: ${parsed.question}`;
    }
    return AgentAnswerResultSchema.parse({
      id: `mock_ask_${Date.now().toString(36)}`,
      projectId: parsed.projectId,
      scope: parsed.scope,
      answer,
      backend: "model",
      modelProfileId: MOCK_FIXTURE_MODEL_PROFILE_ID,
      contextBundleHash: MOCK_CONTEXT_HASH,
      contextSummary: {
        files: [],
        synopsisPresent: true,
        bundleHash: MOCK_CONTEXT_HASH,
      },
      responseLanguage: {
        tag: zh ? "zh" : "en",
        source: "detected",
        validation: "not_checkable",
      },
      createdAt: new Date().toISOString(),
    });
  }

  override async extractRequestIntent(
    request: ExtractRequestIntentRequest,
  ): Promise<RequestIntent> {
    // Runtime executor paths (SH-2) and configured-model paths need LocalApi
    // durable intent + refinement registration. The browser mock draft below
    // skips that and cannot confirmExecution.
    if (
      request.executorSelection?.kind === "runtime" ||
      (await this.mockHasConfiguredModel(request.projectId))
    ) {
      return super.extractRequestIntent(request);
    }
    const graph = await this.getProjectGraph(request.projectId);
    const nodeId = request.nodeId ?? graph.nodes[0]?.id ?? "project";
    const node = graph.nodes.find((item) => item.id === nodeId);
    const intent = RequestIntentSchema.parse({
      version: "0.1.0",
      id: `mock_intent_${Date.now().toString(36)}`,
      projectId: request.projectId,
      rawRequest: request.rawRequest,
      goal: request.rawRequest,
      kind: "change",
      entryNodeId: nodeId,
      touches: [
        {
          nodeId,
          reason: node
            ? `Apply the requested change on ${node.name}`
            : "Apply the requested change on the selected node",
          allow: { editExisting: true, addParts: true, deletePartIds: [] },
        },
      ],
      structuralEffects: [],
      assumptions: [
        "Browser mock drafted this intent without a live model.",
      ],
      outOfScope: ["Live model planning"],
      acceptance: ["The selected node change is confirmed before any write."],
      questions: [],
      executorSelection: request.executorSelection ?? {
        kind: "model",
        modelProfileId: MOCK_FIXTURE_MODEL_PROFILE_ID,
      },
      baseGraphHash: "sha256:mock-graph",
      revision: 1,
      status: "draft",
    });
    this.mockIntents.set(intent.id, intent);
    return intent;
  }

  override async approveRequestIntent(
    projectId: string,
    intentId: string,
    expectedRevision: number,
    answers: Array<{ questionId: string; answer: string; selectedOptionId?: string }> = [],
  ): Promise<RequestIntent> {
    const current = this.mockIntents.get(intentId);
    if (!current) {
      return super.approveRequestIntent(projectId, intentId, expectedRevision, answers);
    }
    if (current.projectId !== projectId || current.revision !== expectedRevision) {
      throw new Error("Intent changed before approval");
    }
    const approved = RequestIntentSchema.parse({
      ...current,
      status: "approved",
      approvalHash: `sha256:${"1".repeat(64)}`,
      approvedAt: new Date().toISOString(),
    });
    this.mockIntents.set(intentId, approved);
    return approved;
  }

  override async prepareIntentExecution(
    projectId: string,
    intentId: string,
  ): Promise<PromptRefinement> {
    const intent = this.mockIntents.get(intentId);
    if (!intent) {
      return super.prepareIntentExecution(projectId, intentId);
    }
    // Runtime-backed intents must stay on LocalApi's refinement registry so
    // confirmExecution can bind the scripted/dev executor. refinePrompt yields
    // ref_generic_* scenario ids that are not executable here.
    if (intent.executorSelection?.kind === "runtime") {
      return super.prepareIntentExecution(projectId, intentId);
    }
    return this.refinePrompt({
      projectId,
      ...(intent.entryNodeId ? { nodeId: intent.entryNodeId } : {}),
      rawPrompt: intent.rawRequest,
    });
  }

  private async mockHasConfiguredModel(projectId: string): Promise<boolean> {
    const settings = await this.getSettings(projectId);
    return settings.modelProfiles.some((profile) => profile.id.trim().length > 0);
  }

  override getCurrentWork(projectId: string): Promise<CurrentWorkState> {
    return super.getCurrentWork(projectId);
  }

  override getProjectDescription(projectId: string): Promise<ProjectDescription> {
    return super.getProjectDescription(projectId);
  }

  override updateProjectDescription(
    projectId: string,
    conciseDescription: string,
  ): Promise<ProjectDescription> {
    return super.updateProjectDescription(projectId, conciseDescription);
  }

  override async ensureCodeFileUnderstanding(
    projectId: string,
    path: string,
  ): Promise<import("../contracts/code-file-understanding.js").CodeFileUnderstandingEntry> {
    const workspace = this.requireLoadedWorkspace(projectId);
    const content = await this.getFileContent(projectId, path);
    const { hashFileContent } = await import(
      "../services/code-file-understanding-service.js"
    );
    const {
      findCodeFileUnderstandingEntry,
      readCodeFileUnderstandingDocument,
      upsertCodeFileUnderstandingEntry,
      writeCodeFileUnderstandingDocument,
    } = await import("../services/code-file-understanding-store.js");
    const contentHash = hashFileContent(content);
    const document = readCodeFileUnderstandingDocument(
      workspace.workspaceRoot,
      projectId,
    );
    const cached = findCodeFileUnderstandingEntry(document, path);
    if (cached && cached.contentHash === contentHash) {
      return cached;
    }
    const basename = path.split(/[/\\]/).pop() ?? path;
    const entry = {
      path,
      description: `${basename} participates in the sample architecture as a linked source file. Callers and imports from the local graph define its boundary; it does not own unrelated product surfaces.`,
      role: `Owns the ${basename} module surface for this component.`,
      contentHash,
      updatedAt: new Date().toISOString(),
      source: "llm" as const,
    };
    writeCodeFileUnderstandingDocument(
      workspace.workspaceRoot,
      upsertCodeFileUnderstandingEntry(document, entry),
    );
    return entry;
  }

  override runVerification(runId: string): Promise<VerificationRunResult> {
    return super.runVerification(runId);
  }

  override restoreApplyBackup(projectId: string, backupId: string): Promise<RestoreApplyResult> {
    return super.restoreApplyBackup(projectId, backupId);
  }

  override undoGreenfieldInitialization(projectId: string, runId: string): Promise<RestoreApplyResult> {
    return super.undoGreenfieldInitialization(projectId, runId);
  }

  override consumeFallbackNotice(projectId: string): Promise<string | undefined> {
    return super.consumeFallbackNotice(projectId);
  }

  override listSpatialPins(projectId: string): Promise<SpatialPinHead[]> {
    return Promise.resolve(mockListSpatialPins(projectId));
  }

  override getSpatialPin(
    projectId: string,
    pinId: string,
  ): Promise<SpatialPin | null> {
    return Promise.resolve(mockGetSpatialPin(projectId, pinId));
  }

  override upsertSpatialPin(
    projectId: string,
    pin: SpatialPin,
  ): Promise<SpatialPin> {
    return Promise.resolve(mockUpsertSpatialPin(projectId, pin));
  }

  override deleteSpatialPin(projectId: string, pinId: string): Promise<boolean> {
    return Promise.resolve(mockDeleteSpatialPin(projectId, pinId));
  }

  override resolveSpatialPins(
    projectId: string,
    locationHint: LocationHint,
  ): Promise<ResolvedSpatialPin[]> {
    return Promise.resolve(mockResolveSpatialPins(projectId, locationHint));
  }

  override saveSpatialPinSnapshot(
    projectId: string,
    pinId: string,
    _pngBase64: string,
  ): Promise<{ snapshotAssetPath: string }> {
    const snapshotAssetPath = `.projectos/spatial-pins/assets/${pinId}.png`;
    const existing = mockGetSpatialPin(projectId, pinId);
    if (existing) {
      mockUpsertSpatialPin(projectId, {
        ...existing,
        composer: { ...existing.composer, snapshotAssetPath },
      });
    }
    return Promise.resolve({ snapshotAssetPath });
  }

  override listSpatialCaptureSessions(projectId: string) {
    return Promise.resolve(mockListSpatialCaptureSessions(projectId));
  }

  override getSpatialCaptureSession(projectId: string, sessionId: string) {
    return Promise.resolve(mockGetSpatialCaptureSession(projectId, sessionId));
  }

  override upsertSpatialCaptureSession(
    projectId: string,
    session: import("../contracts/spatial-capture-session.js").SpatialCaptureSession,
  ) {
    return Promise.resolve(mockUpsertSpatialCaptureSession(projectId, session));
  }

  override deleteSpatialCaptureSession(projectId: string, sessionId: string) {
    return Promise.resolve(mockDeleteSpatialCaptureSession(projectId, sessionId));
  }

  override listSpatialCaptureFolders(projectId: string) {
    return Promise.resolve(mockListSpatialCaptureFolders(projectId));
  }

  override placeSpatialCaptureSession(
    projectId: string,
    sessionId: string,
    placement: import("../contracts/spatial-capture-session.js").SpatialCapturePlacement,
  ) {
    return Promise.resolve(
      mockPlaceSpatialCaptureSession(projectId, sessionId, placement),
    );
  }

  override createSpatialCaptureFolder(projectId: string, name: string) {
    return Promise.resolve(mockCreateSpatialCaptureFolder(projectId, name));
  }

  override renameSpatialCaptureFolder(
    projectId: string,
    folderId: string,
    name: string,
  ) {
    return Promise.resolve(
      mockRenameSpatialCaptureFolder(projectId, folderId, name),
    );
  }

  override deleteSpatialCaptureFolder(
    projectId: string,
    folderId: string,
    options: import("../contracts/spatial-capture-session.js").DeleteSpatialCaptureFolderOptions = {
      cascade: false,
    },
  ) {
    return Promise.resolve(
      mockDeleteSpatialCaptureFolder(projectId, folderId, options),
    );
  }

  override mergeSpatialCaptureFolders(
    projectId: string,
    sourceFolderId: string,
    targetFolderId: string,
    options: import("../contracts/spatial-capture-session.js").MergeSpatialCaptureFoldersOptions = {},
  ) {
    return Promise.resolve(
      mockMergeSpatialCaptureFolders(
        projectId,
        sourceFolderId,
        targetFolderId,
        options,
      ),
    );
  }

  override suggestCaptureVersionTitle(
    projectId: string,
    target: { folderId: string } | { folderName: string },
  ) {
    return Promise.resolve(mockSuggestCaptureVersionTitle(projectId, target));
  }

  override saveSpatialCaptureBackdrop(
    projectId: string,
    sessionId: string,
    _pngBase64: string,
  ): Promise<{ backdropAssetPath: string }> {
    const backdropAssetPath = `.projectos/spatial-captures/assets/${sessionId}-backdrop.png`;
    const existing = mockGetSpatialCaptureSession(projectId, sessionId);
    if (existing) {
      mockUpsertSpatialCaptureSession(projectId, {
        ...existing,
        backdropAssetPath,
        updatedAt: new Date().toISOString(),
      });
    }
    return Promise.resolve({ backdropAssetPath });
  }

  override readProjectAssetBase64(
    _projectId: string,
    _relativePath: string,
  ): Promise<{ base64: string; mimeType: string } | null> {
    // 1x1 transparent PNG
    return Promise.resolve({
      base64:
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      mimeType: "image/png",
    });
  }

  override listLoopGraphs(projectId: string): Promise<LoopGraphHead[]> {
    return Promise.resolve(mockListLoopGraphs(projectId));
  }

  override getLoopGraphIndex(projectId: string): Promise<LoopGraphIndex> {
    return Promise.resolve(mockGetLoopGraphIndex(projectId));
  }

  override getReminderTimeline(projectId: string): Promise<ReminderTimelineDocument> {
    return Promise.resolve(mockGetReminderTimeline(projectId));
  }

  override syncReminderTimeline(projectId: string): Promise<ReminderTimelineDocument> {
    return Promise.resolve(mockSyncReminderTimeline(projectId));
  }

  override sendReminderAuthoringTurn(
    projectId: string,
    request: ReminderAuthoringTurnRequest,
  ): Promise<ReminderAuthoringTurnResult> {
    return mockSendReminderAuthoringTurn(projectId, request);
  }

  override acceptReminderEditOffer(projectId: string): Promise<ReminderTimelineDocument> {
    return Promise.resolve(mockAcceptReminderEditOffer(projectId));
  }

  override dismissReminderEditOffer(projectId: string): Promise<ReminderTimelineDocument> {
    return Promise.resolve(mockDismissReminderEditOffer(projectId));
  }

  override setReminderComposerMode(
    projectId: string,
    mode: ReminderComposerMode,
  ): Promise<ReminderTimelineDocument> {
    return Promise.resolve(mockSetReminderComposerMode(projectId, mode));
  }

  override getLoopGraph(
    projectId: string,
    loopId: string,
  ): Promise<LoopGraphDocument | null> {
    return Promise.resolve(mockGetLoopGraph(projectId, loopId));
  }

  override upsertLoopGraph(
    projectId: string,
    document: LoopGraphDocument,
  ): Promise<LoopGraphDocument> {
    return Promise.resolve(mockUpsertLoopGraph(projectId, document));
  }

  override createLoopGraph(
    projectId: string,
    title?: string,
  ): Promise<LoopGraphDocument> {
    return Promise.resolve(mockCreateLoopGraph(projectId, title));
  }

  override deleteLoopGraph(projectId: string, loopId: string): Promise<boolean> {
    return Promise.resolve(mockDeleteLoopGraph(projectId, loopId));
  }

  override setLastActiveLoopGraph(projectId: string, loopId: string): Promise<void> {
    mockSetLastActiveLoopGraph(projectId, loopId);
    return Promise.resolve();
  }

  override linkLoopGraphToSession(
    projectId: string,
    loopId: string,
    sessionId: string,
  ): Promise<LoopGraphDocument | null> {
    return Promise.resolve(mockLinkLoopGraphToSession(projectId, loopId, sessionId));
  }

  override unlinkLoopGraphFromSession(
    projectId: string,
    loopId: string,
    sessionId: string,
  ): Promise<LoopGraphDocument | null> {
    return Promise.resolve(
      mockUnlinkLoopGraphFromSession(projectId, loopId, sessionId),
    );
  }

  override compileLoopGraph(
    projectId: string,
    loopId: string,
  ): Promise<LoopCompileResult> {
    return Promise.resolve(mockCompileLoopGraph(projectId, loopId));
  }

  override approveLoopSpec(
    projectId: string,
    loopId: string,
    spec: LoopSpec,
  ): Promise<LoopGraphDocument> {
    return Promise.resolve(mockApproveLoopSpec(projectId, loopId, spec));
  }

  override async preflightLoopRun(
    _projectId: string,
    _loopId: string,
    _options?: {
      specVersion?: string;
      branch?: string;
      materials?: import("../contracts/loop-task-materials.js").LoopTaskMaterial[];
    },
  ): Promise<import("../services/loop-run-preflight.js").LoopPreflightResult> {
    // Browser mock has no LocalApi document — honest empty checklist, not a fake pass.
    return {
      ok: false,
      canStart: false,
      items: [
        {
          id: "pf_mock_host",
          severity: "blocker",
          code: "no_approved_spec",
          message:
            "preflightLoopRun requires Electron LocalApi host — browser mock cannot certify run readiness",
        },
      ],
    };
  }

  override async ingestLoopTaskMaterial(
    _projectId: string,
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
  ): Promise<import("../services/loop-material-ingest.js").IngestLoopMaterialResult> {
    // Node/vitest mock can run parsers; real browser without host still fails inside ingest.
    const { ingestLoopTaskMaterial } = await import(
      "../services/loop-material-ingest.js"
    );
    let bytes: Buffer;
    try {
      bytes = Buffer.from(input.bytesBase64, "base64");
    } catch {
      return { ok: false, error: "Invalid bytesBase64" };
    }
    return ingestLoopTaskMaterial({
      fileName: input.fileName,
      ...(input.mimeType ? { mimeType: input.mimeType } : {}),
      bytes: new Uint8Array(bytes),
      ...(input.materialId ? { materialId: input.materialId } : {}),
      ...(input.xlsxSelection ? { xlsxSelection: input.xlsxSelection } : {}),
      ...(input.pdfSelection ? { pdfSelection: input.pdfSelection } : {}),
    });
  }

  override async ingestLoopUrlMaterial(
    _projectId: string,
    input: {
      url: string;
      materialId?: string;
      title?: string;
    },
  ): Promise<import("../services/loop-material-ingest.js").IngestLoopMaterialResult> {
    const { ingestLoopUrlMaterial } = await import(
      "../services/loop-material-ingest.js"
    );
    return ingestLoopUrlMaterial({
      url: input.url,
      ...(input.materialId ? { materialId: input.materialId } : {}),
      ...(input.title ? { title: input.title } : {}),
    });
  }

  override startLoopInstance(
    projectId: string,
    loopId: string,
    specVersion?: string,
    _featureNodeId?: string,
    _options?: {
      branch?: string;
      materials?: import("../contracts/loop-task-materials.js").LoopTaskMaterial[];
      skipPreflight?: boolean;
    },
  ): Promise<LoopGraphDocument> {
    return Promise.resolve(mockStartLoopInstance(projectId, loopId, specVersion));
  }

  override startLoopInstanceWithParams(
    projectId: string,
    loopId: string,
    params: Record<string, unknown>,
    options?: { specVersion?: string; idempotencyKey?: string },
  ): Promise<LoopGraphDocument> {
    return Promise.resolve(
      mockStartLoopInstanceWithParams(projectId, loopId, params, options),
    );
  }

  override startLoopInstanceFromEvent(
    projectId: string,
    loopId: string,
    event: { eventId: string; eventType: string; payload?: Record<string, unknown> },
  ): Promise<LoopGraphDocument> {
    return Promise.resolve(mockStartLoopInstanceFromEvent(projectId, loopId, event));
  }

  override enqueueOfflineLoopEvent(
    _projectId: string,
    _loopId: string,
    event: { eventId: string; eventType: string; payload?: Record<string, unknown> },
  ): Promise<{
    outcome: "queued" | "dropped_duplicate";
    dedupeKey: string;
    queuedCount: number;
  }> {
    return Promise.resolve({
      outcome: "queued",
      dedupeKey: `event:${event.eventType}:${event.eventId}`,
      queuedCount: 1,
    });
  }

  override listOfflineLoopEventQueue(_projectId: string): Promise<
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
    return Promise.resolve([]);
  }

  override drainOfflineLoopEventQueue(
    _projectId: string,
    _options?: { max?: number },
  ): Promise<{ drained: number; failed: number; queuedRemaining: number }> {
    return Promise.resolve({ drained: 0, failed: 0, queuedRemaining: 0 });
  }

  override listPendingLoopConnectorOps(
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
    return Promise.resolve([]);
  }

  override settleLoopConnectorOp(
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
    return Promise.resolve({
      ok: false,
      vendorId: "unknown",
      capabilityId: "unknown",
      code: "unconfigured",
      message: "No connector configured in mock mode",
      pendingRemaining: 0,
    });
  }

  override restoreLoopInstanceFromCheckpoint(
    projectId: string,
    loopId: string,
    instanceId: string,
  ): Promise<LoopGraphDocument> {
    return Promise.resolve(
      mockRestoreLoopInstanceFromCheckpoint(projectId, loopId, instanceId),
    );
  }

  override listLoopRunHistory(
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
    return Promise.resolve(mockListLoopRunHistory(projectId, loopId));
  }

  override deriveDraftFromLoopInstance(
    projectId: string,
    loopId: string,
    instanceId: string,
  ): Promise<LoopGraphDocument> {
    return Promise.resolve(
      mockDeriveDraftFromLoopInstance(projectId, loopId, instanceId),
    );
  }

  override pauseLoopInstance(
    projectId: string,
    loopId: string,
    instanceId: string,
  ): Promise<LoopGraphDocument> {
    return Promise.resolve(mockPauseLoopInstance(projectId, loopId, instanceId));
  }

  override cancelLoopInstance(
    projectId: string,
    loopId: string,
    instanceId: string,
  ): Promise<LoopGraphDocument> {
    return Promise.resolve(mockCancelLoopInstance(projectId, loopId, instanceId));
  }

  override resumeLoopInstance(
    projectId: string,
    loopId: string,
    instanceId: string,
  ): Promise<LoopGraphDocument> {
    return Promise.resolve(mockResumeLoopInstance(projectId, loopId, instanceId));
  }

  override resolveLoopHitl(
    projectId: string,
    loopId: string,
    instanceId: string,
    answers: LoopHitlAnswer[],
  ): Promise<LoopGraphDocument> {
    return Promise.resolve(
      mockResolveLoopHitl(projectId, loopId, instanceId, answers),
    );
  }

  override patchLoopDutyProgress(
    projectId: string,
    loopId: string,
    instanceId: string,
    input: {
      nodeId: string;
      itemId: string;
      status: import("../contracts/loop-graph.js").LoopDutyItemStatus;
    },
  ): Promise<LoopGraphDocument> {
    return Promise.resolve(
      mockPatchLoopDutyProgress(projectId, loopId, instanceId, input),
    );
  }

  override mutateLoopDutyChecklist(
    projectId: string,
    loopId: string,
    instanceId: string,
    input: {
      nodeId: string;
      mutate: import("../contracts/loop-graph.js").LoopDutyChecklistMutateOp;
    },
  ): Promise<LoopGraphDocument> {
    return Promise.resolve(
      mockMutateLoopDutyChecklist(projectId, loopId, instanceId, input),
    );
  }

  override getLoopInstanceEvents(
    projectId: string,
    loopId: string,
    instanceId: string,
  ): Promise<LoopInstanceEvent[]> {
    return Promise.resolve(
      mockGetLoopInstanceEvents(projectId, loopId, instanceId),
    );
  }

  override advanceLoopInstance(
    projectId: string,
    loopId: string,
    instanceId: string,
  ): Promise<LoopGraphDocument> {
    return Promise.resolve(mockAdvanceLoopInstance(projectId, loopId, instanceId));
  }

  override async sendLoopAuthoringTurn(
    projectId: string,
    loopId: string,
    request: LoopAuthoringTurnRequest,
  ): Promise<LoopGraphDocument> {
    // useProvider:true must not silently heuristic-pretend AI in the browser mock.
    if (request.useProvider === true) {
      throw new Error(
        "Provider authoring is not available in the browser mock without a LocalApi ModelGateway / loopback complete. Refusing silent heuristic fallback. Use Electron LocalApi or omit useProvider for honest heuristics.",
      );
    }
    return mockSendLoopAuthoringTurn(projectId, loopId, request);
  }

  override async setLoopExecutionLoopbackMode(
    _mode: "off" | "local_tools",
  ): Promise<{ mode: "off" | "local_tools"; live: false; label: string }> {
    throw new Error(
      "setLoopExecutionLoopbackMode requires Electron LocalApi host (loopback·local_tools).",
    );
  }

  override async setLoopAuthoringLoopbackMode(
    mode: "off" | "demo_edit",
  ): Promise<{ mode: "off" | "demo_edit"; live: false }> {
    // Browser mock has no LocalApi host — loopback injection is Electron-only.
    if (mode === "off") return { mode: "off", live: false };
    throw new Error(
      "setLoopAuthoringLoopbackMode requires Electron LocalApi host (loopback·not live).",
    );
  }

  override answerLoopGoalClarification(
    projectId: string,
    loopId: string,
    answers: LoopGoalClarificationAnswer[],
    options?: import("../contracts/loop-graph.js").LoopGoalClarificationOptions,
  ): Promise<LoopGraphDocument> {
    if (options?.useProvider === true) {
      return Promise.reject(
        new Error(
          "Provider authoring is not available in the browser mock without a LocalApi ModelGateway / loopback complete. Refusing silent heuristic fallback. Use Electron LocalApi or omit useProvider for honest heuristics.",
        ),
      );
    }
    return Promise.resolve(mockAnswerLoopGoalClarification(projectId, loopId, answers));
  }

  override cancelLoopGoalClarification(
    projectId: string,
    loopId: string,
  ): Promise<LoopGraphDocument> {
    return Promise.resolve(mockCancelLoopGoalClarification(projectId, loopId));
  }

  override confirmLoopGoalContext(
    projectId: string,
    loopId: string,
  ): Promise<LoopGraphDocument> {
    return Promise.resolve(mockConfirmLoopGoalContext(projectId, loopId));
  }

  override acceptLoopGraphEditOffer(
    projectId: string,
    loopId: string,
  ): Promise<LoopGraphDocument> {
    return Promise.resolve(mockAcceptLoopGraphEditOffer(projectId, loopId));
  }

  override dismissLoopGraphEditOffer(
    projectId: string,
    loopId: string,
  ): Promise<LoopGraphDocument> {
    return Promise.resolve(mockDismissLoopGraphEditOffer(projectId, loopId));
  }

  override undoLoopDraft(projectId: string, loopId: string): Promise<LoopGraphDocument> {
    return Promise.resolve(mockUndoLoopDraft(projectId, loopId));
  }

  override redoLoopDraft(projectId: string, loopId: string): Promise<LoopGraphDocument> {
    return Promise.resolve(mockRedoLoopDraft(projectId, loopId));
  }

  override setLoopComposerMode(
    projectId: string,
    loopId: string,
    mode: LoopComposerMode,
  ): Promise<LoopGraphDocument> {
    return Promise.resolve(mockSetLoopComposerMode(projectId, loopId, mode));
  }

  override listChatSessionHeads(projectId: string): Promise<ChatSessionHead[]> {
    return Promise.resolve(mockListChatSessionHeads(projectId));
  }

  override getChatSessionIndex(projectId: string): Promise<ChatSessionIndex> {
    return Promise.resolve(mockGetChatSessionIndex(projectId));
  }

  override getChatSession(
    projectId: string,
    sessionId: string,
  ): Promise<ChatSessionRecord | null> {
    return Promise.resolve(mockGetChatSession(projectId, sessionId));
  }

  override upsertChatSession(
    projectId: string,
    record: ChatSessionRecord,
  ): Promise<ChatSessionRecord> {
    return Promise.resolve(mockUpsertChatSession(projectId, record));
  }

  override setChatSessionArchived(
    projectId: string,
    sessionId: string,
    archived: boolean,
  ): Promise<ChatSessionHead | null> {
    const head = mockSetChatSessionArchived(projectId, sessionId, archived);
    if (archived) mockPruneSessionWorkspacesForSession(projectId, sessionId);
    return Promise.resolve(head);
  }

  override setChatSessionPinned(
    projectId: string,
    sessionId: string,
    pinned: boolean,
  ): Promise<ChatSessionIndex> {
    return Promise.resolve(mockSetChatSessionPinned(projectId, sessionId, pinned));
  }

  override renameChatSession(
    projectId: string,
    sessionId: string,
    title: string,
  ): Promise<ChatSessionHead | null> {
    return Promise.resolve(mockRenameChatSession(projectId, sessionId, title));
  }

  override async summarizeChatSessionTitle(
    projectId: string,
    sessionId: string,
  ): Promise<ChatSessionHead | null> {
    const record = mockGetChatSession(projectId, sessionId);
    if (!record) return null;

    const workspace = this.requireLoadedWorkspace(projectId);
    if (!workspace) return null;

    const update = await summarizeChatSessionContextForRecord(projectId, record, {
      chatTitleService: this.chatTitleService,
      settingsService: this.settingsService,
      settings: workspace.settings,
    });
    if (!update) return record.head;
    return mockSaveChatSessionContext(projectId, sessionId, update);
  }

  override async forkChatSession(
    projectId: string,
    parentSessionId: string,
    forkMessageId: string,
  ): Promise<ChatSessionRecord | null> {
    const parent = mockGetChatSession(projectId, parentSessionId);
    if (!parent) return null;
    const workspace = this.requireLoadedWorkspace(projectId);
    if (!workspace) return null;
    const forkId = forkMessageId.trim() || undefined;
    const slice = messagesThroughFork(parent.messages, forkId);
    if (!slice) return null;
    const inherited =
      deriveSessionContextDigest(slice) ?? parent.contextDigest ?? null;
    const child = buildForkedChatSession(parent, inherited, forkId);
    const saved = mockUpsertChatSession(projectId, child);
    mockInheritSessionWorkspaceFork(projectId, parentSessionId, saved.head.id);
    if (slice.length > 0) {
      void summarizeChatSessionContextForRecord(
        projectId,
        { ...parent, messages: slice },
        {
          chatTitleService: this.chatTitleService,
          settingsService: this.settingsService,
          settings: workspace.settings,
        },
      ).then((update) => {
        if (!update?.digest) return;
        const current = mockGetChatSession(projectId, saved.head.id);
        if (!current) return;
        mockUpsertChatSession(projectId, {
          ...current,
          inheritedDigest: update.digest,
          head: {
            ...current.head,
            ...(update.responsibility?.trim()
              ? { responsibility: update.responsibility.trim() }
              : {}),
          },
        });
      });
    }
    return saved;
  }

  override setChatSessionClassification(
    projectId: string,
    sessionId: string,
    classification: "topic" | "misc",
  ): Promise<ChatSessionHead | null> {
    const head = mockSetChatSessionClassification(projectId, sessionId, classification);
    if (classification === "misc") mockPruneSessionWorkspacesForSession(projectId, sessionId);
    return Promise.resolve(head);
  }

  override deleteChatSession(projectId: string, sessionId: string): Promise<boolean> {
    const deleted = mockDeleteChatSession(projectId, sessionId);
    if (deleted) mockPruneSessionWorkspacesForSession(projectId, sessionId);
    return Promise.resolve(deleted);
  }

  override setLastActiveChatSession(projectId: string, sessionId: string): Promise<void> {
    mockSetLastActiveChatSession(projectId, sessionId);
    return Promise.resolve();
  }

  override getSessionWorkspacePrefs(
    projectId: string,
  ): Promise<import("../contracts/session-workspace.js").SessionWorkspacePrefs> {
    return Promise.resolve(mockGetSessionWorkspacePrefs(projectId));
  }

  override setSessionWorkspacePrefs(
    projectId: string,
    prefs: Partial<import("../contracts/session-workspace.js").SessionWorkspacePrefs>,
  ): Promise<import("../contracts/session-workspace.js").SessionWorkspacePrefs> {
    return Promise.resolve(mockSetSessionWorkspacePrefs(projectId, prefs));
  }

  override listSessionWorkspaceDocs(
    projectId: string,
  ): Promise<import("../contracts/session-workspace.js").SessionWorkspaceDoc[]> {
    return Promise.resolve(mockListSessionWorkspaceDocs(projectId));
  }

  override getSessionWorkspaceDoc(
    projectId: string,
    graphId: string,
  ): Promise<import("../contracts/session-workspace.js").SessionWorkspaceDoc> {
    return Promise.resolve(mockGetSessionWorkspaceDoc(projectId, graphId));
  }

  override mutateSessionWorkspace(
    projectId: string,
    graphId: string,
    mutation: import("../contracts/session-workspace.js").SessionWorkspaceMutation,
  ): Promise<import("../contracts/session-workspace.js").SessionWorkspaceDoc> {
    return Promise.resolve(mockMutateSessionWorkspace(projectId, graphId, mutation));
  }

  override mergeSessionWorkspaceGraphs(
    projectId: string,
    fromGraphId: string,
    toGraphId: string,
  ): Promise<import("../contracts/session-workspace.js").SessionWorkspaceDoc> {
    return Promise.resolve(mockMergeSessionWorkspaceGraphs(projectId, fromGraphId, toGraphId));
  }

  override suggestSessionWorkspaces(
    projectId: string,
    graphId: string,
  ): Promise<import("../contracts/session-workspace.js").SessionWorkspacePlan> {
    return Promise.resolve(mockSuggestSessionWorkspaces(projectId, graphId));
  }

  override applySuggestedSessionWorkspaces(
    projectId: string,
    graphId: string,
    plan: import("../contracts/session-workspace.js").SessionWorkspacePlan,
    acceptedIds: string[],
  ): Promise<import("../contracts/session-workspace.js").SessionWorkspaceDoc> {
    return Promise.resolve(
      mockApplySuggestedSessionWorkspaces(projectId, graphId, plan, acceptedIds),
    );
  }

  override matchChatSessionToWorkspace(
    projectId: string,
    sessionId: string,
  ): Promise<import("../contracts/session-workspace.js").SessionWorkspacePlanItem | null> {
    return Promise.resolve(mockMatchChatSessionToWorkspace(projectId, sessionId));
  }

}

export function createMockSampleWorkspace(): LoadedProjectOSWorkspace {
  const project = ProjectOSProjectSchema.parse(projectFixture);
  const settings = ProjectOSSettingsSchema.parse(settingsFixture);
  const graph = ProjectGraphSchema.parse(graphFixture);
  const projectDescription = ProjectDescriptionSchema.parse({
    version: "0.1.0",
    projectId: project.projectId,
    conciseDescription: `${project.displayName} is a ${project.framework} project represented by its functional graph.`,
    source: "derived",
    updatedAt: graph.analyzedAt,
  });
  const semanticTree = SemanticTreeSchema.parse(semanticTreeFixture);
  const currentWork = CurrentWorkStateSchema.parse(currentWorkFixture);
  const demoReset = DemoResetSchema.parse(demoResetFixture);
  const googleLoginScenario = DemoScenarioSchema.parse(googleLoginScenarioFixture);
  const authBugfixScenario = DemoScenarioSchema.parse(authBugfixScenarioFixture);
  const authHarness = HarnessRecordSchema.parse(authHarnessFixture);
  const mapContent = MapContentDocumentSchema.parse(mapContentFixture);

  return {
    workspaceRoot: MOCK_SAMPLE_WORKSPACE_ROOT,
    projectOSRoot: `${MOCK_SAMPLE_WORKSPACE_ROOT}/.projectos`,
    project,
    projectDescription,
    settings,
    graph,
    semanticTree,
    currentWork,
    demoReset,
    demoScenarios: new Map<string, DemoScenario>([
      ["google-login.json", googleLoginScenario],
      ["auth-bugfix.json", authBugfixScenario],
    ]),
    harnessRecords: new Map<string, HarnessRecord>([
      ["err_auth_provider_callback.json", authHarness],
    ]),
    mapContent,
    openingMapContent: cloneJson(mapContent),
    mapAssets: new Map(),
  };
}

class InMemoryProjectOSWorkspaceStore extends ProjectOSWorkspaceStore {
  private workspace: LoadedProjectOSWorkspace;

  constructor(workspace: LoadedProjectOSWorkspace) {
    super();
    this.workspace = cloneWorkspace(workspace);
  }

  override loadWorkspace(workspaceRoot: string): LoadedProjectOSWorkspace {
    return {
      ...cloneWorkspace(this.workspace),
      workspaceRoot,
      projectOSRoot: `${workspaceRoot}/.projectos`,
    };
  }

  override async writeCurrentWork(
    _workspaceRoot: string,
    currentWork: CurrentWorkState,
  ): Promise<CurrentWorkState> {
    const parsed = CurrentWorkStateSchema.parse(cloneJson(currentWork));
    this.workspace.currentWork = parsed;
    return cloneJson(parsed);
  }

  override writeSettings(
    _workspaceRoot: string,
    settings: LoadedProjectOSWorkspace["settings"],
  ): LoadedProjectOSWorkspace["settings"] {
    const parsed = ProjectOSSettingsSchema.parse(cloneJson(settings));
    this.workspace.settings = parsed;
    return cloneJson(parsed);
  }

  override async writeProjectDescription(
    _workspaceRoot: string,
    projectDescription: ProjectDescription,
  ): Promise<ProjectDescription> {
    const parsed = ProjectDescriptionSchema.parse(cloneJson(projectDescription));
    this.workspace.projectDescription = parsed;
    return cloneJson(parsed);
  }

  override async writeMapContent(
    _workspaceRoot: string,
    mapContent: LoadedProjectOSWorkspace["mapContent"],
  ): Promise<LoadedProjectOSWorkspace["mapContent"]> {
    const parsed = MapContentDocumentSchema.parse(cloneJson(mapContent));
    this.workspace.mapContent = parsed;
    return cloneJson(parsed);
  }

}

function mockEmptyCatalogView(): {
  document: { version: string; listings: [] };
  source: "bundled";
  fetchedAt: string;
} {
  return {
    document: { version: "0.0.0", listings: [] },
    source: "bundled",
    fetchedAt: "2026-01-01T00:00:00.000Z",
  };
}

function cloneWorkspace(
  workspace: LoadedProjectOSWorkspace,
): LoadedProjectOSWorkspace {
  return {
    workspaceRoot: workspace.workspaceRoot,
    projectOSRoot: workspace.projectOSRoot,
    project: cloneJson(workspace.project),
    projectDescription: cloneJson(workspace.projectDescription),
    settings: cloneJson(workspace.settings),
    graph: cloneJson(workspace.graph),
    semanticTree: cloneJson(workspace.semanticTree),
    currentWork: cloneJson(workspace.currentWork),
    demoReset: workspace.demoReset ? cloneJson(workspace.demoReset) : undefined,
    demoScenarios: cloneMap(workspace.demoScenarios),
    harnessRecords: cloneMap(workspace.harnessRecords),
    mapContent: cloneJson(workspace.mapContent),
    openingMapContent: cloneJson(workspace.openingMapContent),
    mapAssets: new Map(workspace.mapAssets),
  };
}

function cloneMap<T>(map: Map<string, T>): Map<string, T> {
  return new Map([...map.entries()].map(([key, value]) => [key, cloneJson(value)]));
}
